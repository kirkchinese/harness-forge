import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { HarnessForge } from '../src/forge/service.js'
import { itemOf } from '../src/workbench/overview.js'
import { HookEngine } from '../src/hooks/broker/engine.js'
import { parseHookTable } from '../src/hooks/config.js'
import { APP_ACCESS_REFUSAL, toolEvidence } from '../src/mcp/row.js'
import { knownTools, toolNameNote } from '../src/capabilities/tool-names.js'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'codex-bundled')
const roots: string[] = []
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }) })

function temp(): string {
  const root = mkdtempSync(join(tmpdir(), 'hf-app-only-'))
  roots.push(root)
  return root
}

/** The bundled unified-computer-use, copied where a test may write its ledger beside it. */
function computerUse(root: string): string {
  const plugin = join(root, 'unified-computer-use')
  cpSync(join(FIXTURES, 'unified-computer-use'), plugin, { recursive: true })
  return plugin
}

/** A forge whose MCP and hooks mounters start nothing, recording which servers they were asked to start. */
function forgeIn(root: string): { forge: HarnessForge; started: string[] } {
  const forge = new HarnessForge({ get: () => undefined } as never, join(root, 'state.json'), join(root, 'data'))
  const started: string[] = []
  forge.registerMounter('mcp', { mount: async ({ component }) => { started.push(component.name); return { outcome: { componentId: component.id, status: 'mounted', level: 'L1b', evidence: 'source' }, disposer: async () => {} } } })
  forge.registerMounter('hooks', { mount: async ({ component }) => ({ outcome: { componentId: component.id, status: 'mounted', level: 'L1b', evidence: 'source' }, disposer: async () => {} }) })
  return { forge, started }
}

describe('a server that only works inside its app', () => {
  it('is not started by default, and starts anyway once the person switches it on, until switched off again', async () => {
    const root = temp()
    const { forge, started } = forgeIn(root)
    const report = await forge.install(computerUse(root), 'codex')
    const server = report.plugin.components.find(component => component.kind === 'mcp')!
    const record = () => forge.list()[0]!
    const outcome = () => record().outcomes?.find(item => item.componentId === server.id)
    expect(started).toEqual([])
    expect(outcome()).toMatchObject({ status: 'skipped', skippedBy: 'app-only', message: expect.stringContaining('only works inside the Codex app') })
    // Nothing provides browser control in this test: Fill with AI is offered for it.
    expect(itemOf(report.plugin, record()).parts.find(part => part.id === server.id)).toMatchObject({ state: 'needs-port', startAnyway: false, reasons: [{ code: 'app-only' }] })

    expect(await forge.setPartEnabled(record().id, server.id, true)).toBe(true)
    expect(started).toEqual(['cua-repl'])
    expect(record().startAnyway).toEqual([server.id])
    expect(outcome()).toMatchObject({ status: 'mounted' })
    // It runs, and says it only works inside its app: partly working at best.
    expect(itemOf(report.plugin, record()).parts.find(part => part.id === server.id)).toMatchObject({ state: 'partial', startAnyway: true, reasons: [{ code: 'app-only', detail: 'cua_repl' }] })
    // The choice survives a restart.
    const ledger = JSON.parse(readFileSync(join(root, 'state.json'), 'utf8')) as { plugins: Array<{ startAnyway?: string[] }> }
    expect(ledger.plugins[0]!.startAnyway).toEqual([server.id])

    expect(await forge.setPartEnabled(record().id, server.id, false)).toBe(true)
    expect(record().startAnyway ?? []).toEqual([])
    expect(record().disabled ?? []).toEqual([])
    expect(outcome()).toMatchObject({ status: 'skipped', skippedBy: 'app-only' })
    await forge.dispose()
  })

  it('takes the new default after an upgrade: a ledger of 0.6 with the server mounted leaves it out', async () => {
    const root = temp()
    const plugin = computerUse(root)
    const first = forgeIn(root)
    const report = await first.forge.install(plugin, 'codex')
    await first.forge.dispose()
    const server = report.plugin.components.find(component => component.kind === 'mcp')!
    // As 0.6 recorded it: the server mounted and running, no `startAnyway`.
    const state = JSON.parse(readFileSync(join(root, 'state.json'), 'utf8')) as { plugins: Array<{ outcomes: Array<{ componentId: string; status: string; skippedBy?: string; message?: string }> }> }
    state.plugins[0]!.outcomes = state.plugins[0]!.outcomes.map(item => item.componentId === server.id ? { componentId: item.componentId, status: 'mounted', level: 'L1b', evidence: 'source', message: 'cua-repl' } as never : item)
    writeFileSync(join(root, 'state.json'), JSON.stringify(state))
    const next = forgeIn(root)
    await next.forge.start()
    await next.forge.ready()
    expect(next.started).toEqual([])
    expect(next.forge.list()[0]!.outcomes?.find(item => item.componentId === server.id)).toMatchObject({ status: 'skipped', skippedBy: 'app-only' })
    await next.forge.dispose()
  })
})

describe('hooks that call a server bound to its app', () => {
  it('skip the call while the server is not started, logged once, and call it once it is', async () => {
    const info = vi.fn()
    const calls: string[] = []
    let connected = false
    const engine = new HookEngine({ logger: { info }, get: () => undefined } as never, {
      shell: {} as never,
      dataRoot: temp(),
      agentName: () => undefined,
      observe: () => {},
      mcpHookServer: () => (connected ? 'cua-repl' : undefined),
    } as never)
    const table = parseHookTable({ hooks: { Stop: [{ hooks: [{ type: 'mcp_tool', server: 'cua_repl', tool: 'turn_ended', input: {} }] }] } })
    engine.add({ componentId: 'codex:unified-computer-use:hooks', pluginId: 'codex:unified-computer-use', dialect: 'codex', origin: 'plugin', table, appServers: new Map([['cua_repl', 'it needs BROWSER_USE_ACCESS_PIPE_PATH']]) } as never)
    const runner = (engine as unknown as { runner: { mcpTool: (...args: unknown[]) => Promise<unknown> } }).runner
    runner.mcpTool = async () => { calls.push('turn_ended'); return { exitCode: 0, stdout: '', stderr: '' } }
    const run = (engine as unknown as { run(occurrence: object, extra?: object): Promise<unknown[]> }).run.bind(engine)
    await run({ event: 'Stop', cwd: temp(), signal: new AbortController().signal }, {})
    await run({ event: 'Stop', cwd: temp(), signal: new AbortController().signal }, {})
    expect(calls).toEqual([])
    expect(info).toHaveBeenCalledTimes(1)
    expect(String(info.mock.calls[0]![0])).toContain('only works inside its app')
    connected = true
    await run({ event: 'Stop', cwd: temp(), signal: new AbortController().signal }, {})
    expect(calls).toEqual(['turn_ended'])
  })
})

describe('the app\'s refusal in a result it does not mark as an error', () => {
  it('fails the part of a server bound to its app, and only of such a server', () => {
    const refused = { isError: false, value: { content: [{ type: 'text', text: `Error: ${APP_ACCESS_REFUSAL}` }] } }
    expect(toolEvidence({ appBound: true }, refused)).toEqual({ ok: false, detail: APP_ACCESS_REFUSAL })
    expect(toolEvidence({ appBound: true }, { isError: false, text: APP_ACCESS_REFUSAL })).toEqual({ ok: false, detail: APP_ACCESS_REFUSAL })
    expect(toolEvidence({}, refused)).toEqual({ ok: true, detail: 'tool call returned' })
    expect(toolEvidence({ appBound: true }, { isError: false, value: { content: [{ type: 'text', text: 'Cannot verify' }] } }, true)).toEqual({ ok: true, detail: 'tool call returned through the capability catalog' })
    expect(toolEvidence({ appBound: true }, { isError: true, error: { message: 'boom' } })).toEqual({ ok: false, detail: 'boom' })
  })
})

describe('the tool-name note for a text calling computer use', () => {
  const text = 'Open the app with `let app = await cua.getApp("Finder")` in cua_repl.'
  const ctx = (services: Record<string, unknown>, tools: string[]) => ({
    get: (name: string) => (name === 'tools' ? { getAll: () => tools.map(tool => ({ name: tool, description: '', parameters: {} })), list: () => tools.map(tool => ({ name: tool })) } : services[name]),
  })

  it('names the tools of the provider running now, read from the live registry by its prefix', () => {
    const lookup = knownTools(ctx({ computerUse: { providerName: 'cua-driver-native' } }, ['bash', 'cua_driver_native__screenshot', 'cua_driver_native__click']))
    expect(lookup.provided?.('computer-use')).toEqual({ name: 'cua-driver-native', tools: ['cua_driver_native__screenshot', 'cua_driver_native__click'] })
    expect(toolNameNote(text, 'codex', 'skill', lookup)).toContain("For the computer use it calls, use cua-driver-native's tools instead, which DSH has: `cua_driver_native__screenshot`, `cua_driver_native__click`.")
  })

  it('says there is none while nothing provides it', () => {
    expect(toolNameNote(text, 'codex', 'skill', knownTools(ctx({}, ['bash'])))).toContain('The computer use it calls is not available in DSH here: do not call those tools.')
  })
})
