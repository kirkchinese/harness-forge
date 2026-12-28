import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { HarnessForge } from '../src/forge/service.js'
import { callFailure, countsAsFailure, repeatOf } from '../src/forge/repeated.js'
import { itemOf } from '../src/workbench/overview.js'
import { toolEvidence } from '../src/mcp/row.js'

const roots: string[] = []
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }) })

function temp(): string {
  const root = mkdtempSync(join(tmpdir(), 'hf-repeated-'))
  roots.push(root)
  return root
}

const at = '2026-12-27T00:00:00Z'
const ACCESS = 'Cannot verify browser access without the current turn'
/** What chrome-devtools-mcp answers `list_pages` on a machine without Chrome (the live matrix, 2026-12-27). */
const CHROME = 'Could not find Google Chrome executable for channel \'stable\''
const PAGES = 'tool:mcp__plugin_pages_pages__list_pages'
const VERSION = 'tool:mcp__plugin_pages_pages__version'
/** Wrong arguments, as each layer words them: JSON-RPC through DSH's MCP client, the MCP SDK's validation, DSH's own. */
const WRONG = [
  'MCP tool "list_pages" failed: JSON-RPC error -32602: Invalid params',
  'MCP error -32602: Input validation error: Invalid arguments for tool list_pages: [{"path":["pageIdx"],"message":"Required"}]',
  'invalid arguments: pageIdx: expected number',
]

/** A Claude Code plugin with one MCP server and one Stop hook. */
function pages(root: string): string {
  const plugin = join(root, 'pages')
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
  mkdirSync(join(plugin, 'hooks'), { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'pages', license: 'MIT' }))
  writeFileSync(join(plugin, '.mcp.json'), JSON.stringify({ mcpServers: { pages: { command: 'node', args: ['server.mjs'] } } }))
  writeFileSync(join(plugin, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } }))
  return plugin
}

/** A forge whose MCP and hooks mounters start nothing, with the plugin migrated, its parts and their records. */
async function migrated(root: string, plugin: string, source: 'claude-code' | 'codex') {
  const forge = new HarnessForge({ get: () => undefined } as never, join(root, 'state.json'), join(root, 'data'))
  for (const kind of ['mcp', 'hooks'] as const) {
    forge.registerMounter(kind, { mount: async ({ component }) => ({ outcome: { componentId: component.id, status: 'mounted', level: 'L1b', evidence: 'source' }, disposer: async () => {} }) })
  }
  const report = await forge.install(plugin, source)
  const server = report.plugin.components.find(component => component.kind === 'mcp')!
  const record = () => forge.list()[0]!
  return {
    forge,
    server,
    hooks: report.plugin.components.find(component => component.kind === 'hooks'),
    record,
    outcome: (id = server.id) => record().outcomes?.find(item => item.componentId === id),
    part: (id = server.id) => itemOf(report.plugin, record()).parts.find(part => part.id === id)!,
    /** What Diagnostics lists as failed to start or run. */
    diagnosed: () => (record().mounts ?? []).filter(mount => mount.status === 'failed').map(mount => mount.error),
  }
}

describe('a tool that fails the same way every time', () => {
  it('is recorded as a repeat on its second identical failure, and withdrawn once the tool answers', () => {
    const failed = { signal: 'tool:js', ok: false, at, detail: ACCESS }
    expect(repeatOf(failed, undefined)).toEqual({})
    expect(repeatOf(failed, { ...failed, detail: 'TypeError: x is undefined' })).toEqual({})
    expect(repeatOf(failed, failed)).toEqual({ add: { signal: 'tool:js:repeated', ok: false, at, detail: ACCESS } })
    expect(repeatOf({ ...failed, ok: true, detail: 'tool call returned' }, failed)).toEqual({ clear: 'tool:js:repeated' })
    // Only a tool's calls: a hook that failed twice is two runs of its own.
    expect(repeatOf({ ...failed, signal: 'hook:Stop' }, { ...failed, signal: 'hook:Stop' })).toEqual({})
  })
})

describe('a tool call that returns an error', () => {
  it('leaves its server working, with a quiet note, and the tool\'s next answer withdraws the note', async () => {
    const { forge, server, part, outcome, diagnosed } = await migrated(temp(), pages(temp()), 'claude-code')
    try {
      expect(part()).toMatchObject({ state: 'works', checked: false, reasons: [] })
      forge.observe(server.id, PAGES, false, CHROME)
      expect(outcome()).toMatchObject({ status: 'verified' })
      expect(diagnosed()).toEqual([])
      expect(part()).toMatchObject({ state: 'works', checked: true, reasons: [], notes: [{ code: 'tool-call-failed', tool: 'mcp__plugin_pages_pages__list_pages', detail: CHROME }] })
      forge.observe(server.id, PAGES, true, 'tool call returned')
      expect(part()).toMatchObject({ state: 'works', checked: true, reasons: [] })
      expect(part().notes).toBeUndefined()
    } finally {
      await forge.dispose()
    }
  })

  it('fails the part once the same tool fails twice in a row with the same words while no other tool has answered', async () => {
    const { forge, server, part, outcome, diagnosed } = await migrated(temp(), pages(temp()), 'claude-code')
    try {
      forge.observe(server.id, PAGES, false, CHROME)
      forge.observe(server.id, PAGES, false, CHROME)
      expect(outcome()).toMatchObject({ status: 'failed' })
      expect(part()).toMatchObject({ state: 'failed', checked: true, reasons: [{ code: 'run-failed', detail: CHROME }] })
      expect(part().notes).toBeUndefined()
      // Diagnostics names the repeat, not the single call it repeats.
      expect(diagnosed()).toEqual([`${PAGES}:repeated: ${CHROME}`])
      // The tool's next answer withdraws the repeat.
      forge.observe(server.id, PAGES, true, 'tool call returned')
      expect(part()).toMatchObject({ state: 'works', checked: true, reasons: [] })
      expect(diagnosed()).toEqual([])
    } finally {
      await forge.dispose()
    }
  })

  it('works in part, in the server\'s own words, while another tool of the server has answered', async () => {
    const { forge, server, part } = await migrated(temp(), pages(temp()), 'claude-code')
    try {
      forge.observe(server.id, VERSION, true, 'tool call returned')
      forge.observe(server.id, PAGES, false, CHROME)
      expect(part()).toMatchObject({ state: 'works', checked: true, reasons: [], notes: [{ code: 'tool-call-failed', detail: CHROME }] })
      forge.observe(server.id, PAGES, false, CHROME)
      expect(part()).toMatchObject({ state: 'partial', checked: true, reasons: [{ code: 'run-failed', detail: CHROME }] })
    } finally {
      await forge.dispose()
    }
  })

  it('does not repeat in other words: two different errors are two notes\' worth, not a failure', async () => {
    const { forge, server, part, outcome } = await migrated(temp(), pages(temp()), 'claude-code')
    try {
      forge.observe(server.id, PAGES, false, 'ENOENT: no such file or directory, open \'a.png\'')
      forge.observe(server.id, PAGES, false, CHROME)
      expect(outcome()).toMatchObject({ status: 'verified' })
      expect(part()).toMatchObject({ state: 'works', notes: [{ code: 'tool-call-failed', detail: CHROME }] })
    } finally {
      await forge.dispose()
    }
  })

  it('never counts wrong arguments as a repeat: they are the model\'s mistake', async () => {
    for (const words of WRONG) {
      const { forge, server, part, outcome, diagnosed } = await migrated(temp(), pages(temp()), 'claude-code')
      try {
        forge.observe(server.id, PAGES, false, words)
        forge.observe(server.id, PAGES, false, words)
        forge.observe(server.id, PAGES, false, words)
        expect(outcome()).toMatchObject({ status: 'verified' })
        expect(diagnosed()).toEqual([])
        expect(part()).toMatchObject({ state: 'works', checked: true, reasons: [], notes: [{ code: 'tool-call-failed', detail: words }] })
      } finally {
        await forge.dispose()
      }
    }
    const failed = { signal: PAGES, ok: false, at, detail: WRONG[0]! }
    expect(repeatOf(failed, failed)).toEqual({})
    // DSH's own code for them says so when its words do not.
    expect(callFailure({ message: 'pageIdx: expected number', info: { code: 'INVALID_ARGS' } })).toBe('invalid arguments: pageIdx: expected number')
    expect(callFailure({ message: WRONG[2]!, info: { code: 'INVALID_ARGS' } })).toBe(WRONG[2])
    expect(callFailure({ message: CHROME, info: { code: 'MCP_TOOL_ERROR' } })).toBe(CHROME)
    expect(toolEvidence({}, { isError: true, error: { message: 'pageIdx: expected number', info: { code: 'INVALID_ARGS' } } })).toEqual({ ok: false, detail: 'invalid arguments: pageIdx: expected number' })
  })

  it('reads an OpenCode plugin\'s tools the same way, as the OpenCode row and its runtime both record them', () => {
    expect(countsAsFailure({ signal: 'tool:opencode_search', ok: false, at, detail: 'boom' })).toBe(false)
    expect(countsAsFailure({ signal: 'opencode:tool:search', ok: false, at, detail: 'boom' })).toBe(false)
    expect(countsAsFailure({ signal: 'tool:opencode_search:repeated', ok: false, at, detail: 'boom' })).toBe(true)
    // The runtime's record of the same call does not repeat a second time.
    const runtime = { signal: 'opencode:tool:search', ok: false, at, detail: 'boom' }
    expect(repeatOf(runtime, runtime)).toEqual({})
  })
})

describe('other signals and servers bound to their app keep their rules', () => {
  it('fails the part on a hook\'s or a sign-in\'s single failed run, and Diagnostics lists only that', async () => {
    const { forge, server, hooks, part, outcome, diagnosed } = await migrated(temp(), pages(temp()), 'claude-code')
    try {
      forge.observe(hooks!.id, 'Stop', false, 'echo exited 1')
      expect(outcome(hooks!.id)).toMatchObject({ status: 'failed' })
      expect(part(hooks!.id)).toMatchObject({ state: 'failed', reasons: [{ code: 'run-failed', detail: 'echo exited 1' }] })
      forge.observe(server.id, PAGES, false, CHROME)
      forge.observe(server.id, 'sign-in', false, 'sign-in failed: boom')
      expect(outcome()).toMatchObject({ status: 'failed' })
      // The tool answered, if with an error: the server works in part; its call stays a note.
      expect(part()).toMatchObject({ state: 'partial', reasons: [{ code: 'run-failed', detail: 'sign-in failed: boom' }], notes: [{ code: 'tool-call-failed', detail: CHROME }] })
      expect(diagnosed()).toEqual(expect.arrayContaining(['Stop: echo exited 1', 'sign-in: sign-in failed: boom']))
      expect(diagnosed()).toHaveLength(2)
    } finally {
      await forge.dispose()
    }
  })

  it('reads a server bound to its app, started anyway, strictly: its single failed call fails it', async () => {
    const root = temp()
    const plugin = join(root, 'unified-computer-use')
    cpSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'codex-bundled', 'unified-computer-use'), plugin, { recursive: true })
    const { forge, server, record, part, outcome, diagnosed } = await migrated(root, plugin, 'codex')
    try {
      expect(await forge.setPartEnabled(record().id, server.id, true)).toBe(true)
      forge.observe(server.id, 'tool:mcp__cua_repl__js', false, ACCESS)
      expect(outcome()).toMatchObject({ status: 'failed' })
      expect(part()).toMatchObject({ state: 'failed', startAnyway: true, reasons: [{ code: 'app-only' }, { code: 'run-failed', detail: ACCESS }] })
      expect(part().notes).toBeUndefined()
      expect(diagnosed()).toEqual([`tool:mcp__cua_repl__js: ${ACCESS}`])
    } finally {
      await forge.dispose()
    }
  })
})
