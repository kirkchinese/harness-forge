/**
 * A mod hooking `tool.call` sees every tool's result as the foreign harness gives it (`foreignResponse`): an object for
 * a skill, a read, an edit, a shell command. The hooks hand it back as a copy (it crosses their runtime as JSON), and a
 * copy no hook changed must not be taken for a change: the model then read the JSON of the object where the tool's own
 * text was (claude-security's mod hooks `tool.call`, and its skills answered `{"name":…,"provider":…,"content":…}`).
 */
import { describe, expect, it } from 'vitest'
import { ModTools } from '../src/mods/service/tools.js'
import type { PendingCall, ToolExec, ToolResult } from '../src/mods/service/types.js'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

/** One finished call whose hooks answer with `answer` of what ran beneath them, as a copy. */
async function settle(exec: Pick<ToolExec, 'name' | 'arguments'>, result: ToolResult, answer: (beneath: Record<string, unknown>) => Record<string, unknown>): Promise<unknown> {
  const calls = new Map<string, PendingCall>()
  const tools = new ModTools({ sessionOf: () => ({ session: { calls, surfaces: { invalidate: () => undefined } } }) } as never)
  const beneath = deferred<Record<string, unknown>>()
  const pending: PendingCall = { input: { tool: exec.name }, reached: deferred(), beneath, isBeneathSettled: false }
  pending.chain = beneath.promise.then(value => answer(JSON.parse(JSON.stringify(value)) as Record<string, unknown>))
  calls.set('call-1', pending)
  return tools.postExecute({ ...exec, callId: 'call-1', agent: {}, signal: new AbortController().signal } as ToolExec, result, async () => ({ kind: 'accept' }) as never)
}

const SKILL_TEXT = '<skill_content name="threat-model">\n<skill_instructions>\nDo it.\n</skill_instructions>\n</skill_content>'
const SKILL = {
  isError: false,
  value: { name: 'threat-model', provider: 'harness-forge', resourceBase: { kind: 'directory', path: '/plugin/skills/threat-model' }, content: 'Do it.' },
  content: [{ type: 'text', text: SKILL_TEXT }],
}

describe('a tool result that went through the mods', () => {
  it('stays the tool\'s own text when no hook changed an object result', async () => {
    expect(await settle({ name: 'skill', arguments: { name: 'threat-model' } }, SKILL, beneath => beneath)).toEqual({ kind: 'accept' })
  })

  it('stays when no hook changed a read, whose foreign result holds a missing line number', async () => {
    const read = { isError: false, value: { path: '/a', lines: [{ text: 'x' }], totalLines: 1 }, content: [{ type: 'text', text: '1\tx' }] }
    expect(await settle({ name: 'read', arguments: { file_path: '/a' } }, read, beneath => beneath)).toEqual({ kind: 'accept' })
  })

  it('is the text a hook answered when one changed it', async () => {
    const changed = await settle({ name: 'skill', arguments: { name: 'threat-model' } }, SKILL, beneath => ({ ...beneath, result: 'redacted' }))
    expect(changed).toEqual({ kind: 'accept', content: [{ type: 'text', text: 'redacted' }] })
    const object = await settle({ name: 'skill', arguments: { name: 'threat-model' } }, SKILL, beneath => ({ ...beneath, result: { note: 'x' } }))
    expect(object).toEqual({ kind: 'accept', content: [{ type: 'text', text: '{"note":"x"}' }] })
  })
})
