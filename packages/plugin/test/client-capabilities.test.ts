/**
 * The page's capabilities, copies and merges (0.7): each capability state has its one action, a part that only works
 * inside its app says so with the way out, the copies of a plugin found in several harnesses can be chosen, and the
 * merge dialog says what goes.
 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeContext } from '../src/client/paths.js'
import { ActionButton, addableCapabilities, announce, attachSayer, changeOutcome, changing, reportChange, runChange, CapabilitiesView, capabilityAction, capabilityRows, capabilityToAdd, installWords, missingText, npmWhere, providerBadge, ProviderState, providerSource, servicesOf, ServiceLine, Working, type ProviderStatus } from '../src/client/capabilities.js'
import { HomeView, MergeDialog } from '../src/client/home.js'
import { chosenByPerson, DataLeftNote, originLine, PluginView, RenamedServers } from '../src/client/plugin.js'
import { folderRows, InstructionRows } from '../src/client/settings.js'
import { CSS } from '../src/client/styles.js'
import { setMountedRemote } from '../src/client/typert.js'
import { itemWithCopy, type Store } from '../src/client/store.js'
import { Reasons, type Capability, type CapabilityProvider, type Item, type Key, type MergeOffer, type Origin, type Part, type TFn } from '../src/client/shared.js'
import english from '../src/client/locale/en.json' with { type: 'json' }
import chinese from '../src/client/locale/zh.json' with { type: 'json' }

const HOME = '/home/user'
const tIn = (strings: Record<string, string>): TFn => (key: Key) => strings[key] ?? key
const t = tIn(english)

function part(overrides: Partial<Part> & Pick<Part, 'kind' | 'name'>): Part {
  return { id: `demo:${overrides.kind}:${overrides.name}`, state: 'works', checked: false, reasons: [], ...overrides }
}

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'codex:demo', name: 'demo', source: 'codex', root: `${HOME}/.codex/plugins/cache/demo/demo/1.0.0`, own: false, installed: true, parts: [], ...overrides }
}

function storeOf(items: Item[], extra: Partial<Store> = {}): Store {
  const none = async (): Promise<void> => undefined
  return {
    harnesses: [{ source: 'codex', label: 'Codex', items, toMigrate: 0 }], items, workspaces: [], signIns: [], home: HOME, applying: undefined, error: undefined, loading: false, off: false, migrating: undefined, busy: undefined, updates: new Map(), checking: false,
    capabilities: [], merges: [], dataLeft: [], closeDataLeft: () => undefined,
    reload: none, checkUpdates: none, updated: () => undefined, migrate: none, stopMigrating: () => undefined, toggle: none, retry: none, remove: async () => true, keep: none, decideTrust: none, signIn: none, configured: none,
    chooseOrigin: async () => undefined, merge: async () => true, postponeMerge: () => undefined,
    ...extra,
  }
}

function render(node: ReactNode): string {
  return renderToStaticMarkup(createElement(HomeContext.Provider, { value: HOME }, node)).replaceAll('&#x27;', "'").replaceAll('&quot;', '"')
}

const pluginPage = (value: Item, store: Store = storeOf([value])): string => render(createElement(PluginView, { t, store, item: value, go: () => undefined }))

const provider = (overrides: Partial<CapabilityProvider> & Pick<CapabilityProvider, 'name' | 'status'>): CapabilityProvider => ({ capability: 'browser-control', by: 'dsh', ...overrides })

const CHROME = provider({ name: 'Chrome DevTools', status: 'available', offer: 'harness-forge:chrome-devtools', install: { kind: 'forge', provider: 'chrome-devtools' } })
const GET = provider({ name: 'chrome-devtools-mcp', by: 'plugin', status: 'available', offer: 'chrome-devtools-mcp', install: { kind: 'get-plugins', input: 'ChromeDevTools/chrome-devtools-mcp' } })
const SETTING = provider({ capability: 'computer-use', name: 'DSH Computer Use', status: 'off', offer: 'dsh-computer-use', install: { kind: 'setting', where: 'Plugins → Built-in plugin settings → Computer use' } })
const INSTALLED = provider({ name: 'Chrome DevTools', status: 'active', offer: 'harness-forge:chrome-devtools' })

const capability = (overrides: Partial<Capability> & Pick<Capability, 'id' | 'state'>): Capability => ({ plugins: [{ id: 'codex:demo', name: 'demo', installed: true, parts: [] }], portable: false, ...overrides })

afterEach(() => { setMountedRemote(undefined); vi.unstubAllGlobals() })

const NPM = provider({ name: 'Playwright', status: 'available', offer: 'dsh-experimental-browser-use-playwright-mcp', install: { kind: 'npm', spec: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp' } })

/** A provider's status as the Host's `providerStatus` answers it. */
const status = (state: ProviderStatus['state'], extra: Partial<ProviderStatus> = {}): ProviderStatus => ({ state, running: state === 'installed', canInstall: true, dshVersion: '0.4.0-rc.1', bundle: 'harness-forge-browser-control', ...extra })

describe('a provider Harness Forge installs, where it stands', () => {
  const add = (value: ProviderStatus | undefined, doing?: 'installing'): string => render(createElement(ActionButton, { t, capability: 'browser-control', action: { kind: 'add', provider: 'chrome-devtools' }, provider: CHROME, store: storeOf([item()]), go: () => undefined, status: value, doing }))

  it('adds it, updates one written for another DSH, installs a switched-off or broken one again; no button while DSH must restart or another holds it', () => {
    expect(add(undefined)).toContain('Add Chrome DevTools')
    expect(add(status('absent'))).toContain('Add Chrome DevTools')
    expect(add(status('outdated', { installedFor: '0.3.0' }))).toContain('Update Chrome DevTools')
    expect(add(status('off'))).toContain('Install Chrome DevTools again')
    expect(add(status('broken', { problem: 'Cannot find module' }))).toContain('Install Chrome DevTools again')
    expect(add(status('installed', { running: false }))).toBe('')
    expect(add(status('taken', { takenBy: 'playwright-mcp' }))).toBe('')
    expect(add(status('unsupported'))).toBe('')
    expect(installWords(status('outdated'))).toEqual({ row: 'capUpdate', button: 'capUpdateButton' })
    // While it is being installed, the row reopens the dialog that shows how far it is.
    expect(add(status('absent'), 'installing')).toContain('>Show progress<')
  })

  it('names the provider by its product: the row names the capability', () => {
    const row = render(createElement(ActionButton, { t: tIn(chinese), capability: 'browser-control', action: { kind: 'add', provider: 'chrome-devtools' }, provider: CHROME, store: storeOf([item()]), go: () => undefined, status: status('absent') }))
    expect(row).toContain('添加 Chrome DevTools')
  })

  it('says on the row that it is being installed, waits for a restart, needs an update or does not load', () => {
    expect(providerBadge(status('absent'), 'installing', t)).toEqual({ text: 'Being installed…', tone: 'info' })
    expect(providerBadge(status('installed', { running: false }), undefined, t)?.text).toBe('Restart DSH to use it')
    expect(providerBadge(status('off', { running: true }), undefined, t)?.text).toBe('Restart DSH to finish removing it')
    expect(providerBadge(status('outdated'), undefined, t)?.text).toBe('Needs an update')
    expect(providerBadge(status('broken'), undefined, t)?.tone).toBe('bad')
    expect(providerBadge(status('installed'), undefined, t)).toBeUndefined()
    expect(providerBadge(status('installed', { running: false }), undefined, tIn(chinese))?.text).toBe('重启 DSH 后可用')
  })

  it('says in the dialog what each state means and what to do', () => {
    const said = (value: ProviderStatus, words: TFn = t): string => render(createElement(ProviderState, { t: words, status: value, name: 'Chrome DevTools', capability: 'browser-control' }))
    expect(said(status('outdated', { installedFor: '0.3.0' }))).toContain('Installed for DSH 0.3.0; this is DSH 0.4.0-rc.1, which does not load it.')
    expect(said(status('outdated'))).toContain(english.capOutdatedOld)
    expect(said(status('taken', { takenBy: 'playwright-mcp' }))).toContain('playwright-mcp already provides browser control in this profile.')
    expect(said(status('off'))).toContain('Switch harness-forge-browser-control on under Plugins, or install it again here.')
    expect(said(status('broken', { problem: 'Cannot find module server.mjs' }))).toContain('Cannot find module server.mjs')
    expect(said(status('installed', { running: false }))).toContain(english.capRestartNote)
    expect(said(status('unsupported'), tIn(chinese))).toContain('它不能在这个系统上运行。')
    expect(said(status('absent'))).toBe('')
  })

  it('shows an installation as it goes, without a made-up percentage, and that the window may be closed', () => {
    const markup = render(createElement(Working, { t, text: 'Downloading and installing Chrome DevTools…', since: Date.now() - 65_000 }))
    expect(markup).toContain('data-indeterminate')
    expect(markup).not.toContain('%')
    expect(markup).toMatch(/1:0[5-6] so far/u)
    expect(markup).toContain(english.capWorkingHint)
    expect(CSS).toContain('.hf-progress[data-indeterminate] > span')
  })

  it('says how a change ended when DSH reloaded the page meanwhile, once the Host has finished it', async () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } })
    let answer: ProviderStatus = status('absent', { busy: 'installing' })
    setMountedRemote({ providerStatus: () => answer })
    const said: string[] = []
    const say = (text: string): void => { said.push(text) }
    changing('chrome-devtools', 'installing', 'Chrome DevTools')
    // The page that started it is gone: a new one has no change of its own running.
    vi.resetModules()
    const fresh = await import('../src/client/capabilities.js')
    ;(await import('../src/client/typert.js')).setMountedRemote({ providerStatus: () => answer })
    await fresh.reportChange(say, t)
    expect(said).toEqual([])
    // The overview still names it as being installed: not said yet, whatever the status reads.
    answer = status('installed', { running: false })
    await fresh.reportChange(say, t, 'chrome-devtools')
    expect(said).toEqual([])
    await fresh.reportChange(say, t)
    expect(said).toEqual(['Added Chrome DevTools. Restart DSH to use it.'])
    // Said once.
    await fresh.reportChange(say, t)
    expect(said).toHaveLength(1)
    // The page that started it says it itself.
    changing('chrome-devtools', 'installing', 'Chrome DevTools')
    await reportChange(say, t)
    expect(said).toHaveLength(1)
  })

  it('keeps the end of a change that comes while DSH has the page closed, and says it once the page is back', () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } })
    const said: string[] = []
    announce({ text: 'Added Chrome DevTools.' })
    expect(said).toEqual([])
    const detach = attachSayer((text) => { said.push(text) })
    expect(said).toEqual(['Added Chrome DevTools.'])
    vi.useFakeTimers()
    announce({ text: 'Removed Chrome DevTools.' })
    expect(said).toEqual(['Added Chrome DevTools.', 'Removed Chrome DevTools.'])
    // Once it has stayed on the screen, it is not said again.
    vi.advanceTimersByTime(2000)
    vi.useRealTimers()
    detach()
    attachSayer((text) => { said.push(text) })()
    expect(said).toHaveLength(2)
    // Taken out of the document but not unmounted: kept until a page is shown again.
    let shown = true
    attachSayer((text) => { said.push(text) }, () => shown)
    shown = false
    announce({ text: 'Added Chrome DevTools.' })
    expect(said).toHaveLength(2)
    attachSayer((text) => { said.push(text) })
    expect(said).toHaveLength(3)
    // Said just before DSH took the page out: said again on the page shown next.
    vi.useFakeTimers()
    shown = true
    attachSayer((text) => { said.push(text) }, () => shown)
    announce({ text: 'Removed Chrome DevTools.' })
    shown = false
    vi.advanceTimersByTime(2000)
    vi.useRealTimers()
    attachSayer((text) => { said.push(text) })
    expect(said.slice(3)).toEqual(['Removed Chrome DevTools.', 'Removed Chrome DevTools.'])
  })

  it('says the end in the dialog or as a toast while the page is shown, and asks the Host once it is back when DSH had it out', async () => {
    const stored = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } })
    const said: string[] = []
    const errors: string[] = []
    let closed = 0
    let shown = true
    const detach = attachSayer((text) => { said.push(text) }, () => shown)
    const change = { id: 'chrome-devtools', doing: 'installing' as const, name: 'Chrome DevTools', open: { current: true }, onClose: () => { closed++ }, setError: (error: string) => { errors.push(error) }, reload: async () => undefined }
    await runChange(change, async () => ({ text: 'Added Chrome DevTools.' }))
    expect([said, closed]).toEqual([['Added Chrome DevTools.'], 1])
    await runChange(change, async () => { throw new Error('npm said no') })
    expect(errors).toEqual(['npm said no'])
    // DSH took the page out while it ran: its answer, or the call it dropped, is not said until the Host is asked.
    await runChange(change, async () => { shown = false; return { text: 'Added Chrome DevTools.' } })
    await runChange(change, async () => { shown = false; throw new Error('connection closed') })
    expect([said.length, errors.length]).toEqual([1, 1])
    shown = true
    setMountedRemote({ providerStatus: () => status('installed') })
    await reportChange((text) => { said.push(text) }, t)
    expect(said).toEqual(['Added Chrome DevTools.', 'Added Chrome DevTools.'])
    detach()
  })

  it('words the end of a change from where the provider stands', () => {
    expect(changeOutcome({ doing: 'installing', name: 'Chrome DevTools' }, status('installed'), t)).toEqual({ text: 'Added Chrome DevTools.' })
    expect(changeOutcome({ doing: 'installing', name: 'Chrome DevTools' }, status('absent'), t)).toEqual({ text: english.capAddFailedLater.replace('{name}', 'Chrome DevTools'), tone: 'bad' })
    expect(changeOutcome({ doing: 'removing', name: 'Chrome DevTools' }, status('absent'), t).text).toBe('Removed Chrome DevTools.')
    expect(changeOutcome({ doing: 'removing', name: 'Chrome DevTools' }, status('off', { running: true }), t).text).toBe('Removed Chrome DevTools. Restart DSH to finish.')
    expect(changeOutcome({ doing: 'removing', name: 'Chrome DevTools' }, status('installed'), t).tone).toBe('bad')
  })

  it('says what the computer lacks in the page\'s language when Harness Forge says it, else as the Host did', () => {
    const missing = status('absent', { missing: 'No Chrome', missingWords: { en: 'No Chrome', zh: '没有 Chrome' } })
    expect(missingText(missing, tIn(chinese))).toBe('没有 Chrome')
    expect(missingText(status('installed', { missing: 'X11 is not reachable' }), tIn(chinese))).toBe('X11 is not reachable')
  })
})

describe('a capability\'s one action', () => {
  it('adds a provider Harness Forge installs; one from npm is only said how to get, in DSH\'s Plugins', () => {
    expect(capabilityAction({ state: 'offered', provider: CHROME, portable: false })).toEqual({ kind: 'add', provider: 'chrome-devtools' })
    expect(capabilityAction({ state: 'offered', provider: NPM, portable: false })).toEqual({ kind: 'npm', spec: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp' })
    const button = (dshVersion: string | undefined): string => render(createElement(ActionButton, { t, capability: 'browser-control', action: { kind: 'npm', spec: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp' }, provider: NPM, store: storeOf([item()], { dshVersion }), go: () => undefined }))
    expect(button('0.4.0-rc.1')).toContain('In DSH, open Plugins › Add plugin and enter @deepseek-ai/dsh-experimental-browser-use-playwright-mcp@0.4.0-rc.1.')
    expect(button('0.4.0-rc.1')).not.toContain('<button')
    expect(npmWhere('@x/y', undefined, tIn(chinese))).toBe('在 DSH 里打开“插件 › 添加插件”，输入 @x/y，版本号与你的 DSH 相同。')
  })

  it('gets a plugin from Get plugins, turns on DSH\'s own, or opens the migrated plugin whose server provides it', () => {
    expect(capabilityAction({ state: 'offered', provider: GET, portable: false })).toEqual({ kind: 'get', input: 'ChromeDevTools/chrome-devtools-mcp' })
    expect(capabilityAction({ state: 'offered', provider: SETTING, portable: false })).toEqual({ kind: 'setting', where: 'Plugins → Built-in plugin settings → Computer use' })
    expect(capabilityAction({ state: 'offered', provider: provider({ name: 'devtools', by: 'plugin', status: 'off' }), portable: false })).toEqual({ kind: 'open', name: 'devtools' })
  })

  it('has AI write one only when nothing provides it and it may, and removes only what Harness Forge installed', () => {
    expect(capabilityAction({ state: 'missing', portable: true })).toEqual({ kind: 'fill' })
    expect(capabilityAction({ state: 'missing', portable: false })).toBeUndefined()
    expect(capabilityAction({ state: 'provided', provider: INSTALLED, portable: false })).toEqual({ kind: 'remove', provider: 'chrome-devtools' })
    expect(capabilityAction({ state: 'provided', provider: provider({ name: 'DSH Computer Use', status: 'active', offer: 'dsh-computer-use' }), portable: false })).toBeUndefined()
  })
})

describe('what Harness Forge provides itself', () => {
  const forge = (status: CapabilityProvider['status'], extra: Partial<CapabilityProvider> = {}): CapabilityProvider => provider({ capability: 'status-line', by: 'forge', name: 'Harness Forge', status, ...extra })

  it('comes with Harness Forge, with nothing to add, until a plugin that needs it is migrated', () => {
    const waiting = capability({ id: 'status-line', state: 'offered', provider: forge('available') })
    expect(addableCapabilities([waiting])).toEqual([])
    expect(capabilityAction(waiting)).toBeUndefined()
    expect(render(createElement(CapabilitiesView, { t, store: storeOf([item()], { capabilities: [waiting] }), go: () => undefined, openSession: () => undefined }))).toContain('Comes with Harness Forge')
    expect(pluginPage(item({ installed: false, parts: [part({ kind: 'ui', name: 'statusline', capability: 'status-line', provider: forge('available') })] }))).toContain('Status line: Harness Forge provides it once this plugin is migrated')
  })

  it('says a migrated plugin\'s status line waits for the plugin\'s own setup', () => {
    const line = part({ kind: 'ui', name: 'statusline', capability: 'status-line', provider: forge('available') })
    const page = pluginPage(item({ source: 'claude-code', parts: [line] }))
    expect(page).toContain(english.statusLineWaits)
    expect(page).not.toContain('once this plugin is migrated')
    expect(pluginPage(item({ source: 'claude-code', parts: [{ ...line, provider: forge('active') }] }))).not.toContain(english.statusLineWaits)
  })

  it('is turned on in Settings when switched off there', () => {
    expect(capabilityAction({ state: 'offered', provider: forge('off'), portable: false })).toEqual({ kind: 'settings' })
  })

  it('says Harness Forge steps back for an adapter only when the Host says it does', () => {
    expect(providerSource(forge('active', { by: 'adapter', name: 'dsh-adapter-hud', yields: true }), t)).toBe('dsh-adapter-hud, an adapter installed in DSH. Harness Forge steps back while it runs, and provides the status line itself again once you remove it.')
    // An adapter's language servers run beside Harness Forge's own: no stepping back.
    expect(providerSource(provider({ capability: 'code-intelligence', by: 'adapter', name: 'dsh-adapter-lsp', status: 'active' }), t)).toBe('dsh-adapter-lsp, an adapter installed in DSH.')
    expect(providerSource(provider({ capability: 'code-intelligence', by: 'adapter', name: 'dsh-adapter-lsp', status: 'off' }), t)).toBe('dsh-adapter-lsp, an adapter installed in DSH that DSH does not run.')
  })
})

describe('the Capabilities page', () => {
  const caps: Capability[] = [
    capability({ id: 'tool-names', state: 'provided', provider: provider({ capability: 'tool-names', by: 'forge', name: 'Harness Forge', status: 'active' }) }),
    capability({ id: 'status-line', state: 'missing', portable: true }),
    capability({ id: 'computer-use', state: 'offered', provider: SETTING }),
    capability({ id: 'browser-control', state: 'offered', provider: CHROME, plugins: ['a', 'b', 'c', 'd', 'e'].map(name => ({ id: `codex:${name}`, name, installed: true, parts: [] })) }),
    capability({ id: 'code-intelligence', state: 'provided', provider: provider({ capability: 'code-intelligence', by: 'forge', name: 'Harness Forge', status: 'active' }) }),
  ]

  it('lists what can be added first, then what nothing provides, then what is provided; tool names last, only once provided', () => {
    expect(capabilityRows(caps).map(value => value.id)).toEqual(['browser-control', 'computer-use', 'status-line', 'code-intelligence', 'tool-names'])
    expect(capabilityRows([capability({ id: 'tool-names', state: 'offered' })])).toEqual([])
    // What comes with Harness Forge is there already, even before a plugin uses it.
    const waiting = capability({ id: 'status-line', state: 'offered', provider: provider({ capability: 'status-line', by: 'forge', name: 'Harness Forge', status: 'available' }) })
    expect(capabilityRows([waiting, ...caps.filter(value => value.id !== 'status-line'), capability({ id: 'hosted-connector', state: 'missing' })]).map(value => value.id))
      .toEqual(['browser-control', 'computer-use', 'hosted-connector', 'status-line', 'code-intelligence', 'tool-names'])
    // The list counts what can still be added: a provider is offered, or AI can write one.
    expect(addableCapabilities(caps).map(value => value.id)).toEqual(['browser-control', 'computer-use', 'status-line'])
    expect(capabilityToAdd(caps)?.id).toBe('browser-control')
  })

  it('gives each row its status, what it is for, who needs it and its one action', () => {
    const markup = render(createElement(CapabilitiesView, { t, store: storeOf([item()], { capabilities: caps }), go: () => undefined, openSession: () => undefined }))
    expect(markup).toContain(english.capLead)
    expect(markup).toContain('Can be added')
    expect(markup).toContain('Add Chrome DevTools')
    expect(markup).toContain(english.capPurposeBrowserControl)
    expect(markup).toContain('and 2 more')
    // DSH's own Computer Use is switched in DSH.
    expect(markup).toContain('>Off<')
    expect(markup).toContain('Turn on in DSH')
    // Nothing provides a status line yet; AI is offered once porting is known to work.
    expect(markup).toContain('Nothing provides it yet')
    expect(markup).toContain('Comes with Harness Forge')
    expect(markup).not.toContain('Provided by Harness Forge')
  })

  it('offers to remove what Harness Forge installed, but not the same packages installed from DSH\'s Plugins', () => {
    const remove = (status: ProviderStatus | undefined): string => render(createElement(ActionButton, { t, capability: 'browser-control', action: { kind: 'remove', provider: 'chrome-devtools' }, provider: INSTALLED, store: storeOf([item()]), go: () => undefined, status }))
    expect(render(createElement(CapabilitiesView, { t, store: storeOf([item()], { capabilities: [capability({ id: 'browser-control', state: 'provided', provider: INSTALLED })] }), go: () => undefined, openSession: () => undefined }))).toContain('>Remove<')
    expect(remove(status('installed'))).toContain('>Remove<')
    expect(remove(status('absent', { running: true }))).toBe('')
    // Switched off until DSH restarts: removed once it does.
    expect(remove(status('off', { running: true }))).toBe('')
  })

  it('names your own settings among those that need a capability by their harness', () => {
    const own = item({ id: 'codex:user', name: 'user', own: true })
    const row = (words: TFn): string => render(createElement(CapabilitiesView, { t: words, store: storeOf([own], { capabilities: [capability({ id: 'browser-control', state: 'offered', provider: CHROME, plugins: [{ id: 'codex:user', name: 'user', installed: true, parts: [] }] })] }), go: () => undefined, openSession: () => undefined })).replace(/<[^>]*>/gu, '')
    expect(row(t)).toContain('Needed by your Codex settings')
    expect(row(tIn(chinese))).toContain('需要它的有：你的 Codex 设置')
  })

  it('says nothing is missing when the plugins need nothing', () => {
    const markup = render(createElement(CapabilitiesView, { t, store: storeOf([item()]), go: () => undefined, openSession: () => undefined }))
    expect(markup).toContain(english.capEmptyTitle)
    expect(markup).toContain(english.capEmpty)
  })

  it('lists each online service a connector reaches once, with its official server, and says when it is added', () => {
    const linear = { service: 'linear', label: 'Linear', url: 'https://mcp.linear.app/mcp', docs: 'https://linear.app/docs/mcp' }
    const items = [
      item({ parts: [part({ kind: 'other', name: 'apps', state: 'unsupported', capability: 'hosted-connector', replacements: [linear] })] }),
      item({ id: 'codex:other', parts: [part({ kind: 'other', name: 'apps', state: 'unsupported', capability: 'hosted-connector', replacements: [{ ...linear, provider: provider({ capability: 'hosted-connector', by: 'plugin', name: 'linear', status: 'active' }) }] })] }),
    ]
    const services = servicesOf(items)
    expect(services).toHaveLength(1)
    const markup = render(createElement(ServiceLine, { t, replacement: services[0]! }))
    expect(markup).toContain('Linear')
    expect(markup).toContain('https://mcp.linear.app/mcp')
    expect(markup).toContain('href="https://linear.app/docs/mcp"')
    expect(markup).toContain('>Added<')
    expect(markup).toContain('aria-label="Copy the address of Linear\'s server"')
  })
})

describe('a part that needs a capability, on its plugin\'s page', () => {
  const appOnly = (startAnyway: boolean | undefined): Part => part({
    kind: 'mcp', name: 'node_repl', state: startAnyway === true ? 'partial' : 'unsupported', capability: 'browser-control', provider: GET,
    reasons: [{ code: 'app-only', detail: 'node_repl', harness: 'codex' }], ...(startAnyway !== undefined ? { startAnyway } : {}),
  })

  it('says it only works inside its app, why, and the way out, with the switch to start it anyway', () => {
    const markup = pluginPage(item({ parts: [appOnly(false)] }))
    expect(markup).toContain('Only in the Codex app')
    expect(markup).toContain('node_repl accepts calls only from the Codex app')
    expect(markup).toContain('Browser control: chrome-devtools-mcp can provide it')
    expect(markup).toContain('Get chrome-devtools-mcp')
    expect(markup).toContain('role="switch" aria-checked="false" aria-label="Start node_repl anyway"')
    expect(markup).not.toContain(english.appOnlyStartedAnyway)
    // It has no other switch.
    expect(markup).not.toContain('aria-label="Use node_repl"')
  })

  it('warns once started anyway', () => {
    const markup = pluginPage(item({ parts: [appOnly(true)] }))
    expect(markup).toContain('role="switch" aria-checked="true" aria-label="Start node_repl anyway"')
    expect(markup).toContain(english.appOnlyStartedAnyway)
    expect(markup).not.toContain('Only in the Codex app')
  })

  it('has no start-anyway switch for a part that is not a server bound to its app', () => {
    const hooks = part({ kind: 'hooks', name: 'hooks', state: 'unsupported', capability: 'browser-control', reasons: [{ code: 'app-only', detail: 'node_repl', harness: 'codex' }] })
    expect(pluginPage(item({ parts: [hooks] }))).not.toContain('anyway')
  })

  it('reads Provided, not Works, when a provider stands in for it', () => {
    const markup = pluginPage(item({ parts: [part({ kind: 'mcp', name: 'browser', capability: 'browser-control', provider: INSTALLED })] }))
    expect(markup).toContain('>Provided<')
    expect(markup).toContain('Browser control: provided by Chrome DevTools')
  })

  it('says a skill works but needs the capability for some steps, and names what is not available here', () => {
    const skill = part({ kind: 'skill', name: 'web', state: 'partial', capability: 'computer-use', reasons: [{ code: 'needs-capability', detail: 'computer-use' }] })
    const markup = pluginPage(item({ parts: [skill] }))
    expect(markup).toContain('Works, but needs computer use for some steps.')
    expect(markup).toContain('Computer use: not available here')
    expect(pluginPage(item({ parts: [skill] }))).not.toContain('Fill with AI')
  })
})

describe('copies of a plugin in several harnesses', () => {
  const origins = (chosenWorks: number): Origin[] => [
    { source: 'claude-code', root: `${HOME}/.claude/plugins/cache/m/devtools/1.17.0`, version: '1.17.0', chosen: true, works: chosenWorks, parts: 4, basis: 'content' },
    { source: 'codex', root: `${HOME}/.codex/plugins/cache/m/devtools/1.17.0`, version: '1.17.0', chosen: false, works: 2.5, parts: 4 },
  ]

  it('names the other harnesses under the name, why the copies are one, which is used, and each copy with a way to switch', () => {
    const markup = pluginPage(item({ source: 'claude-code', origins: origins(3) }))
    expect(markup).toContain('Also in Codex')
    expect(markup).toContain('Other copies')
    expect(markup).toContain('Same plugin: the same files.')
    expect(markup).toContain('Using the Claude Code copy (1.17.0). It has the most parts that work here.')
    expect(markup).toContain('Codex · 1.17.0 · 2 of 4 parts work here')
    expect(markup.match(/>Use this copy</gu)).toHaveLength(1)
  })

  it('says the copy is the person\'s choice when another would run more of it', () => {
    expect(chosenByPerson(origins(1))).toBe(true)
    expect(chosenByPerson(origins(3))).toBe(false)
    expect(pluginPage(item({ source: 'claude-code', origins: origins(1) }))).toContain('Using the Claude Code copy, as you chose.')
    expect(originLine({ source: 'codex', root: '/x', chosen: false, works: 3.5, parts: 4 }, tIn(chinese))).toBe('Codex · 4 个部分里 3 个能在这里用')
  })

  it('follows the plugin to the id of the copy chosen, migrated or not', () => {
    const [claude, codex] = origins(3)
    const before = item({ id: 'claude-code:devtools', source: 'claude-code', origins: [claude!, codex!] })
    const after = item({ id: 'codex:devtools', origins: [{ ...claude!, chosen: false }, { ...codex!, chosen: true }] })
    const other = item({ id: 'codex:other', origins: [{ ...codex!, root: '/elsewhere', chosen: true }] })
    expect(itemWithCopy([other, after], codex!)?.id).toBe('codex:devtools')
    expect(itemWithCopy([before], codex!)).toBeUndefined()
  })

  it('says, on the copy and before the switch, which MCP servers get another name', () => {
    const [claude, codex] = origins(3)
    const renamed = [{ from: 'plugin_devtools_browser', to: 'browser' }]
    const markup = pluginPage(item({ source: 'claude-code', origins: [claude!, { ...codex!, renamedServers: renamed }] }))
    expect(markup).toContain('Its MCP server plugin_devtools_browser would be named browser in DSH.')
    expect(render(createElement(RenamedServers, { t, renames: renamed }))).toContain('The MCP server plugin_devtools_browser is named browser in DSH from then on, and so are its tools (mcp__browser__…): skills, hooks and agents that call it by its old name stop finding it.')
    expect(render(createElement(RenamedServers, { t, renames: undefined }))).toBe('')
  })

  it('keeps the data folders left behind on the page, as ~/…, until closed', () => {
    const markup = render(createElement(DataLeftNote, { t, left: [{ pluginId: 'claude-code:devtools', source: 'claude-code', path: `${HOME}/.dsh/plugin-data/devtools` }], onClose: () => undefined }))
    expect(markup).toContain('The data of the Claude Code copy stays at ~/.dsh/plugin-data/devtools. Nothing uses it any more; delete it when you no longer need it.')
    expect(markup).toContain('aria-label="Close"')
    expect(render(createElement(DataLeftNote, { t, left: [], onClose: () => undefined }))).toBe('')
  })

  it('centres the small tiles of the other harnesses on the line beside them', () => {
    expect(pluginPage(item({ source: 'claude-code', origins: origins(3) }))).toContain('class="hf-with-copies"')
    expect(CSS).toContain('.hf-with-copies { display: inline-flex; align-items: center; }')
    expect(CSS).not.toMatch(/\.hf-copies \{[^}]*vertical-align/u)
  })

  it('says a plugin that only looks alike is kept apart', () => {
    expect(pluginPage(item({ alike: [{ name: 'devtools', source: 'claude-code', root: '/x' }] }))).toContain('Looks like devtools in Claude Code, but differs too much to be treated as the same. Both are kept.')
  })
})

describe('a part another copy provides', () => {
  const reasons = (sameAs: NonNullable<Part['providedBy']>['sameAs'], kind = 'skill', installed = true): string =>
    render(createElement(Reasons, { part: { kind, reasons: [], providedBy: { name: sameAs!.name, sameAs } }, t, installed }))

  it('words DSH\'s own skill, another plugin\'s, the person\'s settings, and one not migrated yet', () => {
    expect(reasons({ by: 'dsh', name: 'review', path: `${HOME}/.dsh/skills/review` })).toContain('DSH already has this skill (~/.dsh/skills/review), so DSH\'s copy is used.')
    expect(reasons({ by: 'forge', name: 'devtools', source: 'codex', pluginId: 'codex:devtools' })).toContain('The same skill comes from devtools (Codex), so it is not added twice.')
    expect(reasons({ by: 'forge', name: 'devtools', source: 'codex', pluginId: 'codex:devtools' }, 'mcp')).toContain('The same server comes from devtools (Codex), so it is not started twice.')
    expect(reasons({ by: 'forge', name: 'Your settings', source: 'codex', pluginId: 'codex:user' })).toContain('The same skill is in your Codex settings, so it is not added twice.')
    expect(reasons({ by: 'forge', name: 'devtools', source: 'codex', pluginId: 'codex:devtools' }, 'skill', false)).toContain('Will come from devtools (Codex) instead, so it will not be added twice.')
    expect(reasons({ by: 'forge', name: 'devtools', source: 'codex', pluginId: 'codex:devtools' })).toContain(english.sameAsHint)
  })
})

describe('merging a plugin migrated more than once', () => {
  const offer = (lost: string[]): MergeOffer => ({
    name: 'devtools',
    basis: 'repository',
    keep: { id: 'codex:devtools', source: 'codex', version: '1.17.0' },
    remove: [{ id: 'claude-code:devtools', source: 'claude-code', version: '1.17.0', shared: 4, lost }],
  })

  it('offers it on the overview, saying why the copies are one', () => {
    const markup = render(createElement(HomeView, { t, store: storeOf([item()], { merges: [offer([])] }), go: () => undefined }))
    expect(markup).toContain('devtools is migrated 2 times')
    expect(markup).toContain('The copies from Codex and Claude Code are the same plugin (same name and same repository). Merge them to keep one.')
    expect(markup).toContain('>Not now<')
  })

  it('lists what stays, what goes, and the parts only a removed copy has', () => {
    const markup = render(createElement(MergeDialog, { t, offer: offer(['skill:trace', 'mcp:docs']), store: storeOf([]), onClose: () => undefined }))
    expect(markup).toContain('Keeps the Codex copy (1.17.0).')
    expect(markup).toContain('Removes the Claude Code copy (1.17.0).')
    expect(markup).toContain('4 of its parts are also in the copy kept.')
    expect(markup).toContain('Only this copy has: Skill trace, MCP server docs. These go with it.')
    expect(markup).toContain(english.mergeSmallPrint)
    expect(markup).toContain('>Keep this one<')
    expect(render(createElement(MergeDialog, { t, offer: offer([]), store: storeOf([]), onClose: () => undefined }))).toContain('Nothing is lost.')
  })

  it('says which MCP servers of a removed copy get another name', () => {
    const renaming: MergeOffer = { ...offer([]), remove: [{ ...offer([]).remove[0]!, renamedServers: [{ from: 'plugin_devtools_docs', to: 'docs' }] }] }
    expect(render(createElement(MergeDialog, { t, offer: renaming, store: storeOf([]), onClose: () => undefined }))).toContain('The MCP server plugin_devtools_docs is named docs in DSH from then on')
  })
})

describe('the overview\'s line for capabilities', () => {
  it('names the capability most plugins need that can be added, once', () => {
    const caps = [capability({ id: 'browser-control', state: 'offered', provider: CHROME, plugins: [{ id: 'a', name: 'a', installed: true, parts: [] }, { id: 'b', name: 'b', installed: true, parts: [] }] }), capability({ id: 'computer-use', state: 'offered', provider: SETTING })]
    const markup = render(createElement(HomeView, { t, store: storeOf([item()], { capabilities: caps }), go: () => undefined }))
    expect(markup).toContain('Browser control can be added: 2 plugins need it.')
    expect(markup).not.toContain('Computer use can be added')
  })
})

describe('Settings: the folders Harness Forge looks in', () => {
  it('puts the defaults that are not on this computer behind one line, and keeps a missing folder the person added', () => {
    const roots = ['/h/.claude/plugins', '/h/.gemini/extensions', '/h/.cursor/plugins', '/h/work/plugins']
    expect(folderRows(roots, { missingRoots: ['/h/.gemini/extensions', '/h/.cursor/plugins', '/h/work/plugins'], defaultRoots: ['/h/.claude/plugins', '/h/.gemini/extensions', '/h/.cursor/plugins/'] }))
      .toEqual({ shown: ['/h/.claude/plugins', '/h/work/plugins'], absent: ['/h/.gemini/extensions', '/h/.cursor/plugins'] })
  })
})

describe('Settings: instruction files other agents add', () => {
  const status = (added: Array<{ partId: string; path: string; bytes: number }>) => ({ active: true, files: added, claude: { enabled: true, files: [] }, codex: { enabled: true, mountedByImport: false, files: [] }, ...(added.length > 0 ? { added } : {}) })

  it('lists them in a row without a switch, saying each is switched on its plugin\'s page', () => {
    const markup = render(createElement(InstructionRows, { t, status: status([{ partId: 'gemini-cli:user:context:GEMINI.md', path: `${HOME}/.gemini/GEMINI.md`, bytes: 120 }]), onToggle: () => undefined }))
    expect(markup).toContain('From your plugins and other agents')
    expect(markup).toContain(english.contextAddedHint)
    expect(markup).toContain('~/.gemini/GEMINI.md')
    expect(markup.match(/role="switch"/gu)).toHaveLength(2)
  })

  it('has no such row when there is none', () => {
    expect(render(createElement(InstructionRows, { t, status: status([]), onToggle: () => undefined }))).not.toContain('From your plugins and other agents')
  })
})

describe('a tool call that failed', () => {
  it('is a quiet note naming the tool, with what it answered', () => {
    const markup = render(createElement(Reasons, { part: { reasons: [], notes: [{ code: 'tool-call-failed', detail: 'timeout after 30 s', tool: 'search' }] }, t }))
    expect(markup).toContain('class="hf-reason hf-faint"')
    expect(markup).toContain('The last call of search failed:')
    expect(markup).toContain('timeout after 30 s')
  })
})

describe('the page in a narrow window', () => {
  it('puts a row\'s actions under its text below 520px', () => {
    const narrow = CSS.slice(CSS.indexOf('Below 520px'))
    expect(narrow).toMatch(/\.hf-line > \.hf-actions, \.hf-part-line > \.hf-actions, \.hf-callout > \.hf-actions \{ flex: 1 0 100%/u)
  })

  it('lines up the text of a ghost button that starts the actions with the text above', () => {
    const narrow = CSS.slice(CSS.indexOf('Below 520px'))
    expect(narrow).toContain(".hf-line > .hf-actions > .hf-button[data-variant='ghost']:first-child:not(.hf-icon-button)")
    expect(narrow).toMatch(/:first-child:not\(\.hf-icon-button\) \{ margin-left: -12px; \}/u)
  })
})

describe('the page\'s words', () => {
  it('uses no word that needs the documentation to be understood', () => {
    for (const text of [...Object.values(english), ...Object.values(chinese)].map(value => value.replace(/\{\w+\}/gu, ''))) {
      expect(text).not.toMatch(/\bgaps?\b|缺口|capability layer|adapter coverage|app-bound|\bL2\b/iu)
    }
  })

  it('has no key the page does not use', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const dir = join(import.meta.dirname, '..', 'src', 'client')
    const source = readdirSync(dir).filter(name => /\.tsx?$/u.test(name)).map(name => readFileSync(join(dir, name), 'utf8')).join('\n')
    expect(Object.keys(english).filter(key => !source.includes(`'${key}'`))).toEqual([])
  })

  it('names the harnesses the registry has where Get plugins says what it installs', () => {
    for (const name of ['Gemini CLI', 'Cursor', 'GitHub Copilot CLI', 'Kimi Code']) {
      expect(english.marketLead).toContain(name)
      expect(chinese.marketLead).toContain(name)
    }
  })
})
