/**
 * Capabilities: what the plugins need from DSH beyond their own files (a browser, the desktop, a status line…), each
 * once for every plugin that needs it, with who provides it and the one thing to do about it: add a provider, get one
 * from Get plugins, switch DSH's own on, have AI write one, or remove what Harness Forge added. Then the online
 * services a hosted connector reaches, each with its official MCP server, and the parts that need an adapter of their
 * own (`gaps.tsx`).
 *
 * A provider Harness Forge installs (`installCapability`, `removeCapability`) is asked where it stands
 * (`providerStatus`): not installed, installed for another DSH version, switched off, not loading, held by another, or
 * waiting for DSH to restart. Installing downloads from npm and takes a while: the dialog can be closed meanwhile, and
 * the row says it is being installed until it is done.
 * @module @kirkchinese/harness-forge/client
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { call } from './typert.js'
import { capabilityName, fill, harnessName, itemName, kindLabel, messageOf, type Capability, type CapabilityProvider, type Item, type Key, type Part, type Replacement, type TFn } from './shared.js'
import type { Store } from './store.js'
import type { Go } from './views.js'
import { AdapterParts, keyOf, needsOwnAdapter, usePorting, usePorts, type Port, type Porting } from './gaps.js'
import { Badge, Button, Callout, Empty, Icon, IconButton, Modal, Skeleton, useToast, type IconName, type Tone } from './ui.js'

/** The words for what each built-in capability is for; one only an adapter knows has none. */
const PURPOSE: Readonly<Record<string, Key>> = {
  'status-line': 'capPurposeStatusLine',
  'code-intelligence': 'capPurposeCodeIntelligence',
  'tool-names': 'capPurposeToolNames',
  'computer-use': 'capPurposeComputerUse',
  'browser-control': 'capPurposeBrowserControl',
  'hosted-connector': 'capPurposeHostedConnector',
}

/** What the person agrees to when a provider of it runs, where that is more than "it runs". */
const AGREES: Readonly<Record<string, Key>> = {
  'computer-use': 'capAgreesComputerUse',
  'browser-control': 'capAgreesBrowserControl',
}

const ICON: Readonly<Record<string, IconName>> = {
  'status-line': 'ui',
  'code-intelligence': 'code',
  'tool-names': 'command',
  'computer-use': 'pulse',
  'browser-control': 'external',
  'hosted-connector': 'mcp',
}

/** The id Harness Forge gives the providers it installs itself (`harness-forge:<provider>`). */
const FORGE_OFFER = 'harness-forge:'

/** The rows of the page, in order: what can be added, what nothing provides, what is there; tool names last, and only once provided. */
export function capabilityRows(capabilities: readonly Capability[]): Capability[] {
  const order = { offered: 0, missing: 1, provided: 2 } as const
  const rank = (capability: Capability): number => comesWithForge(capability) ? order.provided : order[capability.state]
  const last = (capability: Capability): number => capability.id === 'tool-names' ? 1 : 0
  return capabilities.filter(capability => capability.id !== 'tool-names' || capability.state === 'provided')
    .sort((a, b) => last(a) - last(b) || rank(a) - rank(b) || b.plugins.length - a.plugins.length)
}

/** Whether Harness Forge provides it itself as soon as a plugin that needs it is migrated: nothing to add. */
export function comesWithForge(capability: Pick<Capability, 'provider'>): boolean {
  return capability.provider?.by === 'forge' && capability.provider.status === 'available' && capability.provider.install === undefined
}

/** The capabilities the person can still add: a provider is offered, or AI can write one. */
export function addableCapabilities(capabilities: readonly Capability[]): Capability[] {
  return capabilityRows(capabilities).filter(capability => (capability.state === 'offered' && !comesWithForge(capability)) || (capability.state === 'missing' && capability.portable))
}

/** The one thing to do about a capability, from who provides it. */
export type CapabilityAction =
  | { readonly kind: 'add'; readonly provider: string }
  | { readonly kind: 'get'; readonly input: string }
  | { readonly kind: 'setting'; readonly where: string }
  /** A DSH plugin on npm, which DSH's Plugins page installs: Harness Forge only says how. */
  | { readonly kind: 'npm'; readonly spec: string }
  | { readonly kind: 'fill' }
  | { readonly kind: 'remove'; readonly provider: string }
  | { readonly kind: 'open'; readonly name: string }
  /** Harness Forge's own provider, switched off in its Settings. */
  | { readonly kind: 'settings' }

/**
 * What can be done: add the provider Harness Forge installs, get one from Get plugins, say how DSH's Plugins page
 * installs one from npm, switch DSH's own on, open the plugin whose server provides it, have AI write one when nothing
 * can (`portable`), or remove one Harness Forge installed.
 */
export function capabilityAction(capability: Pick<Capability, 'state' | 'provider' | 'portable'>): CapabilityAction | undefined {
  const provider = capability.provider
  if (capability.state === 'provided') {
    return provider?.offer?.startsWith(FORGE_OFFER) === true ? { kind: 'remove', provider: provider.offer.slice(FORGE_OFFER.length) } : undefined
  }
  if (capability.state === 'missing') return capability.portable ? { kind: 'fill' } : undefined
  if (provider === undefined) return undefined
  const install = provider.install
  switch (install?.kind) {
    case 'forge': return { kind: 'add', provider: install.provider }
    case 'npm': return { kind: 'npm', spec: install.spec }
    case 'get-plugins': return { kind: 'get', input: install.input }
    case 'setting': return { kind: 'setting', where: install.where }
    default: return provider.by === 'plugin' ? { kind: 'open', name: provider.name } : provider.by === 'forge' && provider.status === 'off' ? { kind: 'settings' } : undefined
  }
}

/** A part's capability as a row of its own: provided, offered, or by no one; AI can write one when the part may be ported. */
export function partCapability(part: Part): Pick<Capability, 'state' | 'provider' | 'portable'> {
  const provider = part.provider
  return { state: provider?.status === 'active' ? 'provided' : provider !== undefined ? 'offered' : 'missing', ...(provider !== undefined ? { provider } : {}), portable: part.portGap !== undefined }
}

/** The status a row shows on its right. */
export function capabilityStatus(capability: Pick<Capability, 'state' | 'provider' | 'portable'>, t: TFn): { readonly text: string; readonly tone: Tone } {
  const provider = capability.provider
  // Harness Forge's own rows read the same whether a plugin uses them yet or not: there is nothing to do either way.
  if (comesWithForge(capability) || (capability.state === 'provided' && provider?.by === 'forge' && provider.offer === undefined)) return { text: t('capStatusWithForge'), tone: 'ok' }
  if (capability.state === 'provided') return { text: provider !== undefined ? fill(t('capStatusProvided'), { name: provider.name }) : t('stateProvided'), tone: 'ok' }
  if (capability.state === 'offered') {
    return provider?.status === 'off' ? { text: t('capStatusOff'), tone: 'neutral' } : { text: t('capStatusCanAdd'), tone: 'info' }
  }
  return { text: t(capability.portable ? 'capStatusNone' : 'capStatusUnavailable'), tone: 'neutral' }
}

/** Where a provider is from and how it gets here, in a sentence. */
export function providerSource(provider: CapabilityProvider, t: TFn): string {
  const install = provider.install
  if (install?.kind === 'npm') return fill(t('capFromNpm'), { name: provider.name, spec: install.spec })
  if (install?.kind === 'get-plugins') return fill(t('capFromGetPlugins'), { name: provider.name, input: install.input })
  if (install?.kind === 'setting') return fill(t('capFromSetting'), { name: provider.name, where: install.where })
  if (install?.kind === 'forge') return fill(t('capFromForge'), { name: provider.name })
  if (comesWithForge({ provider })) return t('capWithForge')
  // An adapter Harness Forge steps back for (`yields`): its own provider comes back once the adapter is removed.
  if (provider.by === 'adapter') return fill(t(provider.status !== 'active' ? 'capByAdapterOff' : provider.yields === true ? 'capByAdapterYields' : 'capByAdapter'), { name: provider.name, capability: capabilityName(provider.capability, t).toLowerCase() })
  const by: Readonly<Record<Exclude<CapabilityProvider['by'], 'adapter'>, Key>> = { dsh: 'capByDsh', forge: 'capByForge', plugin: 'capByPlugin' }
  return fill(t(by[provider.by]), { name: provider.name })
}

/** Text in the workbench's two languages, as the Host gives it. */
interface Words {
  readonly en: string
  readonly zh: string
}

/** Where a provider Harness Forge installs stands here, as the Host's `providerStatus` answers. */
export interface ProviderStatus {
  readonly state: 'unsupported' | 'absent' | 'installed' | 'outdated' | 'off' | 'broken' | 'taken'
  /** Whether it is registered with DSH now. */
  readonly running: boolean
  readonly can?: Words
  readonly agrees?: Words
  readonly dshVersion?: string
  /** The DSH release the installed copy was written for. */
  readonly installedFor?: string
  readonly takenBy?: string
  /** What this computer lacks for it, in one English sentence; `missingWords` in both languages when Harness Forge says it. */
  readonly missing?: string
  readonly missingWords?: Words
  /** Why DSH cannot load it (`broken`), as DSH's plugin manager says. */
  readonly problem?: string
  readonly canInstall?: boolean
  /** Its name under DSH's Plugins. */
  readonly bundle?: string
  readonly busy?: Doing
}

type Doing = 'installing' | 'removing'

/**
 * The installations and removals this page started, by provider, and since when: they go on when their dialog is
 * closed, and every row and line of the provider shows them.
 */
const changes = new Map<string, { readonly doing: Doing; readonly since: number }>()
const listeners = new Set<() => void>()
function setChange(provider: string, doing: Doing | undefined): void {
  if (doing === undefined) changes.delete(provider)
  else changes.set(provider, { doing, since: Date.now() })
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/**
 * A change this page started, kept in the tab's session storage: when DSH applies it at once it reloads every plugin's
 * page (seen with DSH 0.4.0-rc.1: Harness Forge's page closes a few seconds after the installation starts), and the
 * page opened again says how it ended (`useChangeAfterReload`).
 */
interface Pending {
  readonly provider: string
  readonly doing: Doing
  readonly name: string
  readonly since: number
}
const PENDING_KEY = 'harness-forge.provider-change'
/** A change older than this is not reported any more: it ended long ago. */
const PENDING_MAX_MS = 30 * 60_000
function remember(pending: Pending | undefined): void {
  try {
    if (pending === undefined) sessionStorage.removeItem(PENDING_KEY)
    else sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))
  } catch {
    // no storage: nothing to say after a reload
  }
}
function remembered(): Pending | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as Pending | null
    return value !== null && typeof value.provider === 'string' && Date.now() - value.since < PENDING_MAX_MS ? value : undefined
  } catch {
    return undefined
  }
}

/** Start or end a change this page makes, remembered across a reload of the page. */
export function changing(provider: string, doing: Doing | undefined, name: string): void {
  setChange(provider, doing)
  remember(doing === undefined ? undefined : { provider, doing, name, since: Date.now() })
}

/** What the page says when a change ends. */
interface Said {
  readonly text: string
  readonly tone?: 'bad'
}

/**
 * Says a change's end while Harness Forge's page is shown (`useChangeAfterReload`). DSH may take the page out of the
 * document without unmounting it, so `shown` asks whether it is still there.
 */
let sayer: { readonly say: (text: string, tone?: 'bad') => void; readonly shown: () => boolean } | undefined
const SAID_KEY = 'harness-forge.provider-said'

/**
 * Say how a change ended: at once while the page is shown, else when it is shown again. DSH closes the page while it
 * applies a change and does not always load it afresh, so the end can come while no page is there to say it.
 */
export function announce(said: Said): void {
  try {
    sessionStorage.setItem(SAID_KEY, JSON.stringify(said))
  } catch {
    // no storage: said only if the page is shown
  }
  const shown = sayer
  if (shown?.shown() !== true) return
  shown.say(said.text, said.tone)
  // DSH reloads the page right after it applies a change, so the end can be said just before the page goes: it is
  // forgotten once it has stayed on the screen a moment.
  setTimeout(() => { if (shown.shown() && sayer === shown) forget(said) }, SAID_SEEN_MS)
}

/** How long a toast is on the screen before it counts as read. */
const SAID_SEEN_MS = 2000

function forget(said: Said): void {
  try {
    if (sessionStorage.getItem(SAID_KEY) === JSON.stringify(said)) sessionStorage.removeItem(SAID_KEY)
  } catch {
    // nothing kept
  }
}

/** The end kept for the page: said once, then forgotten. */
function unsaid(): Said | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(SAID_KEY) ?? 'null') as Said | null
    sessionStorage.removeItem(SAID_KEY)
    return value !== null && typeof value.text === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

/** The page says the ends of changes from now on, first the one kept while it was not shown; returns its detach. */
export function attachSayer(say: (text: string, tone?: 'bad') => void, shown: () => boolean = () => true): () => void {
  const attached = { say, shown }
  sayer = attached
  const kept = unsaid()
  if (kept !== undefined) say(kept.text, kept.tone)
  return () => { if (sayer === attached) sayer = undefined }
}

/** How a change ended, from where the provider stands now: the toast and its tone. */
export function changeOutcome(pending: Pick<Pending, 'doing' | 'name'>, status: ProviderStatus, t: TFn): Said {
  const name = { name: pending.name }
  if (pending.doing === 'installing') {
    if (status.state === 'installed') return { text: fill(t(status.running ? 'capAdded' : 'capAddedRestart'), name) }
    return { text: fill(t('capAddFailedLater'), name), tone: 'bad' }
  }
  if (status.state === 'absent') return { text: fill(t('capRemoved'), name) }
  if (status.state === 'off' && status.running) return { text: fill(t('capRemovedRestart'), name) }
  return { text: fill(t('capRemoveFailedLater'), name), tone: 'bad' }
}

/** Whether the outcome of a remembered change is being asked for, so it is said once. */
let reporting = false

/** Say how the change remembered before a reload ended, unless it still runs (`running`: the provider the Host is changing). */
export async function reportChange(say: (text: string, tone?: 'bad') => void, t: TFn, running?: string): Promise<void> {
  const pending = remembered()
  if (pending === undefined || reporting || changes.has(pending.provider) || running === pending.provider) return
  reporting = true
  try {
    const status = await call<ProviderStatus>('providerStatus', { provider: pending.provider })
    if (status.busy !== undefined) return
    remember(undefined)
    const outcome = changeOutcome(pending, status, t)
    say(outcome.text, outcome.tone)
  } catch {
    // asked again when the overview is read again
  } finally {
    reporting = false
  }
}

/**
 * After DSH reloaded the page during a change it started: once the Host has finished it, say how it ended; and the
 * end of a change that came while DSH had the page out of the document (`root`), once it is back. Used by the page
 * itself, so it is said whichever view opens first.
 */
export function useChangeAfterReload(store: Store, t: TFn, root: { readonly current: HTMLElement | null }): void {
  const say = useToast()
  const loaded = store.harnesses !== undefined
  const running = store.providerChanging?.provider
  useEffect(() => attachSayer(say, () => root.current?.isConnected === true), [say, root])
  useEffect(() => {
    if (loaded) void reportChange(say, t, running)
  }, [loaded, running, say, t])
}

/** What is being done to a provider now: started here, else what the Host says (a page opened while it runs). */
function useChange(provider: string | undefined, host: Store['providerChanging']): { readonly doing: Doing; readonly since?: number } | undefined {
  const local = useSyncExternalStore(subscribe, () => provider === undefined ? undefined : changes.get(provider), () => undefined)
  return local ?? (host !== undefined && host.provider === provider ? { doing: host.doing } : undefined)
}

/** How often a provider being installed elsewhere is asked again: an installation takes half a minute or more. */
const BUSY_POLL_MS = 3000

/**
 * The Host's status of a provider Harness Forge installs; undefined until known. Asked again when a value of `again`
 * changes (the overview was read again), and every few seconds while the Host is installing or removing it, after which `done` runs.
 */
function useProviderStatus(provider: string | undefined, again: readonly unknown[], done?: () => void): ProviderStatus | undefined {
  const [status, setStatus] = useState<ProviderStatus | undefined>(undefined)
  const finished = useRef(done)
  finished.current = done
  useEffect(() => {
    if (provider === undefined) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    const read = (): void => {
      call<ProviderStatus>('providerStatus', { provider }).then((value) => {
        if (!live) return
        setStatus(value)
        if (value.busy !== undefined) timer = setTimeout(read, BUSY_POLL_MS)
        else if (busy) finished.current?.()
        busy = value.busy !== undefined
      }, () => undefined)
    }
    read()
    return () => { live = false; clearTimeout(timer) }
    // `again` has the same length on every render of a caller.
  }, [provider, ...again])
  return status
}

/** The provider an action installs or removes, when Harness Forge does it. */
const actedProvider = (action: CapabilityAction | undefined): string | undefined => action?.kind === 'add' || action?.kind === 'remove' ? action.provider : undefined

/** Text in the interface's language, from the Host's two. */
const inLanguage = (words: Words | undefined, t: TFn): string | undefined => words === undefined ? undefined : t('wordsLanguage') === 'zh' ? words.zh : words.en

/** What this computer lacks, in the page's language when Harness Forge says it, else as the Host said it. */
export const missingText = (status: ProviderStatus | undefined, t: TFn): string | undefined => inLanguage(status?.missingWords, t) ?? status?.missing

/** About how much an installation downloads from npm, measured in the lab with DSH 0.4.0-rc.1. */
const DOWNLOAD: Readonly<Record<string, string>> = {
  'cua-driver': '100 MB',
  'chrome-devtools': '15 MB',
}

/** Installed, but DSH registers it only once it starts again. */
export const waitsForRestart = (status: ProviderStatus | undefined): boolean => status !== undefined && ((status.state === 'installed' && !status.running) || (status.state === 'off' && status.running))

/**
 * What installing does in a provider's state, as the row's button and the dialog's: add it, update a copy written for
 * another DSH version, install a switched-off or broken one again; nothing while DSH must restart, another provider
 * holds the capability, or it does not run here.
 */
export function installWords(status: ProviderStatus | undefined): { readonly row: Key; readonly button: Key } | undefined {
  if (waitsForRestart(status)) return undefined
  switch (status?.state) {
    case undefined: case 'absent': return { row: 'capAdd', button: 'capAddButton' }
    case 'outdated': return { row: 'capUpdate', button: 'capUpdateButton' }
    case 'off': case 'broken': return { row: 'capInstallAgain', button: 'capInstallAgainButton' }
    default: return undefined
  }
}

/** The row's status when the Host's says more than the overview: being changed, waiting for a restart, outdated, broken. */
export function providerBadge(status: ProviderStatus | undefined, doing: Doing | undefined, t: TFn): { readonly text: string; readonly tone: Tone } | undefined {
  if (doing !== undefined) return { text: t(doing === 'installing' ? 'capBeingInstalled' : 'capBeingRemoved'), tone: 'info' }
  if (status === undefined) return undefined
  if (waitsForRestart(status)) return { text: t(status.state === 'off' ? 'capRestartToFinish' : 'capRestartToUse'), tone: 'warn' }
  if (status.state === 'outdated') return { text: t('capStatusOutdated'), tone: 'warn' }
  if (status.state === 'broken') return { text: t('capStatusBroken'), tone: 'bad' }
  return undefined
}

/** What the dialog says about where the provider stands, before anything is installed. */
export function ProviderState({ t, status, name, capability }: { t: TFn; status: ProviderStatus; name: string; capability: string }): JSX.Element | null {
  if (waitsForRestart(status)) return <Callout tone="warn">{t(status.state === 'off' ? 'capRestartRemoveNote' : 'capRestartNote')}</Callout>
  switch (status.state) {
    case 'unsupported': return <Callout>{t('capUnsupported')}</Callout>
    case 'taken': return <Callout tone="warn">{fill(t('capTaken'), { name: status.takenBy ?? '', capability: capabilityName(capability, t).toLowerCase() })}</Callout>
    case 'installed': return <Callout tone="ok">{fill(t('capInstalledNote'), { name })}</Callout>
    case 'outdated': return <Callout tone="warn">{status.installedFor !== undefined && status.dshVersion !== undefined ? fill(t('capOutdated'), { installedFor: status.installedFor, dshVersion: status.dshVersion }) : t('capOutdatedOld')}</Callout>
    case 'off': return <Callout tone="warn">{fill(t('capOffInDsh'), { bundle: status.bundle ?? name })}</Callout>
    case 'broken': return <Callout tone="bad" title={t('capBrokenTitle')}>{status.problem !== undefined ? <span className="hf-mono">{status.problem}</span> : null}</Callout>
    case 'absent': return null
  }
}

/** "1:05": how long an installation has run. */
const elapsed = (ms: number): string => { const seconds = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` }

/** A bar that moves without claiming how far the download is, and how long it has run. */
export function Working({ t, text, since }: { t: TFn; text: string; since?: number | undefined }): JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (since === undefined) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [since])
  return (
    <div className="hf-working" role="status">
      <div className="hf-working-line"><span>{text}</span>{since !== undefined ? <span className="hf-faint">{fill(t('capElapsed'), { time: elapsed(now - since) })}</span> : null}</div>
      <div className="hf-progress" data-indeterminate=""><span /></div>
      <p className="hf-faint hf-working-hint">{t('capWorkingHint')}</p>
    </div>
  )
}

/**
 * Install or remove a provider from its dialog (`run` answers what to say when it is done). Its end is said where the
 * person is: in the dialog while it is open, else as a toast (`announce`, which keeps it while the page is out). A
 * failure while DSH has the page out of the document is not trusted (DSH reloading the page drops its calls): the
 * change stays remembered, and the page asks the Host how it ended once it is shown again (`reportChange`).
 */
export async function runChange(change: {
  readonly id: string
  readonly doing: Doing
  readonly name: string
  readonly open: { readonly current: boolean }
  readonly onClose: () => void
  readonly setError: (error: string) => void
  readonly reload: () => Promise<void>
}, run: () => Promise<Said>): Promise<void> {
  changing(change.id, change.doing, change.name)
  try {
    const said = await run()
    changing(change.id, undefined, change.name)
    announce(said)
    if (change.open.current) change.onClose()
  } catch (cause: unknown) {
    if (!pageShown()) { setChange(change.id, undefined); return }
    changing(change.id, undefined, change.name)
    if (change.open.current) change.setError(messageOf(cause))
    else announce({ text: messageOf(cause), tone: 'bad' })
  }
  void change.reload()
}

/** Whether Harness Forge's page is in the document now. */
const pageShown = (): boolean => sayer?.shown() === true

/** Whether the dialog that started something is still open, for where to say how it ended. */
function useOpen(): { readonly current: boolean } {
  const open = useRef(true)
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])
  return open
}

/**
 * Add a provider: what it can do, what the person agrees to, what this computer lacks and where it stands, before
 * anything is installed; then the installation, which goes on when the dialog is closed.
 */
function AddDialog({ t, capability, provider, id, store, onClose }: { t: TFn; capability: string; provider: CapabilityProvider; id: string; store: Store; onClose: () => void }): JSX.Element {
  const open = useOpen()
  const change = useChange(id, store.providerChanging)
  const status = useProviderStatus(id, [change?.doing])
  const [error, setError] = useState<string | undefined>(undefined)
  const add = (): void => {
    setError(undefined)
    void runChange({ id, doing: 'installing', name: provider.name, open, onClose, setError, reload: store.reload }, async () => {
      const result = await call<{ application?: string }>('installCapability', { provider: id, agreed: true })
      if (result.application === 'failed' || result.application === 'cancelled') throw new Error(fill(t('capAddFailed'), { name: provider.name }))
      return { text: fill(t(result.application === 'restart-required' ? 'capAddedRestart' : 'capAdded'), { name: provider.name }) }
    })
  }
  const agreesKey = AGREES[capability]
  const agrees = inLanguage(status?.agrees, t) ?? (agreesKey !== undefined ? t(agreesKey) : undefined)
  const missing = missingText(status, t)
  const words = change === undefined ? installWords(status) : undefined
  // The Host refuses browser control where it cannot start (no Chrome, DSH's desktop app).
  const blocked = status?.canInstall === false || (capability === 'browser-control' && status?.missing !== undefined)
  const size = DOWNLOAD[id]
  return (
    <Modal title={fill(t('capAddTitle'), { name: provider.name })} closeLabel={t('close')} onClose={onClose} footer={
      change !== undefined
        ? <Button onClick={onClose}>{t('close')}</Button>
        : (
          <>
            <Button onClick={onClose}>{t(words !== undefined ? 'cancel' : 'close')}</Button>
            {words !== undefined ? <Button variant="primary" disabled={blocked} onClick={add}>{t(words.button)}</Button> : null}
          </>
        )
    }>
      <p className="hf-modal-p">{inLanguage(status?.can, t) ?? providerSource(provider, t)}</p>
      {change !== undefined
        ? <Working t={t} text={fill(t(change.doing === 'installing' ? 'capInstalling' : 'capRemoving'), { name: provider.name })} since={change.since} />
        : (
          <>
            {status !== undefined ? <ProviderState t={t} status={status} name={provider.name} capability={capability} /> : null}
            {agrees !== undefined && words !== undefined ? <Callout tone="warn" title={t('capAgreesTitle')}>{agrees}</Callout> : null}
            {missing !== undefined ? <Callout tone="warn" title={t('capMissingHere')}>{missing}</Callout> : null}
            {status?.canInstall === false && words !== undefined ? <Callout>{t('capCannotInstall')}</Callout> : null}
            {words !== undefined && size !== undefined ? <p className="hf-faint hf-modal-p">{fill(t('capDownload'), { size })}</p> : null}
            {error !== undefined ? <Callout tone="bad" title={fill(t('capAddFailed'), { name: provider.name })}><span className="hf-mono">{error}</span></Callout> : null}
          </>
        )}
    </Modal>
  )
}

function RemoveDialog({ t, capability, provider, id, store, onClose }: { t: TFn; capability: string; provider: CapabilityProvider; id: string; store: Store; onClose: () => void }): JSX.Element {
  const open = useOpen()
  const change = useChange(id, store.providerChanging)
  const [error, setError] = useState<string | undefined>(undefined)
  const remove = (): void => {
    setError(undefined)
    void runChange({ id, doing: 'removing', name: provider.name, open, onClose, setError, reload: store.reload }, async () => {
      const result = await call<{ application?: string }>('removeCapability', { provider: id })
      return { text: fill(t(result.application === 'restart-required' ? 'capRemovedRestart' : 'capRemoved'), { name: provider.name }) }
    })
  }
  return (
    <Modal title={fill(t('capRemoveTitle'), { name: provider.name })} closeLabel={t('close')} onClose={onClose} footer={
      change !== undefined
        ? <Button onClick={onClose}>{t('close')}</Button>
        : (
          <>
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button variant="danger" onClick={remove}>{t('remove')}</Button>
          </>
        )
    }>
      <p className="hf-modal-p">{fill(t('capRemoveText'), { capability: capabilityName(capability, t).toLowerCase() })}</p>
      {change !== undefined ? <Working t={t} text={fill(t('capRemoving'), { name: provider.name })} since={change.since} /> : null}
      {error !== undefined ? <Callout tone="bad"><span className="hf-mono">{error}</span></Callout> : null}
    </Modal>
  )
}

/** Where DSH's Plugins page installs an npm provider: the package at the running DSH's version. */
export function npmWhere(spec: string, dshVersion: string | undefined, t: TFn): string {
  return dshVersion !== undefined ? fill(t('capNpmWhere'), { spec: `${spec}@${dshVersion}` }) : fill(t('capNpmWhereNoVersion'), { spec })
}

/** A provider Harness Forge installs, as a row or line shows it: where it stands, and what is being done to it now. */
function useForgeProvider(action: CapabilityAction | undefined, provider: CapabilityProvider | undefined, store: Store): { readonly status: ProviderStatus | undefined; readonly doing: Doing | undefined } {
  const id = actedProvider(action) ?? (provider?.install?.kind === 'forge' ? provider.install.provider : undefined)
  const change = useChange(id, store.providerChanging)
  const status = useProviderStatus(id, [store.capabilities, change?.doing], () => { void store.reload() })
  return { status, doing: change?.doing ?? status?.busy }
}

/**
 * The button for a capability's one action, and the dialog it opens. `fill` starts AI on the capability (the page
 * gives the part to start from); `details` opens the row, where DSH's own switch is named. For a provider Harness
 * Forge installs, `status` and `doing` say where it stands: no button while it is being installed or removed, while
 * DSH must restart, or while another provider holds the capability.
 */
export function ActionButton({ t, capability, action, provider, store, go, fill: startFill, details, filling = false, status, doing }: {
  t: TFn
  capability: string
  action: CapabilityAction | undefined
  provider?: CapabilityProvider | undefined
  store: Store
  go: Go
  fill?: (() => void) | undefined
  details?: (() => void) | undefined
  filling?: boolean
  status?: ProviderStatus | undefined
  doing?: Doing | undefined
}): JSX.Element | null {
  const [dialog, setDialog] = useState<'add' | 'remove' | undefined>(undefined)
  if (action === undefined) return null
  const name = provider?.name ?? capabilityName(capability, t)
  const dialogs = (
    <>
      {dialog === 'add' && provider !== undefined ? <AddDialog t={t} capability={capability} provider={provider} id={actedProvider(action) ?? ''} store={store} onClose={() => { setDialog(undefined) }} /> : null}
      {dialog === 'remove' && provider !== undefined ? <RemoveDialog t={t} capability={capability} provider={provider} id={actedProvider(action) ?? ''} store={store} onClose={() => { setDialog(undefined) }} /> : null}
    </>
  )
  // While it is being changed the dialog that shows how far it is opens again from the row.
  if (doing !== undefined && (action.kind === 'add' || action.kind === 'remove')) return <><Button onClick={() => { setDialog(action.kind) }}>{t('capShowProgress')}</Button>{dialogs}</>
  switch (action.kind) {
    case 'add': {
      const words = installWords(status)
      return words !== undefined ? <><Button variant="primary" icon="plus" onClick={() => { setDialog('add') }}>{fill(t(words.row), { name })}</Button>{dialogs}</> : null
    }
    // Nothing to remove when it runs from another installation of the same packages (DSH's Plugins page), or is already
    // switched off until DSH restarts.
    case 'remove': return status?.state === 'absent' || waitsForRestart(status) ? null : <><Button onClick={() => { setDialog('remove') }}>{t('remove')}</Button>{dialogs}</>
    case 'get': return <Button variant="primary" icon="download" onClick={() => { go({ kind: 'get', input: action.input }) }}>{fill(t('capGet'), { name })}</Button>
    case 'setting': return details !== undefined ? <Button onClick={details}>{t('capTurnOn')}</Button> : <span className="hf-faint">{fill(t('capTurnOnWhere'), { where: action.where })}</span>
    case 'npm': return details !== undefined ? <Button onClick={details}>{t('capHowToGet')}</Button> : <span className="hf-faint">{npmWhere(action.spec, store.dshVersion, t)}</span>
    case 'fill': return startFill !== undefined ? <Button variant="primary" icon="spark" working={filling} onClick={startFill}>{t(filling ? 'fillStarting' : 'fillWithAi')}</Button> : null
    case 'settings': return <Button onClick={() => { go({ kind: 'settings' }) }}>{t('capTurnOnSettings')}</Button>
    case 'open': {
      const item = store.items.find(value => value.name === action.name && value.installed)
      return item !== undefined ? <Button onClick={() => { go({ kind: 'item', id: item.id }) }}>{fill(t('capOpenPlugin'), { name: action.name })}</Button> : null
    }
  }
}

/** "Needed by a, b, c and 2 more", each a link to the plugin's page. */
function NeededBy({ t, capability, items, go }: { t: TFn; capability: Capability; items: readonly Item[]; go: Go }): JSX.Element {
  const nameOf = (plugin: Capability['plugins'][number]): string => {
    const item = items.find(value => value.id === plugin.id)
    return item?.own === true ? fill(t('capYourSettings'), { harness: harnessName(item.source) }) : plugin.name
  }
  const shown = capability.plugins.slice(0, 3)
  const more = capability.plugins.length - shown.length
  return (
    <div className="hf-line-text">
      {t('capNeededBy')}
      {shown.map((plugin, index) => (
        <span key={plugin.id}>
          {index > 0 ? t('listSeparator') : null}
          <button type="button" className="hf-link-button hf-link-inline" onClick={() => { go({ kind: 'item', id: plugin.id }) }}>{nameOf(plugin)}</button>
        </span>
      ))}
      {more > 0 ? ` ${fill(t('capAndMore'), { n: more })}` : null}
    </div>
  )
}

/** One capability: what it is for, who needs it, its status and its action; opened, what exactly happens. */
function CapabilityRow({ t, capability, items, store, go, openSession, porting, ports, start, starting }: {
  t: TFn
  capability: Capability
  items: readonly Item[]
  store: Store
  go: Go
  openSession: (id: string) => void
  porting: Porting
  ports: ReadonlyMap<string, Port>
  start: (pluginId: string, componentId: string) => void
  starting: string | undefined
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const action = capabilityAction(capability)
  const provider = capability.provider
  const { status: providerStatus, doing } = useForgeProvider(action, provider, store)
  const status = providerBadge(providerStatus, doing, t) ?? capabilityStatus(capability, t)
  // AI is started on the first part that can be ported; it writes one adapter for every plugin that needs the capability.
  const parts = capability.plugins.flatMap(plugin => plugin.parts.map(id => ({ item: items.find(value => value.id === plugin.id), id })))
    .flatMap(({ item, id }) => { const part = item?.parts.find(value => value.id === id); return item !== undefined && part !== undefined ? [{ item, part }] : [] })
  const portable = parts.find(({ part }) => part.portGap !== undefined)
  const session = parts.map(({ item, part }) => ports.get(keyOf(item.id, part.id))?.sessionId).find(id => id !== undefined)
  const canFill = action?.kind === 'fill' && portable !== undefined && porting === 'available'
  const agreesKey = AGREES[capability.id]
  const agrees = inLanguage(providerStatus?.agrees, t) ?? (agreesKey !== undefined ? t(agreesKey) : undefined)
  const purpose = PURPOSE[capability.id]
  const detailsId = `hf-cap-${capability.id}`
  return (
    <div className="hf-cap" data-capability={capability.id} data-state={capability.state}>
      <div className="hf-part-line">
        <Icon name={ICON[capability.id] ?? 'puzzle'} />
        <div className="hf-line-main">
          <div className="hf-line-title">
            <span>{capabilityName(capability.id, t)}</span>
            <Badge tone={status.tone}>{status.text}</Badge>
            {session !== undefined ? <Badge tone="info">{t('portInProgress')}</Badge> : null}
          </div>
          {purpose !== undefined ? <div className="hf-line-text">{t(purpose)}</div> : null}
          <NeededBy t={t} capability={capability} items={items} go={go} />
        </div>
        {/* Before the actions, so it stays beside the name when a narrow page puts the actions under the text. */}
        <IconButton icon={open ? 'up' : 'down'} label={fill(t(open ? 'capHideDetails' : 'capShowDetails'), { name: capabilityName(capability.id, t) })} aria-expanded={open} aria-controls={detailsId} onClick={() => { setOpen(value => !value) }} />
        <div className="hf-actions">
          {session !== undefined
            ? <Button onClick={() => { openSession(session) }}>{t('openConversation')}</Button>
            : action?.kind === 'fill'
              ? (canFill ? <ActionButton t={t} capability={capability.id} action={action} store={store} go={go} fill={() => { start(portable.item.id, portable.part.id) }} filling={starting === keyOf(portable.item.id, portable.part.id)} /> : null)
              : <ActionButton t={t} capability={capability.id} action={action} provider={provider} store={store} go={go} details={() => { setOpen(true) }} status={providerStatus} doing={doing} />}
        </div>
      </div>
      {open ? (
        <dl id={detailsId} className="hf-cap-details hf-pairs">
          {provider !== undefined ? <div className="hf-pair"><dt>{t('capWho')}</dt><dd>{inLanguage(providerStatus?.can, t) ?? providerSource(provider, t)}</dd></div> : null}
          {action?.kind === 'setting' ? <div className="hf-pair"><dt>{t('capHow')}</dt><dd>{fill(t('capTurnOnWhere'), { where: action.where })}</dd></div> : null}
          {action?.kind === 'npm' ? <div className="hf-pair"><dt>{t('capHow')}</dt><dd>{npmWhere(action.spec, store.dshVersion, t)}</dd></div> : null}
          {action?.kind === 'fill' ? <div className="hf-pair"><dt>{t('capHow')}</dt><dd>{t(porting === 'available' || porting === 'unknown' ? 'capFillHow' : 'capFillUnavailable')}</dd></div> : null}
          {agrees !== undefined && capability.state !== 'missing' ? <div className="hf-pair"><dt>{t('capAgreesTitle')}</dt><dd>{agrees}</dd></div> : null}
          {missingText(providerStatus, t) !== undefined ? <div className="hf-pair"><dt>{t('capMissingHere')}</dt><dd>{missingText(providerStatus, t)}</dd></div> : null}
          <div className="hf-pair">
            <dt>{t('capParts')}</dt>
            <dd>{parts.map(({ item, part }) => <div key={`${item.id}/${part.id}`}>{itemName(item, t)} · {kindLabel(part.kind, t)} {part.name}</div>)}</dd>
          </div>
        </dl>
      ) : null}
    </div>
  )
}

/** One online service a hosted connector reaches: its official MCP server, to add in DSH instead. */
export function ServiceLine({ t, replacement }: { t: TFn; replacement: Replacement }): JSX.Element {
  const say = useToast()
  const state = replacement.provider?.status === 'active' ? t('serviceAdded') : replacement.provider?.status === 'off' ? t('serviceAddedOff') : undefined
  return (
    <div className="hf-line" data-service={replacement.service}>
      <Icon name="mcp" />
      <div className="hf-line-main">
        <div className="hf-line-title">
          <span>{replacement.label}</span>
          {state !== undefined ? <Badge tone={replacement.provider?.status === 'active' ? 'ok' : 'neutral'}>{state}</Badge> : null}
          <a href={replacement.docs} target="_blank" rel="noreferrer" className="hf-faint">{t('serviceOfficial')}</a>
        </div>
        <div className="hf-url"><span className="hf-mono">{replacement.url}</span><IconButton icon="copy" label={fill(t('serviceCopy'), { name: replacement.label })} onClick={() => { void navigator.clipboard.writeText(replacement.url).then(() => { say(t('copied')) }, () => { say(t('copyFailed'), 'bad') }) }} /></div>
      </div>
    </div>
  )
}

/** Every service the items' hosted connectors reach, once each, in the order first found. */
export function servicesOf(items: readonly Item[]): Replacement[] {
  const found = new Map<string, Replacement>()
  for (const item of items) for (const part of item.parts) for (const replacement of part.replacements ?? []) {
    const known = found.get(replacement.service)
    // A service already added somewhere counts as added.
    if (known === undefined || (known.provider?.status !== 'active' && replacement.provider?.status === 'active')) found.set(replacement.service, replacement)
  }
  return [...found.values()]
}

export function CapabilitiesView({ t, store, go, openSession, language }: { t: TFn; store: Store; go: Go; openSession: (id: string) => void; language?: string | undefined }): JSX.Element {
  const say = useToast()
  const rows = capabilityRows(store.capabilities)
  const services = servicesOf(store.items)
  const own = store.items.some(item => item.parts.some(part => needsOwnAdapter(part) || part.adapter !== undefined))
  const probePart = store.items.flatMap(item => item.parts.filter(part => part.portGap !== undefined).map(part => ({ pluginId: item.id, componentId: part.id })))[0]
  const porting = usePorting(probePart)
  const { ports, started } = usePorts(() => { void store.reload() })
  const [starting, setStarting] = useState<string | undefined>(undefined)
  const start = async (pluginId: string, componentId: string): Promise<void> => {
    setStarting(keyOf(pluginId, componentId))
    try {
      const result = await call<{ sessionId: string }>('portGap', { pluginId, componentId, ...(language !== undefined ? { language } : {}) })
      started(pluginId, componentId, result.sessionId)
      openSession(result.sessionId)
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setStarting(undefined)
    }
  }
  return (
    <>
      <h2 className="hf-view-title" tabIndex={-1}>{t('navCapabilities')}</h2>
      <p className="hf-view-lead">{t('capLead')}</p>
      {typeof porting === 'object' ? <Callout title={t('fillUnavailable')}><span className="hf-mono">{porting.unavailable}</span></Callout> : null}
      {store.harnesses === undefined ? <Skeleton rows={6} /> : rows.length === 0 && services.length === 0 && !own ? <Empty icon="check" title={t('capEmptyTitle')}>{t('capEmpty')}</Empty> : null}
      {rows.length > 0 ? <div className="hf-panel hf-caps">{rows.map(capability => <CapabilityRow key={capability.id} t={t} capability={capability} items={store.items} store={store} go={go} openSession={openSession} porting={porting} ports={ports} start={(pluginId, componentId) => { void start(pluginId, componentId) }} starting={starting} />)}</div> : null}
      {services.length > 0 ? (
        <section>
          <div className="hf-section-line"><span>{t('servicesTitle')}</span><span className="hf-count">{services.length}</span></div>
          <p className="hf-faint hf-section-lead">{t('servicesLead')}</p>
          <div className="hf-panel">{services.map(replacement => <ServiceLine key={replacement.service} t={t} replacement={replacement} />)}</div>
        </section>
      ) : null}
      <AdapterParts t={t} items={store.items} openSession={openSession} language={language} go={go} porting={porting} ports={ports} onStarted={started} />
    </>
  )
}

/** The one line the overview gives capabilities: the one most plugins need that can be added, with a way to the page. */
export function capabilityToAdd(capabilities: readonly Capability[]): Capability | undefined {
  return addableCapabilities(capabilities).filter(capability => capability.state === 'offered').sort((a, b) => b.plugins.length - a.plugins.length)[0]
}

/** A part's capability on its plugin's page: who provides it, or that no one does here, and the same action as on the page. */
export function CapabilityLine({ t, part, installed, store, go, fill: startFill }: { t: TFn; part: Part; installed: boolean; store: Store; go: Go; fill?: (() => void) | undefined }): JSX.Element | null {
  const row = partCapability(part)
  const action = capabilityAction(row)
  const provider = part.provider
  const { status, doing } = useForgeProvider(action?.kind === 'add' ? action : undefined, provider, store)
  if (part.capability === undefined || part.capability === 'tool-names') return null
  const name = capabilityName(part.capability, t)
  const words = { capability: name, name: provider?.name ?? '' }
  const text = provider === undefined ? fill(t('capabilityMissing'), words)
    // A migrated plugin's status line waits for the plugin's own setup, which writes it into the Claude Code settings.
    : comesWithForge({ provider }) && installed && part.capability === 'status-line' ? t('statusLineWaits')
      : comesWithForge({ provider }) && !installed ? fill(t('capabilityWithForge'), words)
        : fill(t(provider.status === 'active' ? 'capabilityProvidedBy' : provider.status === 'off' ? 'capabilityProviderOff' : 'capabilityOffered'), words)
  const badge = providerBadge(status, doing, t)
  return (
    <div className="hf-cap-line">
      <span className="hf-reason">{text}</span>
      {badge !== undefined ? <Badge tone={badge.tone}>{badge.text}</Badge> : null}
      {action !== undefined && action.kind !== 'remove' ? <span className="hf-actions"><ActionButton t={t} capability={part.capability} action={action} provider={provider} store={store} go={go} fill={startFill} details={() => { go({ kind: 'capabilities' }) }} status={status} doing={doing} /></span> : null}
    </div>
  )
}
