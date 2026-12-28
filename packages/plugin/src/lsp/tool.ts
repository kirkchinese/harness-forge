/**
 * The `LSP` tool: Claude Code's code intelligence tool (https://code.claude.com/docs/en/tools-reference.md#lsp-tool-
 * behavior) over the language servers migrated plugins declare. The documented operations: "Jump to a symbol's
 * definition", "Find all references to a symbol", "Get type information at a position", "List symbols in a file",
 * "Search for a symbol by name across the workspace", "Find implementations of an interface", "Trace call
 * hierarchies", and the errors and warnings of a file. The operation names are the LSP requests they make; Claude
 * Code documents no input schema for its tool, so these parameters are Harness Forge's own. It is read-only, and
 * "returns an error result for each LSP call on a file whose language server it can't start". Lines and characters
 * are 1-based, as an editor shows them (LSP's are 0-based); output is bounded.
 * @module @kirkchinese/harness-forge/lsp
 */
import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Diagnostic, LanguageServer } from './server.js'
import type { LspServers } from './servers.js'

/** The tool's name: Claude Code's, which no DSH tool has. */
export const LSP_TOOL = 'LSP'

export const OPERATIONS = [
  'goToDefinition',
  'findReferences',
  'hover',
  'documentSymbol',
  'workspaceSymbol',
  'goToImplementation',
  'prepareCallHierarchy',
  'incomingCalls',
  'outgoingCalls',
  'diagnostics',
] as const

export type Operation = typeof OPERATIONS[number]

/** Operations that read a position in the file. */
const AT_POSITION: ReadonlySet<Operation> = new Set(['goToDefinition', 'findReferences', 'hover', 'goToImplementation', 'prepareCallHierarchy', 'incomingCalls', 'outgoingCalls'])

/** The most items one answer lists, and the most characters it has. */
export const MAX_ITEMS = 100
export const MAX_CHARS = 16_000
/** The most characters of one diagnostic's message: a server's text often quotes the project's source. */
export const MAX_MESSAGE_CHARS = 500
/** How long the `diagnostics` operation waits for a server to publish for a file it was just given. */
const DIAGNOSTICS_WAIT_MS = 3_000

/** LSP's `SymbolKind`, by number. */
const SYMBOL_KINDS = ['', 'File', 'Module', 'Namespace', 'Package', 'Class', 'Method', 'Property', 'Field', 'Constructor', 'Enum', 'Interface', 'Function', 'Variable', 'Constant', 'String', 'Number', 'Boolean', 'Array', 'Object', 'Key', 'Null', 'EnumMember', 'Struct', 'Event', 'Operator', 'TypeParameter']
const SEVERITIES = ['', 'error', 'warning', 'info', 'hint']

/** The tool's input. */
export interface LspInput {
  readonly operation: Operation
  readonly filePath: string
  readonly line?: number
  readonly character?: number
  readonly query?: string
}

export const LSP_PARAMETERS = {
  type: 'object',
  properties: {
    operation: {
      type: 'string',
      enum: [...OPERATIONS],
      description: 'goToDefinition, findReferences, hover (type information), goToImplementation, prepareCallHierarchy, incomingCalls and outgoingCalls read the symbol at line and character; documentSymbol lists the file\'s symbols; workspaceSymbol searches the workspace for query; diagnostics lists the file\'s errors and warnings.',
    },
    filePath: { type: 'string', description: 'The file, absolute or relative to the working directory. Its extension picks the language server.' },
    line: { type: 'integer', minimum: 1, description: 'Line of the symbol, 1-based as an editor shows it.' },
    character: { type: 'integer', minimum: 1, description: 'Character of the symbol on that line, 1-based.' },
    query: { type: 'string', description: 'workspaceSymbol only: the name to search for.' },
  },
  required: ['operation', 'filePath'],
  additionalProperties: false,
} as const

/** The tool's description, naming the extensions its servers handle now. */
export function lspDescription(extensions: readonly string[]): string {
  return `Code intelligence from language servers (files ${extensions.join(' ')}): jump to a symbol's definition, find its references, get type information at a position, list a file's symbols, search symbols across the workspace, find implementations, trace call hierarchies, and list a file's errors and warnings. Read-only. Lines and characters are 1-based.`
}

/** Read and check the model's arguments. */
export function lspInput(args: unknown): LspInput {
  const raw = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
  const operation = raw['operation']
  if (typeof operation !== 'string' || !(OPERATIONS as readonly string[]).includes(operation)) throw new Error(`operation must be one of ${OPERATIONS.join(', ')}`)
  if (typeof raw['filePath'] !== 'string' || raw['filePath'].length === 0) throw new Error('filePath is required')
  const position = (key: 'line' | 'character'): number | undefined => {
    const value = raw[key]
    if (value === undefined) return undefined
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error(`${key} must be a whole number from 1`)
    return value
  }
  const input: LspInput = {
    operation: operation as Operation,
    filePath: raw['filePath'],
    ...(position('line') !== undefined ? { line: position('line')! } : {}),
    ...(position('character') !== undefined ? { character: position('character')! } : {}),
    ...(typeof raw['query'] === 'string' ? { query: raw['query'] } : {}),
  }
  if (AT_POSITION.has(input.operation) && (input.line === undefined || input.character === undefined)) throw new Error(`${input.operation} needs line and character`)
  return input
}

interface Position { readonly line: number; readonly character: number }
interface Range { readonly start: Position; readonly end: Position }
interface Location { readonly uri: string; readonly range: Range }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRange(value: unknown): value is Range {
  return isRecord(value) && isRecord(value['start']) && typeof value['start']['line'] === 'number' && typeof value['start']['character'] === 'number'
}

/** `Location` and `LocationLink` alike, as a location (a link's target selection). */
function locations(value: unknown): Location[] {
  const items = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]
  return items.flatMap((item): Location[] => {
    if (!isRecord(item)) return []
    if (typeof item['uri'] === 'string' && isRange(item['range'])) return [{ uri: item['uri'], range: item['range'] }]
    if (typeof item['targetUri'] === 'string') {
      const range = isRange(item['targetSelectionRange']) ? item['targetSelectionRange'] : item['targetRange']
      return isRange(range) ? [{ uri: item['targetUri'], range }] : []
    }
    return []
  })
}

/** Formats paths and source lines for one call. */
class Writer {
  private readonly cache = new Map<string, readonly string[] | undefined>()

  constructor(private readonly cwd: string) {}

  path(uri: string): string {
    let file: string
    try {
      file = fileURLToPath(uri)
    } catch {
      return uri
    }
    const rel = relative(this.cwd, file)
    return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : file
  }

  /** A location as `path:line:character`, 1-based. */
  at(location: Location): string {
    return `${this.path(location.uri)}:${String(location.range.start.line + 1)}:${String(location.range.start.character + 1)}`
  }

  /** The text of a source line, trimmed, for context. */
  source(uri: string, line: number): string {
    if (!this.cache.has(uri)) {
      try {
        this.cache.set(uri, readFileSync(fileURLToPath(uri), 'utf8').split(/\r?\n/u))
      } catch {
        this.cache.set(uri, undefined)
      }
    }
    const text = this.cache.get(uri)?.[line]?.trim() ?? ''
    return text.length > 120 ? `${text.slice(0, 119)}…` : text
  }
}

/** Join lines within {@link MAX_ITEMS} items and {@link MAX_CHARS} characters, saying how many were left out. */
function bounded(header: string, items: readonly string[]): string {
  const shown: string[] = []
  let length = header.length
  for (const item of items.slice(0, MAX_ITEMS)) {
    if (length + item.length + 1 > MAX_CHARS) break
    shown.push(item)
    length += item.length + 1
  }
  const omitted = items.length - shown.length
  return [header, ...shown, ...(omitted > 0 ? [`… ${String(omitted)} more not shown`] : [])].join('\n')
}

function kindName(kind: unknown): string {
  return typeof kind === 'number' ? SYMBOL_KINDS[kind] ?? 'Symbol' : 'Symbol'
}

/** `MarkupContent`, `MarkedString` or an array of them, as text. */
function hoverText(contents: unknown): string {
  if (typeof contents === 'string') return contents
  if (Array.isArray(contents)) return contents.map(hoverText).filter(text => text.length > 0).join('\n\n')
  if (isRecord(contents) && typeof contents['value'] === 'string') {
    return typeof contents['language'] === 'string' ? `\`\`\`${contents['language']}\n${contents['value']}\n\`\`\`` : contents['value']
  }
  return ''
}

/** One diagnostic as a line: `line:character severity: message [source code]`, its message cut at {@link MAX_MESSAGE_CHARS}. */
export function diagnosticLine(item: Diagnostic): string {
  const where = `${String(item.range.start.line + 1)}:${String(item.range.start.character + 1)}`
  const tag = [item.source, item.code === undefined ? undefined : String(item.code)].filter(part => part !== undefined && part.length > 0).join(' ')
  const message = item.message.replace(/\s*\n\s*/gu, ' ')
  const shown = message.length > MAX_MESSAGE_CHARS ? `${message.slice(0, MAX_MESSAGE_CHARS)}… (${String(message.length - MAX_MESSAGE_CHARS)} more characters)` : message
  return `${where} ${SEVERITIES[item.severity ?? 1] ?? 'error'}: ${shown}${tag.length > 0 ? ` [${tag}]` : ''}`
}

function locationList(writer: Writer, found: readonly Location[], what: string, none: string): string {
  if (found.length === 0) return none
  const files = new Set(found.map(item => item.uri)).size
  return bounded(`Found ${String(found.length)} ${what}${found.length === 1 ? '' : 's'} in ${String(files)} file${files === 1 ? '' : 's'}:`, found.map(item => {
    const line = writer.source(item.uri, item.range.start.line)
    return `${writer.at(item)}${line.length > 0 ? `  ${line}` : ''}`
  }))
}

function symbolLines(writer: Writer, symbols: readonly unknown[], depth = 0): string[] {
  return symbols.flatMap((symbol): string[] => {
    if (!isRecord(symbol) || typeof symbol['name'] !== 'string') return []
    const indent = '  '.repeat(depth)
    // DocumentSymbol (hierarchical) or SymbolInformation (flat, with a location).
    if (isRange(symbol['selectionRange']) || isRange(symbol['range'])) {
      const range = (isRange(symbol['selectionRange']) ? symbol['selectionRange'] : symbol['range']) as Range
      const detail = typeof symbol['detail'] === 'string' && symbol['detail'].length > 0 ? ` ${symbol['detail']}` : ''
      const children = Array.isArray(symbol['children']) ? symbolLines(writer, symbol['children'], depth + 1) : []
      return [`${indent}${symbol['name']} (${kindName(symbol['kind'])})${detail} - line ${String(range.start.line + 1)}`, ...children]
    }
    const location = locations(symbol['location'])[0]
    const container = typeof symbol['containerName'] === 'string' && symbol['containerName'].length > 0 ? ` in ${symbol['containerName']}` : ''
    return [`${indent}${symbol['name']} (${kindName(symbol['kind'])})${container}${location !== undefined ? ` - ${writer.at(location)}` : ''}`]
  })
}

function callItem(writer: Writer, item: unknown): string {
  if (!isRecord(item) || typeof item['name'] !== 'string' || typeof item['uri'] !== 'string') return 'unknown'
  const range = isRange(item['selectionRange']) ? item['selectionRange'] : isRange(item['range']) ? item['range'] : undefined
  const detail = typeof item['detail'] === 'string' && item['detail'].length > 0 ? ` ${item['detail']}` : ''
  return `${item['name']} (${kindName(item['kind'])})${detail} - ${range === undefined ? writer.path(item['uri']) : writer.at({ uri: item['uri'], range })}`
}

/** What one call answers: the text the model reads, and how many items it found. */
export interface LspAnswer {
  readonly operation: Operation
  readonly file: string
  readonly text: string
}

/**
 * Run one call: the server of the file's extension, started for the session's root when it is not running, given the
 * file's text as it is on disk, then asked. It ends as soon as `signal` (the call's) aborts.
 */
export async function runLsp(servers: LspServers, input: LspInput, cwd: string, signal?: AbortSignal): Promise<LspAnswer> {
  const file = resolve(cwd, input.filePath)
  const declared = servers.handlerOf(file)
  if (declared === undefined) {
    const known = servers.extensions()
    throw new Error(`No language server handles ${file.includes('.') ? `"${file.slice(file.lastIndexOf('.'))}"` : 'this'} file. The installed servers handle: ${known.length > 0 ? known.join(' ') : 'nothing'}.`)
  }
  const server: LanguageServer = servers.instance(declared, cwd, file)
  const writer = new Writer(cwd)
  const before = server.publications
  const { uri, version, changed } = await server.sync(file, undefined, signal)
  const position = { line: (input.line ?? 1) - 1, character: (input.character ?? 1) - 1 }
  const at = { textDocument: { uri }, position }
  const shown = writer.path(uri)
  const answer = (text: string): LspAnswer => ({ operation: input.operation, file: shown, text })
  const ask = (method: string, params: unknown): Promise<unknown> => server.request(method, params, signal)
  switch (input.operation) {
    case 'goToDefinition':
      return answer(locationList(writer, locations(await ask('textDocument/definition', at)), 'definition', `No definition found at ${shown}:${String(input.line)}:${String(input.character)}.`))
    case 'goToImplementation':
      return answer(locationList(writer, locations(await ask('textDocument/implementation', at)), 'implementation', `No implementation found at ${shown}:${String(input.line)}:${String(input.character)}.`))
    case 'findReferences':
      return answer(locationList(writer, locations(await ask('textDocument/references', { ...at, context: { includeDeclaration: true } })), 'reference', `No references found at ${shown}:${String(input.line)}:${String(input.character)}.`))
    case 'hover': {
      const result = await ask('textDocument/hover', at)
      const text = isRecord(result) ? hoverText(result['contents']).trim() : ''
      return answer(text.length === 0 ? `No information at ${shown}:${String(input.line)}:${String(input.character)}.` : text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…` : text)
    }
    case 'documentSymbol': {
      const result = await ask('textDocument/documentSymbol', { textDocument: { uri } })
      const lines = symbolLines(writer, Array.isArray(result) ? result : [])
      return answer(lines.length === 0 ? `No symbols in ${shown}.` : bounded(`Symbols in ${shown}:`, lines))
    }
    case 'workspaceSymbol': {
      const result = await ask('workspace/symbol', { query: input.query ?? '' })
      const lines = symbolLines(writer, Array.isArray(result) ? result : [])
      return answer(lines.length === 0 ? `No symbols match "${input.query ?? ''}".` : bounded(`Found ${String(lines.length)} symbol${lines.length === 1 ? '' : 's'} matching "${input.query ?? ''}":`, lines))
    }
    case 'prepareCallHierarchy':
    case 'incomingCalls':
    case 'outgoingCalls': {
      const prepared = await ask('textDocument/prepareCallHierarchy', at)
      const items = Array.isArray(prepared) ? prepared : []
      if (items.length === 0) return answer(`No call hierarchy item at ${shown}:${String(input.line)}:${String(input.character)}.`)
      if (input.operation === 'prepareCallHierarchy') return answer(bounded(`Call hierarchy item${items.length === 1 ? '' : 's'}:`, items.map(item => callItem(writer, item))))
      const incoming = input.operation === 'incomingCalls'
      const calls = await ask(incoming ? 'callHierarchy/incomingCalls' : 'callHierarchy/outgoingCalls', { item: items[0] })
      const list = Array.isArray(calls) ? calls.filter(isRecord) : []
      if (list.length === 0) return answer(`No ${incoming ? 'callers of' : 'calls from'} ${callItem(writer, items[0])}.`)
      return answer(bounded(`${incoming ? 'Called by' : 'Calls'} (${String(list.length)}):`, list.map((call) => {
        const sites = Array.isArray(call['fromRanges']) ? call['fromRanges'].length : 0
        return `${callItem(writer, incoming ? call['from'] : call['to'])}${sites > 1 ? ` (${String(sites)} call sites)` : ''}`
      })))
    }
    case 'diagnostics': {
      // A file the server was just given (or given anew) gets a moment to be checked.
      if (changed || server.diagnosticsOf(uri) === undefined) {
        server.saved(uri)
        await server.waitForDiagnostics(uri, before, version, DIAGNOSTICS_WAIT_MS, signal)
      }
      const items = server.diagnosticsOf(uri)?.items ?? []
      return answer(items.length === 0 ? `No errors or warnings in ${shown}.` : bounded(`${String(items.length)} problem${items.length === 1 ? '' : 's'} in ${shown}:`, items.map(diagnosticLine)))
    }
  }
}
