// Runs inside the `hf-lsp-live` image (see `../src/lsp-live.ts`): Harness Forge's own language-server client, built
// in packages/plugin/lib, against real typescript-language-server and pyright on a small project. Every step prints
// what the model would read; any step that does not hold exits non-zero.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const lib = new URL('../../plugin/lib/lsp/', import.meta.url)
const { LspServers } = await import(new URL('servers.js', lib).href)
const { lspInput, runLsp } = await import(new URL('tool.js', lib).href)
const { beforeEdit, diagnoseEdit, diagnosticsReport } = await import(new URL('diagnostics.js', lib).href)
const { parseServerConfig } = await import(new URL('config.js', lib).href)

const project = process.argv[2]
if (project === undefined) throw new Error('usage: check.mjs <project folder>')

const failures = []
function check(name, ok, shown) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
  for (const line of String(shown).split('\n')) console.log(`     ${line}`)
  if (!ok) failures.push(name)
}

function config(raw) {
  const parsed = parseServerConfig(raw)
  if ('invalid' in parsed) throw new Error(parsed.invalid)
  return parsed
}

// The project.
const files = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'es2022', module: 'nodenext', noEmit: true }, include: ['src'] }),
  'src/math.ts': [
    'export function add(a: number, b: number): number {',
    '  return a + b',
    '}',
    '',
    'export class Counter {',
    '  count = 0',
    '  increment(): void {',
    '    this.count = add(this.count, 1)',
    '  }',
    '}',
    '',
  ].join('\n'),
  'src/main.ts': [
    "import { add, Counter } from './math.js'",
    '',
    'export function total(values: number[]): number {',
    '  return values.reduce((sum, value) => add(sum, value), 0)',
    '}',
    '',
    'const counter = new Counter()',
    'counter.increment()',
    'console.log(total([1, 2]), counter.count)',
    '',
  ].join('\n'),
  'py/app.py': [
    'def greet(name: str) -> str:',
    '    return "hello " + name',
    '',
    '',
    'print(greet("world"))',
    '',
  ].join('\n'),
}
for (const [path, text] of Object.entries(files)) {
  mkdirSync(join(project, path, '..'), { recursive: true })
  writeFileSync(join(project, path), text)
}
execFileSync('git', ['init', '-q', project])

/** Where `token` starts in a file, 1-based, the `nth` time it appears. */
function at(path, token, nth = 0) {
  const lines = readFileSync(join(project, path), 'utf8').split('\n')
  let seen = 0
  for (let line = 0; line < lines.length; line += 1) {
    for (let from = lines[line].indexOf(token); from >= 0; from = lines[line].indexOf(token, from + 1)) {
      if (seen === nth) return { line: line + 1, character: from + 1 }
      seen += 1
    }
  }
  throw new Error(`${token} is not in ${path}`)
}

const started = []
const servers = new LspServers({
  environment: extra => ({ ...process.env, ...extra }),
  observe: (componentId, ok, detail) => { if (ok) started.push(detail) },
  trust: root => ({ trusted: true, workspace: root }),
})
servers.declare({ componentId: 'typescript-lsp', pluginName: 'typescript-lsp', name: 'typescript', config: config({ command: 'typescript-language-server', args: ['--stdio'], extensionToLanguage: { '.ts': 'typescript', '.tsx': 'typescriptreact' } }), places: { pluginRoot: project } })
servers.declare({ componentId: 'pyright-lsp', pluginName: 'pyright-lsp', name: 'pyright', config: config({ command: 'pyright-langserver', args: ['--stdio'], extensionToLanguage: { '.py': 'python' } }), places: { pluginRoot: project } })
servers.declare({ componentId: 'missing-lsp', pluginName: 'missing-lsp', name: 'missing', config: config({ command: 'no-such-language-server', extensionToLanguage: { '.zz': 'zz' } }), places: { pluginRoot: project }, installHint: 'npm install -g no-such-language-server' })

const ask = async (input) => (await runLsp(servers, lspInput(input), project)).text

try {
  const call = at('src/main.ts', 'add(sum')
  const definition = await ask({ operation: 'goToDefinition', filePath: 'src/main.ts', ...call })
  check('goToDefinition', definition === `Found 1 definition in 1 file:\nsrc/math.ts:1:17  export function add(a: number, b: number): number {`, definition)

  const references = await ask({ operation: 'findReferences', filePath: 'src/math.ts', ...at('src/math.ts', 'add') })
  const place = (path, token, nth) => { const { line, character } = at(path, token, nth); return `${path}:${String(line)}:${String(character)}` }
  check('findReferences', references.startsWith('Found 4 references in 2 files:') && [place('src/math.ts', 'add'), place('src/math.ts', 'add', 1), place('src/main.ts', 'add'), place('src/main.ts', 'add', 1)].every(item => references.includes(item)), references)

  // On a use of an imported function: the alias, with the function's signature.
  const hover = await ask({ operation: 'hover', filePath: 'src/main.ts', ...call })
  check('hover', hover.includes('add(a: number, b: number): number'), hover)

  const symbols = await ask({ operation: 'documentSymbol', filePath: 'src/math.ts' })
  check('documentSymbol', symbols.includes('add (Function)') && symbols.includes('Counter (Class)') && symbols.includes('  increment (Method)'), symbols)

  const prepared = await ask({ operation: 'prepareCallHierarchy', filePath: 'src/math.ts', ...at('src/math.ts', 'add') })
  check('prepareCallHierarchy', prepared.startsWith('Call hierarchy item:\nadd (Function)'), prepared)
  const incoming = await ask({ operation: 'incomingCalls', filePath: 'src/math.ts', ...at('src/math.ts', 'add') })
  check('incomingCalls', incoming.includes('total (Function)') && incoming.includes('increment (Method)'), incoming)
  const outgoing = await ask({ operation: 'outgoingCalls', filePath: 'src/main.ts', ...at('src/main.ts', 'total') })
  check('outgoingCalls', outgoing.includes('add (Function)'), outgoing)

  // An edit: the text before it is read as the call is about to run, then only what the edit added is told.
  const edits = beforeEdit(servers, 'write', { file_path: 'src/main.ts' }, project)
  writeFileSync(join(project, 'src/main.ts'), `${files['src/main.ts']}const label: string = total([3])\n`)
  const report = diagnosticsReport(await diagnoseEdit(servers, edits, project, 30_000), project)
  check('diagnostics after an edit (TypeScript)', report !== undefined && report.includes('Found 1 new diagnostic issue in 1 file') && report.includes("Type 'number' is not assignable to type 'string'"), report ?? 'no report')

  const pySymbols = await ask({ operation: 'documentSymbol', filePath: 'py/app.py' })
  check('documentSymbol (pyright)', pySymbols.includes('greet (Function)'), pySymbols)
  const pyEdits = beforeEdit(servers, 'write', { file_path: 'py/app.py' }, project)
  writeFileSync(join(project, 'py/app.py'), `${files['py/app.py']}greet(1)\n`)
  const pyReport = diagnosticsReport(await diagnoseEdit(servers, pyEdits, project, 30_000), project)
  check('diagnostics after an edit (pyright)', pyReport !== undefined && pyReport.includes('py/app.py') && /Literal\[1\]|"int"/u.test(pyReport), pyReport ?? 'no report')

  let missing
  try {
    await ask({ operation: 'documentSymbol', filePath: 'a.zz' })
  } catch (error) {
    missing = error instanceof Error ? error.message : String(error)
  }
  check('a program that is not installed', missing === 'no-such-language-server is not installed: it was not found on PATH. missing-lsp says to install it with: npm install -g no-such-language-server', missing ?? 'answered')

  const running = servers.instances().filter(server => server.running)
  check('started once per server and root', running.length === 2 && started.length === 2, started.join('\n'))
  await servers.stopIdle(Date.now() + 11 * 60_000)
  check('idle servers stop', running.every(server => !server.running) && servers.instances().length === 0, `${String(running.length)} stopped`)
} finally {
  await servers.dispose()
}

if (failures.length > 0) {
  console.log(`\n${String(failures.length)} failed: ${failures.join(', ')}`)
  process.exit(1)
}
console.log('\nall live checks hold')
