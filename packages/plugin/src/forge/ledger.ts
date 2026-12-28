/**
 * The ledger: installing, restoring, undoing and removing plugins, the record
 * that survives restarts, and the mounters each row registers for its kind
 * of component. A component whose row is off waits as `inactive` and mounts
 * as soon as the row's mounter is registered; a row that goes away withdraws
 * its components back to `inactive`.
 * @module @kirkchinese/harness-forge
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  appBinding,
  assess,
  type AppBinding,
  dialects,
  fingerprintPlugin,
  HarnessError,
  NoPartsError,
  dialectOf,
  harnessInstalls,
  type HarnessInstalls,
  groupSame,
  identityOf,
  partDigest,
  partKey,
  runsBetter,
  sameness,
  type PluginIdentity,
  type SameAs,
  type SamenessBasis,
  planPlugin,
  scanRoot,
  shortHash,
  type CompatibilityVector,
  type ComponentOutcome,
  type ForeignComponent,
  type ForeignPlugin,
  type Observation,
  type Plan,
  type Receipt,
  type ReceiptAction,
  type ReceiptComponent,
} from '@kirkchinese/harness-forge-core'
import { foreignServerName, mcpServerName, pluginDataDir } from '../mcp/mount.js'
import { deleteReceipt, isPrunable, neededForUndo, readReceipt, receiptIds, receiptPath, receiptsToPrune, writeReceipt } from './receipts.js'
import { loggerOf, messageOf } from '../shared/util.js'
import { mountKindOf, ROW_OF_KIND, type MountKind, type Mounter, type MountScope } from './contract.js'
import { LiveMounts } from './live-mounts.js'
import { countsAsFailure, repeatOf } from './repeated.js'
import type { UserConfigStore } from './user-config-store.js'
import { effectiveValues, missingOptions, userConfigOptions, type UserConfigOption, type UserConfigValue } from '../shared/user-config.js'
import { redactSecrets, rememberSensitiveDefaults } from '../shared/secret-values.js'
import { followingChanges, followingOf, newHarnessInstall, withHarnessInstall, type Following } from './follow.js'
import { nativeSkills, skillFileHash } from '../shared/native-skills.js'
import { dataLastUsed, movePluginData, removePluginData } from '../shared/plugin-environment.js'
import {
  isTransient,
  loadState,
  type LoadedState,
  receiptsDirectory,
  retryFile,
  writeState,
  type CompatState,
  type DetachedReason,
  type InstalledComponentRecord,
  type InstalledPluginRecord,
  type MountRecord,
} from './state.js'

/** One MCP mount outcome. */
export interface McpReport {
  readonly name: string
  readonly status: 'mounted' | 'failed'
  readonly error?: string
}

/** One hooks mount outcome. */
export interface HookReport {
  readonly name: string
  readonly dialect: 'claude-code' | 'codex'
  readonly status: 'mounted' | 'failed'
  readonly error?: string
}

/** One agent preset outcome. */
export interface AgentReport {
  readonly name: string
  readonly presetId: string
  readonly status: 'mounted' | 'failed'
  readonly error?: string
}

/** Result of one apply. */
export interface ApplyResult {
  readonly plugin: ForeignPlugin
  readonly compat: CompatibilityVector
  readonly receipt: Receipt
  readonly outcomes: readonly ComponentOutcome[]
  readonly alreadyInstalled: boolean
  /** Data folders a switch to another copy left unused ({@link Ledger.switchNow}). */
  readonly dataLeft?: readonly DataLeft[]
}

/**
 * A data folder no copy uses after a switch or a merge: the copy removed (`pluginId`, read as `source`) whose
 * `${CLAUDE_PLUGIN_DATA}` it was, and where it stays. Nothing deletes it: the person decides.
 */
export interface DataLeft {
  readonly pluginId: string
  readonly source: string
  readonly path: string
}

/** Result of installing one plugin (plan + apply). */
export interface InstallReport extends ApplyResult {
  readonly skillRoots: readonly string[]
  readonly commands: readonly string[]
  readonly mcp: readonly McpReport[]
  readonly hooks: readonly HookReport[]
  readonly agents: readonly AgentReport[]
}

/** One live installation and its live registrations, by plan action. */
export interface LiveInstall {
  record: InstalledPluginRecord
  readonly mounts: LiveMounts
  readonly outcomes: Map<string, ComponentOutcome>
  plan?: Plan
  /** A first install that failed but left registrations live: listed, never written, withdrawn on removal or the next install. */
  readonly unrecorded?: true
  /**
   * The names of the commands of the copy this one takes over from ({@link Ledger.switchNow}), by this one's component
   * ids: its first apply registers them under these names, so `/greet-hello` stays `/greet-hello`.
   */
  readonly commandNames?: ReadonlyMap<string, string>
}

/** Observations kept per component: the newest per signal, bounded. */
const MAX_OBSERVATIONS = 96
const PERSIST_DELAY_MS = 500
/** The longest pause between tries of a write that keeps failing, and the try from which it is said. */
const PERSIST_RETRY_MAX_MS = 30_000
const PERSIST_FAILURES_SAID = 3
/** How long the last write, as Harness Forge stops, is tried again while it fails transiently. */
const LAST_WRITE_MS = 2_000
/**
 * How long after startup or an apply receipts are pruned: past the burst of applies a start makes (every row that
 * starts re-applies its kind), so pruning runs once, when the ledger is quiet, not on the way of a page load.
 */
const PRUNE_DELAY_MS = 5_000
const GLOBAL_SCOPE: MountScope = {}

/** Kinds of part a copy of which elsewhere serves instead (see `identity.ts`): a skill and an MCP server are the same by name and content. */
const TWIN_KINDS: ReadonlySet<MountKind> = new Set(['skill', 'mcp'])
/** How long DSH's own skills, once read, answer for the applies that follow (a startup applies every plugin). */
const NATIVE_SKILLS_TTL_MS = 2_000

/** The outcome of a part another copy of the same part serves (see {@link SameAs}). */
export function sameAsOutcome(componentId: string, twin: SameAs): ComponentOutcome {
  const where = twin.by === 'dsh' ? `DSH's own skills (${twin.path ?? twin.name})` : `${twin.name}${twin.source !== undefined ? ` from ${dialectOf(twin.source)?.label ?? twin.source}` : ''}`
  return { componentId, status: 'skipped', level: 'L0', evidence: 'source', message: `not mounted again: the same part is served by ${where}`, skippedBy: 'same-as', sameAs: twin }
}

/** A set of migrated plugins that are one plugin (see `identity.ts`), migrated from several harnesses by an older Harness Forge. */
export interface DuplicateSet {
  readonly name: string
  readonly basis: SamenessBasis
  /**
   * Each copy, the one that runs best first, with the keys of its parts (`<kind>:<name>`) and the name DSH registers
   * each of its MCP servers under, by part key ({@link dshServerNames}).
   */
  readonly members: ReadonlyArray<{ readonly id: string; readonly source: string; readonly version?: string; readonly parts: readonly string[]; readonly servers: Readonly<Record<string, string>> }>
}

/** The outcome of a component whose row is off. */
export function inactive(componentId: string, kind: MountKind): ComponentOutcome {
  return { componentId, status: 'inactive', level: 'L0', evidence: 'source', message: `inactive because the ${ROW_OF_KIND[kind]} row is off` }
}

/** What an outcome's message says when the person switched the component off. */
export const SWITCHED_OFF = 'switched off'

/** The outcome of a component the person switched off. */
export function switchedOff(componentId: string): ComponentOutcome {
  return { componentId, status: 'inactive', level: 'L0', evidence: 'source', message: SWITCHED_OFF }
}

/** The outcome of a component whose withdrawal failed: it stays live, and switching it off again retries. */
export function failedToSwitchOff(componentId: string, reason: string): ComponentOutcome {
  return { componentId, status: 'failed', level: 'L0', evidence: 'runtime', message: `failed to switch off: ${reason}` }
}

/** The outcome of a component a failed install could not withdraw: it stays live until removing the plugin (or installing it again) withdraws it. */
export function failedToCleanUp(componentId: string, reason: string): ComponentOutcome {
  return { componentId, status: 'failed', level: 'L0', evidence: 'runtime', message: `failed to clean up after a failed install: ${reason}` }
}

/** What an outcome's message says when the plugin's harness no longer runs it (see `follow.ts`). */
export const NOT_FOLLOWED = 'not run: its harness no longer runs this plugin'

/** The outcome of a component of a detached plugin: off until the person removes or keeps the plugin. */
export function notFollowed(componentId: string): ComponentOutcome {
  return { componentId, status: 'inactive', level: 'L0', evidence: 'source', message: NOT_FOLLOWED }
}

/** How far applying the ledger's records has got: every record at startup, those a harness changed later. */
export interface ApplyProgress {
  readonly done: number
  readonly total: number
}

function skipped(componentId: string, message: string): ComponentOutcome {
  return { componentId, status: 'skipped', level: 'L0', evidence: 'source', message }
}

/**
 * The outcome of an MCP server that only works inside its app (`appBinding`, core): not started, since every call that
 * needs the app fails here, until the person starts it anyway (`startAnyway`; detection can be wrong, and the app's
 * vendor may lift its check).
 */
export function appOnly(componentId: string, binding: AppBinding): ComponentOutcome {
  const why = binding.variables.length > 0 ? `it needs ${binding.variables.join(', ')}, which only the app sets` : `${binding.command ?? 'its command'} is the app's own runtime`
  return { componentId, status: 'skipped', level: 'L0', evidence: 'source', message: `not started: only works inside the Codex app (${why}); switch it on to start it anyway`, skippedBy: 'app-only' }
}

/** What an outcome's message starts with when a part waits for `userConfig` values; the keys follow. */
export const NEEDS_CONFIGURATION = 'needs configuration: '

/** The outcome of a part that does not start until the person gives the required options it uses. */
export function needsConfiguration(componentId: string, keys: readonly string[]): ComponentOutcome {
  return { componentId, status: 'skipped', level: 'L0', evidence: 'source', message: `${NEEDS_CONFIGURATION}${keys.join(', ')}`, skippedBy: 'needs-configuration' }
}

/** The kinds of mount whose parts substitute or export `userConfig` values, and wait for the required ones. */
const CONFIGURED_KINDS: ReadonlySet<MountKind> = new Set(['mcp', 'hooks'])

/** A plugin's `userConfig` at one apply: what it declares, what is saved, and the values its parts get. */
interface PluginConfig {
  readonly declared: readonly UserConfigOption[]
  readonly saved: Readonly<Record<string, UserConfigValue>>
  readonly values: Readonly<Record<string, string>>
}

/**
 * The installations: the in-memory registry, plan application, undo and
 * teardown, runtime evidence and the durable ledger, every mutation through
 * one queue.
 */
export class Ledger {
  readonly live = new Map<string, LiveInstall>()
  readonly plans = new Map<string, Plan>()
  readonly mounters = new Map<MountKind, Mounter>()
  disposed = false
  queue: Promise<unknown> = Promise.resolve()
  private persistTimer: NodeJS.Timeout | undefined
  private persistFailures = 0
  /** The last write is done ({@link seal}): nothing is written any more. */
  private sealed = false
  /** The receipt pruning scheduled and not yet run (see {@link schedulePrune}). */
  pruneTimer: NodeJS.Timeout | undefined
  /** Settles when the scheduled pruning has run; undefined while none is scheduled or running. */
  pendingPrune: Promise<void> | undefined
  /** How long after startup or an apply receipts are pruned (tests shorten it). */
  pruneDelayMs = PRUNE_DELAY_MS
  private pruneSettle: (() => void) | undefined
  /** Files in the receipts folder that are not receipts pruning may delete, each logged once. */
  private readonly foreignReceiptFiles = new Set<string>()
  /** Records being applied (restored at startup, or followed to their harness's change) and how many are done. */
  private progress: { done: number; total: number } = { done: 0, total: 0 }
  /** The last unreadable-record problem reported per harness, so each is said once, not at every page load. */
  private readonly unreadReported = new Map<string, string>()
  /** The follow pass queued and not yet run: another request joins it instead of queueing its own. */
  private following: Promise<void> | undefined
  /** Why the ledger may not be written (unreadable at startup, or a newer Harness Forge's); while set, it never is. */
  private writeRefusal: { readonly message: string; readonly suggestion: string } | undefined
  /** The `userConfig` values people gave; without it, parts get the declared defaults. */
  userConfig: UserConfigStore | undefined
  /**
   * What else goes when a plugin is removed in favour of another copy of it ({@link switchNow}, {@link mergeNow}): its
   * receipts, options and sign-ins, as on removal; its data folder stays. Set by the shared service.
   */
  retire: ((id: string) => Promise<void>) | undefined
  /** The key (`<kind>:<name>=<digest>`) of each skill and MCP server mounted, by plugin and part: what a copy of the same part is matched against. */
  private readonly partKeys = new Map<string, Map<string, string>>()
  /** The copies another copy is taking over from right now ({@link switchNow}): they hold none of their command names. */
  private readonly replacing = new Set<string>()
  /** DSH's own skills as last read (see {@link NATIVE_SKILLS_TTL_MS}). */
  private native: { readonly at: number; readonly skills: Map<string, Map<string, string>> } | undefined

  constructor(
    readonly ctx: Context,
    readonly statePath: string,
    readonly dataRoot: string,
    /** Where a withdrawal that failed, or a ledger read only in part, is recorded (the shared service's faults). */
    private readonly fault?: (error: unknown) => void,
  ) {}

  /** Whether a plugin root is a copy in Harness Forge's own store of remote plugins, where older copies may hold the entry as `plugin.json`. */
  forgeCopy: (root: string) => boolean = () => false

  private readonly faultOf = (error: unknown): void => { this.fault?.(error) }

  /**
   * Register the mounter of one kind: components of that kind waiting as
   * inactive mount now. The disposer withdraws them back to inactive.
   */
  registerMounter(kind: MountKind, mounter: Mounter): () => void {
    if (this.mounters.has(kind)) throw new HarnessError('internal', `a mounter for ${kind} is already registered`)
    this.mounters.set(kind, mounter)
    this.reapply(kind)
    return () => {
      if (this.mounters.get(kind) !== mounter) return
      this.mounters.delete(kind)
      if (!this.disposed) void this.exclusive(() => this.withdraw(kind))
    }
  }

  /**
   * Re-apply installed plans; only actions without a live registration run.
   * Called when a mounter appears: with its kind, only that kind's actions
   * mount, so a part that failed (a server that cannot start) is tried again
   * when its own row comes back, not once for every row that starts at boot.
   */
  reapply(kind?: MountKind): void {
    if (this.disposed) return
    void this.exclusive(async () => {
      if (this.disposed) return
      for (const install of [...this.live.values()]) {
        if (install.plan === undefined) continue
        try {
          await this.applyNow(install.plan, kind)
        } catch {
          // The ledger keeps the previous outcome; the next re-apply runs again.
        }
      }
    })
  }

  /**
   * Withdraw every mount of one kind (its row went away): those components
   * wait as inactive. The live registrations say what to withdraw, so a source
   * that no longer scans is withdrawn as well.
   */
  private async withdraw(kind: MountKind): Promise<void> {
    if (this.disposed) return
    let changed = false
    for (const install of this.live.values()) {
      const components = new Set<string>()
      const { released, failed } = await install.mounts.release(candidate => candidate.kind === kind)
      for (const mount of released) components.add(mount.componentId)
      const stuck = new Set(failed.map(failure => failure.mount.componentId))
      // A component of the kind that mounted nothing to withdraw (it failed, say) waits as inactive too.
      const plugin = this.tryScan(install)
      if (plugin !== undefined) {
        const byId = new Map(plugin.components.map(component => [component.id, component]))
        for (const action of install.plan?.actions ?? []) {
          const component = action.componentId === undefined ? undefined : byId.get(action.componentId)
          if (component !== undefined && mountKindOf(action, component) === kind) components.add(component.id)
        }
      }
      let touched = false
      for (const componentId of components) {
        if (install.record.disabled?.includes(componentId) === true || stuck.has(componentId)) continue
        install.outcomes.set(componentId, inactive(componentId, kind))
        touched = true
      }
      for (const { mount, reason } of failed) {
        install.outcomes.set(mount.componentId, failedToSwitchOff(mount.componentId, reason))
        touched = true
      }
      if (touched) {
        this.refreshRecord(install, plugin)
        changed = true
      }
    }
    if (changed) this.persist()
  }

  /** The plugin as its source scans now, or undefined when it no longer does. */
  private tryScan(install: LiveInstall): ForeignPlugin | undefined {
    try {
      return this.scanRoot(install.record.root, install.record.source)
    } catch {
      return undefined
    }
  }

  /**
   * The record's derived fields after its outcomes changed. Without the
   * scanned plugin (its source is gone) only the outcomes are updated.
   */
  private refreshRecord(install: LiveInstall, plugin: ForeignPlugin | undefined = this.tryScan(install)): void {
    if (plugin === undefined) {
      install.record = { ...install.record, outcomes: [...install.outcomes.values()] }
      return
    }
    install.record = {
      ...install.record,
      skillRoots: skillRootsOf(plugin, install.outcomes),
      outcomes: [...install.outcomes.values()],
      compat: assess(plugin, [...install.outcomes.values()]),
      mounts: mountsFor(plugin, install.outcomes),
    }
  }

  /** Scan one plugin without writing anything. */
  scan(root: string, source?: string): ForeignPlugin {
    return this.scanRoot(resolve(root), source)
  }

  /** List current installations in stable name order. */
  list(): readonly InstalledPluginRecord[] {
    return [...this.live.values()].map(install => install.record).sort((a, b) => a.name.localeCompare(b.name, 'en'))
  }

  // ---------------------------------------------------------------------------
  // Queue-owned operations
  // ---------------------------------------------------------------------------

  exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation)
    this.queue = run.catch(() => undefined)
    return run
  }

  async restoreNow(): Promise<void> {
    let loaded: LoadedState
    try {
      loaded = await retryFile(() => loadState(this.statePath))
    } catch (error: unknown) {
      // Writing now would replace the ledger with what is live: nothing. Every write is refused until it is read.
      this.writeRefusal = {
        message: `the ledger could not be read at startup (${messageOf(error)}); nothing is written over it`,
        suggestion: 'Fix or move aside .harness-forge/state.json, then restart DSH.',
      }
      throw error
    }
    if (loaded.readOnly !== undefined) {
      // A newer Harness Forge's ledger: never downgraded, never overwritten.
      this.writeRefusal = { message: loaded.readOnly, suggestion: 'Upgrade Harness Forge, then restart DSH.' }
      this.faultOf(new Error(loaded.readOnly))
      return
    }
    this.writeRefusal = undefined
    if (loaded.rejected.length > 0) {
      this.faultOf(new Error(`part of the ledger could not be read and was left out: ${loaded.rejected.join('; ')}. The file as it was is kept at ${loaded.backup ?? this.statePath}`))
    }
    const state: CompatState = loaded.state
    const current = this.readHarnesses()
    this.begin(state.plugins.length)
    const switches: Array<{ readonly id: string; readonly root: string; readonly harness: string }> = []
    for (const stored of state.plugins) {
      try {
        const elsewhere = this.live.has(stored.id) ? undefined : await this.restoreRecord(withHarnessInstall(stored, current, homedir()), current)
        if (elsewhere !== undefined) switches.push({ id: stored.id, ...elsewhere })
      } finally {
        this.step()
      }
    }
    for (const { id, root, harness } of switches) {
      try {
        await this.switchNow(id, root, harness)
      } catch (error: unknown) {
        this.faultOf(error)
      }
    }
    this.persist()
    this.schedulePrune()
  }

  /** Restore one record, following its harness: to the folder of a new version, or detached when no longer run. */
  private async restoreRecord(stored: InstalledPluginRecord, current: HarnessInstalls): Promise<{ readonly root: string; readonly harness: string } | undefined> {
    const following = followingOf(stored, current)
    const elsewhere = following.kind === 'detached' && following.reason === 'uninstalled' ? this.sameElsewhere(stored, current) : undefined
    if (elsewhere !== undefined) {
      // Uninstalled from its harness while DSH was closed, and another harness still has it: taken from that copy once
      // every record is restored (that copy may be migrated already, and is merged with it then).
      this.keepDetached(stored, 'uninstalled')
      return elsewhere
    }
    if (following.kind === 'detached' || (following.kind === 'none' && stored.detached !== undefined)) {
      this.keepDetached(stored, following.kind === 'detached' ? following.reason : stored.detached!.reason)
      return
    }
    const { detached: _attached, ...record } = following.kind === 'none' ? stored : { ...stored, harnessInstall: following.identity }
    if (following.kind === 'moved') {
      this.live.set(record.id, { record, mounts: new LiveMounts(this.faultOf), outcomes: new Map() })
      try {
        await this.moveNow(record.id, following.root)
      } catch {
        // The move could not apply: the plugin was restored from its old folder, or kept with why it was not.
      }
      return
    }
    if (!existsSync(record.root)) {
      this.keepUnrestored(record, `source directory is missing: ${record.root}`)
      return
    }
    try {
      const plan = this.planNow(record.root, record.source)
      if (record.fingerprint !== undefined && plan.fingerprint.digest !== record.fingerprint.digest) {
        // The source changed while DSH was closed; apply its current content.
        this.live.set(record.id, { record, mounts: new LiveMounts(this.faultOf), outcomes: new Map() })
      } else {
        this.live.set(record.id, {
          record,
          mounts: new LiveMounts(this.faultOf),
          outcomes: new Map((record.outcomes ?? []).map(outcome => [outcome.componentId, outcome])),
        })
      }
      await this.applyNow(plan)
    } catch (error: unknown) {
      this.keepUnrestored(record, messageOf(error))
    }
  }

  /** Keep a record that could not be restored visible, with the reason. */
  private keepUnrestored(record: InstalledPluginRecord, reason: string): void {
    const outcomes = (record.outcomes ?? []).map(outcome => ({ ...outcome, status: 'failed' as const, message: `not restored: ${reason}` }))
    this.live.set(record.id, {
      record: { ...record, outcomes, mounts: [] },
      mounts: new LiveMounts(this.faultOf),
      outcomes: new Map(outcomes.map(outcome => [outcome.componentId, outcome])),
    })
  }

  /** Keep a record its harness no longer runs listed, nothing of it mounted. */
  private keepDetached(record: InstalledPluginRecord, reason: DetachedReason, stillLive: readonly ComponentOutcome[] = []): void {
    const detached = record.detached?.reason === reason ? record.detached : { reason, at: new Date().toISOString() }
    const ids = new Set([...(record.outcomes ?? []).map(outcome => outcome.componentId), ...this.live.get(record.id)?.plan?.actions.flatMap(action => action.componentId ?? []) ?? []])
    const stuck = new Map(stillLive.map(outcome => [outcome.componentId, outcome]))
    const outcomes = [...ids].map(id => stuck.get(id) ?? notFollowed(id))
    const mounts = this.live.get(record.id)?.mounts ?? new LiveMounts(this.faultOf)
    this.live.set(record.id, {
      record: { ...record, detached, outcomes, mounts: [], skillRoots: [] },
      mounts,
      outcomes: new Map(outcomes.map(outcome => [outcome.componentId, outcome])),
    })
  }

  /** Detach a live plugin its harness no longer runs: its registrations are withdrawn, the record kept. */
  private async detachNow(id: string, reason: DetachedReason): Promise<void> {
    const install = this.live.get(id)
    if (install === undefined) return
    const { failed } = await install.mounts.release()
    for (const mounter of this.mounters.values()) await mounter.settle?.(GLOBAL_SCOPE).catch(() => undefined)
    // A registration that could not be withdrawn stays shown as such: following again retries nothing, removing does.
    this.keepDetached(install.record, reason, failed.map(({ mount, reason: why }) => failedToSwitchOff(mount.componentId, why)))
    this.partKeys.delete(id)
    await this.releaseTwinsNow(id)
  }

  /**
   * Move a followed plugin to the folder its harness now runs (an update), as Get plugins' Update moves a fetched
   * one (see {@link rerootNow}): the parts the person switched off stay off, and the move is noted on the record.
   */
  private async moveNow(id: string, root: string): Promise<void> {
    const before = this.live.get(id)?.record
    if (before === undefined) return
    await this.rerootNow(id, root, before.source)
    const install = this.live.get(id)
    if (install === undefined) return
    install.record = { ...install.record, harnessUpdate: { ...(before.version !== undefined ? { from: before.version } : {}), ...(install.record.version !== undefined ? { to: install.record.version } : {}), at: new Date().toISOString() } }
    this.persist()
  }

  /**
   * Follow every harness's changes since the last pass (see `follow.ts`). Queued behind the ledger's other work;
   * nothing is queued when no record needs anything, and a pass already waiting is joined. Settles when it has run.
   */
  follow(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.following !== undefined) return this.following
    const current = this.readHarnesses()
    const pending = [...this.live.values()].filter(install => install.unrecorded !== true && followingChanges(install.record, followingOf(install.record, current))).map(install => install.record.id)
    if (pending.length === 0) return Promise.resolve()
    this.begin(pending.length)
    const run = this.exclusive(async () => {
      this.following = undefined
      // Read again: the harness may have changed while the pass waited.
      const now = this.readHarnesses()
      for (const id of pending) {
        try {
          if (!this.disposed) await this.followOne(id, now)
        } catch (error: unknown) {
          this.faultOf(error)
        } finally {
          this.step()
        }
      }
      this.persist()
    })
    this.following = run.catch(() => undefined)
    return this.following
  }

  /**
   * What every harness has installed now. A harness whose record could not be read in full, while plugins migrated
   * from it follow it, is reported once per distinct problem: nothing of those plugins changes until it reads whole.
   */
  private readHarnesses(): HarnessInstalls {
    const current = harnessInstalls(homedir())
    const followed = new Set([...this.live.values()].flatMap(install => install.record.harnessInstall?.harness ?? []))
    for (const harness of new Set([...this.unreadReported.keys(), ...current.uncertain])) {
      const problems = current.unread.filter(item => item.harness === harness).map(item => item.message)
      const said = problems.join('; ')
      if (problems.length === 0) this.unreadReported.delete(harness)
      else if (this.unreadReported.get(harness) !== said && followed.has(harness)) {
        this.unreadReported.set(harness, said)
        const label = dialectOf(harness)?.label ?? harness
        this.faultOf(new Error(`couldn't read ${label}'s plugin list (${said}); nothing changed for the plugins migrated from ${label}, and it is read again at the next load`))
      }
    }
    return current
  }

  /** Follow one live plugin's harness install. */
  private async followOne(id: string, current: HarnessInstalls): Promise<void> {
    const install = this.live.get(id)
    if (install === undefined || install.unrecorded === true) return
    const following: Following = followingOf(install.record, current)
    if (!followingChanges(install.record, following)) return
    if (following.kind === 'detached') {
      // Uninstalled from its harness while another harness still has it: it goes on from that copy.
      const elsewhere = following.reason === 'uninstalled' ? this.sameElsewhere(install.record, current) : undefined
      if (elsewhere !== undefined) {
        try {
          await this.switchNow(id, elsewhere.root, elsewhere.harness)
          return
        } catch (error: unknown) {
          this.faultOf(error)
        }
      }
      return this.detachNow(id, following.reason)
    }
    if (following.kind === 'none') return
    const { detached, ...record } = install.record
    install.record = { ...record, harnessInstall: following.identity }
    if (following.kind === 'moved') return this.moveNow(id, following.root)
    // Running again where it was (installed again, switched on again): its parts mount as at install.
    if (detached === undefined) return
    try {
      await this.applyNow(this.planNow(record.root, record.source))
    } catch (error: unknown) {
      this.keepUnrestored(install.record, messageOf(error))
      throw error
    }
  }

  /**
   * Keep a plugin its harness no longer runs as the person's own copy, in the folder it is in: it follows no harness
   * any more and its parts mount again.
   */
  async keepNow(id: string): Promise<ApplyResult> {
    this.assertAlive()
    const install = this.live.get(id)
    if (install === undefined) throw new HarnessError('not-installed', `no installed plugin ${id}`)
    if (install.record.detached === undefined) throw new HarnessError('internal', `${id} is still run by its harness; there is nothing to keep`)
    if (!existsSync(install.record.root)) {
      throw new HarnessError('manifest-not-found', `the plugin's folder is gone: ${install.record.root}`, { suggestion: 'Remove it, or install it again in its harness.' })
    }
    const previous = install.record
    const { detached: _detached, harnessInstall: _followed, ...record } = previous
    install.record = { ...record, keptAt: new Date().toISOString() }
    install.outcomes.clear()
    try {
      return await this.applyNow(this.planNow(record.root, record.source))
    } catch (error: unknown) {
      this.keepDetached(previous, previous.detached!.reason)
      throw error
    }
  }

  // ---------------------------------------------------------------------------
  // The same thing twice (see core `identity.ts`)
  // ---------------------------------------------------------------------------

  /**
   * The copy that already serves a skill or MCP server: the same part (kind, name, content and, for a server, the name
   * DSH registers it under) mounted for another migrated plugin, or the person's own settings of another harness. The
   * first to mount keeps it; restore applies records in the ledger's order, so it is the same one at every start. A
   * skill DSH loads itself is still mounted (see {@link dshCopyOf}).
   */
  private twinOf(plugin: ForeignPlugin, key: string): SameAs | undefined {
    for (const [pluginId, keys] of this.partKeys) {
      if (pluginId === plugin.id) continue
      const install = this.live.get(pluginId)
      if (install === undefined || install.record.detached !== undefined) continue
      const live = install.mounts.componentIds()
      for (const [componentId, other] of keys) {
        if (other === key && live.has(componentId)) return { by: 'forge', name: install.record.displayName ?? install.record.name, pluginId, componentId, source: install.record.source }
      }
    }
    return undefined
  }

  /**
   * DSH's own skill of the same name and `SKILL.md` (the person's roots; a project's are the skills row's, per
   * session). The part stays mounted: the skills row hides it while DSH's copy exists and lists it again the moment that
   * copy is deleted. Only the workbench reads it as provided.
   */
  dshCopyOf(component: ForeignComponent): SameAs | undefined {
    if (component.kind !== 'skill') return undefined
    const path = this.nativeSkillsNow().get(component.frontmatter.name)?.get(skillFileHash(component.bodyPath) ?? '')
    return path !== undefined && resolve(path) !== resolve(component.bodyPath) ? { by: 'dsh', name: dirname(dirname(path)), path } : undefined
  }

  private nativeSkillsNow(): Map<string, Map<string, string>> {
    const now = Date.now()
    if (this.native === undefined || now - this.native.at > NATIVE_SKILLS_TTL_MS) this.native = { at: now, skills: nativeSkills() }
    return this.native.skills
  }

  /**
   * Mount the parts that were left to a copy in `pluginId` that no longer serves them (removed, switched off, detached).
   * Queue-owned, like the operations that call it.
   */
  async releaseTwinsNow(pluginId: string): Promise<void> {
    for (const install of [...this.live.values()]) {
      if (install.record.id === pluginId || install.record.detached !== undefined || install.unrecorded === true) continue
      const waiting = [...install.outcomes.values()].filter(outcome => outcome.skippedBy === 'same-as' && outcome.sameAs?.pluginId === pluginId)
      if (waiting.length === 0) continue
      for (const outcome of waiting) install.outcomes.delete(outcome.componentId)
      try {
        await this.applyNow(install.plan ?? this.planNow(install.record.root, install.record.source))
      } catch (error: unknown) {
        this.faultOf(error)
      }
    }
  }

  /** A record's identity: the one its last apply stored, else read from its folder now. */
  private identityOfRecord(install: LiveInstall): PluginIdentity | undefined {
    if (install.record.identity !== undefined) return install.record.identity
    const plugin = this.tryScan(install)
    return plugin === undefined || plugin.manifest['scope'] === 'user' ? undefined : identityOf(plugin, install.record.harnessInstall?.key)
  }

  /**
   * The plugins migrated more than once, from several harnesses (an older Harness Forge migrated each copy): offered to
   * be merged, never merged here. The person's own settings are compared part by part instead (see {@link twinOf}).
   */
  duplicates(): DuplicateSet[] {
    const items = [...this.live.values()]
      .filter(install => install.unrecorded !== true && !install.record.id.endsWith(':user'))
      .flatMap(install => {
        const identity = this.identityOfRecord(install)
        return identity === undefined ? [] : [{ id: install.record.id, source: install.record.source, name: install.record.name, identity }]
      })
    return groupSame(items, item => item.identity, item => item.source)
      .filter(group => group.members.length > 1 && group.basis !== undefined)
      .map(group => ({
        name: group.members[0]!.identity.name,
        basis: group.basis!,
        members: group.members.map(({ id, source, name, identity }) => ({
          id,
          source,
          ...(identity.version !== undefined ? { version: identity.version } : {}),
          parts: identity.parts.map(part => part.key),
          servers: dshServerNames({ source, name }, identity),
        })),
      }))
  }

  /**
   * The copy that serves a skill or MCP server instead, as the overview reads it: DSH's own skill ({@link dshCopyOf}),
   * else, for a plugin not migrated yet, the copy that would serve it were it migrated now ({@link twinOf}).
   */
  twinFor(plugin: ForeignPlugin, component: ForeignComponent): SameAs | undefined {
    if (component.kind !== 'skill' && component.kind !== 'mcp') return undefined
    return this.dshCopyOf(component) ?? this.twinOf(plugin, twinKey(plugin, component))
  }

  /**
   * Take a migrated plugin from another copy of it (`root`, read as `source`): the copy the person chose, or the one
   * another harness still has when its own harness uninstalled it. The old copy's registrations are withdrawn first:
   * DSH's command registry holds a name once, and its servers and hooks must have stopped before its data folder moves
   * (Windows refuses to rename a folder a process holds open). The new copy is applied with the old one's options, the
   * parts switched off there off, those started anyway there started, its commands under the old one's names, and the
   * old one's data folder when it has none of its own (`dataLeft` says where a folder no copy uses stays). Then the old
   * one is removed; if the new one cannot be applied, the old one mounts again as it was. A copy that is migrated
   * already is merged with it instead ({@link mergeNow}).
   */
  async switchNow(id: string, root: string, source: string): Promise<ApplyResult> {
    this.assertAlive()
    const old = this.live.get(id)
    if (old === undefined) throw new HarnessError('not-installed', `no installed plugin ${id}`)
    const plan = this.planNow(root, source)
    if (plan.pluginId === id) return this.rerootNow(id, root, source)
    if (this.live.has(plan.pluginId)) {
      const dataLeft = await this.mergeNow(plan.pluginId, [id])
      const merged = await this.applyNow(this.live.get(plan.pluginId)?.plan ?? plan)
      return dataLeft.length > 0 ? { ...merged, dataLeft } : merged
    }
    const plugin = this.scanRoot(resolve(root), source)
    await this.carryOptions(id, plugin)
    const copies = [{ id, record: old.record }]
    const disabled = carriedSwitches(plugin, copies)
    const startAnyway = carriedStarts(plugin, copies)
    const harnessInstall = newHarnessInstall(plugin.root, plugin.displayName ?? plugin.name, plugin.source, harnessInstalls(homedir()), homedir())
    const [from, to] = [pluginDataDir(this.dataRoot, id), pluginDataDir(this.dataRoot, plan.pluginId)]
    let result: ApplyResult
    let moved: 'moved' | 'copied' | 'kept' = 'kept'
    this.replacing.add(id)
    try {
      try {
        await this.release(id, old)
      } catch (error: unknown) {
        await this.remount(old)
        throw error
      }
      moved = movePluginData(from, to)
      // Applied as a record that exists already, so it starts with the switches and names carried over.
      const now = new Date().toISOString()
      this.live.set(plan.pluginId, {
        record: { id: plan.pluginId, source: plugin.source, name: plugin.name, root: plugin.root, installedAt: now, components: [], receipts: [], ...(disabled.length > 0 ? { disabled } : {}), ...(startAnyway.length > 0 ? { startAnyway } : {}), ...(harnessInstall !== undefined ? { harnessInstall } : {}) },
        mounts: new LiveMounts(this.faultOf),
        outcomes: new Map(),
        commandNames: carriedNames(plugin, copies),
      })
      try {
        result = await this.applyNow(plan)
      } catch (error: unknown) {
        if (this.live.get(plan.pluginId)?.record.planId === undefined) this.live.delete(plan.pluginId)
        // The old copy runs again as it did, with its folder.
        if (moved === 'moved') movePluginData(to, from)
        else if (moved === 'copied') removeQuietly(to)
        await this.remount(old)
        throw error
      }
    } finally {
      this.replacing.delete(id)
    }
    await this.removeCopy(id)
    this.persist()
    return existsSync(from) ? { ...result, dataLeft: [{ pluginId: id, source: old.record.source, path: from }] } : result
  }

  /**
   * Merge copies of one plugin migrated from several harnesses into `keep`: the others are removed, their options fill
   * the options `keep` has no value for, a part is off afterwards only when every copy that has it had it off (what ran
   * keeps running, once), and a server started anyway in any copy is started anyway. `keep` keeps its data folder; one
   * that has none takes over the folder of the removed copy used last, every copy's servers stopped while it moves.
   * @returns the data folders no copy uses any more, which stay where they are.
   */
  async mergeNow(keep: string, remove: readonly string[]): Promise<DataLeft[]> {
    this.assertAlive()
    const kept = this.live.get(keep)
    if (kept === undefined) throw new HarnessError('not-installed', `no installed plugin ${keep}`)
    const others = remove.filter(id => id !== keep).map((id) => {
      const install = this.live.get(id)
      if (install === undefined) throw new HarnessError('not-installed', `no installed plugin ${id}`)
      return { id, record: install.record }
    })
    if (others.length === 0) return []
    const plugin = this.scanRoot(kept.record.root, kept.record.source)
    for (const { id } of others) await this.carryOptions(id, plugin)
    const copies = [{ id: keep, record: kept.record }, ...others]
    const off = new Set(carriedSwitches(plugin, copies))
    const startAnyway = carriedStarts(plugin, copies)
    const keptOff = new Set(kept.record.disabled ?? [])
    for (const { id } of others) await this.teardown(id)
    const folders = others.map(({ id, record }) => ({ pluginId: id, source: record.source, path: pluginDataDir(this.dataRoot, id) }))
    const keptFolder = pluginDataDir(this.dataRoot, keep)
    const last = existsSync(keptFolder)
      ? undefined
      : folders.map(folder => ({ folder, at: dataLastUsed(folder.path) })).filter(item => item.at !== undefined).sort((a, b) => b.at! - a.at!)[0]?.folder
    let restart = startAnyway.some(componentId => kept.record.startAnyway?.includes(componentId) !== true)
    if (last !== undefined) {
      try {
        // The kept copy's servers and hooks stop too while the folder moves, and start again with it.
        await this.release(keep, kept)
        movePluginData(last.path, keptFolder)
      } catch (error: unknown) {
        this.faultOf(error)
      }
      restart = true
    }
    const install = this.live.get(keep)
    if (install !== undefined && startAnyway.length > 0) install.record = { ...install.record, startAnyway: [...new Set([...install.record.startAnyway ?? [], ...startAnyway])] }
    for (const { id } of others) await this.retireCopy(id)
    if (restart && this.live.has(keep)) await this.applyNow(this.live.get(keep)!.plan ?? this.planNow(kept.record.root, kept.record.source))
    for (const component of plugin.components) {
      if (keptOff.has(component.id) !== off.has(component.id)) await this.setEnabledNow(keep, component.id, !off.has(component.id))
    }
    this.persist()
    return folders.filter(folder => existsSync(folder.path))
  }

  /** Remove a copy merged into another: its registrations, then what removal takes (receipts, options, sign-ins), and what it served mounts in the other. */
  private async removeCopy(id: string): Promise<void> {
    if (!await this.teardown(id)) return
    await this.retireCopy(id)
  }

  /** What removal takes of a copy out of the ledger already (receipts, options, sign-ins; not its data folder), and what it served mounts in the others. */
  private async retireCopy(id: string): Promise<void> {
    try {
      await this.retire?.(id)
    } catch (error: unknown) {
      this.faultOf(error)
    }
    await this.releaseTwinsNow(id)
  }

  /** Mount again what a copy that stays had mounted before it was released ({@link release}), as at its last apply. */
  private async remount(install: LiveInstall): Promise<void> {
    if (install.record.detached !== undefined || this.live.get(install.record.id) !== install) return
    try {
      await this.applyNow(this.planNow(install.record.root, install.record.source))
    } catch (error: unknown) {
      this.faultOf(error)
    }
  }

  /** Give `plugin` the option values of the copy `from` for the options it has none for. */
  private async carryOptions(from: string, plugin: ForeignPlugin): Promise<void> {
    const store = this.userConfig
    if (store === undefined) return
    const declared = userConfigOptions(plugin.manifest)
    if (declared.length === 0) return
    try {
      await store.ensure(from)
      await store.ensure(plugin.id)
      const sensitive = new Set(declared.filter(option => option.sensitive).map(option => option.key))
      const theirs = store.savedAs(from, sensitive)
      const mine = store.savedAs(plugin.id, sensitive)
      const set = Object.fromEntries(declared.flatMap(option => (Object.hasOwn(theirs, option.key) && !Object.hasOwn(mine, option.key) ? [[option.key, theirs[option.key]!]] : [])))
      if (Object.keys(set).length > 0) await store.save(plugin.id, set, [], sensitive)
    } catch (error: unknown) {
      this.faultOf(new Error(`the options of ${from} could not be carried over to ${plugin.id}: ${messageOf(error)}`))
    }
  }

  /**
   * Another harness's install of the same plugin, the one that runs best, when the record's own harness no longer lists
   * it: what following takes it from instead of detaching it. Only installs whose name is the plugin's are read.
   */
  private sameElsewhere(record: InstalledPluginRecord, current: HarnessInstalls): { readonly root: string; readonly harness: string } | undefined {
    const identity = record.identity
    if (identity === undefined || record.keptAt !== undefined) return undefined
    const candidates = current.installs.flatMap((install) => {
      if (install.harness === record.source || install.enabled === false) return []
      if (install.key.split('@')[0]!.toLowerCase() !== identity.name && !install.root.toLowerCase().includes(identity.name)) return []
      try {
        const other = identityOf(scanRoot(install.root, install.harness), install.key)
        return sameness(identity, other).same ? [{ root: install.root, harness: install.harness, identity: other }] : []
      } catch {
        return []
      }
    })
    return candidates.sort((a, b) => runsBetter(a.identity, b.identity))[0]
  }

  /** How far applying records has got, while any are still being applied. */
  applying(): ApplyProgress | undefined {
    return this.progress.total === 0 ? undefined : { ...this.progress }
  }

  private begin(count: number): void {
    this.progress.total += count
  }

  private step(): void {
    this.progress.done++
    if (this.progress.done >= this.progress.total) this.progress = { done: 0, total: 0 }
  }

  planNow(root: string, source?: string): Plan {
    const plugin = this.scanRoot(resolve(root), source)
    // A manifest that does not parse means the plugin is not what its author wrote: nothing of it is installed.
    const invalid = plugin.warnings.find(warning => warning.code === 'manifest-invalid' || warning.code === 'manifest-schema-unknown')
    if (invalid !== undefined) {
      throw new HarnessError('manifest-invalid', `${plugin.root}: ${invalid.message}; the plugin was not imported`, { suggestion: 'Fix the manifest and import it again.' })
    }
    // A folder of nothing is not a plugin: refused, not installed empty. One installed already keeps its record.
    if (plugin.components.length === 0 && !this.live.has(plugin.id)) throw new NoPartsError(plugin.root)
    const plan = planPlugin(plugin)
    this.plans.set(plan.id, plan)
    return plan
  }

  /**
   * Apply a plan: every action without a live registration mounts.
   * @param only - mount only this kind's actions; the others keep their outcome.
   * @param part - mount only this component's actions (Retry); every other part keeps its outcome and its registrations.
   */
  async applyNow(plan: Plan, only?: MountKind, part?: string): Promise<ApplyResult> {
    this.assertAlive()
    const plugin = this.scanRoot(plan.root, plan.source)
    const fingerprint = fingerprintPlugin(plugin)
    if (fingerprint.digest !== plan.fingerprint.digest) {
      throw new HarnessError('fingerprint-mismatch', `source changed since the plan was created: ${plan.root}`, {
        suggestion: 'Scan again and review the new plan.',
      })
    }
    // A failed install left registrations live: they are withdrawn before anything is installed over them.
    if (this.live.get(plan.pluginId)?.unrecorded === true) await this.teardown(plan.pluginId)
    const existing = this.live.get(plan.pluginId)
    if (existing?.record.detached !== undefined) {
      throw new HarnessError('not-installed', `${plan.pluginId} is no longer run by its harness: nothing of it mounts until it is kept or removed`, { suggestion: 'Keep it as your own copy, or remove it.' })
    }
    if (existing !== undefined && plugin.formerIds !== undefined) rekey(existing, plugin.formerIds)
    const components = new Map(plugin.components.map(component => [component.id, component]))
    const outcomes = new Map<string, ComponentOutcome>(existing?.outcomes ?? [])
    const mounts = existing?.mounts ?? new LiveMounts(this.faultOf)
    /** The actions this apply registered: withdrawn again when the apply cannot be recorded. */
    const added = new Set<string>()
    const disabled = new Set(existing?.record.disabled ?? [])
    const startAnyway = new Set(existing?.record.startAnyway ?? [])
    const commandNames = new Map<string, string>()
    for (const component of plugin.components) {
      const prior = outcomes.get(component.id)
      // A mounted command keeps its name across restarts; a failed one carries an error instead.
      if (component.kind === 'command' && (prior?.status === 'mounted' || prior?.status === 'verified') && prior.message !== undefined) {
        commandNames.set(component.id, prior.message)
      } else if (component.kind === 'command' && existing?.commandNames?.has(component.id) === true) {
        commandNames.set(component.id, existing.commandNames.get(component.id)!)
      }
    }
    const receiptId = randomUUID()
    const startedAt = new Date().toISOString()
    const receiptActions: ReceiptAction[] = []
    const used = new Set<Mounter>()
    const config = await this.configOf(plugin)

    for (const action of plan.actions) {
      const component = action.componentId === undefined ? undefined : components.get(action.componentId)
      if (component === undefined) {
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'failed' })
        continue
      }
      if (mounts.has(action.id) || (part !== undefined && component.id !== part)) {
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      if (disabled.has(component.id)) {
        outcomes.set(component.id, switchedOff(component.id))
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      // A server that only works inside its app is left out, unless the person started it anyway.
      const bound = component.kind === 'mcp' && component.notStarted === undefined && !startAnyway.has(component.id) ? appBinding(component, process.env) : undefined
      if (bound !== undefined) {
        outcomes.set(component.id, appOnly(component.id, bound))
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      const prior = outcomes.get(component.id)
      const kind = mountKindOf(action, component)
      if (typeof kind !== 'string') {
        outcomes.set(component.id, skipped(component.id, kind.skipped))
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      const mounter = this.mounters.get(kind)
      if (only !== undefined && kind !== only && mounter !== undefined && prior !== undefined) {
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      // A part that uses a required option nobody gave yet never starts with it empty: it waits for the value.
      const missing = CONFIGURED_KINDS.has(kind) ? missingOptions(plugin, component, config.declared, config.saved) : []
      if (missing.length > 0) {
        const live = mounts.componentIds().has(component.id)
        if (!live) {
          outcomes.set(component.id, needsConfiguration(component.id, missing))
          receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
          continue
        }
      }
      if (mounter === undefined) {
        outcomes.set(component.id, inactive(component.id, kind))
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      // The same skill or MCP server another migrated plugin (or the person's own settings of another harness) already
      // serves is not mounted again: it says which copy serves it.
      const key = TWIN_KINDS.has(kind) ? twinKey(plugin, component) : undefined
      const twin = key === undefined ? undefined : this.twinOf(plugin, key)
      if (twin !== undefined) {
        outcomes.set(component.id, sameAsOutcome(component.id, twin))
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'skipped' })
        continue
      }
      used.add(mounter)
      try {
        const applied = await mounter.mount({
          action,
          component,
          plugin,
          dataDir: pluginDataDir(this.dataRoot, plugin.id),
          scope: GLOBAL_SCOPE,
          userConfig: config.values,
          commandNames,
          takenNames: () => this.allCommandNames(plugin.id),
        })
        if (applied.disposer !== undefined) {
          mounts.add(action.id, { componentId: component.id, kind, dispose: applied.disposer })
          added.add(action.id)
          if (key !== undefined) this.partKeys.set(plugin.id, new Map([...this.partKeys.get(plugin.id) ?? [], [component.id, key]]))
        }
        // Runtime evidence gathered before a restart stays attached to the component.
        outcomes.set(component.id, prior?.observations === undefined || applied.outcome.status === 'skipped'
          ? applied.outcome
          : withObservations(applied.outcome, prior.observations, startAnyway.has(component.id)))
        receiptActions.push({
          actionId: action.id,
          kind: action.kind,
          name: action.name,
          status: applied.outcome.status === 'skipped' ? 'skipped' : 'applied',
          ...(applied.outcome.message !== undefined ? { undoToken: applied.outcome.message } : {}),
        })
      } catch (error: unknown) {
        const raw = error instanceof HarnessError ? error.toJSON() : { code: 'runtime-failed' as const, message: messageOf(error) }
        // What a server wrote while failing may quote a sensitive value it was given.
        const info = { ...raw, message: redactSecrets(raw.message) }
        outcomes.set(component.id, { componentId: component.id, status: 'failed', level: 'L0', evidence: 'runtime', message: info.message })
        receiptActions.push({ actionId: action.id, kind: action.kind, name: action.name, status: 'failed', error: info })
      }
    }

    // The delegation tool restarts on each agent change; the next request must see them all.
    for (const mounter of used) await mounter.settle?.(GLOBAL_SCOPE).catch(() => undefined)
    // A part the plugin no longer has (its source dropped it, or a newer scanner reads its layout as its harness
    // does) leaves the record, unless a registration of it is still live and must stay shown.
    const stillLive = mounts.componentIds()
    for (const componentId of [...outcomes.keys()]) if (!components.has(componentId) && !stillLive.has(componentId)) outcomes.delete(componentId)
    let record: InstalledPluginRecord
    let receipt: Receipt
    let applied: boolean
    try {
      record = this.buildRecord(plugin, plan, existing, outcomes, commandNames, receiptId)
      const receiptComponents: ReceiptComponent[] = [...outcomes.values()].map(outcome => ({
        componentId: outcome.componentId,
        status: outcome.status,
        level: outcome.level,
        ...(outcome.message !== undefined ? { message: outcome.message } : {}),
      }))
      const failed = receiptActions.some(action => action.status === 'failed')
      applied = receiptActions.some(action => action.status === 'applied')
      receipt = {
        id: receiptId,
        planId: plan.id,
        pluginId: plugin.id,
        root: plugin.root,
        status: failed ? (applied ? 'partial' : 'failed') : 'applied',
        startedAt,
        finishedAt: new Date().toISOString(),
        actions: receiptActions,
        components: receiptComponents,
        achieved: record.compat?.achieved ?? assess(plugin, [...outcomes.values()]).achieved,
      }
      await retryFile(() => writeReceipt(receipt, receiptsDirectory(this.statePath)))
      this.live.set(plugin.id, { record, mounts, outcomes, plan })
      await retryFile(() => this.writeLedger())
    } catch (error: unknown) {
      // Nothing of this apply is recorded: what it registered is withdrawn, so no live code is left untracked.
      const { failed } = await mounts.release((_mount, actionId) => added.has(actionId))
      for (const mounter of used) await mounter.settle?.(GLOBAL_SCOPE).catch(() => undefined)
      if (failed.length > 0) {
        // A registration whose withdrawal failed is never dropped: its install stays listed, with why, and owns it.
        const kept: LiveInstall = existing ?? { record: { ...this.buildRecord(plugin, plan, undefined, new Map(), commandNames, receiptId), receipts: [] }, mounts, outcomes: new Map(), unrecorded: true }
        for (const { mount, reason } of failed) kept.outcomes.set(mount.componentId, failedToCleanUp(mount.componentId, reason))
        this.refreshRecord(kept, plugin)
        this.live.set(plugin.id, kept)
      } else if (existing !== undefined) this.live.set(plugin.id, existing)
      else this.live.delete(plugin.id)
      throw error
    }
    this.schedulePrune()
    return {
      plugin,
      compat: record.compat ?? assess(plugin, [...outcomes.values()]),
      receipt,
      outcomes: [...outcomes.values()],
      alreadyInstalled: existing !== undefined && !applied,
    }
  }

  async undoNow(receiptId: string): Promise<boolean> {
    let found: { install: LiveInstall; receipt: Receipt } | undefined
    for (const install of this.live.values()) {
      if (!install.record.receipts?.includes(receiptId)) continue
      const receipt = readReceipt(receiptId, receiptsDirectory(this.statePath))
      if (receipt !== undefined) {
        found = { install, receipt }
        break
      }
    }
    if (found === undefined) return false
    const { install, receipt } = found
    const planActions = new Map(install.plan?.actions.map(action => [action.id, action]) ?? [])
    const stuck: string[] = []
    for (const action of receipt.actions) {
      const componentId = planActions.get(action.actionId)?.componentId
      if (action.status !== 'applied') {
        if (componentId !== undefined && install.outcomes.get(componentId)?.status === 'skipped') install.outcomes.delete(componentId)
        continue
      }
      const { failed } = await install.mounts.release((_mount, actionId) => actionId === action.actionId)
      for (const { mount, reason } of failed) {
        install.outcomes.set(mount.componentId, failedToSwitchOff(mount.componentId, reason))
        stuck.push(`${mount.componentId}: failed to switch off: ${reason}`)
      }
      if (componentId !== undefined && failed.length === 0) install.outcomes.delete(componentId)
    }
    if (stuck.length > 0) {
      // The receipt stays applied: undoing it again retries.
      this.refreshRecord(install)
      this.persist()
      throw new HarnessError('runtime-failed', `undo incomplete: ${stuck.join('; ')}`, { suggestion: 'Undo it again to retry.' })
    }
    await retryFile(() => writeReceipt({ ...receipt, status: 'undone', finishedAt: new Date().toISOString() }, receiptsDirectory(this.statePath)))
    if (install.outcomes.size === 0) {
      this.live.delete(install.record.id)
      this.persist()
      return true
    }
    this.refreshRecord(install)
    install.record = { ...install.record, receipts: install.record.receipts?.filter(id => id !== receiptId) ?? [] }
    this.persist()
    return true
  }

  /**
   * Prune receipts once the ledger is quiet: {@link pruneDelayMs} after the last startup or successful apply, on the
   * ledger's queue, so no operation is in progress while it runs. Another apply before then puts it off again.
   */
  schedulePrune(): void {
    if (this.disposed) return
    if (this.pruneTimer !== undefined) clearTimeout(this.pruneTimer)
    if (this.pruneSettle === undefined) this.pendingPrune = new Promise<void>((resolve) => { this.pruneSettle = resolve })
    this.pruneTimer = setTimeout(() => {
      this.pruneTimer = undefined
      const settle = this.pruneSettle
      const pending = this.pendingPrune
      this.pruneSettle = undefined
      void this.exclusive(() => this.pruneReceiptsNow()).catch(this.faultOf).finally(() => {
        if (this.pendingPrune === pending) this.pendingPrune = undefined
        settle?.()
      })
    }, this.pruneDelayMs)
    this.pruneTimer.unref?.()
  }

  /** Drop a scheduled pruning (the ledger is disposed); whoever waits for it stops waiting. */
  cancelPrune(): void {
    if (this.pruneTimer !== undefined) clearTimeout(this.pruneTimer)
    this.pruneTimer = undefined
    this.pruneSettle?.()
    this.pruneSettle = undefined
    this.pendingPrune = undefined
  }

  /**
   * Delete the receipts nothing needs (see `receipts.ts`): each live plugin keeps what undo of it needs, and every
   * plugin, live or removed, its recent ones up to a cap. A record stops listing receipts that are gone. Nothing is
   * pruned while the ledger may not be written, nor when the receipts cannot be listed. Runs on the ledger's queue.
   * @returns the ids deleted.
   */
  async pruneReceiptsNow(now = Date.now()): Promise<readonly string[]> {
    if (this.disposed || this.writeRefusal !== undefined) return []
    const dir = receiptsDirectory(this.statePath)
    const ids = receiptIds(dir)
    if (ids === undefined) return []
    const present = new Set(ids)
    // Only a file named `<id>.json` holding a complete receipt of that id is one; any other is left as it is.
    const receipts = ids.flatMap((name) => {
      const receipt = readReceipt(name, dir)
      if (receipt === undefined && !this.foreignReceiptFiles.has(name)) {
        this.foreignReceiptFiles.add(name)
        loggerOf(this.ctx)?.warn?.(`harness-forge: ${receiptPath(name, dir)} is not a complete receipt named after its id; it is left as it is`)
      }
      return receipt ?? []
    })
    const read = new Map(receipts.map(receipt => [receipt.id, receipt]))
    const keep = new Set<string>()
    for (const install of this.live.values()) for (const id of neededForUndo(install.record.receipts ?? [], id => read.get(id))) keep.add(id)
    const gone = new Set<string>()
    // Undo's view above takes every receipt that reads; only those this version fully understands may go.
    for (const id of receiptsToPrune(receipts.filter(isPrunable), keep, now)) {
      // Its id is the name of the file it was read from (see `readReceipt`): that file, and only it, goes.
      if (!present.has(id)) continue
      try {
        deleteReceipt(id, dir)
        gone.add(id)
      } catch (error: unknown) {
        this.faultOf(error)
      }
    }
    let changed = false
    for (const install of this.live.values()) {
      const listed = install.record.receipts ?? []
      const left = listed.filter(id => present.has(id) && !gone.has(id))
      if (left.length === listed.length) continue
      install.record = { ...install.record, receipts: left }
      changed = true
    }
    if (changed) this.persist()
    return [...gone]
  }

  /**
   * Switch one component of an installed plugin off (its registrations are
   * released and it stays off across restarts) or on again (it mounts as at
   * install). Returns whether anything changed.
   */
  async setEnabledNow(pluginId: string, componentId: string, enabled: boolean): Promise<boolean> {
    this.assertAlive()
    const install = this.live.get(pluginId)
    if (install === undefined) throw new HarnessError('not-installed', `no installed plugin ${pluginId}`)
    // Switching off needs no scan: a source that changed or went away is still switched off.
    const known = install.outcomes.has(componentId)
      || install.plan?.actions.some(action => action.componentId === componentId) === true
      || (enabled && this.scanRoot(install.record.root, install.record.source).components.some(candidate => candidate.id === componentId))
    if (!known) throw new HarnessError('not-installed', `${pluginId} has no part ${componentId}`)
    // A server left out as only working inside its app starts anyway once switched on, and is left out again once off.
    const startAnyway = new Set(install.record.startAnyway ?? [])
    if (enabled && install.outcomes.get(componentId)?.skippedBy === 'app-only') return this.startAnywayNow(install, componentId, true)
    if (!enabled && startAnyway.has(componentId)) return this.startAnywayNow(install, componentId, false)
    const disabled = new Set(install.record.disabled ?? [])
    if (disabled.has(componentId) === !enabled) return false
    if (enabled) disabled.delete(componentId)
    else disabled.add(componentId)
    install.record = { ...install.record, disabled: [...disabled] }
    if (enabled) {
      install.outcomes.delete(componentId)
      await this.applyNow(install.plan ?? this.planNow(install.record.root, install.record.source))
      return true
    }
    const settle = new Set<Mounter>()
    const { released, failed } = await install.mounts.release(candidate => candidate.componentId === componentId)
    for (const mount of released) {
      const mounter = this.mounters.get(mount.kind)
      if (mounter !== undefined) settle.add(mounter)
    }
    for (const mounter of settle) await mounter.settle?.(GLOBAL_SCOPE).catch(() => undefined)
    if (failed.length > 0) {
      // Still live: it is not recorded as off, so switching it off again retries.
      disabled.delete(componentId)
      install.record = { ...install.record, disabled: [...disabled] }
      const outcome = failedToSwitchOff(componentId, failed.map(failure => failure.reason).join('; '))
      install.outcomes.set(componentId, outcome)
      this.refreshRecord(install)
      this.persist()
      throw new HarnessError('runtime-failed', `${componentId}: ${outcome.message ?? ''}`, { suggestion: 'Switch it off again to retry.' })
    }
    install.outcomes.set(componentId, switchedOff(componentId))
    this.refreshRecord(install)
    this.persist()
    // A copy of this part elsewhere that it served mounts now.
    await this.releaseTwinsNow(pluginId)
    return true
  }

  /**
   * Start a server that only works inside its app anyway (recorded in `startAnyway`, then mounted as at install), or
   * stop doing so: it is withdrawn and left out again, as by default.
   */
  private async startAnywayNow(install: LiveInstall, componentId: string, start: boolean): Promise<boolean> {
    const startAnyway = new Set(install.record.startAnyway ?? [])
    if (start) startAnyway.add(componentId)
    else startAnyway.delete(componentId)
    install.record = { ...install.record, startAnyway: [...startAnyway] }
    if (!start) {
      const settle = new Set<Mounter>()
      const { released, failed } = await install.mounts.release(candidate => candidate.componentId === componentId)
      for (const mount of released) {
        const mounter = this.mounters.get(mount.kind)
        if (mounter !== undefined) settle.add(mounter)
      }
      for (const mounter of settle) await mounter.settle?.(GLOBAL_SCOPE).catch(() => undefined)
      if (failed.length > 0) {
        // Still live: it stays started anyway, so switching it off again retries.
        install.record = { ...install.record, startAnyway: [...startAnyway, componentId] }
        throw new HarnessError('runtime-failed', `${componentId}: ${failed.map(failure => failure.reason).join('; ')}`, { suggestion: 'Switch it off again to retry.' })
      }
    }
    install.outcomes.delete(componentId)
    await this.applyNow(install.plan ?? this.planNow(install.record.root, install.record.source))
    return true
  }

  /**
   * A plugin's `userConfig` as this apply uses it: its sensitive values read, and the values of options the plugin no
   * longer declares dropped (an update keeps the others). A store that cannot be read leaves the declared defaults.
   */
  private async configOf(plugin: ForeignPlugin): Promise<PluginConfig> {
    const declared = userConfigOptions(plugin.manifest)
    // A sensitive option's default reaches its parts as its value would: what quotes it is redacted alike.
    rememberSensitiveDefaults(plugin.id, declared.flatMap(option => option.sensitive && option.default !== undefined ? [option.default].flat().map(String) : []))
    let saved: Readonly<Record<string, UserConfigValue>> = {}
    if (this.userConfig !== undefined) {
      try {
        await this.userConfig.ensure(plugin.id)
        await this.userConfig.retain(plugin.id, new Map(declared.map(option => [option.key, option.sensitive])))
        saved = this.userConfig.savedAs(plugin.id, new Set(declared.filter(option => option.sensitive).map(option => option.key)))
      } catch (error: unknown) {
        this.faultOf(new Error(`the configuration of ${plugin.id} could not be read: ${messageOf(error)}`))
      }
    }
    return { declared, saved, values: effectiveValues(declared, saved) }
  }

  /**
   * Mount parts of an installed plugin again, so they start with its current `userConfig` values: their live
   * registrations are withdrawn, then the plugin applies as at startup (`applyNow`), which mounts every part with
   * nothing live and leaves those still waiting for a required option waiting.
   */
  async remountNow(pluginId: string, componentIds: ReadonlySet<string>): Promise<void> {
    this.assertAlive()
    const install = this.live.get(pluginId)
    if (install === undefined) throw new HarnessError('not-installed', `no installed plugin ${pluginId}`)
    if (install.record.detached !== undefined) return
    const settle = new Set<Mounter>()
    const { released, failed } = await install.mounts.release(candidate => componentIds.has(candidate.componentId))
    for (const mount of released) {
      const mounter = this.mounters.get(mount.kind)
      if (mounter !== undefined) settle.add(mounter)
    }
    for (const mounter of settle) await mounter.settle?.(GLOBAL_SCOPE).catch(() => undefined)
    for (const { mount, reason } of failed) install.outcomes.set(mount.componentId, failedToSwitchOff(mount.componentId, reason))
    const stuck = new Set(failed.map(failure => failure.mount.componentId))
    for (const componentId of componentIds) if (!stuck.has(componentId) && !install.record.disabled?.includes(componentId)) install.outcomes.delete(componentId)
    await this.applyNow(install.plan ?? this.planNow(install.record.root, install.record.source))
  }

  /** Whether a part failed to mount and nothing of it is live: what Retry mounts again. */
  retryable(pluginId: string, componentId: string): boolean {
    const install = this.live.get(pluginId)
    if (install === undefined || install.record.detached !== undefined || install.outcomes.get(componentId)?.status !== 'failed') return false
    const actions = install.plan?.actions.filter(action => action.componentId === componentId) ?? []
    return actions.length > 0 && !actions.some(action => install.mounts.has(action.id))
  }

  /**
   * Mount a part that failed to mount again, through the same path as startup and a row's return (`applyNow`): the
   * part's row, its switch and its mounter's own rules decide as they did. Only that part mounts: the others keep
   * their outcome, and a running one is never withdrawn or started again. Returns the part's outcome after.
   */
  async retryNow(pluginId: string, componentId: string): Promise<ComponentOutcome | undefined> {
    this.assertAlive()
    const install = this.live.get(pluginId)
    if (install === undefined) throw new HarnessError('not-installed', `no installed plugin ${pluginId}`)
    if (!this.retryable(pluginId, componentId)) throw new HarnessError('runtime-failed', `${componentId} did not fail to start: there is nothing to retry`)
    install.outcomes.delete(componentId)
    await this.applyNow(install.plan ?? this.planNow(install.record.root, install.record.source), undefined, componentId)
    return this.live.get(pluginId)?.outcomes.get(componentId)
  }

  /**
   * Move an installed plugin to a new copy of its source (an update fetched
   * into a directory of its own): its registrations are withdrawn and the new
   * copy applied under the same id, keeping the parts the person switched off,
   * its install time and its receipts. When the new copy does not apply, the
   * old one is applied again and the failure is thrown.
   */
  async rerootNow(id: string, root: string, source?: string): Promise<ApplyResult> {
    this.assertAlive()
    const install = this.live.get(id)
    if (install === undefined) throw new HarnessError('not-installed', `no installed plugin ${id}`)
    const previous = install.record
    if (!await this.teardown(id)) throw new HarnessError('not-installed', `no installed plugin ${id}`)
    const holder = (record: InstalledPluginRecord): LiveInstall => ({ record, mounts: new LiveMounts(this.faultOf), outcomes: new Map() })
    this.live.set(id, holder({ ...previous, root: resolve(root), source: source ?? previous.source }))
    try {
      const plan = this.planNow(root, source ?? previous.source)
      if (plan.pluginId !== id) throw new HarnessError('manifest-invalid', `the new copy is a different plugin (${plan.pluginId}, not ${id})`, { suggestion: 'Remove the plugin and install the new one.' })
      return await this.applyNow(plan)
    } catch (error: unknown) {
      this.live.set(id, holder(previous))
      try {
        await this.applyNow(this.planNow(previous.root, previous.source))
      } catch {
        this.keepUnrestored(previous, messageOf(error))
      }
      this.persist()
      throw error
    }
  }

  /** Release one installation without deciding whether the ledger survives. */
  async teardown(id: string): Promise<boolean> {
    const install = this.live.get(id)
    if (install === undefined) return false
    await this.release(id, install)
    this.live.delete(id)
    this.partKeys.delete(id)
    return true
  }

  /**
   * Withdraw every registration of an installation, which stays listed. One whose withdrawal fails stays, shown as
   * failed, and this throws: removing it again retries.
   */
  private async release(id: string, install: LiveInstall): Promise<void> {
    const { failed } = await install.mounts.release()
    if (failed.length > 0) {
      // The installation stays, with what is still live shown as failed: removing it again retries.
      const stillLive = install.unrecorded === true ? failedToCleanUp : failedToSwitchOff
      for (const { mount, reason } of failed) install.outcomes.set(mount.componentId, stillLive(mount.componentId, reason))
      this.refreshRecord(install)
      throw new HarnessError('runtime-failed', `${id}: ${failed.map(({ mount }) => `${mount.componentId}: ${install.outcomes.get(mount.componentId)?.message ?? ''}`).join('; ')}`, { suggestion: 'Remove it again to retry.' })
    }
  }

  // ---------------------------------------------------------------------------
  // Evidence
  // ---------------------------------------------------------------------------

  /** Record one runtime observation; the component's status follows its evidence. */
  observe(componentId: string, observation: Observation | { readonly clear: string }): void {
    for (const install of this.live.values()) {
      const prior = install.outcomes.get(componentId)
      if (prior === undefined) continue
      // A server bound to its app and started anyway is read strictly (`repeated.ts`).
      const strict = install.record.startAnyway?.includes(componentId) === true
      let next: ComponentOutcome
      if ('clear' in observation) {
        next = withObservations(prior, (prior.observations ?? []).filter(item => item.signal !== observation.clear), strict)
      } else {
        const recorded = { ...observation, ...(observation.detail !== undefined ? { detail: redactSecrets(observation.detail) } : {}) }
        // A tool failing the same way as last time is recorded as such; one that answers withdraws that (`repeated.ts`).
        const previous = (prior.observations ?? []).findLast(item => item.signal === recorded.signal)
        const repeat = repeatOf(recorded, previous)
        const kept = (prior.observations ?? []).filter(item => item.signal !== repeat.clear)
        next = withObservations(prior, [...kept, recorded, ...(repeat.add !== undefined ? [repeat.add] : [])], strict)
      }
      install.outcomes.set(componentId, next)
      this.refreshRecord(install)
      this.persistSoon()
      return
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  scanRoot(root: string, source?: string): ForeignPlugin {
    // A harness's user directory (`~/.claude`, `~/.codex`) is the user's own assets, not a plugin.
    for (const dialect of dialects()) {
      if (dialect.user === undefined || resolve(root) !== resolve(dialect.user.root(homedir())) || (source !== undefined && source !== dialect.id)) continue
      const user = dialect.user.scan(homedir())
      if (user === undefined) throw new HarnessError('manifest-not-found', `${root} ${dialect.user.emptyMessage}`)
      return user
    }
    const forgeCopy = this.forgeCopy(root)
    const plugin = scanRoot(root, source, { forgeCopy })
    // Another installed plugin has this name: this one gets a stable suffix from its root, so both are installed.
    const holder = this.live.get(plugin.id)
    if (holder === undefined || samePath(holder.record.root, root)) return plugin
    const name = `${plugin.name}-${shortHash(resolve(root).toLowerCase(), 6)}`
    const renamed = scanRoot(root, plugin.source, { name, forgeCopy })
    return { ...renamed, displayName: plugin.displayName ?? plugin.name, warnings: [...renamed.warnings, { code: 'name-conflict', message: `a plugin named ${plugin.name} is already installed from ${holder.record.root}; this one is installed as ${name}` }] }
  }

  private buildRecord(
    plugin: ForeignPlugin,
    plan: Plan,
    existing: LiveInstall | undefined,
    outcomes: Map<string, ComponentOutcome>,
    commandNames: Map<string, string>,
    receiptId: string,
  ): InstalledPluginRecord {
    const produced = new Set(plugin.components.map(component => component.id))
    const followed = this.followed(plugin, existing)
    // Computed again only when its files changed: every row that starts applies every plugin again.
    const identity = plugin.manifest['scope'] === 'user'
      ? undefined
      : existing?.record.identity !== undefined && existing.record.fingerprint?.digest === plan.fingerprint.digest ? existing.record.identity : identityOf(plugin, followed.harnessInstall?.key)
    // Switched off stays off by component id, for the parts the plugin still has.
    const disabled = (existing?.record.disabled ?? []).filter(id => produced.has(id))
    const startAnyway = (existing?.record.startAnyway ?? []).filter(id => produced.has(id))
    const components: InstalledComponentRecord[] = plugin.components.map(component => ({
      kind: component.kind,
      name: component.kind === 'command'
        ? commandNames.get(component.id) ?? component.name
        : component.kind === 'mcp' || component.kind === 'agent'
          ? outcomes.get(component.id)?.message ?? component.name
          : component.name,
      ...(component.path !== undefined ? { path: component.path } : {}),
      ...(component.kind === 'mcp' && component.transport !== 'stdio' && component.url !== undefined ? { url: component.url } : {}),
    }))
    return {
      id: plugin.id,
      source: plugin.source,
      name: plugin.name,
      ...(plugin.displayName !== undefined ? { displayName: plugin.displayName } : {}),
      root: plugin.root,
      ...(plugin.version !== undefined ? { version: plugin.version } : {}),
      ...(plugin.license !== undefined ? { license: plugin.license } : {}),
      installedAt: existing?.record.installedAt ?? new Date().toISOString(),
      planId: plan.id,
      fingerprint: plan.fingerprint,
      components,
      skillRoots: skillRootsOf(plugin, outcomes),
      mounts: mountsFor(plugin, outcomes),
      compat: assess(plugin, [...outcomes.values()]),
      outcomes: [...outcomes.values()],
      receipts: [...(existing?.record.receipts ?? []), receiptId],
      ...(disabled.length > 0 ? { disabled } : {}),
      ...(startAnyway.length > 0 ? { startAnyway } : {}),
      ...followed,
      ...rederivedOf(existing?.record, produced),
      ...(identity !== undefined ? { identity } : {}),
    }
  }

  /** What a record follows: kept from its earlier record, else the harness install it was migrated from, if any. */
  private followed(plugin: ForeignPlugin, existing: LiveInstall | undefined): Pick<InstalledPluginRecord, 'harnessInstall' | 'harnessUpdate' | 'keptAt'> {
    if (existing !== undefined) {
      const { harnessInstall, harnessUpdate, keptAt } = existing.record
      return { ...(harnessInstall !== undefined ? { harnessInstall } : {}), ...(harnessUpdate !== undefined ? { harnessUpdate } : {}), ...(keptAt !== undefined ? { keptAt } : {}) }
    }
    const harnessInstall = newHarnessInstall(plugin.root, plugin.displayName ?? plugin.name, plugin.source, harnessInstalls(homedir()), homedir())
    return harnessInstall === undefined ? {} : { harnessInstall }
  }

  report(result: ApplyResult): InstallReport {
    const components = new Map(result.plugin.components.map(component => [component.id, component]))
    const mcp: McpReport[] = []
    const hooks: HookReport[] = []
    const agents: AgentReport[] = []
    for (const outcome of result.outcomes) {
      if (outcome.status === 'skipped' || outcome.status === 'inactive') continue
      const component = components.get(outcome.componentId)
      if (component === undefined) continue
      const status = outcome.status === 'failed' ? 'failed' as const : 'mounted' as const
      const error = outcome.status === 'failed' && outcome.message !== undefined ? { error: outcome.message } : {}
      if (component.kind === 'mcp') mcp.push({ name: outcome.message ?? component.name, status, ...error })
      if (component.kind === 'hooks') hooks.push({ name: component.name, dialect: result.plugin.source === 'codex' ? 'codex' : 'claude-code', status, ...error })
      if (component.kind === 'agent') agents.push({ name: component.name, presetId: outcome.message ?? '', status, ...error })
    }
    const record = this.live.get(result.plugin.id)?.record
    return {
      ...result,
      skillRoots: record?.skillRoots ?? [],
      commands: record?.components.filter(component => component.kind === 'command').map(component => component.name) ?? [],
      mcp,
      hooks,
      agents,
    }
  }

  allCommandNames(excludePluginId?: string): Set<string> {
    const names = new Set<string>()
    for (const [id, install] of this.live) {
      if (id === excludePluginId || this.replacing.has(id)) continue
      for (const component of install.record.components) if (component.kind === 'command') names.add(component.name)
    }
    return names
  }

  private assertAlive(): void {
    if (this.disposed) throw new HarnessError('internal', 'Harness Forge service is disposed')
  }

  /**
   * Write what is pending, for the last time, and nothing after: stopping tears the installs down, which empties
   * {@link live}, and a later write would leave a ledger without any plugin.
   */
  async seal(): Promise<void> {
    try {
      if (this.persistTimer !== undefined) await retryFile(() => this.writeLedger(), LAST_WRITE_MS)
    } catch (error: unknown) {
      this.faultOf(new Error(`the ledger could not be written as Harness Forge stopped (${messageOf(error)}); it stays as it was last written`))
    } finally {
      this.sealed = true
      clearTimeout(this.persistTimer)
      this.persistTimer = undefined
    }
  }

  private persistSoon(): void {
    if (this.sealed || this.persistTimer !== undefined) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined
      // Nobody awaits this write: a throw here would end the DSH process. The next change writes the ledger again.
      try {
        this.persist()
      } catch (error: unknown) {
        this.faultOf(new Error(`the ledger could not be written (${messageOf(error)}); it is written again at the next change`))
      }
    }, Math.min(PERSIST_DELAY_MS * 2 ** this.persistFailures, PERSIST_RETRY_MAX_MS))
    this.persistTimer.unref?.()
  }

  /** Write the ledger; a write that fails transiently is tried again, with growing pauses, and said once it keeps failing. */
  persist(): void {
    if (this.sealed) return
    try {
      this.writeLedger()
      this.persistFailures = 0
    } catch (error: unknown) {
      if (!isTransient(error)) throw error
      this.persistFailures += 1
      if (this.persistFailures === PERSIST_FAILURES_SAID) this.faultOf(new Error(`the ledger could not be written (${messageOf(error)}); it is tried again until it can be`))
      this.persistSoon()
    }
  }

  private writeLedger(): void {
    if (this.writeRefusal !== undefined) {
      throw new HarnessError('internal', this.writeRefusal.message, { suggestion: this.writeRefusal.suggestion })
    }
    const state: CompatState = { schemaVersion: 2, plugins: [...this.live.values()].filter(install => install.unrecorded !== true).map(install => install.record) }
    writeState(state, this.statePath)
  }
}

/** The same directory, whatever the case or separators (Windows paths are case-insensitive). */
/**
 * What a fresh read dropped from a record: the parts it had an outcome or a switch for that the plugin no longer
 * produces. A read that drops nothing keeps the last note, so the Migrated screen can still say what changed.
 */
function rederivedOf(previous: InstalledPluginRecord | undefined, produced: ReadonlySet<string>): Pick<InstalledPluginRecord, 'rederived'> {
  if (previous === undefined) return {}
  const had = new Set([...(previous.outcomes ?? []).map(outcome => outcome.componentId), ...previous.disabled ?? []])
  const dropped = [...had].filter(id => !produced.has(id)).sort()
  if (dropped.length > 0) return { rederived: { at: new Date().toISOString(), dropped } }
  return previous.rederived !== undefined ? { rederived: previous.rederived } : {}
}

/**
 * Move what a ledger recorded about parts under the ids an earlier Harness Forge gave them to their ids now (`formerIds`
 * of the fresh read): the person's switches (`disabled`, `startAnyway`), the outcomes and mounts, so a part that was off
 * stays off and one that was verified is not forgotten at the first start after an upgrade. A part already recorded
 * under its new id keeps that record.
 */
function rekey(install: LiveInstall, formerIds: Readonly<Record<string, string>>): void {
  const now = (id: string): string => formerIds[id] ?? id
  const ids = (list: readonly string[] | undefined): string[] | undefined => list === undefined ? undefined : [...new Set(list.map(now))]
  const record = install.record
  const renamed = (list: readonly string[] | undefined): boolean => list?.some(id => formerIds[id] !== undefined) === true
  // What is recorded under an id it has now comes first, so it wins over a former id's record.
  const moved = (outcomes: readonly ComponentOutcome[]): ComponentOutcome[] => {
    const own = outcomes.filter(outcome => formerIds[outcome.componentId] === undefined)
    const former = outcomes.filter(outcome => formerIds[outcome.componentId] !== undefined).map(outcome => ({ ...outcome, componentId: now(outcome.componentId) }))
    const seen = new Set<string>()
    return [...own, ...former].filter(outcome => !seen.has(outcome.componentId) && seen.add(outcome.componentId))
  }
  const recorded = new Set([...(record.outcomes ?? []).map(outcome => outcome.componentId), ...install.outcomes.keys()])
  if (!renamed(record.disabled) && !renamed(record.startAnyway) && !renamed([...recorded]) && !(record.mounts ?? []).some(mount => mount.componentId !== undefined && formerIds[mount.componentId] !== undefined)) return
  const disabled = ids(record.disabled)
  const startAnyway = ids(record.startAnyway)
  install.record = {
    ...record,
    ...(disabled !== undefined ? { disabled } : {}),
    ...(startAnyway !== undefined ? { startAnyway } : {}),
    ...(record.outcomes !== undefined ? { outcomes: moved(record.outcomes) } : {}),
    ...(record.mounts !== undefined ? { mounts: record.mounts.map(mount => mount.componentId !== undefined && formerIds[mount.componentId] !== undefined ? { ...mount, componentId: now(mount.componentId) } : mount) } : {}),
  }
  const live = moved([...install.outcomes.values()])
  install.outcomes.clear()
  for (const outcome of live) install.outcomes.set(outcome.componentId, outcome)
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b)
}

/**
 * Attach observations to an outcome: the newest per signal, bounded. A
 * component with any currently failing signal that counts (`countsAsFailure`: not a tool's single failed call, unless
 * `strict`) is `failed`; otherwise it ran here and is `verified`. Mount alone stays `mounted`.
 */
function withObservations(outcome: ComponentOutcome, observations: readonly Observation[], strict = false): ComponentOutcome {
  const latest = new Map<string, Observation>()
  for (const observation of observations) {
    latest.delete(observation.signal)
    latest.set(observation.signal, observation)
  }
  const kept = [...latest.values()].slice(-MAX_OBSERVATIONS)
  if (outcome.status === 'skipped' || outcome.status === 'inactive') return outcome
  if (kept.length === 0) {
    const { observations: _dropped, ...rest } = outcome
    return { ...rest, status: 'mounted', evidence: 'source' }
  }
  // `message` keeps the mount identity (command name, server, preset); the
  // failing observations carry their own details.
  return {
    ...outcome,
    observations: kept,
    status: kept.some(observation => countsAsFailure(observation, strict)) ? 'failed' : 'verified',
    evidence: 'runtime',
  }
}

/** The directory a skill provider root must contain for this skill body. */
export function skillRootOf(bodyPath: string): string {
  return /[\\/]SKILL\.md$/iu.test(bodyPath) ? dirname(dirname(bodyPath)) : dirname(bodyPath)
}

/** The skill roots of a plugin's mounted skills. */
function skillRootsOf(plugin: ForeignPlugin, outcomes: ReadonlyMap<string, ComponentOutcome>): string[] {
  const roots = new Set<string>()
  for (const component of plugin.components) {
    const status = outcomes.get(component.id)?.status
    if (component.kind === 'skill' && (status === 'mounted' || status === 'verified')) roots.add(skillRootOf(component.bodyPath))
  }
  return [...roots].sort((a, b) => a.localeCompare(b, 'en'))
}

/** Project the current component outcomes into the workbench mount list. */
export function mountsFor(plugin: ForeignPlugin, outcomes: ReadonlyMap<string, ComponentOutcome>): MountRecord[] {
  const mounts: MountRecord[] = []
  for (const [componentId, outcome] of outcomes) {
    const component: ForeignComponent | undefined = plugin.components.find(candidate => candidate.id === componentId)
    if (component === undefined) continue
    if (component.kind !== 'mcp' && component.kind !== 'hooks' && component.kind !== 'agent' && component.kind !== 'code') continue
    if (outcome.status === 'skipped' || outcome.status === 'inactive') continue
    // A run-time failure is in the failing observations; `message` then only names the mount. A tool's single failed
    // call is not what went wrong, unless it is what failed the part (a server started anyway, read strictly).
    const failed = (outcome.observations ?? []).filter(observation => !observation.ok)
    const counted = failed.filter(observation => countsAsFailure(observation))
    const failing = (counted.length > 0 ? counted : failed).map(observation => (observation.detail !== undefined ? `${observation.signal}: ${observation.detail}` : observation.signal))
    const error = failing.length > 0 ? failing.join('; ') : outcome.message
    mounts.push({
      kind: component.kind === 'agent' ? 'agent' : component.kind === 'code' ? 'code' : component.kind === 'mcp' ? 'mcp' : 'hooks',
      name: component.name,
      componentId,
      ...(component.kind === 'hooks' ? { events: component.events } : {}),
      status: outcome.status === 'failed' ? 'failed' : 'mounted',
      ...(outcome.status === 'failed' && error !== undefined ? { error } : {}),
    })
  }
  return mounts
}

/**
 * A skill's or MCP server's key: kind, name and content (see core `partKey`, `partDigest`), and for a server the name
 * DSH registers it under, as the MCP row computes it. A Claude Code plugin's server is `plugin_<plugin>_<server>`, the
 * person's own keeps its name: skills, agents and hook matchers name its tools by it (`mcp__<server>__<tool>`), so two
 * servers under two names are both kept, however alike they start.
 */
export function twinKey(plugin: ForeignPlugin, component: ForeignComponent): string {
  const key = `${partKey(component)}=${partDigest(plugin, component)}`
  return component.kind === 'mcp' ? `${key}@${mcpServerName(foreignServerName(plugin, component.name))}` : key
}

/**
 * The name DSH registers each MCP server of a plugin (`source`, `name`; never the person's own settings) under, by
 * part key, as the MCP row computes it: `plugin_<plugin>_<server>` for a Claude Code plugin's, the server's own name
 * for another harness's. Copies from two harnesses register one server under two names, so its tools
 * (`mcp__<server>__<tool>`) are named apart.
 */
export function dshServerNames(plugin: Pick<ForeignPlugin, 'source' | 'name'>, identity: Pick<PluginIdentity, 'parts'>): Record<string, string> {
  return Object.fromEntries(identity.parts.filter(part => part.key.startsWith('mcp:')).map(part => [part.key, mcpServerName(foreignServerName(plugin, part.server ?? part.key.slice('mcp:'.length)))]))
}

/**
 * The parts of `plugin` that are off after it takes over from `copies`: those every copy that has them had off. Parts
 * are matched by what follows the plugin id in their component id (`<kind>:<name>`); a copy has a part when it has an
 * outcome for it or switched it off.
 */
export function carriedSwitches(plugin: ForeignPlugin, copies: ReadonlyArray<{ readonly id: string; readonly record: Pick<InstalledPluginRecord, 'disabled' | 'outcomes'> }>): string[] {
  const off: string[] = []
  for (const component of plugin.components) {
    const part = partSuffix(plugin.id, component.id)
    if (part === undefined) continue
    const having = copies.filter(({ id, record }) => [...(record.outcomes ?? []).map(outcome => outcome.componentId), ...record.disabled ?? []].some(other => partSuffix(id, other) === part))
    if (having.length > 0 && having.every(({ id, record }) => (record.disabled ?? []).some(other => partSuffix(id, other) === part))) off.push(component.id)
  }
  return off
}

/** The servers of `plugin` started anyway after it takes over from `copies` (see `startAnyway`): those any copy started anyway, matched as {@link carriedSwitches} matches. */
export function carriedStarts(plugin: ForeignPlugin, copies: ReadonlyArray<{ readonly id: string; readonly record: Pick<InstalledPluginRecord, 'startAnyway'> }>): string[] {
  return plugin.components.flatMap((component) => {
    const part = partSuffix(plugin.id, component.id)
    return part !== undefined && copies.some(({ id, record }) => (record.startAnyway ?? []).some(other => partSuffix(id, other) === part)) ? [component.id] : []
  })
}

/**
 * The names the commands of `plugin` take over from `copies`, by component id: each one a copy registered (its
 * outcome's message, as {@link Ledger.applyNow} keeps it across restarts), matched as {@link carriedSwitches} matches.
 */
export function carriedNames(plugin: ForeignPlugin, copies: ReadonlyArray<{ readonly id: string; readonly record: Pick<InstalledPluginRecord, 'outcomes'> }>): Map<string, string> {
  const names = new Map<string, string>()
  for (const component of plugin.components) {
    const part = component.kind === 'command' ? partSuffix(plugin.id, component.id) : undefined
    if (part === undefined) continue
    for (const { id, record } of copies) {
      const outcome = (record.outcomes ?? []).find(other => partSuffix(id, other.componentId) === part)
      if ((outcome?.status === 'mounted' || outcome?.status === 'verified') && outcome.message !== undefined) {
        names.set(component.id, outcome.message)
        break
      }
    }
  }
  return names
}

/** What follows a plugin id in one of its component ids (`<kind>:<name>`), which copies of one plugin share. */
function partSuffix(pluginId: string, componentId: string): string | undefined {
  return componentId.startsWith(`${pluginId}:`) ? componentId.slice(pluginId.length + 1) : undefined
}

function removeQuietly(path: string): void {
  try {
    removePluginData(path)
  } catch {
    // A copy left over is a folder like any other; nothing runs from it.
  }
}
