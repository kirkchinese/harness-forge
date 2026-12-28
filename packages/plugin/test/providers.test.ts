import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { parse } from 'yaml'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { BUNDLE_GENERATION, bundleCurrent, bundleMark, providerBundle } from '../src/providers/bundle.js'
import { browserProblem, chromeExecutable, desktopProblem, healthProblem, type HostFacts } from '../src/providers/host-check.js'
import { installProvider, providerStatus, removeProvider, type ProviderHost, type ProviderManager } from '../src/providers/install.js'
import { installable, INSTALLABLE_PROVIDERS, providerOffers } from '../src/providers/table.js'
// @ts-expect-error -- plain JavaScript run by Node in the bundle; no declarations
import { compactTool, CORE_TOOLS, INSTRUCTIONS, serve, withSnapshotLine } from '../runtime/providers/cua-server.mjs'

const root = mkdtempSync(join(tmpdir(), 'hf-providers-'))
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

const cua = installable('cua-driver')!
const browser = installable('chrome-devtools')!

const linuxDesktop = (overrides: Partial<HostFacts> = {}): HostFacts => ({
  platform: 'linux',
  env: { DISPLAY: ':0', PATH: '/usr/bin' },
  exists: () => true,
  ...overrides,
})

describe('provider bundle', () => {
  it('pins every official package, engines.dsh and the bundle declaration to the DSH version it is written for', () => {
    const files = providerBundle(cua, '0.4.0-rc.1')
    const manifest = JSON.parse(files['package.json']!) as Record<string, any>
    expect(manifest.name).toBe('harness-forge-computer-use')
    expect(manifest.version).toBe('0.4.0-rc.1')
    expect(manifest.engines).toEqual({ dsh: '0.4.0-rc.1' })
    expect(manifest.dependencies).toEqual({
      '@deepseek-ai/dsh-computer-use': '0.4.0-rc.1',
      '@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp': '0.4.0-rc.1',
      '@deepseek-ai/dsh-experimental-computer-use-cua-driver-native': '0.4.0-rc.1',
    })
    expect(manifest.dsh).toEqual({ manifestVersion: 1, bundle: { patch: './cordis.patch.yml', platforms: ['linux'] } })
    expect(manifest.harnessForge).toEqual({ provides: ['computer-use'], provider: 'cua-driver', dshVersion: '0.4.0-rc.1', generation: BUNDLE_GENERATION })
    expect(Object.keys(files).sort()).toEqual(['cordis.patch.yml', 'package.json', 'row.mjs', 'server.mjs'])
    expect(parse(files['cordis.patch.yml']!)).toEqual([{ insert: [{ id: 'harness-forge-computer-use', name: 'harness-forge-computer-use', config: { tools: 'core' } }] }])
    // The row runs the driver through the MCP provider in a child process, never the native provider in DSH.
    expect(files['row.mjs']).toContain("from '@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp'")
    expect(files['row.mjs']).not.toContain('cua-driver-native')
  })

  it('switches computer use to every tool, and gives browser control the Chrome it found', () => {
    expect(parse(providerBundle(cua, '0.3.0-rc.5', { allTools: true })['cordis.patch.yml']!)[0].insert[0].config).toEqual({ tools: 'all' })
    const files = providerBundle(browser, '0.3.0-rc.5', { executablePath: '/usr/bin/chromium' })
    expect(parse(files['cordis.patch.yml']!)[0].insert[0].config).toEqual({ headless: true, executablePath: '/usr/bin/chromium' })
    expect(JSON.parse(files['package.json']!).dependencies).toEqual({ '@deepseek-ai/dsh-browser-use': '0.3.0-rc.5', '@deepseek-ai/dsh-experimental-browser-use-chrome-devtools-mcp': '0.3.0-rc.5' })
    expect(files['server.mjs']).toBeUndefined()
  })

  it('refuses a version that is not a DSH release, which would end up in a YAML and a dependency range', () => {
    expect(() => providerBundle(cua, '>=0.4')).toThrow(/not a DSH release/u)
    expect(() => providerBundle(cua, '0.4.0\n- insert')).toThrow(/not a DSH release/u)
  })

  it('reads a bundle as current only for the running DSH and this generation of Forge', () => {
    const mark = bundleMark(JSON.parse(providerBundle(cua, '0.3.0-rc.5')['package.json']!))!
    expect(bundleCurrent(mark, '0.3.0-rc.5')).toBe(true)
    expect(bundleCurrent(mark, '0.4.0-rc.1')).toBe(false)
    expect(bundleCurrent({ ...mark, generation: 0 }, '0.3.0-rc.5')).toBe(false)
    expect(bundleMark({ name: 'left-pad' })).toBeUndefined()
  })

  it('gives the capabilities table one row per provider', () => {
    expect(providerOffers().map(row => [row.capability, row.registers, row.install])).toEqual([
      ['computer-use', 'cua-driver-mcp', { kind: 'forge', provider: 'cua-driver' }],
      ['browser-control', 'chrome-devtools-mcp', { kind: 'forge', provider: 'chrome-devtools' }],
    ])
    for (const provider of INSTALLABLE_PROVIDERS) expect(provider.agrees.zh.length).toBeGreaterThan(0)
  })
})

/** A plugin manager over a profile directory: `file:` installs copy the bundle into node_modules, as pnpm does. */
function fakeManager(profile: string, options: { fail?: string; started?: Set<string> } = {}): ProviderManager & { readonly calls: string[] } {
  const calls: string[] = []
  const installed = new Map<string, { enabled: boolean }>()
  return {
    calls,
    async listBundles() {
      return [...installed].map(([name, state]) => {
        const manifest = JSON.parse(readFileSync(join(profile, 'node_modules', name, 'package.json'), 'utf8')) as { version: string }
        return { name, enabled: state.enabled, installed: true, version: manifest.version }
      })
    },
    async installBundle(spec, install) {
      calls.push(`install ${spec} ${JSON.stringify(install)}`)
      if (options.fail !== undefined) return { application: 'failed', error: { code: 'operation-error', diagnostic: options.fail } }
      const dir = spec.replace(/^file:/u, '')
      const name = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string }).name
      cpSync(dir, join(profile, 'node_modules', name), { recursive: true })
      installed.set(name, { enabled: install?.enabled !== false })
      return { application: 'applied', bundle: name }
    },
    async removeBundle(name) {
      calls.push(`remove ${name}`)
      if (options.started?.has(name) === true) return { application: 'failed', error: { code: 'stop-profile' } }
      rmSync(join(profile, 'node_modules', name), { recursive: true, force: true })
      installed.delete(name)
      return { application: 'applied' }
    },
    async setBundleEnabled(name, enabled) {
      calls.push(`enable ${name} ${String(enabled)}`)
      installed.set(name, { enabled })
      return { application: 'restart-required' }
    },
  }
}

function fakeHost(name: string, overrides: Partial<ProviderHost> & { manager?: ProviderManager } = {}): ProviderHost {
  const profile = join(root, name, 'profile')
  mkdirSync(join(profile, 'node_modules'), { recursive: true })
  return {
    manager: fakeManager(profile),
    dshVersion: '0.4.0-rc.1',
    profileDir: profile,
    dataRoot: join(root, name, 'data'),
    registered: () => null,
    machine: linuxDesktop(),
    ...overrides,
  }
}

describe('installing a provider', () => {
  beforeEach(() => { /* each test uses its own directories */ })

  it('installs nothing without the person\'s agreement', async () => {
    const host = fakeHost('unagreed')
    await expect(installProvider(host, 'cua-driver', { agreed: false })).rejects.toThrow(/only after you agree/u)
    expect((host.manager as ReturnType<typeof fakeManager>).calls).toEqual([])
  })

  it('writes the bundle for the running DSH into its data folder and installs it as a file: copy', async () => {
    const host = fakeHost('install')
    const change = await installProvider(host, 'cua-driver', { agreed: true })
    const dir = join(host.dataRoot, 'providers', 'harness-forge-computer-use')
    expect((host.manager as ReturnType<typeof fakeManager>).calls).toEqual([`install file:${dir} {"enabled":true,"expected":{"name":"harness-forge-computer-use","version":"0.4.0-rc.1"}}`])
    expect(change.application).toBe('applied')
    expect(change.status).toMatchObject({ state: 'installed', installedFor: '0.4.0-rc.1', dshVersion: '0.4.0-rc.1' })
  })

  it('reads a bundle written for another DSH as outdated and replaces it: remove, then install for this version', async () => {
    const host = fakeHost('upgrade', { dshVersion: '0.3.0-rc.5' })
    await installProvider(host, 'cua-driver', { agreed: true })
    const upgraded = { ...host, dshVersion: '0.4.0-rc.1' }
    expect(await providerStatus(upgraded, 'cua-driver')).toMatchObject({ state: 'outdated', installedFor: '0.3.0-rc.5', dshVersion: '0.4.0-rc.1' })
    const change = await installProvider(upgraded, 'cua-driver', { agreed: true })
    expect((host.manager as ReturnType<typeof fakeManager>).calls.slice(1).map(call => call.split(' ')[0])).toEqual(['remove', 'install'])
    expect(change.status).toMatchObject({ state: 'installed', installedFor: '0.4.0-rc.1' })
  })

  it('goes on replacing when the removal failed after it had removed the bundle', async () => {
    const profile = join(root, 'stalled', 'profile')
    const manager = fakeManager(profile)
    const host = fakeHost('stalled', { manager, dshVersion: '0.3.0-rc.5' })
    await installProvider(host, 'cua-driver', { agreed: true })
    const remove = manager.removeBundle.bind(manager)
    manager.removeBundle = async (name) => { await remove(name); return { application: 'failed', error: { code: 'operation-error', diagnostic: 'Done in 2.4s using pnpm v11.21.0\ndsh: pnpm printed nothing for 600000ms and was terminated' } } }
    const change = await installProvider({ ...host, dshVersion: '0.4.0-rc.1' }, 'cua-driver', { agreed: true })
    expect(change.status).toMatchObject({ state: 'installed', installedFor: '0.4.0-rc.1' })
  })

  it('leaves the profile as it was and says why when the plugin manager fails (offline, no such version)', async () => {
    const profile = join(root, 'offline', 'profile')
    const host = fakeHost('offline', { manager: fakeManager(profile, { fail: 'ERR_PNPM_FETCH_404 No matching version found for @deepseek-ai/dsh-computer-use@0.9.9' }) })
    await expect(installProvider(host, 'cua-driver', { agreed: true })).rejects.toThrow('Computer use (Cua Driver) was not installed: ERR_PNPM_FETCH_404 No matching version found')
    expect(existsSync(join(host.dataRoot, 'providers', 'harness-forge-computer-use'))).toBe(false)
    expect(await providerStatus(host, 'cua-driver')).toMatchObject({ state: 'absent' })
  })

  it('runs one installation at a time', async () => {
    const host = fakeHost('busy')
    const first = installProvider(host, 'cua-driver', { agreed: true })
    await expect(installProvider(host, 'chrome-devtools', { agreed: true })).rejects.toThrow(/already installing Computer use/u)
    await first
  })

  it('refuses another platform, a seam another provider holds, and a DSH whose version cannot be told', async () => {
    await expect(installProvider(fakeHost('mac', { machine: linuxDesktop({ platform: 'darwin' }) }), 'cua-driver', { agreed: true })).rejects.toThrow(/runs on linux, not darwin/u)
    expect(await providerStatus(fakeHost('mac2', { machine: linuxDesktop({ platform: 'darwin' }) }), 'cua-driver')).toMatchObject({ state: 'unsupported', canInstall: false })
    const taken = fakeHost('taken', { registered: () => 'cua-driver-native' })
    expect(await providerStatus(taken, 'cua-driver')).toMatchObject({ state: 'taken', takenBy: 'cua-driver-native' })
    await expect(installProvider(taken, 'cua-driver', { agreed: true })).rejects.toThrow(/already provided by cua-driver-native/u)
    await expect(installProvider(fakeHost('noversion', { dshVersion: undefined }), 'cua-driver', { agreed: true })).rejects.toThrow(/version cannot be told/u)
  })

  it('reads its own provider registered with the seam as running', async () => {
    const host = fakeHost('running', { registered: () => 'cua-driver-mcp' })
    await installProvider(host, 'cua-driver', { agreed: true })
    expect(await providerStatus(host, 'cua-driver')).toMatchObject({ state: 'installed', running: true })
  })

  it('removes the bundle from the profile and its copy from the data folder', async () => {
    const host = fakeHost('remove')
    await installProvider(host, 'chrome-devtools', { agreed: true })
    expect(existsSync(join(host.profileDir!, 'node_modules', 'harness-forge-browser-control'))).toBe(true)
    const change = await removeProvider(host, 'chrome-devtools')
    expect(change.status.state).toBe('absent')
    expect(existsSync(join(host.profileDir!, 'node_modules', 'harness-forge-browser-control'))).toBe(false)
    expect(existsSync(join(host.dataRoot, 'providers', 'harness-forge-browser-control'))).toBe(false)
    // Removed from Plugins already: nothing left to remove is not an error.
    expect((await removeProvider(host, 'chrome-devtools')).status.state).toBe('absent')
  })

  it('switches off a bundle a profile without live reload started with, and removes it after the restart', async () => {
    const profile = join(root, 'startup', 'profile')
    const started = new Set<string>()
    const manager = fakeManager(profile, { started })
    const host = fakeHost('startup', { manager })
    await installProvider(host, 'cua-driver', { agreed: true })
    started.add('harness-forge-computer-use')
    const first = await removeProvider(host, 'cua-driver')
    expect(first).toMatchObject({ application: 'restart-required', status: { state: 'off' } })
    expect(manager.calls.slice(-2)).toEqual(['remove harness-forge-computer-use', 'enable harness-forge-computer-use false'])
    // Replacing it (say, with every tool) installs over the copy that cannot be removed.
    await installProvider(host, 'cua-driver', { agreed: true, allTools: true })
    expect(manager.calls.slice(-2).map(call => call.split(' ')[0])).toEqual(['remove', 'install'])
    // DSH restarted without it.
    started.clear()
    expect((await removeProvider(host, 'cua-driver')).status.state).toBe('absent')
  })

  it('needs a Chrome or Chromium on Linux for browser control', async () => {
    const host = fakeHost('nochrome', { machine: linuxDesktop({ exists: path => !/chrom|edge/u.test(path) }) })
    expect(await providerStatus(host, 'chrome-devtools')).toMatchObject({ state: 'absent', missing: expect.stringContaining('No Chrome or Chromium') })
    await expect(installProvider(host, 'chrome-devtools', { agreed: true })).rejects.toThrow(/No Chrome or Chromium/u)
  })

  it('removes nothing it cannot replace: an older copy stays when the browser it needs is gone', async () => {
    const host = fakeHost('gone', { dshVersion: '0.3.0-rc.5' })
    await installProvider(host, 'chrome-devtools', { agreed: true })
    const later = { ...host, dshVersion: '0.4.0-rc.1', machine: linuxDesktop({ exists: path => !/chrom|edge/u.test(path) }) }
    await expect(installProvider(later, 'chrome-devtools', { agreed: true })).rejects.toThrow(/No Chrome or Chromium/u)
    expect(await providerStatus(later, 'chrome-devtools')).toMatchObject({ state: 'outdated' })
  })

  it('says the same of what its tools add to a request in both languages', () => {
    for (const { agrees } of INSTALLABLE_PROVIDERS) expect(/([\d,]+) tokens/u.exec(agrees.en)?.[1]).toBe(/([\d,]+) 个 token/u.exec(agrees.zh)?.[1])
  })
})

describe('what the computer lacks', () => {
  it('says so in one sentence: no display, pure Wayland, missing libraries or AT-SPI', () => {
    expect(desktopProblem(linuxDesktop())).toBeUndefined()
    expect(desktopProblem(linuxDesktop({ env: {} }))).toMatch(/started without a desktop/u)
    expect(desktopProblem(linuxDesktop({ env: { WAYLAND_DISPLAY: 'wayland-0' } }))).toMatch(/Wayland session without an X display/u)
    expect(desktopProblem(linuxDesktop({ env: { WAYLAND_DISPLAY: 'wayland-0', CUA_DRIVER_RS_ENABLE_WAYLAND: '1' } }))).toBeUndefined()
    expect(desktopProblem(linuxDesktop({ exists: path => !path.endsWith('libXi.so.6') && !path.includes('at-spi') }))).toBe('Cua Driver needs system packages this computer lacks: libxi6, at-spi2-core (Debian and Ubuntu names; install them with your package manager).')
    expect(desktopProblem(linuxDesktop({ platform: 'darwin', env: {} }))).toBeUndefined()
  })

  it('finds Chrome or Chromium on PATH', () => {
    // Read with this system's separators, wherever the test runs.
    const chromium = join('/usr/bin', 'chromium')
    expect(chromeExecutable(linuxDesktop({ env: { PATH: ['/opt/x', '/usr/bin'].join(delimiter) }, exists: path => path === chromium }))).toBe(chromium)
    expect(browserProblem(linuxDesktop({ exists: () => false }))).toMatch(/No Chrome or Chromium/u)
    expect(browserProblem(linuxDesktop({ platform: 'win32', exists: () => false }))).toBeUndefined()
    expect(browserProblem(linuxDesktop({ electron: true }))).toMatch(/desktop app/u)
  })

  it('takes the driver\'s own words from its health_report', () => {
    // Cua Driver 0.28.0's health_report under a pure Wayland session (seen in Docker).
    const report = {
      overall: 'degraded',
      checks: [
        { name: 'binary_version', status: 'pass', message: 'cua-driver 0.28.0' },
        { name: 'ax_capability', status: 'fail', message: 'X11 is not reachable; UI inspection and event injection will fail.', hint: 'Pure Wayland session: opt into the experimental Wayland backend by setting CUA_DRIVER_RS_ENABLE_WAYLAND=1, or run the target under XWayland.' },
      ],
    }
    expect(healthProblem(report)).toBe('X11 is not reachable; UI inspection and event injection will fail. Pure Wayland session: opt into the experimental Wayland backend by setting CUA_DRIVER_RS_ENABLE_WAYLAND=1, or run the target under XWayland.')
    expect(healthProblem({ checks: [{ status: 'pass' }] })).toBeUndefined()
    expect(healthProblem(null)).toBeUndefined()
  })
})

describe('the Cua Driver MCP server', () => {
  const catalog = {
    tools: [
      ...CORE_TOOLS.map((name: string) => ({ name, description: `${name} tool`, inputSchema: { type: 'object', properties: { session: { type: 'string' }, pid: { type: 'integer' } } } })),
      { name: 'install_ffmpeg', description: 'not core', inputSchema: { type: 'object', properties: {} } },
      { name: 'get_config', inputSchema: { type: 'object', properties: {} } },
    ],
  }

  async function talk(requests: readonly unknown[], tools: 'core' | 'all' = 'core'): Promise<{ replies: any[]; calls: Array<[string, unknown]> }> {
    const calls: Array<[string, unknown]> = []
    const driver = {
      listToolsJson: async () => JSON.stringify(catalog),
      callTool: async (name: string, json: string) => {
        calls.push([name, JSON.parse(json)])
        if (name === 'click') throw new Error('X11 connection failed')
        return { rawJson: JSON.stringify({ content: [{ type: 'text', text: `ran ${name}` }], structuredContent: { ok: true } }) }
      },
    }
    const input = new PassThrough()
    const output = new PassThrough()
    let text = ''
    output.on('data', (chunk: Buffer) => { text += chunk.toString() })
    const served = serve(driver, { input, output, tools })
    for (const request of requests) input.write(`${JSON.stringify(request)}\n`)
    input.end()
    await served
    return { replies: text.trim().split('\n').map(line => JSON.parse(line)), calls }
  }

  it('answers initialize with the guidance the model needs, and lists only the core tools', async () => {
    const { replies } = await talk([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ])
    expect(replies[0].result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS })
    expect(INSTRUCTIONS).toContain('delivery_mode "foreground"')
    expect(INSTRUCTIONS).toContain('stale')
    expect(replies[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual(CORE_TOOLS)
  })

  it('lists every tool with --tools all', async () => {
    const { replies } = await talk([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }], 'all')
    expect(replies[0].result.tools).toHaveLength(CORE_TOOLS.length + 2)
  })

  it('gives calls without a session its own, so element tokens stay valid from one call to the next', async () => {
    const { replies, calls } = await talk([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_windows', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'type_text', arguments: { session: 'mine', pid: 7 } } },
    ])
    expect(calls).toEqual([['list_windows', { session: 'dsh' }], ['type_text', { session: 'mine', pid: 7 }]])
    expect(replies.find(reply => reply.id === 1).result).toEqual({ content: [{ type: 'text', text: 'ran list_windows' }], structuredContent: { ok: true } })
  })

  it('names a window snapshot\'s element tokens in the text the model reads', () => {
    // get_window_state of Cua Driver 0.28.0: the tokens are only in structuredContent, which the model does not see.
    const result = { content: [{ type: 'text', text: '- [0] text "" [actions=[activate]]' }], structuredContent: { snapshot_id: 's00000001', elements: [{ element_index: 0, element_token: 's00000001:0' }] } }
    expect(withSnapshotLine(result).content[1]).toEqual({ type: 'text', text: 'snapshot_id s00000001: act on element [N] of this snapshot with element_token "s00000001:N" (with this window\'s pid and window_id).' })
    expect(withSnapshotLine({ content: [{ type: 'text', text: 'Found 0 windows:' }] }).content).toHaveLength(1)
  })

  it('shortens descriptions and keeps every parameter, type, enum, default and requirement', () => {
    const long = 'Input delivery mode. '.repeat(30)
    const tool = {
      name: 'click',
      description: `Click against a target pid. ${'More detail. '.repeat(60)}`,
      inputSchema: {
        type: 'object', required: ['pid'], additionalProperties: false,
        properties: {
          pid: { type: 'integer', format: 'uint32', minimum: 0 },
          delivery_mode: { type: 'string', enum: ['background', 'foreground'], default: 'background', description: long },
          target: { description: long, oneOf: [{ type: 'object', description: long, properties: { kind: { const: 'window', type: 'string', description: long } } }] },
        },
      },
    }
    const short = compactTool(tool)
    expect(short.description.length).toBeLessThanOrEqual(300)
    expect(short.description.startsWith('Click against a target pid.')).toBe(true)
    expect(Object.keys(short.inputSchema.properties)).toEqual(['pid', 'delivery_mode', 'target'])
    expect(short.inputSchema.required).toEqual(['pid'])
    expect(short.inputSchema.properties.pid).toEqual({ type: 'integer', minimum: 0 })
    expect(short.inputSchema.properties.delivery_mode).toMatchObject({ type: 'string', enum: ['background', 'foreground'], default: 'background' })
    expect(short.inputSchema.properties.delivery_mode.description).toContain('background_unavailable')
    expect(short.inputSchema.properties.target.oneOf).toEqual([{ type: 'object', properties: { kind: { const: 'window', type: 'string' } } }])
  })

  it('refuses tools it does not list, and turns a driver failure into a tool error', async () => {
    const { replies, calls } = await talk([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'install_ffmpeg', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'click', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'no/such' },
    ])
    expect(calls.map(([name]) => name)).toEqual(['click'])
    expect(replies.find(reply => reply.id === 1).result).toEqual({ content: [{ type: 'text', text: 'Unknown tool: install_ffmpeg' }], isError: true })
    expect(replies.find(reply => reply.id === 2).result).toEqual({ content: [{ type: 'text', text: 'Cua Driver failed: X11 connection failed' }], isError: true })
    expect(replies.find(reply => reply.id === 3).error.code).toBe(-32601)
  })
})
