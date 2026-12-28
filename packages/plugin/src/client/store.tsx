/**
 * What the page knows and does: the overview as the Host reports it, and the actions on plugins, each saying what it
 * did (`useToast`) and reading the overview again.
 * @module @kirkchinese/harness-forge/client
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { call, isWorkbenchOff } from './typert.js'
import { retryMessage, type RetryResult } from './retry.js'
import { fill, harnessName, itemName, messageOf, newlyMigrated, sessionStartNote, type Applying, type Capability, type DataLeft, type Harness, type Item, type MergeOffer, type Origin, type Part, type TFn, type Workspace } from './shared.js'
import { useToast } from './ui.js'

/**
 * How often the page asks again while migrated plugins are still being applied: applying one takes about a second
 * (72 took some 70 s at startup), so the count moves visibly without asking more often than it can change.
 */
const APPLYING_POLL_MS = 2000

/** A batch migration under way: which plugin, and how far. */
export interface Migrating {
  readonly done: number
  readonly total: number
  readonly name: string
}

/** A plugin installed from the internet, compared with its source now (`remoteCheckUpdates`). */
export interface UpdateStatus {
  readonly pluginId: string
  readonly latest?: string
  readonly update: boolean
  /** Names the revision found: preparing the update fetches exactly that one. */
  readonly token?: string
  readonly error?: string
}

export interface Store {
  readonly harnesses: readonly Harness[] | undefined
  /** Every plugin and settings item, found on this computer or fetched from the internet. */
  readonly items: readonly Item[]
  readonly workspaces: readonly Workspace[]
  /** MCP servers waiting for the person to sign in. */
  readonly signIns: readonly string[]
  readonly home: string | undefined
  readonly applying: Applying | undefined
  readonly error: string | undefined
  readonly loading: boolean
  /** The Harness Forge row that answers the page is switched off. */
  readonly off: boolean
  readonly migrating: Migrating | undefined
  /** An action is running: what it acts on (an item's id), or `all`. */
  readonly busy: string | undefined
  /** What the last "Check for updates" found, by plugin id; empty until it ran. */
  readonly updates: ReadonlyMap<string, UpdateStatus>
  readonly checking: boolean
  /** What the listed plugins need from DSH, and who provides it. */
  readonly capabilities: readonly Capability[]
  /** Plugins migrated more than once, offered to be merged; those the person put off with "Not now" left out. */
  readonly merges: readonly MergeOffer[]
  /** The running DSH release, as the Host tells it. */
  readonly dshVersion?: string | undefined
  /** The provider the Host is installing or removing now (`installCapability`), also when this page did not start it. */
  readonly providerChanging?: { readonly provider: string; readonly doing: 'installing' | 'removing' } | undefined
  /** Data folders a switch or a merge left that nothing uses any more: said until the person closes the note. */
  readonly dataLeft: readonly DataLeft[]
  closeDataLeft(): void
  reload(): Promise<void>
  /** Compare every plugin installed from the internet with its source; says how many have an update. */
  checkUpdates(): Promise<void>
  /** A plugin was just updated: its update is no longer waiting. */
  updated(pluginId: string): void
  migrate(items: readonly Item[]): Promise<void>
  /** Stop a batch after the plugin it is at. */
  stopMigrating(): void
  toggle(item: Item, parts: readonly Part[], enabled: boolean): Promise<void>
  retry(item: Item, part: Part): Promise<void>
  remove(item: Item, keepData: boolean): Promise<boolean>
  keep(item: Item): Promise<void>
  decideTrust(workspace: string, trusted: boolean): Promise<void>
  signIn(server: string): Promise<void>
  configured(item: Item, unset: readonly string[]): Promise<void>
  /**
   * Use another copy of a plugin found in several harnesses. Answers the id the plugin is listed under afterwards (it
   * changes with the copy's harness), or nothing when the switch failed.
   */
  chooseOrigin(item: Item, origin: Origin): Promise<string | undefined>
  /** Merge the copies of a plugin migrated more than once into `keep`. */
  merge(offer: MergeOffer, keep: string): Promise<boolean>
  /** Hide a merge offer until the page is opened again. */
  postponeMerge(offer: MergeOffer): void
}

/** Merge offers put off with "Not now", by plugin name: until Harness Forge's page is loaded again. */
const postponed = new Set<string>()

/** The item that uses `origin` as its copy: after a switch the plugin is listed under the id of the copy's harness. */
export function itemWithCopy(items: readonly Item[], origin: Pick<Origin, 'root' | 'source'>): Item | undefined {
  return items.find(item => item.origins?.some(copy => copy.chosen && copy.root === origin.root && copy.source === origin.source) === true)
}

/** Whether "Migrate all" takes an item: the rule the Host applies (`migratable` in workbench/overview.ts). */
export function takenByMigrateAll(item: Item): boolean {
  return !item.installed && item.enabled !== false && item.enabledUnknown === undefined
}

export function useStore(t: TFn): Store {
  const say = useToast()
  const [harnesses, setHarnesses] = useState<readonly Harness[] | undefined>(undefined)
  const [fetched, setFetched] = useState<readonly Item[]>([])
  const [workspaces, setWorkspaces] = useState<readonly Workspace[]>([])
  const [signIns, setSignIns] = useState<readonly string[]>([])
  const [home, setHome] = useState<string | undefined>(undefined)
  const [applying, setApplying] = useState<Applying | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [off, setOff] = useState(false)
  const [migrating, setMigrating] = useState<Migrating | undefined>(undefined)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [updates, setUpdates] = useState<ReadonlyMap<string, UpdateStatus>>(new Map())
  const [checking, setChecking] = useState(false)
  const [capabilities, setCapabilities] = useState<readonly Capability[]>([])
  const [dshVersion, setDshVersion] = useState<string | undefined>(undefined)
  const [providerChanging, setProviderChanging] = useState<Store['providerChanging']>(undefined)
  const [offers, setOffers] = useState<readonly MergeOffer[]>([])
  const [, setPostponing] = useState(0)
  const [dataLeft, setDataLeft] = useState<readonly DataLeft[]>([])
  const stop = useRef(false)

  /** Read the overview; the items it lists, or nothing when it could not be read. */
  const load = useCallback(async (): Promise<readonly Item[] | undefined> => {
    setLoading(true)
    let listed: readonly Item[] | undefined
    try {
      const overview = await call<{ harnesses: Harness[]; fetched?: Item[]; home?: string; workspaces?: Workspace[]; applying?: Applying; capabilities?: Capability[]; merges?: MergeOffer[]; dshVersion?: string; providerChanging?: Store['providerChanging'] }>('overview')
      setHome(overview.home)
      setCapabilities(overview.capabilities ?? [])
      setOffers(overview.merges ?? [])
      setDshVersion(overview.dshVersion)
      setProviderChanging(overview.providerChanging)
      setHarnesses(overview.harnesses)
      setApplying(overview.applying)
      setFetched(overview.fetched ?? [])
      setWorkspaces(overview.workspaces ?? [])
      setError(undefined)
      listed = [...overview.harnesses.flatMap(harness => harness.items), ...overview.fetched ?? []]
    } catch (cause: unknown) {
      // Nothing on the Host answers: every screen would fail the same way, so the page says why once.
      if (isWorkbenchOff(cause)) setOff(true)
      else setError(messageOf(cause))
    } finally {
      setLoading(false)
    }
    // Sign-ins come from the MCP row; while it is off there are none to show.
    call<{ waiting: string[] }>('signIns').then((value) => { setSignIns(value.waiting) }, () => { setSignIns([]) })
    return listed
  }, [])

  useEffect(() => { void load() }, [load])

  // While records are still being applied, the lists grow: ask again until every one is done.
  useEffect(() => {
    if (applying === undefined) return
    const timer = setTimeout(() => { void load() }, APPLYING_POLL_MS)
    return () => { clearTimeout(timer) }
  }, [applying, load])

  const items = useMemo(() => [...(harnesses ?? []).flatMap(harness => harness.items), ...fetched], [harnesses, fetched])

  /** Run one action, say how it went and read the overview again. */
  const act = async (id: string, work: () => Promise<string | undefined>, then?: (listed: readonly Item[] | undefined) => void): Promise<boolean> => {
    setBusy(id)
    try {
      const message = await work()
      if (message !== undefined) say(message)
      then?.(await load())
      return true
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
      return false
    } finally {
      setBusy(undefined)
    }
  }

  const migrate = async (chosen: readonly Item[]): Promise<void> => {
    const before = new Set(items.filter(item => item.installed).map(item => item.id))
    const failed: string[] = []
    let done = 0
    stop.current = false
    setBusy(chosen.length === 1 ? chosen[0]!.id : 'all')
    try {
      for (const item of chosen) {
        if (stop.current) break
        if (chosen.length > 1) setMigrating({ done, total: chosen.length, name: itemName(item, t) })
        try {
          await call('installPlugin', { path: item.root, source: item.source })
          done++
        } catch (cause: unknown) {
          failed.push(`${itemName(item, t)}: ${messageOf(cause)}`)
        }
      }
      const after = await load()
      const note = after === undefined ? undefined : sessionStartNote(newlyMigrated(before, after), t)
      if (done > 0) say([chosen.length === 1 ? fill(t('migratedOne'), { name: itemName(chosen[0]!, t) }) : fill(t('migratedSome'), { n: done }), note].filter(line => line !== undefined).join('\n'))
      if (failed.length > 0) say([fill(t('migrateFailed'), { n: failed.length }), ...failed].join('\n'), 'bad')
    } finally {
      setMigrating(undefined)
      setBusy(undefined)
    }
  }

  return {
    harnesses, items, workspaces, signIns, home, applying, error, loading, off, migrating, busy, updates, checking, capabilities, dshVersion, providerChanging,
    merges: offers.filter(offer => !postponed.has(offer.name)),
    dataLeft,
    closeDataLeft: () => { setDataLeft([]) },
    reload: async () => { await load() },
    checkUpdates: async () => {
      setChecking(true)
      try {
        const result = await call<{ updates: UpdateStatus[] }>('remoteCheckUpdates', {})
        setUpdates(new Map(result.updates.map(status => [status.pluginId, status])))
        const waiting = result.updates.filter(status => status.update).length
        const failed = result.updates.filter(status => status.error !== undefined).length
        say(waiting === 0 ? t(failed === 0 ? 'updatesNone' : 'updatesNoneSomeFailed') : fill(t(waiting === 1 ? 'updatesOne' : 'updatesSome'), { n: waiting }), failed > 0 && waiting === 0 ? 'warn' : 'ok')
      } catch (cause: unknown) {
        say(messageOf(cause), 'bad')
      } finally {
        setChecking(false)
      }
    },
    updated: (pluginId) => { setUpdates(current => new Map([...current].filter(([id]) => id !== pluginId))) },
    migrate,
    stopMigrating: () => { stop.current = true },
    toggle: async (item, parts, enabled) => {
      await act(item.id, async () => {
        for (const part of parts) await call('setPartEnabled', { pluginId: item.id, componentId: part.id, enabled })
        return undefined
      })
    },
    retry: async (item, part) => { await act(item.id, async () => retryMessage(await call<RetryResult>('retryPart', { pluginId: item.id, componentId: part.id }), part.name, t)) },
    remove: async (item, keepData) => act(item.id, async () => {
      await call('removePlugin', { id: item.id, keepData })
      return fill(t(keepData ? 'removedKeptData' : 'removed'), { name: itemName(item, t) })
    }),
    keep: async (item) => {
      await act(item.id, async () => {
        await call('keepPlugin', { id: item.id })
        return fill(t('kept'), { name: itemName(item, t) })
      })
    },
    decideTrust: async (workspace, trusted) => {
      await act(workspace, async () => {
        await call(trusted ? 'trustWorkspace' : 'dismissTrust', trusted ? { cwd: workspace, trusted: true } : { cwd: workspace, dismissed: true })
        return undefined
      })
    },
    signIn: async (server) => {
      await act(server, async () => {
        const started = await call<{ signInUrl: string }>('signIn', { server })
        return `${t('signInOpened')} ${started.signInUrl}`
      })
    },
    // Saving has already mounted the parts again: what is left is to say so and show the new states.
    configured: async (item, unset) => { await act(item.id, async () => fill(t(unset.length > 0 ? 'configureStillUnset' : 'configureSaved'), { name: itemName(item, t), keys: unset.join(', ') })) },
    chooseOrigin: async (item, origin) => {
      let now: string | undefined
      await act(item.id, async () => {
        const result = await call<{ dataLeft?: DataLeft[] }>('chooseOrigin', { root: origin.root, source: origin.source })
        setDataLeft(result.dataLeft ?? [])
        return fill(t('copySwitched'), { harness: harnessName(origin.source) })
      }, (listed) => { now = (listed === undefined ? undefined : itemWithCopy(listed, origin))?.id ?? item.id })
      return now
    },
    merge: async (offer, keep) => act(offer.keep.id, async () => {
      const copies = [offer.keep, ...offer.remove]
      const result = await call<{ dataLeft?: DataLeft[] }>('mergePlugins', { keep, remove: copies.filter(copy => copy.id !== keep).map(copy => copy.id) })
      setDataLeft(result.dataLeft ?? [])
      return fill(t('mergeDone'), { name: offer.name, harness: harnessName(copies.find(copy => copy.id === keep)?.source ?? '') })
    }),
    postponeMerge: (offer) => { postponed.add(offer.name); setPostponing(value => value + 1) },
  }
}
