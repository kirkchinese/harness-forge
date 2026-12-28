#!/usr/bin/env node
/**
 * A stub language server for the LSP row's tests and the end-to-end check: LSP over stdio, with just enough
 * language to answer. In its documents `function name` declares a symbol, `name(` calls one, and a line holding
 * `ERROR:<text>` gets an error diagnostic `<text>` (`WARN:<text>` a warning). It knows only the documents it is
 * given. Test switches, by environment: `STUB_NOISE=1` writes a line that is not the protocol to stdout first;
 * `STUB_INIT_DELAY=<ms>` answers `initialize` late; `STUB_CRASH_ON=<method>` exits on that request; `STUB_LOG=<file>`
 * appends every method it receives; `STUB_HANG_ON=<method>` never answers that request; `STUB_WORK_MS=<ms>` keeps
 * the work it reports when its first document opens (`$/progress`, as typescript-language-server reports loading the
 * project) under way that long, answering every `textDocument/` request with nothing meanwhile. `stub/env` answers
 * its process id, argv, working directory and plugin variables. `STUB_LINGER=1` closes its output on `exit` and stays.
 */
import { appendFileSync, closeSync } from 'node:fs'

const documents = new Map()
let buffer = Buffer.alloc(0)
/** The startup work: begun when the first document opens. */
let work = 'none'
/** Told to exit, with its output closed, and still there (`STUB_LINGER=1`). */
let lingering = false

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }), 'utf8')
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`)
  process.stdout.write(body)
}

function lines(uri) {
  return (documents.get(uri)?.text ?? '').split('\n')
}

function wordAt(uri, position) {
  const line = lines(uri)[position.line] ?? ''
  let start = position.character
  let end = position.character
  while (start > 0 && /\w/u.test(line[start - 1])) start--
  while (end < line.length && /\w/u.test(line[end])) end++
  return line.slice(start, end)
}

function declarations() {
  const found = []
  for (const [uri, document] of documents) {
    document.text.split('\n').forEach((text, line) => {
      const match = /function (\w+)/u.exec(text)
      if (match !== null) {
        const character = match.index + 'function '.length
        const range = { start: { line, character }, end: { line, character: character + match[1].length } }
        found.push({ uri, name: match[1], range })
      }
    })
  }
  return found
}

function publish(uri) {
  const document = documents.get(uri)
  const diagnostics = []
  document.text.split('\n').forEach((text, line) => {
    const match = /(ERROR|WARN):(.*)$/u.exec(text)
    if (match !== null) diagnostics.push({ range: { start: { line, character: match.index }, end: { line, character: text.length } }, severity: match[1] === 'ERROR' ? 1 : 2, source: 'stub', code: 'S1', message: match[2].trim() })
  })
  // A moment later, as a real server checks after a change.
  setTimeout(() => { send({ method: 'textDocument/publishDiagnostics', params: { uri, version: document.version, diagnostics } }) }, 20)
}

function enclosing(uri, line) {
  return declarations().filter(item => item.uri === uri && item.range.start.line <= line).at(-1)
}

const handlers = {
  initialize: () => ({
    capabilities: {
      textDocumentSync: 1,
      hoverProvider: true,
      definitionProvider: true,
      implementationProvider: true,
      referencesProvider: true,
      documentSymbolProvider: true,
      workspaceSymbolProvider: true,
      callHierarchyProvider: true,
    },
    serverInfo: { name: 'stub' },
  }),
  shutdown: () => null,
  'stub/env': () => ({ pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), root: process.env.CLAUDE_PLUGIN_ROOT ?? null, data: process.env.CLAUDE_PLUGIN_DATA ?? null, project: process.env.CLAUDE_PROJECT_DIR ?? null, extra: process.env.STUB_EXTRA ?? null }),
  'textDocument/hover': ({ textDocument, position }) => {
    const word = wordAt(textDocument.uri, position)
    return word.length === 0 ? null : { contents: { kind: 'markdown', value: `\`\`\`stub\nfunction ${word}\n\`\`\`` } }
  },
  'textDocument/definition': ({ textDocument, position }) => {
    const word = wordAt(textDocument.uri, position)
    return declarations().filter(item => item.name === word).map(item => ({ uri: item.uri, range: item.range }))
  },
  'textDocument/implementation': ({ textDocument, position }) => {
    const word = wordAt(textDocument.uri, position)
    // A LocationLink, as servers with linkSupport answer.
    return declarations().filter(item => item.name === word).map(item => ({ targetUri: item.uri, targetRange: item.range, targetSelectionRange: item.range }))
  },
  'textDocument/references': ({ textDocument, position }) => {
    const word = wordAt(textDocument.uri, position)
    const found = []
    for (const [uri, document] of documents) {
      document.text.split('\n').forEach((text, line) => {
        for (const match of text.matchAll(new RegExp(`\\b${word}\\b`, 'gu'))) found.push({ uri, range: { start: { line, character: match.index }, end: { line, character: match.index + word.length } } })
      })
    }
    return found
  },
  'textDocument/documentSymbol': ({ textDocument }) => declarations().filter(item => item.uri === textDocument.uri).map(item => ({ name: item.name, kind: 12, range: item.range, selectionRange: item.range })),
  'workspace/symbol': ({ query }) => declarations().filter(item => item.name.includes(query)).map(item => ({ name: item.name, kind: 12, location: { uri: item.uri, range: item.range } })),
  'textDocument/prepareCallHierarchy': ({ textDocument, position }) => {
    const word = wordAt(textDocument.uri, position)
    return declarations().filter(item => item.name === word).map(item => ({ name: item.name, kind: 12, uri: item.uri, range: item.range, selectionRange: item.range }))
  },
  'callHierarchy/incomingCalls': ({ item }) => {
    const calls = []
    for (const [uri, document] of documents) {
      document.text.split('\n').forEach((text, line) => {
        if (!text.includes(`${item.name}(`) || /function /u.test(text)) return
        const from = enclosing(uri, line)
        if (from !== undefined) calls.push({ from: { name: from.name, kind: 12, uri, range: from.range, selectionRange: from.range }, fromRanges: [{ start: { line, character: 0 }, end: { line, character: 1 } }] })
      })
    }
    return calls
  },
  'callHierarchy/outgoingCalls': () => [],
}

function receive(message) {
  if (process.env.STUB_LOG) appendFileSync(process.env.STUB_LOG, `${message.method ?? 'response'}\n`)
  if (process.env.STUB_CRASH_ON !== undefined && message.method === process.env.STUB_CRASH_ON) process.exit(3)
  if (message.method === 'exit') {
    if (process.env.STUB_LINGER !== '1') process.exit(0)
    lingering = true
    setInterval(() => undefined, 1000)
    closeSync(1)
  }
  if (message.method === 'textDocument/didOpen') {
    const { uri, text, version } = message.params.textDocument
    documents.set(uri, { text, version })
    if (work === 'none') {
      work = 'working'
      send({ id: 'stub-work', method: 'window/workDoneProgress/create', params: { token: 'stub-work' } })
      send({ method: '$/progress', params: { token: 'stub-work', value: { kind: 'begin', title: 'Loading the stub project' } } })
      setTimeout(() => {
        work = 'done'
        send({ method: '$/progress', params: { token: 'stub-work', value: { kind: 'end' } } })
      }, Number(process.env.STUB_WORK_MS ?? 0))
    }
    publish(uri)
    return
  }
  if (message.method === 'textDocument/didChange') {
    const { uri, version } = message.params.textDocument
    documents.set(uri, { text: message.params.contentChanges.at(-1).text, version })
    publish(uri)
    return
  }
  if (message.id === undefined || message.method === undefined) return
  const handler = handlers[message.method]
  const answer = () => {
    if (handler === undefined) send({ id: message.id, error: { code: -32601, message: `unhandled ${message.method}` } })
    else send({ id: message.id, result: handler(message.params ?? {}) })
  }
  if (message.method === process.env.STUB_HANG_ON) return
  if (message.method === 'initialize' && process.env.STUB_INIT_DELAY) setTimeout(answer, Number(process.env.STUB_INIT_DELAY))
  else if (work === 'working' && message.method.startsWith('textDocument/')) send({ id: message.id, result: null })
  else answer()
}

if (process.env.STUB_NOISE === '1') process.stdout.write('starting the stub server\n')
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\r\n\r\n')
    if (end === -1) return
    const length = Number(/Content-Length: (\d+)/iu.exec(buffer.subarray(0, end).toString('ascii'))?.[1])
    if (buffer.length < end + 4 + length) return
    const body = buffer.subarray(end + 4, end + 4 + length).toString('utf8')
    buffer = buffer.subarray(end + 4 + length)
    receive(JSON.parse(body))
  }
})
process.stdin.on('end', () => { if (!lingering) process.exit(0) })
