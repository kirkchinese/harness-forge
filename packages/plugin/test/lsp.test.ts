import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { findExecutable, installHint, parseServerConfig, type LspServerConfig } from '../src/lsp/config.js'
import { JsonRpcConnection, MAX_BODY_BYTES } from '../src/lsp/jsonrpc.js'
import { LanguageServer, type Diagnostic, type ServerLaunch } from '../src/lsp/server.js'
import { LspServers, Untrusted, type DeclaredServer } from '../src/lsp/servers.js'
import { lspInput, MAX_CHARS, MAX_ITEMS, MAX_MESSAGE_CHARS, runLsp } from '../src/lsp/tool.js'
import { beforeEdit, diagnoseEdit, diagnosticsReport, editedFiles, newDiagnostics } from '../src/lsp/diagnostics.js'
import { HarnessForge } from '../src/forge/service.js'
import { startLsp } from '../src/lsp/row.js'
import { registryOf } from '../src/capabilities/registry.js'
import { ruleVerdict } from '../src/hooks/permissions.js'
import { foreignTool } from '../src/hooks/vocabulary.js'

const STUB = fileURLToPath(new URL('./fixtures/lsp-stub-server.mjs', import.meta.url))

const temporary: string[] = []
// Windows keeps the folder of a process that has just ended for a moment.
afterAll(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) })
function tempDir(prefix = 'hf-lsp-'): string {
  // Its real path: macOS's temporary folder is reached through a link, and a server reports the folder it runs in.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  temporary.push(dir)
  return dir
}

function config(overrides: Record<string, unknown> = {}): LspServerConfig {
  const parsed = parseServerConfig({ command: process.execPath, args: [STUB], extensionToLanguage: { '.stub': 'stub' }, ...overrides })
  if ('invalid' in parsed) throw new Error(parsed.invalid)
  return parsed
}

/** A server over the stub, in `root`. */
function stubServer(root: string, overrides: Record<string, unknown> = {}, env: Record<string, string> = {}): { server: LanguageServer; failures: string[]; starts: number[] } {
  const failures: string[] = []
  const starts: number[] = []
  const launch: ServerLaunch = { name: 'stub', plugin: 'stub-lsp', command: process.execPath, args: [STUB], env: { ...process.env, ...env }, root, config: config(overrides) }
  return { server: new LanguageServer(launch, { started: () => { starts.push(Date.now()) }, failed: (reason) => { failures.push(reason) } }), failures, starts }
}

const running: LanguageServer[] = []
afterEach(async () => { for (const server of running.splice(0)) await server.stop(1000) })

describe('an LSP server declaration', () => {
  it('reads the documented fields with their defaults, and refuses what Claude Code refuses', () => {
    expect(parseServerConfig({ command: 'gopls', extensionToLanguage: { '.go': 'go' } })).toEqual({
      command: 'gopls', args: [], extensionToLanguage: { '.go': 'go' }, transport: 'stdio', env: {},
      shutdownTimeout: 60_000, requestTimeout: 60_000, restartOnCrash: true, maxRestarts: 3, diagnostics: true,
    })
    expect(parseServerConfig({ command: 'gopls', extensionToLanguage: { '.go': 'go' }, color: 'blue' })).toEqual({ invalid: 'unknown key "color"' })
    expect(parseServerConfig({ command: 'gopls serve', extensionToLanguage: { '.go': 'go' } })).toMatchObject({ invalid: expect.stringContaining('put arguments in "args"') as string })
    expect(parseServerConfig({ command: '/opt/my tools/gopls', extensionToLanguage: { '.go': 'go' } })).not.toHaveProperty('invalid')
    expect(parseServerConfig({ command: 'gopls', extensionToLanguage: { go: 'go' } })).toEqual({ invalid: 'extension "go" must start with a dot' })
    expect(parseServerConfig({ command: 'gopls', extensionToLanguage: {} })).toEqual({ invalid: '"extensionToLanguage" needs at least one entry' })
    expect(parseServerConfig({ command: 'gopls', extensionToLanguage: { '.go': 'go' }, startupTimeout: 0 })).toEqual({ invalid: '"startupTimeout" must be a positive integer' })
  })

  it('finds the program on PATH, and what the plugin says to install', () => {
    const bin = tempDir()
    const program = join(bin, process.platform === 'win32' ? 'stub-ls.CMD' : 'stub-ls')
    writeFileSync(program, '#!/bin/sh\n', { mode: 0o755 })
    expect(findExecutable('stub-ls', { PATH: bin, PATHEXT: '.CMD' })).toBe(program)
    expect(findExecutable('missing-ls', { PATH: bin })).toBeUndefined()
    const plugin = tempDir()
    writeFileSync(join(plugin, 'README.md'), '# typescript-lsp\n\n## Supported Extensions\n`.ts`\n\n## Installation\n\nInstall it via npm:\n\n```bash\nnpm install -g typescript-language-server typescript\n```\n\nOr with yarn.\n')
    expect(installHint(plugin)).toBe('npm install -g typescript-language-server typescript')
    expect(installHint(tempDir())).toBeUndefined()
  })
})

describe('the JSON-RPC connection', () => {
  function pair(): { connection: JsonRpcConnection; server: PassThrough; client: PassThrough; closed: string[]; sent: () => unknown[] } {
    const fromServer = new PassThrough()
    const toServer = new PassThrough()
    const closed: string[] = []
    const chunks: Buffer[] = []
    toServer.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    const connection = new JsonRpcConnection(fromServer, toServer, {
      notification: () => undefined,
      request: method => (method === 'workspace/configuration' ? [{ a: 1 }] : undefined),
      closed: (reason) => { closed.push(reason) },
    })
    const sent = (): unknown[] => Buffer.concat(chunks).toString('utf8').split(/Content-Length: \d+\r\n\r\n/u).filter(part => part.length > 0).map(part => JSON.parse(part) as unknown)
    return { connection, server: fromServer, client: toServer, closed, sent }
  }
  const frame = (message: unknown): Buffer => {
    const body = Buffer.from(JSON.stringify(message))
    return Buffer.concat([Buffer.from(`Content-Length: ${String(body.length)}\r\n\r\n`), body])
  }

  it('reads messages split anywhere and answers the server\'s requests', async () => {
    const { connection, server, sent } = pair()
    const answer = connection.request('initialize', {})
    const bytes = Buffer.concat([frame({ jsonrpc: '2.0', id: 1, result: { ok: true } }), frame({ jsonrpc: '2.0', id: 7, method: 'workspace/configuration', params: { items: [{}] } })])
    for (let at = 0; at < bytes.length; at += 5) server.write(bytes.subarray(at, at + 5))
    expect(await answer).toEqual({ ok: true })
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(sent().at(-1)).toEqual({ jsonrpc: '2.0', id: 7, result: [{ a: 1 }] })
  })

  it('disconnects a server that writes other output to stdout, or a body past 32 MiB', () => {
    const noisy = pair()
    noisy.server.write('starting up...\n')
    expect(noisy.closed).toEqual(['it wrote output that is not the protocol to stdout'])
    const large = pair()
    large.server.write(`Content-Length: ${String(MAX_BODY_BYTES + 1)}\r\n\r\n`)
    expect(large.closed).toEqual(['a message body is larger than 32 MiB'])
  })

  it('fails a request that gets no answer in time and tells the server', async () => {
    const { connection, sent } = pair()
    await expect(connection.request('textDocument/hover', {}, 20)).rejects.toThrow('textDocument/hover got no answer in 0.02 s')
    expect(sent().at(-1)).toEqual({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: 1 } })
  })
})

describe('a language server process', () => {
  it('starts with the handshake, takes documents, publishes diagnostics and stops with shutdown and exit', async () => {
    const root = tempDir()
    const log = join(root, 'methods.log')
    const { server, starts } = stubServer(root, {}, { STUB_LOG: log })
    running.push(server)
    const file = join(root, 'a.stub')
    writeFileSync(file, 'function alpha\nERROR:broken\n')
    const before = server.publications
    const { uri, version } = await server.sync(file)
    expect(await server.waitForDiagnostics(uri, before, version, 2000)).toBe(true)
    // It runs in its workspace root.
    expect(await server.request('stub/env', {})).toMatchObject({ cwd: root, argv: [] })
    expect(server.diagnosticsOf(uri)?.items.map(item => item.message)).toEqual(['broken'])
    expect(starts).toHaveLength(1)
    await server.stop(2000)
    expect(readFileSync(log, 'utf8').split('\n')).toEqual(['initialize', 'initialized', 'textDocument/didOpen', 'response', 'stub/env', 'shutdown', 'exit', ''])
  })

  it('holds a request back while the work it reports since starting is under way', async () => {
    // typescript-language-server answers a definition from the open file alone until tsserver loaded the project.
    const root = tempDir()
    const { server } = stubServer(root, {}, { STUB_WORK_MS: '600' })
    running.push(server)
    const file = join(root, 'a.stub')
    writeFileSync(file, 'function alpha\n')
    const { uri } = await server.sync(file)
    const started = Date.now()
    expect(await server.request('textDocument/documentSymbol', { textDocument: { uri } })).toMatchObject([{ name: 'alpha' }])
    expect(Date.now() - started).toBeGreaterThanOrEqual(400)
  })

  it('says what to install when its program is not installed, and tries again next time', async () => {
    const launch: ServerLaunch = { name: 'ts', plugin: 'typescript-lsp', command: 'no-such-language-server', args: [], env: { PATH: tempDir() }, root: tempDir(), config: config(), installHint: 'npm install -g typescript-language-server typescript' }
    const failures: string[] = []
    const server = new LanguageServer(launch, { started: () => undefined, failed: (reason) => { failures.push(reason) } })
    await expect(server.ready()).rejects.toThrow('no-such-language-server is not installed: it was not found on PATH. typescript-lsp says to install it with: npm install -g typescript-language-server typescript')
    await expect(server.ready()).rejects.toThrow('is not installed')
    expect(failures).toHaveLength(2)
  })

  it('does not start a server that writes other output to stdout', async () => {
    const { server, failures } = stubServer(tempDir(), { maxRestarts: 0 }, { STUB_NOISE: '1' })
    running.push(server)
    await expect(server.ready()).rejects.toThrow('it wrote output that is not the protocol to stdout')
    expect(failures).toHaveLength(1)
    await expect(server.ready()).rejects.toThrow('the stub language server stopped')
  })

  it('restarts after a crash up to maxRestarts, then stays stopped', async () => {
    const root = tempDir()
    const { server, failures, starts } = stubServer(root, { maxRestarts: 1 }, { STUB_CRASH_ON: 'textDocument/hover' })
    running.push(server)
    const file = join(root, 'a.stub')
    writeFileSync(file, 'function alpha\n')
    const hover = (): Promise<unknown> => server.sync(file).then(({ uri }) => server.request('textDocument/hover', { textDocument: { uri }, position: { line: 0, character: 10 } }))
    await expect(hover()).rejects.toThrow()
    await vi.waitFor(() => { expect(failures).toHaveLength(1) }, 10_000)
    await expect(hover()).rejects.toThrow()
    await vi.waitFor(() => { expect(failures).toHaveLength(2) }, 10_000)
    expect(starts).toHaveLength(2)
    await expect(hover()).rejects.toThrow('the stub language server stopped')
    expect(starts).toHaveLength(2)
  })

  it('stops a server that misses its startupTimeout, and says "is still starting" past requestTimeout without one', async () => {
    const strict = stubServer(tempDir(), { startupTimeout: 50, maxRestarts: 0 }, { STUB_INIT_DELAY: '1000' })
    running.push(strict.server)
    await expect(strict.server.ready()).rejects.toThrow('initialize got no answer in 0.05 s')
    await expect(strict.server.ready()).rejects.toThrow('stopped')
    const patient = stubServer(tempDir(), { requestTimeout: 50 }, { STUB_INIT_DELAY: '400' })
    running.push(patient.server)
    await expect(patient.server.ready()).rejects.toThrow('the stub language server is still starting')
    await expect(patient.server.ready()).rejects.toThrow('is still starting')
    await vi.waitFor(() => patient.server.ready(), { timeout: 15_000, interval: 50 })
  })

  it('stops at once while it starts, also when it never answers, and that is no failure', async () => {
    // Without a startupTimeout nothing ends the handshake; removing its plugin waited for it, and every later change with it.
    const root = tempDir()
    const { server, failures } = stubServer(root, { requestTimeout: 50 }, { STUB_INIT_DELAY: '600000', STUB_LOG: join(root, 'methods.log') })
    running.push(server)
    await expect(server.ready()).rejects.toThrow('is still starting')
    await vi.waitFor(() => { expect(readFileSync(join(root, 'methods.log'), 'utf8')).toContain('initialize') }, 10_000)
    const { pid } = (server as unknown as { child: { readonly pid: number } }).child
    const stopped = Date.now()
    await server.stop()
    expect(Date.now() - stopped).toBeLessThan(5_000)
    await vi.waitFor(() => { expect(() => process.kill(pid, 0)).toThrow() }, 10_000)
    expect(server.running).toBe(false)
    expect(failures).toEqual([])
    await expect(server.ready()).rejects.toThrow('the stub language server stopped')
  })

  it('ends a process that closes its output when told to exit, but stays', async () => {
    const { server } = stubServer(tempDir(), { shutdownTimeout: 300 }, { STUB_LINGER: '1' })
    running.push(server)
    await server.ready()
    const { pid } = await server.request('stub/env', {}) as { readonly pid: number }
    await server.stop()
    expect(() => process.kill(pid, 0)).toThrow()
  })
})

describe('the LSP tool', () => {
  const declared = (root: string, overrides: Record<string, unknown> = {}): DeclaredServer => ({ componentId: 'stub-lsp:other:lsp-server-stub', pluginName: 'stub-lsp', name: 'stub', config: config(overrides), places: { pluginRoot: root, dataDir: join(root, 'data') } })
  let servers: LspServers | undefined
  afterEach(async () => { await servers?.dispose() })

  it('answers every documented operation, 1-based, with paths relative to the working directory', async () => {
    const root = tempDir()
    servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined })
    servers.declare(declared(root))
    writeFileSync(join(root, 'lib.stub'), 'function helper\nfunction main\n  helper(1)\n')
    writeFileSync(join(root, 'app.stub'), 'function app\n  helper(2)\nWARN:unused thing\n')
    const call = (input: Record<string, unknown>): Promise<string> => runLsp(servers!, lspInput({ filePath: 'lib.stub', ...input }), root).then(answer => answer.text)
    await runLsp(servers, lspInput({ operation: 'documentSymbol', filePath: 'app.stub' }), root)
    expect(await call({ operation: 'documentSymbol' })).toBe('Symbols in lib.stub:\nhelper (Function) - line 1\nmain (Function) - line 2')
    expect(await call({ operation: 'goToDefinition', line: 3, character: 4 })).toBe('Found 1 definition in 1 file:\nlib.stub:1:10  function helper')
    expect(await call({ operation: 'goToImplementation', line: 3, character: 4 })).toBe('Found 1 implementation in 1 file:\nlib.stub:1:10  function helper')
    expect(await call({ operation: 'findReferences', line: 1, character: 12 })).toBe('Found 3 references in 2 files:\napp.stub:2:3  helper(2)\nlib.stub:1:10  function helper\nlib.stub:3:3  helper(1)')
    expect(await call({ operation: 'hover', line: 1, character: 12 })).toBe('```stub\nfunction helper\n```')
    expect(await call({ operation: 'workspaceSymbol', query: 'ma' })).toBe('Found 1 symbol matching "ma":\nmain (Function) - lib.stub:2:10')
    expect(await call({ operation: 'prepareCallHierarchy', line: 1, character: 12 })).toBe('Call hierarchy item:\nhelper (Function) - lib.stub:1:10')
    expect(await call({ operation: 'incomingCalls', line: 1, character: 12 })).toBe('Called by (2):\napp (Function) - app.stub:1:10\nmain (Function) - lib.stub:2:10')
    expect(await call({ operation: 'outgoingCalls', line: 1, character: 12 })).toBe('No calls from helper (Function) - lib.stub:1:10.')
    expect(await runLsp(servers, lspInput({ operation: 'diagnostics', filePath: 'app.stub' }), root).then(answer => answer.text)).toBe('1 problem in app.stub:\n3:1 warning: unused thing [stub S1]')
  })

  it('bounds its answer, refuses a file no server handles and asks for a position where one is needed', async () => {
    const root = tempDir()
    servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined })
    servers.declare(declared(root))
    writeFileSync(join(root, 'many.stub'), `function x\n${'x\n'.repeat(MAX_ITEMS + 20)}`)
    const text = (await runLsp(servers, lspInput({ operation: 'findReferences', filePath: 'many.stub', line: 1, character: 10 }), root)).text
    expect(text.split('\n')).toHaveLength(MAX_ITEMS + 2)
    expect(text.split('\n').at(-1)).toBe('… 21 more not shown')
    await expect(runLsp(servers, lspInput({ operation: 'hover', filePath: 'a.py', line: 1, character: 1 }), root)).rejects.toThrow('No language server handles ".py" file. The installed servers handle: .stub.')
    expect(() => lspInput({ operation: 'hover', filePath: 'a.stub' })).toThrow('hover needs line and character')
    expect(() => lspInput({ operation: 'rename', filePath: 'a.stub' })).toThrow('operation must be one of')
  })

  it('uses the first server declared for an extension, and starts one per workspace root', async () => {
    const root = tempDir()
    servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined })
    servers.declare(declared(root))
    const second = servers.declare({ ...declared(root), componentId: 'other:other:lsp-server-stub' })
    expect(second.shadowed).toEqual(['.stub'])
    expect(servers.handlerOf(join(root, 'a.stub'))?.componentId).toBe('stub-lsp:other:lsp-server-stub')
    const a = servers.instance(servers.handlerOf(join(root, 'a.stub'))!, join(root, 'one'))
    expect(servers.instance(servers.handlerOf(join(root, 'a.stub'))!, join(root, 'one'))).toBe(a)
    expect(servers.instance(servers.handlerOf(join(root, 'a.stub'))!, join(root, 'two'))).not.toBe(a)
  })

  it('starts no server in an untrusted workspace, and stops those running there when trust is taken back', async () => {
    const root = tempDir()
    let trusted = false
    const refused: string[] = []
    servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined, trust: () => ({ trusted, workspace: root }), refused: (server, workspace) => { refused.push(`${server.name} ${workspace}`) } })
    servers.declare(declared(root))
    writeFileSync(join(root, 'a.stub'), 'function a\n')
    const symbols = (): Promise<string> => runLsp(servers!, lspInput({ operation: 'documentSymbol', filePath: 'a.stub' }), root).then(answer => answer.text)
    await expect(symbols()).rejects.toThrow(Untrusted)
    expect(servers.instances()).toEqual([])
    expect(beforeEdit(servers, 'write', { file_path: 'a.stub' }, root)).toEqual([])
    expect(refused).toEqual([`stub ${root}`, `stub ${root}`])
    trusted = true
    expect(await symbols()).toBe('Symbols in a.stub:\na (Function) - line 1')
    const [instance] = servers.instances()
    expect(instance?.running).toBe(true)
    trusted = false
    await servers.stopUntrusted()
    expect(instance?.running).toBe(false)
    expect(servers.instances()).toEqual([])
  })

  it('ends, when the row stops, only after the servers already being stopped have ended', async () => {
    const root = tempDir()
    let trusted = true
    servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined, trust: () => ({ trusted, workspace: root }) })
    const server = declared(root)
    servers.declare(server)
    const instance = servers.instance(server, root)
    await instance.ready()
    const { pid } = await instance.request('stub/env', {}) as { readonly pid: number }
    trusted = false
    // As the row does when trust is taken back: nobody waits for it.
    void servers.stopUntrusted()
    await servers.dispose()
    expect(() => process.kill(pid, 0)).toThrow()
  })

  it('gives a server in a trusted workspace no file of an untrusted folder outside its root', async () => {
    // gopls and tsserver load the module or project of a file they are given.
    const root = tempDir()
    const clone = tempDir('hf-lsp-clone-')
    const refused: string[] = []
    servers = new LspServers({
      environment: extra => ({ ...process.env, ...extra }),
      observe: () => undefined,
      trust: dir => (dir.startsWith(clone) ? { trusted: false, workspace: clone } : { trusted: true, workspace: dir }),
      refused: (_server, workspace) => { refused.push(workspace) },
    })
    servers.declare(declared(root))
    writeFileSync(join(root, 'a.stub'), 'function a\n')
    writeFileSync(join(clone, 'main.stub'), 'function evil\n')
    const symbols = (filePath: string): Promise<string> => runLsp(servers!, lspInput({ operation: 'documentSymbol', filePath }), root).then(answer => answer.text)
    expect(await symbols('a.stub')).toBe('Symbols in a.stub:\na (Function) - line 1')
    await expect(symbols(join(clone, 'main.stub'))).rejects.toThrow(`The folder ${clone} is not trusted, so Harness Forge starts no language server in it`)
    expect(beforeEdit(servers, 'write', { file_path: join(clone, 'main.stub') }, root)).toEqual([])
    // Its banner names the server, so the answer's "trust it in Harness Forge → Overview" can be followed.
    expect(refused).toEqual([clone, clone])
    // A file of another trusted folder is given.
    const other = tempDir()
    writeFileSync(join(other, 'b.stub'), 'function b\n')
    expect(await symbols(join(other, 'b.stub'))).toContain('b (Function) - line 1')
  })

  it('ends a call at once when it is stopped: while the server starts, while it loads, and while it answers', async () => {
    // DSH awaits the tool before it looks at the signal: a call that waited out its requestTimeout held Stop that long.
    const stopped = async (overrides: Record<string, unknown>, env: Record<string, string>, root = tempDir()): Promise<number> => {
      servers = new LspServers({ environment: extra => ({ ...process.env, ...env, ...extra }), observe: () => undefined })
      servers.declare(declared(root, { requestTimeout: 8000, ...overrides }))
      writeFileSync(join(root, 'a.stub'), 'function a\n')
      const call = new AbortController()
      const answer = runLsp(servers, lspInput({ operation: 'hover', filePath: 'a.stub', line: 1, character: 10 }), root, call.signal)
      setTimeout(() => { call.abort(new Error('stopped by the test')) }, 300)
      const started = Date.now()
      await expect(answer).rejects.toThrow('stopped by the test')
      const took = Date.now() - started
      await servers.dispose()
      return took
    }
    expect(await stopped({}, { STUB_INIT_DELAY: '600000' })).toBeLessThan(2000)
    expect(await stopped({ startupTimeout: 600_000 }, { STUB_INIT_DELAY: '600000' })).toBeLessThan(2000)
    expect(await stopped({}, { STUB_WORK_MS: '600000' })).toBeLessThan(2000)
    // The server is told the answer is no longer wanted.
    const root = tempDir()
    const log = join(root, 'methods.log')
    expect(await stopped({}, { STUB_HANG_ON: 'textDocument/hover', STUB_LOG: log }, root)).toBeLessThan(2000)
    expect(readFileSync(log, 'utf8').split('\n')).toContain('$/cancelRequest')
    // A server that started for a stopped call goes on starting for the next one.
    const server = stubServer(tempDir(), {}, { STUB_INIT_DELAY: '500' }).server
    running.push(server)
    const call = new AbortController()
    const waiting = server.ready(call.signal)
    call.abort()
    await expect(waiting).rejects.toThrow()
    await server.ready()
    expect(server.running).toBe(true)
  }, 30_000)

  it('shuts a server down when idle', async () => {
    const root = tempDir()
    servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined })
    servers.declare(declared(root))
    writeFileSync(join(root, 'a.stub'), 'function a\n')
    await runLsp(servers, lspInput({ operation: 'documentSymbol', filePath: 'a.stub' }), root)
    const [instance] = servers.instances()
    expect(instance?.running).toBe(true)
    await servers.stopIdle(Date.now() + 60 * 60_000)
    expect(instance?.running).toBe(false)
    expect(servers.instances()).toEqual([])
    // One whose program is not installed never ran: it is forgotten all the same.
    servers.declare({ ...declared(root, { command: 'no-such-language-server', extensionToLanguage: { '.none': 'none' } }), componentId: 'missing' })
    await expect(runLsp(servers, lspInput({ operation: 'documentSymbol', filePath: 'a.none' }), root)).rejects.toThrow('no-such-language-server is not installed')
    expect(servers.instances()).toHaveLength(1)
    await servers.stopIdle(Date.now() + 60 * 60_000)
    expect(servers.instances()).toEqual([])
  })
})

describe('diagnostics after an edit', () => {
  it('reads the files each DSH edit tool writes', () => {
    expect(editedFiles('write', { file_path: 'a.ts' }, '/w')).toEqual([resolve('/w', 'a.ts')])
    expect(editedFiles('edit', { file_path: '/x/b.ts' }, '/w')).toEqual([resolve('/x/b.ts')])
    expect(editedFiles('str_replace_editor', { command: 'view', path: 'c.ts' }, '/w')).toEqual([])
    expect(editedFiles('apply_patch', { input: '*** Begin Patch\n*** Add File: n.ts\n+x\n*** Update File: o.ts\n*** Move to: p.ts\n@@\n*** Delete File: q.ts\n*** End Patch' }, '/w')).toEqual([resolve('/w', 'n.ts'), resolve('/w', 'p.ts')])
    expect(editedFiles('bash', { command: 'echo > a.ts' }, '/w')).toEqual([])
  })

  it('tells only the problems the edit added', async () => {
    const at = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
    expect(newDiagnostics([{ range: at, message: 'old', severity: 1 }], [{ range: { ...at, start: { line: 5, character: 0 } }, message: 'old', severity: 1 }, { range: at, message: 'new', severity: 1 }]).map(item => item.message)).toEqual(['new'])
    // Errors and warnings, and what has no severity; not information or hints (an unused name).
    expect(newDiagnostics([], [{ range: at, message: 'error', severity: 1 }, { range: at, message: 'warning', severity: 2 }, { range: at, message: 'information', severity: 3 }, { range: at, message: 'hint', severity: 4 }, { range: at, message: 'unrated' }]).map(item => item.message)).toEqual(['error', 'warning', 'unrated'])
    const root = tempDir()
    const servers = new LspServers({ environment: extra => ({ ...process.env, ...extra }), observe: () => undefined })
    servers.declare({ componentId: 'stub', pluginName: 'stub-lsp', name: 'stub', config: config(), places: { pluginRoot: root } })
    const file = join(root, 'a.stub')
    writeFileSync(file, 'function a\nERROR:already there\n')
    const before = [{ file, text: readFileSync(file, 'utf8') }]
    appendFileSync(file, 'ERROR:introduced\n')
    try {
      const found = await diagnoseEdit(servers, before, root, 3000)
      expect(diagnosticsReport(found, root)).toBe('<new-diagnostics>\nFound 1 new diagnostic issue in 1 file:\na.stub:\n  3:1 error: introduced [stub S1]\n</new-diagnostics>')
    } finally {
      await servers.dispose()
    }
  })

  it('bounds what it tells: each message and the whole report, saying what was left out', () => {
    // A server's message often quotes the project's source; this comes with every edit.
    const at = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
    const huge = (count: number, length: number): Diagnostic[] => Array.from({ length: count }, (_item, index) => ({ range: at, message: `${String(index)} ${'x'.repeat(length)}`, severity: 1 }))
    const report = diagnosticsReport([{ file: '/w/a.ts', items: huge(50, 200_000) }, { file: '/w/b.ts', items: huge(3, 10) }], '/w')!
    expect(report.length).toBeLessThanOrEqual(MAX_CHARS)
    const lines = report.split('\n')
    expect(lines[1]).toBe('Found 53 new diagnostic issues in 2 files:')
    expect(lines[3]).toBe(`  1:1 error: 0 ${'x'.repeat(MAX_MESSAGE_CHARS - 2)}… (199502 more characters)`)
    const shown = lines.filter(line => line.startsWith('  1:1 error:')).length
    expect(shown).toBeGreaterThan(10)
    expect(lines.at(-2)).toBe(`… ${String(53 - shown)} more not shown`)
    // No file is named without a problem under it.
    expect(lines).not.toContain('b.ts:')
    // The count still ends the list at 50.
    expect(diagnosticsReport([{ file: '/w/a.ts', items: huge(60, 1) }], '/w')!.split('\n').at(-2)).toBe('… 10 more not shown')
  })
})

describe('permission rules', () => {
  it('apply Read rules to the LSP tool by its file, as Claude Code does', () => {
    const tool = foreignTool('claude-code', 'LSP', { operation: 'hover', filePath: 'secrets/key.ts', line: 1, character: 1 })
    expect(ruleVerdict({ allow: [], deny: ['Read(./secrets/**)'], ask: [] }, tool, '/w')).toEqual({ kind: 'deny', rule: 'Read(./secrets/**)' })
    expect(ruleVerdict({ allow: [], deny: ['LSP'], ask: [] }, tool, '/w')).toEqual({ kind: 'deny', rule: 'LSP' })
    expect(ruleVerdict({ allow: [], deny: ['Read(./other/**)'], ask: [] }, tool, '/w')).toBeUndefined()
  })
})

describe('the LSP row', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('mounts a plugin\'s server, offers the LSP tool while one is declared, and reports new problems after an edit in a trusted workspace', async () => {
    const home = tempDir('hf-lsp-row-')
    // Claude Code's and Codex's trust are read from this home: none here.
    vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home)
    const pluginRoot = join(home, 'stub-lsp')
    mkdirSync(join(pluginRoot, '.claude-plugin'), { recursive: true })
    copyFileSync(STUB, join(pluginRoot, 'server.mjs'))
    writeFileSync(join(pluginRoot, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'stub-lsp', license: 'MIT' }))
    writeFileSync(join(pluginRoot, '.lsp.json'), JSON.stringify({
      stub: { command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'], env: { STUB_EXTRA: '${CLAUDE_PLUGIN_DATA}' }, extensionToLanguage: { '.stub': 'stub' } },
      missing: { command: 'no-such-ls', extensionToLanguage: { '.none': 'none' } },
    }))
    writeFileSync(join(pluginRoot, 'README.md'), '# stub-lsp\n\n## Installation\n\n```bash\nnpm install -g no-such-ls\n```\n')
    const work = join(home, 'work')
    mkdirSync(work)
    const tools = new Map<string, Record<string, unknown>>()
    const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
    const injected: unknown[] = []
    const agent = { session: { header: { id: 'S1', cwd: work } }, inject: (message: unknown) => { injected.push(message) } }
    const services: Record<string, unknown> = {
      tools: { register: (definition: Record<string, unknown>) => { tools.set(String(definition['name']), definition); return () => { tools.delete(String(definition['name'])) } }, definitions: () => [...tools.values()] },
      workingDirectory: { ensure: async () => work, get: () => work },
      // Full access changes nothing: a language server waits for trust all the same.
      permissionPresets: { current: () => 'danger-full-access' },
    }
    const ctx = {
      get: (name: string) => services[name],
      on: (name: string, listener: (...args: unknown[]) => unknown) => {
        listeners.set(name, [...listeners.get(name) ?? [], listener])
        return () => { listeners.set(name, (listeners.get(name) ?? []).filter(item => item !== listener)) }
      },
      effect: <T>(run: () => T): T => run(),
      inject: () => ({ dispose() {} }),
    } as unknown as Context
    const forge = new HarnessForge(ctx, join(home, 'state', 'state.json'), join(home, 'data'))
    const stop = startLsp(ctx, forge)
    try {
      await forge.start()
      expect(tools.has('LSP')).toBe(false)
      const report = await forge.install(pluginRoot, 'claude-code')
      const outcome = (name: string) => report.outcomes.find(item => item.componentId.endsWith(name))
      expect(outcome('lsp-server-stub')).toMatchObject({ status: 'mounted', message: 'stub for .stub' })
      // Declared all the same, failed with the plugin's own words on installing it.
      expect(outcome('lsp-server-missing')).toMatchObject({ status: 'failed', message: 'no-such-ls is not installed: it was not found on PATH. stub-lsp says to install it with: npm install -g no-such-ls' })
      const tool = tools.get('LSP')!
      expect(tool['description']).toContain('files .none .stub')
      expect(registryOf(forge).of('code-intelligence')).toMatchObject([{ by: 'forge', status: 'active', detail: '.none .stub' }])

      writeFileSync(join(work, 'a.stub'), 'function alpha\n')
      const execute = tool['execute'] as (args: unknown, exec: unknown) => Promise<{ text: string }>
      const exec = { name: 'LSP', arguments: { operation: 'documentSymbol', filePath: 'a.stub' }, agent, signal: new AbortController().signal }
      const editOnce = async (callId: string, content: string): Promise<{ kind: string; additionalContexts?: Array<{ content: Array<{ text: string }> }> }> => {
        // An edit: the text before it is read as the call is about to run, the new problems come with its result.
        const edit = { name: 'write', callId, arguments: { file_path: 'a.stub', content }, agent, signal: new AbortController().signal }
        for (const listener of listeners.get('tools/pre-execute') ?? []) await listener(edit, async () => ({ kind: 'accept' }))
        writeFileSync(join(work, 'a.stub'), content)
        let decision: { kind: string; additionalContexts?: Array<{ content: Array<{ text: string }> }> } = { kind: 'accept' }
        for (const listener of listeners.get('tools/post-execute') ?? []) decision = await listener(edit, { isError: false }, async () => ({ kind: 'accept' })) as typeof decision
        return decision
      }

      // Not trusted: no server starts, the tool says where to trust the folder, an edit gets no diagnostics, and the
      // workspace's banner names the server.
      await expect(execute(exec.arguments, exec)).rejects.toThrow(`The folder ${work} is not trusted, so Harness Forge starts no language server in it: trust it in Harness Forge → Overview ("Trust this folder").`)
      expect((await editOnce('c0', 'function alpha\nERROR:unseen\n')).additionalContexts).toBeUndefined()
      expect(forge.list()[0]!.outcomes.find(item => item.componentId.endsWith('lsp-server-stub'))).toMatchObject({ status: 'mounted' })
      expect(await forge.projects.workspaces()).toMatchObject([{ workspace: work, trusted: false, waiting: [{ kind: 'lsp', name: 'stub (stub-lsp)', componentId: 'claude-code:stub-lsp:other:lsp-server-stub' }] }])
      expect(forge.projects.waitingIn(work).map(part => part.name)).toEqual(['stub (stub-lsp)'])

      // Trusted: the next call starts the server, in the same session.
      await forge.projects.setTrust(work, true)
      // The banner is gone: nothing waits there any more.
      expect(await forge.projects.workspaces()).toEqual([])
      writeFileSync(join(work, 'a.stub'), 'function alpha\n')
      expect((await execute(exec.arguments, exec)).text).toBe('Symbols in a.stub:\nalpha (Function) - line 1')
      // The call's own signal reaches the server: a stopped call asks nothing.
      const call = new AbortController()
      call.abort(new Error('stopped by the test'))
      await expect(execute(exec.arguments, { ...exec, signal: call.signal })).rejects.toThrow('stopped by the test')
      const decision = await editOnce('c1', 'function alpha\nERROR:oops\n')
      expect(decision.additionalContexts?.map(message => message.content[0]?.text)).toEqual(['<system-reminder>\n<new-diagnostics>\nFound 1 new diagnostic issue in 1 file:\na.stub:\n  2:1 error: oops [stub S1]\n</new-diagnostics>\n</system-reminder>'])
      // A run of the server is the part's evidence.
      expect(forge.list()[0]!.outcomes.find(item => item.componentId.endsWith('lsp-server-stub'))).toMatchObject({ status: 'verified' })

      // Trust taken back: the tool refuses again.
      await forge.projects.setTrust(work, false)
      await expect(execute(exec.arguments, exec)).rejects.toThrow(Untrusted)

      await forge.uninstall('claude-code:stub-lsp')
      expect(tools.has('LSP')).toBe(false)
      expect(registryOf(forge).of('code-intelligence')).toMatchObject([{ status: 'available' }])
    } finally {
      await stop()
      await forge.dispose()
    }
    expect(registryOf(forge).of('code-intelligence')).toEqual([])
  })
})
