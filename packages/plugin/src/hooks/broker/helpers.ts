/**
 * Plain helpers the hook broker's parts share.
 * @module @kirkchinese/harness-forge
 */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionLike } from './types.js'

/**
 * The structured error identity DSH's hook bridges record on a denied (`tools/pre-execute` `deny`) or blocked
 * (`tools/post-execute` `block`) call: `HOOK_ERROR_NAME`, `HOOK_DENIED` and `HOOK_BLOCKED` of
 * `@deepseek-ai/dsh-hook-protocol` 0.3 (`errors.ts`), attached as `info` by `dsh-hooks-claude-code`. Copied rather
 * than imported: the 0.2.2 releases do not export them, and `info` itself is a `ToolErrorInfo` every release since
 * 0.2.2-rc.3 copies onto the failed result (`dsh-tools` `pipeline.ts`), so a plain object works on all of them.
 */
const HOOK_ERROR_NAME = 'HookError'
const HOOK_DENIED = 'HOOK_DENIED'
const HOOK_BLOCKED = 'HOOK_BLOCKED'

/** A `tools/pre-execute` denial that a hook (or a mod's `tool.check`) decided. */
export function hookDenial(reason: string): { kind: 'deny'; reason: string; info: { name: string; code: string } } {
  return { kind: 'deny', reason, info: { name: HOOK_ERROR_NAME, code: HOOK_DENIED } }
}

/** The `info` of a `tools/post-execute` `block` a hook decided. */
export function hookBlockInfo(): { name: string; code: string } {
  return { name: HOOK_ERROR_NAME, code: HOOK_BLOCKED }
}

/** The text of the last assistant message in a session. */
export function lastAssistantText(session: SessionLike): string | null {
  const events = session.snapshotEvents()
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type !== 'assistant/message') continue
    const message = isRecord(event.data) && isRecord(event.data['message']) ? event.data['message'] : {}
    const text = Array.isArray(message['content'])
      ? message['content'].filter(isRecord).filter(block => block['type'] === 'text').map(block => String(block['text'] ?? '')).join('')
      : ''
    if (text.length > 0) return text
  }
  return null
}

export function textOf(content: readonly ContentBlock[]): string {
  return content.filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text').map(block => block.text).join('')
}


export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
