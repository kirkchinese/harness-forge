import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { appBinding, collectGaps, scanCodexUserAssets, scanPlugin, type ComponentOutcome, type ForeignPlugin, type McpComponent } from '@kirkchinese/harness-forge-core'
import { capabilitiesOf, itemOf, partCapability, type CapabilityResolver } from '../src/workbench/overview.js'
import { capabilityResolver } from '../src/workbench/workbench.js'
import { capabilityNeed, capabilityOf } from '../src/capabilities/detect.js'
import { CAPABILITIES, provideCapability, registryOf, type CapabilityProvider } from '../src/capabilities/registry.js'
import { chosenProvider, connectorProvider, providersOf, type ProviderSources } from '../src/capabilities/providers.js'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'codex-bundled')
const roots: string[] = []
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }) })

function temp(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

function write(root: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

/** A plugin of the fixture, as Codex installs it. */
function bundled(name: 'browser' | 'chrome' | 'unified-computer-use'): ForeignPlugin {
  return scanPlugin(join(FIXTURES, name), { source: 'codex' }).plugin
}

/** The person's Codex settings with the app's `node_repl` server, as the app writes them. */
function codexSettings(): ForeignPlugin {
  const home = temp('hf-cap-home-')
  cpSync(join(FIXTURES, 'codex-home'), join(home, '.codex'), { recursive: true })
  vi.stubEnv('CODEX_HOME', join(home, '.codex'))
  try {
    return scanCodexUserAssets(home)!
  } finally { vi.unstubAllEnvs() }
}

/** Providers found nowhere but where a test puts them. */
function sources(overrides: Partial<ProviderSources> = {}, services: Record<string, unknown> = {}): ProviderSources {
  return { registered: [], service: name => services[name], adapters: [], ready: new Set(), plugins: [], toolNotes: true, platform: 'linux', ...overrides }
}

const part = (item: ReturnType<typeof itemOf>, kind: string) => item.parts.find(entry => entry.kind === kind)!

describe('the Codex app\'s bundled browser plugins', () => {
  const settings = codexSettings()
  const linux = capabilityResolver(sources())

  it('read unified-computer-use as only working inside the Codex app, needing browser control, with the provider offered', () => {
    const plugin = bundled('unified-computer-use')
    const item = itemOf(plugin, undefined, [], { plugin: settings }, {}, undefined, linux)
    for (const kind of ['mcp', 'hooks']) {
      expect(part(item, kind), kind).toMatchObject({
        state: 'unsupported',
        checked: false,
        capability: 'browser-control',
        reasons: [{ code: 'app-only', detail: 'cua_repl', harness: 'codex' }],
        // DSH's own experimental provider, published on npm, offered first.
        // Harness Forge's one-step install of DeepSeek's Chrome DevTools provider comes first (`providers/table.ts`).
        provider: { capability: 'browser-control', by: 'forge', name: 'Chrome DevTools', status: 'available', detail: 'chrome-devtools', offer: 'harness-forge:chrome-devtools', install: { kind: 'forge', provider: 'chrome-devtools' } },
      })
      // A provider is offered: it is reused, not written again.
      expect(part(item, kind).portGap, kind).toBeUndefined()
    }
    expect(item.counts.works).toBe(0)
  })

  it('read browser and chrome as only working inside the Codex app, the server their hooks call being the app\'s', () => {
    for (const name of ['browser', 'chrome'] as const) {
      const item = itemOf(bundled(name), { outcomes: [] }, [], { plugin: settings, migrated: {} }, {}, undefined, linux)
      expect(part(item, 'hooks'), name).toMatchObject({ state: 'unsupported', capability: 'browser-control', reasons: [{ code: 'app-only', detail: 'node_repl', harness: 'codex' }] })
      expect(item.counts.works, name).toBe(0)
    }
  })

  it('never count their hooks exiting 0 as evidence that they work', () => {
    const plugin = bundled('chrome')
    const hooks = plugin.components.find(component => component.kind === 'hooks')!
    const at = '2026-12-27T00:00:00Z'
    const verified = { componentId: hooks.id, status: 'verified', level: 'L2', evidence: 'runtime', observations: [{ signal: 'hook:Stop', ok: true, at, detail: 'exit 0' }] } as ComponentOutcome
    const item = itemOf(plugin, { outcomes: [verified] }, [], { plugin: settings, migrated: {} }, {}, undefined, linux)
    expect(part(item, 'hooks')).toMatchObject({ state: 'unsupported', checked: false })
    expect(item.checked).toBe(0)
  })

  it('read as provided once DSH registers a browser-use provider, never as checked', () => {
    const resolver = capabilityResolver(sources({}, { browserUse: { providerName: 'chrome-devtools-mcp' } }))
    const item = itemOf(bundled('unified-computer-use'), undefined, [], { plugin: settings }, {}, undefined, resolver)
    expect(part(item, 'mcp')).toMatchObject({ state: 'works', checked: false, reasons: [], provider: { by: 'dsh', name: 'Chrome DevTools', status: 'active', detail: 'chrome-devtools-mcp' } })
    // A provider the table does not know is named as it registered.
    const other = capabilityResolver(sources({}, { browserUse: { providerName: 'my-browser' } }))
    expect(part(itemOf(bundled('unified-computer-use'), undefined, [], { plugin: settings }, {}, undefined, other), 'mcp').provider).toMatchObject({ by: 'dsh', name: 'my-browser', status: 'active' })
  })

  it('offer Fill with AI for the capability while nothing provides it', () => {
    const none: CapabilityResolver = { ...linux, provider: () => undefined }
    const item = itemOf(bundled('unified-computer-use'), undefined, [], { plugin: settings }, {}, undefined, none)
    expect(part(item, 'mcp')).toMatchObject({ state: 'needs-port', capability: 'browser-control', portGap: expect.stringContaining(':capability') })
    expect(part(item, 'mcp').provider).toBeUndefined()
  })

  it('record the server\'s app binding as a gap of the scan, for plans and models', () => {
    const gaps = collectGaps(bundled('unified-computer-use'))
    expect(gaps.find(gap => gap.id.endsWith(':app-bound'))).toMatchObject({ kind: 'external-requirement', summary: expect.stringContaining('only works inside the Codex app: it needs BROWSER_USE_ACCESS_EXECUTOR_ID') })
  })

  it('list the capability once, with each plugin that needs it and its provider', () => {
    const items = (['browser', 'chrome', 'unified-computer-use'] as const).map(name => itemOf(bundled(name), undefined, [], { plugin: settings }, {}, undefined, linux))
    const [browserControl] = capabilitiesOf(items)
    expect(browserControl).toMatchObject({ id: 'browser-control', state: 'offered', provider: { name: 'Chrome DevTools', status: 'available' }, portable: false })
    expect(browserControl!.plugins.map(plugin => plugin.name)).toEqual(['browser', 'chrome', 'unified-computer-use'])
    expect(browserControl!.plugins[2]!.parts).toHaveLength(2)
  })
})

describe('app binding', () => {
  const server = (env: Record<string, string>, command = '/usr/bin/node'): McpComponent => ({ id: 'p:mcp:s', kind: 'mcp', name: 's', transport: 'stdio', command, env })

  it('is the app channels a server forwards and this environment does not set, or the app\'s own runtime', () => {
    const forwards = server({ BROWSER_USE_ACCESS_PIPE_PATH: '${BROWSER_USE_ACCESS_PIPE_PATH}', HOME: '${HOME}' })
    expect(appBinding(forwards)).toEqual({ app: 'codex-app', variables: ['BROWSER_USE_ACCESS_PIPE_PATH'], command: '/usr/bin/node' })
    // DSH started by the app itself: the channel is there.
    expect(appBinding(forwards, { BROWSER_USE_ACCESS_PIPE_PATH: '/run/pipe' })).toBeUndefined()
    expect(appBinding(server({ HOME: '${HOME}', TOKEN: '${BROWSER_USE_ACCESS_PIPE_PATH}' }))).toBeUndefined()
    const runtime = server({}, 'C:\\Program Files\\ChatGPT\\Resources\\cua_node\\bin\\node_repl.exe')
    expect(appBinding(runtime)).toMatchObject({ app: 'codex-app', variables: [] })
    expect(appBinding(runtime, { BROWSER_USE_ACCESS_EXECUTOR_ID: 'turn-1' })).toBeUndefined()
    expect(appBinding(server({}, '/usr/lib/node_modules/.bin/node_repl'))).toBeUndefined()
  })
})

describe('which capability a part needs', () => {
  it('reads it from data: component kinds, connector files and the calls in the text', () => {
    const root = write(temp('hf-cap-claude-'), {
      '.claude-plugin/plugin.json': JSON.stringify({ name: 'kit', license: 'MIT', lspServers: { ts: { command: 'typescript-language-server', args: ['--stdio'], extensionToLanguage: { '.ts': 'typescript' } } } }),
      'install.mjs': "// points Claude Code's statusLine at hud.mjs in ~/.claude/settings.json\nexport {}\n",
      'hud.mjs': '',
      'skills/chrome/SKILL.md': '---\nname: chrome\ndescription: Browse.\n---\nUse `mcp__claude-in-chrome__navigate` to open the page.\n',
      'skills/desktop/SKILL.md': '---\nname: desktop\ndescription: Desktop.\n---\nCall `mcp__computer-use__screenshot` first.\n',
      'skills/plan/SKILL.md': '---\nname: plan\ndescription: Plan.\n---\nTrack the steps with TodoWrite.\n',
      'skills/plain/SKILL.md': '---\nname: plain\ndescription: Plain.\n---\nRead the file and write a summary.\n',
    })
    const plugin = scanPlugin(root, { source: 'claude-code' }).plugin
    const of = (name: string) => capabilityOf(plugin, plugin.components.find(component => component.name === name)!)
    expect(of('statusline')).toBe('status-line')
    expect(of('lsp-server-ts')).toBe('code-intelligence')
    expect(of('chrome')).toBe('browser-control')
    expect(of('desktop')).toBe('computer-use')
    expect(of('plan')).toBe('tool-names')
    expect(of('plain')).toBeUndefined()

    const codex = write(temp('hf-cap-codex-'), {
      '.codex-plugin/plugin.json': JSON.stringify({ name: 'apps', skills: './skills/' }),
      '.app.json': JSON.stringify({ apps: { notion: { id: 'connector_1' }, unknown: { id: 'connector_2' } } }),
      'skills/native/SKILL.md': '---\nname: native\ndescription: Native.\n---\nRun `let app = await cua.getApp("Finder")` in cua_repl.\n',
      'skills/tabs/SKILL.md': '---\nname: tabs\ndescription: Tabs.\n---\nRun `await cua.createBrowserTab("iab", url)`.\n',
    })
    const apps = scanPlugin(codex, { source: 'codex' }).plugin
    const connector = apps.components.find(component => component.kind === 'other')!
    expect(capabilityNeed(apps, connector)).toEqual({ capability: 'hosted-connector', services: ['notion', 'unknown'] })
    expect(capabilityOf(apps, apps.components.find(component => component.name === 'native')!)).toBe('computer-use')
    expect(capabilityOf(apps, apps.components.find(component => component.name === 'tabs')!)).toBe('browser-control')
  })
})

describe('hosted connectors', () => {
  const codex = write(temp('hf-cap-connector-'), {
    '.codex-plugin/plugin.json': JSON.stringify({ name: 'notion', license: 'MIT' }),
    '.app.json': JSON.stringify({ apps: { notion: { id: 'connector_1' } } }),
  })
  const plugin = scanPlugin(codex, { source: 'codex' }).plugin

  it('offer the service\'s official MCP server as the replacement, and read as provided once it runs here', () => {
    const offered = itemOf(plugin, undefined, [], undefined, {}, undefined, capabilityResolver(sources()))
    expect(part(offered, 'other')).toMatchObject({
      state: 'unsupported',
      reasons: [{ code: 'hosted-connector' }],
      capability: 'hosted-connector',
      provider: { by: 'dsh', name: 'Notion MCP server', status: 'available', detail: 'https://mcp.notion.com/mcp' },
      replacements: [{ service: 'notion', label: 'Notion', url: 'https://mcp.notion.com/mcp', docs: 'https://developers.notion.com/docs/get-started-with-mcp' }],
    })
    const server = write(temp('hf-cap-notion-server-'), { '.mcp.json': JSON.stringify({ mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp/' } } }), '.claude-plugin/plugin.json': JSON.stringify({ name: 'notion-mcp' }) })
    const migrated = scanPlugin(server, { source: 'claude-code' }).plugin
    const running = sources({ plugins: [{ plugin: migrated, running: () => true }] })
    expect(connectorProvider('notion', running)).toMatchObject({ by: 'plugin', name: 'notion-mcp', status: 'active' })
    expect(part(itemOf(plugin, undefined, [], undefined, {}, undefined, capabilityResolver(running)), 'other')).toMatchObject({ state: 'works', checked: false })
    expect(connectorProvider('unknown-service', running)).toBeUndefined()
  })

  it('name the copy of the official server that runs, not one left off because another copy serves it', () => {
    const files = { '.mcp.json': JSON.stringify({ mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } } }) }
    const skipped = scanPlugin(write(temp('hf-cap-notion-twin-'), { ...files, '.claude-plugin/plugin.json': JSON.stringify({ name: 'notion-twin' }) }), { source: 'claude-code' }).plugin
    const serving = scanPlugin(write(temp('hf-cap-notion-serving-'), { ...files, '.claude-plugin/plugin.json': JSON.stringify({ name: 'notion-serving' }) }), { source: 'claude-code' }).plugin
    const both = sources({ plugins: [{ plugin: skipped, running: () => false }, { plugin: serving, running: () => true }] })
    expect(connectorProvider('notion', both)).toMatchObject({ by: 'plugin', name: 'notion-serving', status: 'active' })
    // When none runs, the first is the one to switch on.
    expect(connectorProvider('notion', sources({ plugins: [{ plugin: skipped, running: () => false }, { plugin: serving, running: () => false }] }))).toMatchObject({ name: 'notion-twin', status: 'off' })
  })
})

describe('capability providers', () => {
  it('find DSH\'s own first, then Harness Forge, adapters and plugins, the first active one in use', () => {
    // DSH's built-in Computer Use registers `dsh-cua`; it stays first on macOS and Windows.
    expect(providersOf('computer-use', sources({ platform: 'darwin' }, { computerUse: { providerName: 'dsh-cua' } }))).toEqual([{ capability: 'computer-use', by: 'dsh', name: 'DSH Computer Use', status: 'active', detail: 'dsh-cua', offer: 'dsh-computer-use' }])
    expect(providersOf('computer-use', sources({ platform: 'win32' }, { computerUse: {} }))).toMatchObject([{ name: 'DSH Computer Use', status: 'off', detail: 'Plugins → Built-in plugin settings → Computer use' }])
    // On Linux, DSH's experimental Cua Driver providers are offered; one registered is named for what it is.
    expect(providersOf('computer-use', sources()).map(provider => [provider.name, provider.status])).toEqual([['Cua Driver', 'available'], ['Cua Driver', 'available'], ['Cua Driver (MCP)', 'available']])
    expect(chosenProvider(providersOf('computer-use', sources({}, { computerUse: { providerName: 'cua-driver-native' } })))).toEqual({ capability: 'computer-use', by: 'dsh', name: 'Cua Driver', status: 'active', detail: 'cua-driver-native', offer: 'dsh-experimental-computer-use-cua-driver-native' })
    expect(providersOf('computer-use', sources({}, { computerUse: { providerName: 'cua-driver-native' } })).map(provider => provider.name)).toEqual(['Cua Driver', 'Cua Driver', 'Cua Driver (MCP)'])
    const adapter = { name: 'dsh-adapter-computer-use', ports: [], provides: ['computer-use'] }
    expect(providersOf('computer-use', sources({ adapters: [adapter] }))[0]).toMatchObject({ by: 'adapter', status: 'off' })
    expect(chosenProvider(providersOf('computer-use', sources({ adapters: [adapter], ready: new Set([adapter.name]) })))).toMatchObject({ by: 'adapter', name: adapter.name, status: 'active' })

    const devtools = write(temp('hf-cap-devtools-'), { '.claude-plugin/plugin.json': JSON.stringify({ name: 'chrome-devtools-mcp' }), '.mcp.json': JSON.stringify({ mcpServers: { 'chrome-devtools': { command: 'npx', args: ['chrome-devtools-mcp@latest'] } } }) })
    const plugin = scanPlugin(devtools, { source: 'claude-code' }).plugin
    expect(chosenProvider(providersOf('browser-control', sources({ plugins: [{ plugin, running: () => true }] })))).toMatchObject({ by: 'plugin', name: 'chrome-devtools-mcp', status: 'active', detail: 'chrome-devtools-mcp' })
    expect(providersOf('browser-control', sources({ plugins: [{ plugin, running: () => false }] })).map(provider => [provider.by, provider.status])).toEqual([['plugin', 'off'], ['forge', 'available'], ['dsh', 'available'], ['dsh', 'available'], ['dsh', 'available'], ['plugin', 'available']])
    expect(chosenProvider(providersOf('tool-names', sources()))).toMatchObject({ by: 'forge', status: 'active' })
    expect(chosenProvider(providersOf('tool-names', sources({ toolNotes: false })))).toMatchObject({ status: 'off' })
  })

  it('list an adapter the status line row yields to once, with what the row registered', () => {
    const adapter = { name: 'dsh-adapter-line', ports: [], provides: ['status-line'] }
    const registered = [{ capability: 'status-line', by: 'adapter' as const, name: adapter.name, status: 'active' as const, detail: 'Harness Forge draws the status line itself once this adapter is removed' }]
    expect(providersOf('status-line', sources({ registered, adapters: [adapter], ready: new Set([adapter.name]) }))).toEqual(registered)
  })

  it('take what rows register with provideCapability, for every plugin that needs it', () => {
    const forge = {}
    const ctx = { get: (name: string) => (name === 'harnessForge' ? forge : undefined) } as never
    const provider: CapabilityProvider = { capability: 'status-line', by: 'forge', name: 'Harness Forge status line', status: 'active' }
    const withdraw = provideCapability(ctx, provider)
    expect(registryOf(forge).of('status-line')).toEqual([provider])
    const root = write(temp('hf-cap-hud-'), { '.claude-plugin/plugin.json': JSON.stringify({ name: 'hud', license: 'MIT' }), 'install.mjs': "// points Claude Code's statusLine at hud.mjs in ~/.claude/settings.json\nexport {}\n", 'hud.mjs': '' })
    const plugin = scanPlugin(root, { source: 'claude-code' }).plugin
    const resolver = capabilityResolver(sources({ registered: registryOf(forge).all() }))
    expect(part(itemOf(plugin, undefined, [], undefined, {}, undefined, resolver), 'ui')).toMatchObject({ state: 'works', checked: false, capability: 'status-line', provider })
    withdraw()
    expect(registryOf(forge).all()).toEqual([])
    expect(provideCapability({ get: () => undefined } as never, provider)()).toBeUndefined()
  })

  it('give a hosted connector service by service, provided once every service is', () => {
    const plugin = scanPlugin(write(temp('hf-cap-two-'), { '.codex-plugin/plugin.json': JSON.stringify({ name: 'two' }), '.app.json': JSON.stringify({ apps: { linear: { id: 'a' }, slack: { id: 'b' } } }) }), { source: 'codex' }).plugin
    const component = plugin.components.find(item => item.kind === 'other')!
    const found = partCapability(capabilityResolver(sources()), plugin, component, undefined)!
    expect(found.replacements!.map(item => item.url)).toEqual(['https://mcp.linear.app/mcp', 'https://mcp.slack.com/mcp'])
    expect(found.provider).toMatchObject({ status: 'available' })
  })
})

describe('contract checks', () => {
  const host = (services: Record<string, unknown>, tools: string[] = []) => ({ service: (name: string) => services[name], tools })
  const manifest = { manifest: {} }

  it('read DSH\'s own seams', () => {
    expect(CAPABILITIES['computer-use'].check!(host({ computerUse: { providerName: 'linux-xdotool' } }), manifest)).toMatchObject({ ok: true })
    expect(CAPABILITIES['computer-use'].check!(host({ computerUse: {} }), manifest)).toMatchObject({ ok: false, detail: expect.stringContaining('ctx.computerUse.register') })
    expect(CAPABILITIES['browser-control'].check!(host({ browserUse: { providerName: 'p' } }), manifest)).toMatchObject({ ok: true })
    expect(CAPABILITIES['browser-control'].check!(host({}, ['mcp__b__navigate_page', 'mcp__b__take_screenshot']), manifest)).toMatchObject({ ok: true })
    expect(CAPABILITIES['browser-control'].check!(host({}, ['bash']), manifest)).toMatchObject({ ok: false })
    // Harness Forge's own `LSP` tool is no adapter's; an adapter's tool of either name is.
    expect(CAPABILITIES['code-intelligence'].check!(host({}, ['lsp']), manifest)).toMatchObject({ ok: true })
    expect(CAPABILITIES['code-intelligence'].check!({ ...host({}, ['LSP']), own: tool => tool === 'LSP' }, manifest)).toMatchObject({ ok: false, detail: expect.stringContaining('besides Harness Forge\'s own') as string })
    expect(CAPABILITIES['code-intelligence'].check!({ ...host({}, ['LSP', 'lsp']), own: tool => tool === 'LSP' }, manifest)).toMatchObject({ ok: true, detail: expect.stringContaining('`lsp`') as string })
    expect(CAPABILITIES['code-intelligence'].check!(host({}, ['LSP']), manifest)).toMatchObject({ ok: true })
    expect(CAPABILITIES['status-line'].check!(host({}), { manifest: { cordis: { client: { platform: 'web' } } } })).toMatchObject({ ok: true })
    expect(CAPABILITIES['status-line'].check!(host({}), manifest)).toMatchObject({ ok: false })
    expect(CAPABILITIES['tool-names'].check).toBeUndefined()
    expect(CAPABILITIES['hosted-connector'].portable).toBe(false)
  })
})
