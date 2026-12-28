/**
 * Diagnostics after edits, as Claude Code gives them: "After each file edit, it automatically reports type errors
 * and warnings" (https://code.claude.com/docs/en/tools-reference.md#lsp-tool-behavior); "the conversation shows only
 * the `Found N new diagnostic issues` summary" and the model receives "the errors and warnings the server reports"
 * that its edit introduced (https://code.claude.com/docs/en/plugins/code-intelligence.md). So only new problems are
 * told: what the server reports for the edited text, less what it reported for the text before the edit (a problem
 * is the same when its severity, source, code and message are; lines move with edits). A server whose
 * `diagnostics` is `false` is not asked. Information and hints are not problems (typescript-language-server reports an
 * unused name as a hint, which an editor fades): only errors, warnings and diagnostics of no severity, which LSP leaves
 * to the client, are told. The wording of Claude Code's own message is not documented beyond that summary line.
 * @module @kirkchinese/harness-forge/lsp
 */
import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Diagnostic, LanguageServer } from './server.js'
import type { DeclaredServer, LspServers } from './servers.js'
import { diagnosticLine, MAX_CHARS } from './tool.js'

/** How long an edit's result waits for the server before the diagnostics are delivered later instead. */
export const EDIT_WAIT_MS = 4_000
/** How long a late delivery waits at most. */
export const LATE_WAIT_MS = 30_000
/** The most problems one report lists; the whole report, tags included, has at most the tool's `MAX_CHARS`. */
const MAX_REPORTED = 50
const OPEN = '<new-diagnostics>\n'
const CLOSE = '\n</new-diagnostics>'
/** Room kept for the line that says how many problems were left out. */
const OMITTED_ROOM = 40

/** The files a DSH edit tool call writes, resolved against the working directory; deleted files are left out. */
export function editedFiles(tool: string, args: unknown, cwd: string): string[] {
  const raw = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
  const at = (value: unknown): string[] => (typeof value === 'string' && value.length > 0 ? [resolve(cwd, value)] : [])
  switch (tool) {
    case 'write':
    case 'edit':
      return at(raw['file_path'] ?? raw['path'])
    case 'str_replace_editor':
      return raw['command'] === 'view' ? [] : at(raw['path'])
    case 'apply_patch': {
      // `*** Add File: p`, `*** Update File: p` and its `*** Move to: p` (the file it ends as).
      const files: string[] = []
      const text = typeof raw['input'] === 'string' ? raw['input'] : ''
      for (const line of text.split(/\r?\n/u)) {
        const header = /^\*\*\* (Add File|Update File|Move to): (.+)$/u.exec(line.trimEnd())
        if (header === null) continue
        if (header[1] === 'Move to') files.pop()
        files.push(resolve(cwd, header[2]!.trim()))
      }
      return [...new Set(files)]
    }
    default:
      return []
  }
}

function key(item: Diagnostic): string {
  return JSON.stringify([item.severity ?? 1, item.source ?? '', item.code ?? '', item.message])
}

/** LSP's `DiagnosticSeverity.Warning`: errors (1) and warnings (2) are told, information (3) and hints (4) not. */
const WARNING = 2

/** The errors and warnings in `after` that `before` does not have, counted as a multiset. */
export function newDiagnostics(before: readonly Diagnostic[], after: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Map<string, number>()
  for (const item of before) seen.set(key(item), (seen.get(key(item)) ?? 0) + 1)
  return after.filter((item) => {
    if (item.severity !== undefined && item.severity > WARNING) return false
    const count = seen.get(key(item)) ?? 0
    if (count === 0) return true
    seen.set(key(item), count - 1)
    return false
  })
}

/**
 * The report the model reads: Claude Code's summary line, then each new problem by file, as many as fit
 * {@link MAX_REPORTED} and the tool's `MAX_CHARS`, then how many were left out. It comes with every edit.
 */
export function diagnosticsReport(found: ReadonlyArray<{ readonly file: string; readonly items: readonly Diagnostic[] }>, cwd: string): string | undefined {
  const files = found.filter(entry => entry.items.length > 0)
  const total = files.reduce((sum, entry) => sum + entry.items.length, 0)
  if (total === 0) return undefined
  const lines = [`Found ${String(total)} new diagnostic issue${total === 1 ? '' : 's'} in ${String(files.length)} file${files.length === 1 ? '' : 's'}:`]
  const budget = MAX_CHARS - OPEN.length - CLOSE.length - OMITTED_ROOM
  let length = lines[0]!.length
  let listed = 0
  report: for (const entry of files) {
    const rel = relative(cwd, entry.file)
    const header = `${rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : entry.file}:`
    let headed = false
    for (const item of entry.items) {
      const line = `  ${diagnosticLine(item)}`
      const needed = line.length + 1 + (headed ? 0 : header.length + 1)
      if (listed >= MAX_REPORTED || length + needed > budget) break report
      if (!headed) lines.push(header)
      headed = true
      lines.push(line)
      length += needed
      listed++
    }
  }
  if (listed < total) lines.push(`… ${String(total - listed)} more not shown`)
  return `${OPEN}${lines.join('\n')}${CLOSE}`
}

/** What a file held before an edit, read when the call was about to run. */
export interface BeforeEdit {
  readonly file: string
  readonly text: string | undefined
}

/** Read the files a call is about to edit that a server handles with diagnostics on, in a workspace it may run in. */
export function beforeEdit(servers: LspServers, tool: string, args: unknown, cwd: string): BeforeEdit[] {
  return editedFiles(tool, args, cwd).filter((file) => {
    const declared = servers.handlerOf(file)
    return declared?.config.diagnostics === true && servers.permits(declared, cwd, file)
  }).map((file) => {
    let text: string | undefined
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      text = undefined
    }
    return { file, text }
  })
}

/**
 * The new problems of the edited files: each server is given the text before the edit (unless it already has it
 * and reported on it), then the edited text, and what it reports for each is compared. Resolves within `timeoutMs`
 * per step; a server that does not answer in time contributes nothing.
 */
export async function diagnoseEdit(servers: LspServers, edits: readonly BeforeEdit[], cwd: string, timeoutMs: number): Promise<Array<{ file: string; items: Diagnostic[] }>> {
  const results = await Promise.all(edits.map(async ({ file, text }) => {
    const declared: DeclaredServer | undefined = servers.handlerOf(file)
    // Trust taken back since the edit began: no server starts.
    if (declared === undefined || !declared.config.diagnostics || !servers.permits(declared, cwd, file)) return { file, items: [] }
    const server: LanguageServer = servers.instance(declared, cwd, file)
    let after: string
    try {
      after = readFileSync(file, 'utf8')
    } catch {
      return { file, items: [] }
    }
    try {
      let baseline: readonly Diagnostic[] = []
      if (text !== undefined) {
        const mark = server.publications
        const opened = await server.sync(file, text)
        const known = server.diagnosticsOf(opened.uri)
        if (opened.changed || known === undefined) {
          if (await server.waitForDiagnostics(opened.uri, mark, opened.version, timeoutMs)) baseline = server.diagnosticsOf(opened.uri)?.items ?? []
        } else baseline = known.items
      }
      const mark = server.publications
      const changed = await server.sync(file, after)
      server.saved(changed.uri)
      if (!changed.changed && server.diagnosticsOf(changed.uri) !== undefined) return { file, items: newDiagnostics(baseline, server.diagnosticsOf(changed.uri)!.items) }
      if (!await server.waitForDiagnostics(changed.uri, mark, changed.version, timeoutMs)) return { file, items: [] }
      return { file, items: newDiagnostics(baseline, server.diagnosticsOf(changed.uri)?.items ?? []) }
    } catch {
      // A server that cannot start says so on the LSP tool and in the part's state; an edit goes on without it.
      return { file, items: [] }
    }
  }))
  return results
}
