/**
 * What a tool's calls say about its server. A call that returns an error is not evidence that the server does not
 * work: the model passed a wrong argument, a file is missing, Chrome is not installed. A tool's failed call is
 * therefore a note on its part (`tool-call-failed`), withdrawn by its next answer, and fails the part only once the
 * tool fails the same way twice in a row. The ledger records that repeat as a signal of its own beside the tool's
 * (`tool:js` → `tool:js:repeated`), with the server's own words, and withdraws it once that tool answers. Wrong
 * arguments are the model's mistake, never a repeat. The overview reads a repeat as `partial` while another tool of
 * the server has answered and `failed` while none has (`workbench/overview.ts`). A server bound to its app and started
 * anyway is read strictly: each of its failed calls counts.
 * @module @kirkchinese/harness-forge
 */
import type { Observation } from '@kirkchinese/harness-forge-core'

/** The suffix of a repeated failure's signal. */
export const REPEATED_SIGNAL = ':repeated'

/** One tool's calls, as the MCP and OpenCode rows record them (`tool:<name>`). */
const CALL_SIGNAL = /^tool:(.+)$/u
/** OpenCode's runtime records the same calls of a plugin's own tools again, under its own names. */
const RUNTIME_CALL_SIGNAL = /^opencode:tool:/u

/**
 * The words of a call whose arguments were wrong: JSON-RPC's invalid params (-32602), the MCP SDK's validation texts
 * ("Invalid arguments for tool", "Input validation error"), DSH's own `ToolArgsError` (`INVALID_ARGS`, "invalid
 * arguments: …").
 */
const WRONG_ARGUMENTS = /(?<!\d)-32602(?!\d)|\binvalid arguments\b|\binput validation error\b|\bINVALID_ARGS\b/iu

/** The tool a row's signal records calls of (`tool:<name>` → `<name>`); undefined for any other signal. */
export function callOf(signal: string): string | undefined {
  return signal.endsWith(REPEATED_SIGNAL) ? undefined : CALL_SIGNAL.exec(signal)?.[1]
}

/** Whether a failed call's words say its arguments were wrong. */
export function wrongArguments(detail: string | undefined): boolean {
  return detail !== undefined && WRONG_ARGUMENTS.test(detail)
}

/**
 * The words a failed tool call is recorded with: its message, said to be about its arguments when DSH's code says so
 * (`INVALID_ARGS`) and the message does not.
 */
export function callFailure(error: { readonly message?: string; readonly info?: { readonly code?: string } } | undefined): string {
  const message = error?.message ?? 'tool call failed'
  return error?.info?.code === 'INVALID_ARGS' && !wrongArguments(message) ? `invalid arguments: ${message}` : message
}

/**
 * Whether an observation fails its part: any failed one but a tool's call, which only a repeat makes count; under
 * `strict` (a server bound to its app, started anyway) every one.
 */
export function countsAsFailure(observation: Observation, strict = false): boolean {
  if (observation.ok) return false
  return strict || (callOf(observation.signal) === undefined && !RUNTIME_CALL_SIGNAL.test(observation.signal))
}

/**
 * What one new observation adds or withdraws: a failure that repeats the last one of its tool word for word records
 * `<signal>:repeated`, unless its arguments were wrong; a success withdraws it.
 * @param previous - the newest observation of the same signal before this one.
 */
export function repeatOf(observation: Observation, previous: Observation | undefined): { readonly add?: Observation; readonly clear?: string } {
  if (callOf(observation.signal) === undefined) return {}
  const signal = `${observation.signal}${REPEATED_SIGNAL}`
  if (observation.ok) return { clear: signal }
  if (wrongArguments(observation.detail)) return {}
  if (previous === undefined || previous.ok || previous.detail === undefined || previous.detail !== observation.detail) return {}
  return { add: { signal, ok: false, at: observation.at, detail: observation.detail } }
}
