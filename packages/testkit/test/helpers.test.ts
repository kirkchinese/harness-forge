import { describe, expect, it } from 'vitest'
import { agentPlanePatch, listedEntry, parseEvents, renderTable, toolResults } from '../src/helpers.ts'

describe('parseEvents', () => {
  it('keeps JSON lines and skips diagnostics and broken lines', () => {
    const events = parseEvents('dsh: booting\n{"type":"session","sessionId":"s"}\n{"type":"oops"\r\n{"type":"final"}\n')
    expect(events.map(event => event.type)).toEqual(['session', 'final'])
  })
})

describe('toolResults', () => {
  const events = [
    { type: 'tool_call', callId: 'a', tool: 'bash' },
    { type: 'tool_call', callId: 'b', tool: 'skill' },
    { type: 'tool_result', callId: 'b', status: 'completed', result: 'loaded' },
    { type: 'tool_result', callId: 'a', status: 'error', result: { message: 'denied' } },
  ]

  it('pairs results with their calls by id, in result order, and reports failures', () => {
    expect(toolResults(events, 'bash')).toEqual([{ ok: false, text: '{"message":"denied"}' }])
    expect(toolResults(events, 'skill')).toEqual([{ ok: true, text: 'loaded' }])
    expect(toolResults(events, 'none')).toEqual([])
  })
})

describe('renderTable', () => {
  it('marks failures and counts them', () => {
    const table = renderTable([
      { name: 'skill', ok: true, detail: 'loaded', ms: 1500 },
      { name: 'hook-deny', ok: false, detail: 'ran anyway', ms: 20 },
    ])
    expect(table).toContain('PASS  skill     ')
    expect(table).toContain('FAIL  hook-deny')
    expect(table).toContain('1 of 2 checks FAILED')
  })
})

describe('agentPlanePatch', () => {
  const patch = `
- id: system-prompt
  disabled: true
- insert:
    - id: webserver
      name: '@deepseek-ai/dsh-web-server'
    - id: ui-chat
      name: '@deepseek-ai/dsh-client-ui-chat'
    - id: workspace
      name: '@deepseek-ai/dsh-workspace'
      config:
        root: !!js process.cwd()
- insert:
    - id: session-controller
      name: '@deepseek-ai/dsh-session-controller'
`

  it('drops browser-only and client rows and keeps disables and the rest, with its expressions', () => {
    const out = agentPlanePatch(patch, new Set(['webserver', 'session-controller']))
    expect(out).toContain('id: system-prompt')
    expect(out).toContain('id: workspace')
    expect(out).toContain('!!js process.cwd()')
    expect(out).not.toContain('webserver')
    expect(out).not.toContain('ui-chat')
    expect(out).not.toContain('session-controller')
  })

  it('keeps the directive that enables the preset registry with its default preset (DSH 0.3)', () => {
    const out = agentPlanePatch(`${patch}
- id: agent-preset-registry
  disabled: false
  config:
    default: standard
- id: session-query-sqlite
  config:
    path: ':memory:'
`, new Set(['webserver', 'session-controller']))
    expect(out).toContain('id: agent-preset-registry')
    expect(out).toContain('default: standard')
    expect(out).not.toContain('session-query-sqlite')
  })
})

describe('listedEntry', () => {
  it('reads one entry of a listing whose middle DSH elided', () => {
    const head = '{"entries":[{"name":"a","enabled":false,"description":"has {braces} and a \\"quote\\""},{"name":"noop","enabled":true,"rows":[{"rowId":"x"}]},{"name":"b","description":"cut her'
    const listing = `${head}\n\n[...]\n\nlater"}],"total":3}`
    expect(() => JSON.parse(listing)).toThrow()
    expect(listedEntry(listing, 'noop')).toEqual({ name: 'noop', enabled: true, rows: [{ rowId: 'x' }] })
    expect(listedEntry(listing, 'a')).toEqual({ name: 'a', enabled: false, description: 'has {braces} and a "quote"' })
    expect(listedEntry(listing, 'missing')).toBeUndefined()
    // An entry cut by the elision is not guessed at.
    expect(listedEntry(listing, 'b')).toBeUndefined()
  })
})
