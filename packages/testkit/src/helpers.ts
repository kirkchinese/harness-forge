/** Pure helpers of the end-to-end runner. */
import { Document, isMap, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml'

/** One parsed `--json` event of a headless session. */
export interface HeadlessEvent {
  readonly type: string
  readonly [field: string]: unknown
}

/** Parse the JSON lines of a headless run's stdout; other lines (diagnostics) are skipped. */
export function parseEvents(stdout: string): HeadlessEvent[] {
  const events: HeadlessEvent[] = []
  for (const line of stdout.split(/\r?\n/u)) {
    if (!line.startsWith('{')) continue
    try {
      events.push(JSON.parse(line) as HeadlessEvent)
    } catch {
      // not an event
    }
  }
  return events
}

/** One line of the result table. */
export interface Outcome {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
  readonly ms: number
}

/** A short pass/fail table. */
export function renderTable(outcomes: readonly Outcome[]): string {
  const width = Math.max(...outcomes.map(outcome => outcome.name.length), 5)
  const lines = outcomes.map(outcome => `${outcome.ok ? 'PASS' : 'FAIL'}  ${outcome.name.padEnd(width)}  ${(outcome.ms / 1000).toFixed(1).padStart(5)}s  ${outcome.detail}`)
  const failed = outcomes.filter(outcome => !outcome.ok).length
  return [...lines, '', failed === 0 ? `${outcomes.length} checks passed` : `${failed} of ${outcomes.length} checks FAILED`].join('\n')
}

/** Row directives of the Web bundle (no `insert`) that the agent plane needs as they are. */
const AGENT_PLANE_DIRECTIVES = new Set(['agent-preset-registry'])

/**
 * The Web bundle's patch without what only serves the browser: its rows that bind the web server, the UI
 * connection or the signed-in account, and the client UI rows. What is left composes the agent plane (agent
 * presets, delegation, tools) over a headless profile, which has none of its own.
 */
export function agentPlanePatch(webPatch: string, webOnlyRows: ReadonlySet<string>): string {
  const source = parseDocument(webPatch)
  const kept: YAMLMap[] = []
  for (const item of (source.contents as YAMLSeq<YAMLMap>).items) {
    if (!isMap(item)) continue
    // A bare disable directive (`id` + `disabled`) stays.
    if (item.get('disabled') === true && item.items.length === 2) {
      kept.push(item)
      continue
    }
    // On DSH 0.3 the base bundle carries the preset registry disabled and the Web bundle enables it with its
    // default preset; a headless run without that default refuses to start.
    if (AGENT_PLANE_DIRECTIVES.has(String(item.get('id'))) && item.get('insert') === undefined) {
      kept.push(item)
      continue
    }
    const insert = item.get('insert')
    if (!isSeq(insert)) continue
    const rows = insert.items.filter(row => isMap(row) && !webOnlyRows.has(String(row.get('id'))) && !String(row.get('name')).startsWith('@deepseek-ai/dsh-client-'))
    if (rows.length === 0) continue
    const copy = item.clone() as YAMLMap
    ;(copy.get('insert') as YAMLSeq).items = rows
    kept.push(copy)
  }
  const out = new Document([])
  ;(out.contents as YAMLSeq).items = kept
  return out.toString({ lineWidth: 0 })
}

/**
 * One entry of a listing as the model received it, by its `name`. DSH 0.3 shows the model the head and tail of a
 * long tool result with the middle elided, so the listing as a whole is no longer JSON; the entry still is, when
 * it falls outside the elided part. Undefined when it is not there.
 */
export function listedEntry(listing: string, name: string): Record<string, unknown> | undefined {
  const start = listing.indexOf(`{"name":${JSON.stringify(name)}`)
  if (start < 0) return undefined
  let depth = 0
  let inString = false
  for (let index = start; index < listing.length; index++) {
    const char = listing[index]
    if (inString) {
      if (char === '\\') index++
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) {
      try {
        return JSON.parse(listing.slice(start, index + 1)) as Record<string, unknown>
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

/** The results of every call to `tool`, in order, with whether DSH reported the call as failed. */
export function toolResults(events: readonly HeadlessEvent[], tool: string): Array<{ readonly ok: boolean; readonly text: string }> {
  const calls = new Set(events.filter(event => event.type === 'tool_call' && event.tool === tool).map(event => event['callId']))
  return events
    .filter(event => event.type === 'tool_result' && calls.has(event['callId']))
    .map(event => ({ ok: event['status'] === 'completed', text: typeof event['result'] === 'string' ? event['result'] : JSON.stringify(event['result']) }))
}
