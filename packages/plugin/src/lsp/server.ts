/**
 * One running language server for one workspace root: its process, the `initialize` handshake, the documents it was
 * given and the diagnostics it published. How it starts, restarts and stops follows Claude Code's documented rules
 * (https://code.claude.com/docs/en/plugins/manifest-reference.md#lspservers and components.md, "Configure a slow
 * language server"):
 *
 * - `startupTimeout` unset: "requests wait for the server. If it takes longer than `requestTimeout` to start, …
 *   calls return an `is still starting` error right away until it's ready";
 * - `startupTimeout` set: "the waiting request fails and Claude Code stops the server. Claude Code restarts it on
 *   the next request, up to `maxRestarts` times";
 * - a crash restarts it on the next request while `restartOnCrash` holds and restarts remain; then it "stays
 *   stopped" (here: until the part is mounted again);
 * - a missing program is no crash: "Claude Code tries again the next time Claude edits a matching file";
 * - stopping sends `shutdown` and `exit`, and ends the process after `shutdownTimeout`.
 * @module @kirkchinese/harness-forge/lsp
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { killProcessTree } from '../hooks/process.js'
import { findExecutable, type LspServerConfig } from './config.js'
import { JsonRpcConnection, ResponseError, stoppedBy } from './jsonrpc.js'

/** Everything one server process starts from, resolved for its root. */
export interface ServerLaunch {
  /** The server's declared name. */
  readonly name: string
  /** The plugin that declares it. */
  readonly plugin: string
  readonly command: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly root: string
  readonly config: LspServerConfig
  /** The plugin's own words on installing the program. */
  readonly installHint?: string
  readonly clientVersion?: string
}

/** An LSP diagnostic, as published. */
export interface Diagnostic {
  readonly range: { readonly start: { readonly line: number; readonly character: number }; readonly end: { readonly line: number; readonly character: number } }
  readonly severity?: number
  readonly code?: string | number
  readonly source?: string
  readonly message: string
}

/** The last diagnostics a server published for one document. */
export interface Published {
  readonly version?: number
  readonly items: readonly Diagnostic[]
  /** Increases with every publication of this server. */
  readonly seq: number
}

/** The program is not installed: nothing was started. */
export class NotInstalled extends Error {
  constructor(readonly command: string, plugin: string, hint: string | undefined) {
    super(`${command} is not installed: it was not found on PATH.${hint !== undefined ? ` ${plugin} says to install it with: ${hint}` : ` Install it as ${plugin}'s README says.`}`)
    this.name = 'NotInstalled'
  }
}

/** The reaction to a server's own events: it started, or it failed (with why). */
export interface ServerEvents {
  started(): void
  failed(reason: string): void
}

const STDERR_TAIL = 2000
/**
 * How long after its start a server's startup work, as it reports it (`$/progress`, "Initializing JS/TS language
 * features" of typescript-language-server, a project load or index), holds requests back at most: a request asked
 * before tsserver loaded the project answers from the open file alone (a definition then is the import line).
 */
export const STARTUP_WORK_MS = 20_000
/** How long after its first document opens a server has to say it began such work. */
const WORK_BEGINS_MS = 1500

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The `section` of the configured settings, by its dotted path (`workspace/configuration`). */
function section(settings: unknown, path: unknown): unknown {
  if (typeof path !== 'string' || path.length === 0) return settings ?? null
  let value: unknown = settings
  for (const key of path.split('.')) {
    if (!isRecord(value)) return null
    value = value[key]
  }
  return value ?? null
}

/** How long a killed server's process may take to go. */
const KILL_WAIT_MS = 1000

/** Resolves once the process has ended, or after `ms`. */
function exited(child: ChildProcess, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve()
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** `promise`, or a rejection as soon as `signal` aborts; `promise` itself runs on. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise
  if (signal.aborted) return Promise.reject(stoppedBy(signal))
  return new Promise((resolve, reject) => {
    const abort = (): void => { reject(stoppedBy(signal)) }
    signal.addEventListener('abort', abort, { once: true })
    void promise.then(resolve, reject).finally(() => { signal.removeEventListener('abort', abort) })
  })
}

export class LanguageServer {
  private child: ChildProcess | undefined
  private connection: JsonRpcConnection | undefined
  private starting: Promise<void> | undefined
  private startedAt = 0
  private state: 'idle' | 'starting' | 'ready' | 'stopped' = 'idle'
  /** Why it is not running, when it ended or could not start. */
  private failure: string | undefined
  private restarts = 0
  private stopping = false
  private readonly documents = new Map<string, { version: number; text: string }>()
  private readonly published = new Map<string, Published>()
  private seq = 0
  private readonly waiters = new Set<() => void>()
  private stderr = ''
  /** The work the server reports under way (`$/progress` tokens begun and not ended), and whether it reported any. */
  private readonly work = new Set<string | number>()
  private workSeen = false
  private firstOpenAt = 0
  /** When it last served a request, for the idle shutdown. */
  lastUsed = Date.now()

  constructor(readonly launch: ServerLaunch, private readonly events: ServerEvents) {}

  get running(): boolean {
    return this.state === 'ready' || this.state === 'starting'
  }

  /**
   * Ready to answer requests: started when it is not running. Throws when it cannot start, has stopped for good,
   * or is still starting past `requestTimeout` (without a `startupTimeout`); at once when `signal` aborts, while the
   * server goes on starting for the next call.
   */
  async ready(signal?: AbortSignal): Promise<void> {
    this.lastUsed = Date.now()
    const { config, name } = this.launch
    if (signal?.aborted === true) throw stoppedBy(signal)
    if (this.state === 'ready') return
    if (this.state === 'stopped') throw new Error(`the ${name} language server stopped: ${this.failure ?? 'it was shut down'}`)
    if (this.state === 'starting' && config.startupTimeout === undefined && Date.now() - this.startedAt > config.requestTimeout) {
      throw new Error(`the ${name} language server is still starting`)
    }
    if (this.starting === undefined) this.starting = this.start().finally(() => { this.starting = undefined })
    const starting = this.starting
    if (config.startupTimeout !== undefined) return abortable(starting, signal)
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new Error(`the ${name} language server is still starting`)) }, Math.max(0, config.requestTimeout - (Date.now() - this.startedAt)))
      timer.unref?.()
    })
    try {
      await abortable(Promise.race([starting, waited]), signal)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private async start(): Promise<void> {
    const { config, name, root } = this.launch
    const executable = findExecutable(this.launch.command, this.launch.env)
    if (executable === undefined) {
      this.failure = new NotInstalled(this.launch.command, this.launch.plugin, this.launch.installHint).message
      this.events.failed(this.failure)
      throw new NotInstalled(this.launch.command, this.launch.plugin, this.launch.installHint)
    }
    this.state = 'starting'
    this.startedAt = Date.now()
    this.stopping = false
    this.documents.clear()
    this.published.clear()
    this.work.clear()
    this.workSeen = false
    this.firstOpenAt = 0
    this.stderr = ''
    const child = this.spawn(executable)
    this.child = child
    const connection = new JsonRpcConnection(child.stdout!, child.stdin!, {
      notification: (method, params) => { this.notification(method, params) },
      request: (method, params) => this.serverRequest(method, params),
      closed: (reason) => { this.ended(child, reason) },
    })
    this.connection = connection
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString('utf8')).slice(-STDERR_TAIL) })
    child.on('error', (error) => { connection.close(`it could not start: ${error.message}`) })
    child.on('exit', (code, signal) => { connection.close(`it exited (${signal !== null ? `signal ${signal}` : `code ${String(code)}`})`) })
    const rootUri = pathToFileURL(root).href
    try {
      await connection.request('initialize', {
        processId: process.pid,
        clientInfo: { name: 'Harness Forge', ...(this.launch.clientVersion !== undefined ? { version: this.launch.clientVersion } : {}) },
        rootUri,
        rootPath: root,
        workspaceFolders: [{ uri: rootUri, name: basename(root) }],
        ...(config.initializationOptions !== undefined ? { initializationOptions: config.initializationOptions } : {}),
        capabilities: {
          general: { positionEncodings: ['utf-16'] },
          window: { workDoneProgress: true },
          workspace: { configuration: true, workspaceFolders: true, symbol: { dynamicRegistration: false } },
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: true, willSave: false, willSaveWaitUntil: false },
            hover: { contentFormat: ['markdown', 'plaintext'] },
            definition: { linkSupport: true },
            implementation: { linkSupport: true },
            references: {},
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            callHierarchy: {},
            publishDiagnostics: { relatedInformation: false, versionSupport: true },
          },
        },
      }, config.startupTimeout)
    } catch (error: unknown) {
      const reason = connection.closedBecause !== undefined ? this.withStderr(connection.closedBecause) : error instanceof Error ? error.message : String(error)
      // A startup timeout or a failed handshake stops it; the next request starts it again while restarts remain.
      await this.kill()
      // Stopped while it started (its part went, or it idled): that is no failure of the server.
      if (this.stopping) this.state = 'stopped'
      else this.failed(reason)
      throw new Error(`the ${name} language server did not start: ${reason}`)
    }
    connection.notify('initialized', {})
    if (config.settings !== undefined) connection.notify('workspace/didChangeConfiguration', { settings: config.settings })
    this.state = 'ready'
    this.failure = undefined
    this.events.started()
  }

  private spawn(executable: string): ChildProcess {
    const { args, env, root } = this.launch
    const options = { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' }
    // A Windows `.cmd` / `.bat` shim (npm's) runs through cmd.exe, as the shell would run it.
    if (process.platform === 'win32' && /\.(?:cmd|bat)$/iu.test(executable)) {
      const quoted = [executable, ...args].map(arg => `"${arg.replace(/"/gu, '""')}"`).join(' ')
      return spawn(process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `"${quoted}"`], { ...options, windowsVerbatimArguments: true })
    }
    return spawn(executable, [...args], options)
  }

  private withStderr(reason: string): string {
    const tail = this.stderr.trim().split(/\r?\n/u).slice(-3).join(' | ')
    return tail.length > 0 ? `${reason}: ${tail.slice(-400)}` : reason
  }

  /** A failure that counts against the restarts: past the last one it stays stopped. */
  private failed(reason: string): void {
    this.failure = reason
    const { config } = this.launch
    if (!config.restartOnCrash || this.restarts >= config.maxRestarts) this.state = 'stopped'
    else {
      this.restarts++
      this.state = 'idle'
    }
    this.events.failed(reason)
  }

  private ended(child: ChildProcess, reason: string): void {
    if (this.child !== child) return
    this.child = undefined
    this.connection = undefined
    for (const wake of [...this.waiters]) wake()
    if (this.stopping) {
      this.state = 'stopped'
      return
    }
    // Ended while starting: the handshake reports it.
    if (this.state === 'ready') this.failed(this.withStderr(reason))
    killProcessTree(child, { report: () => undefined })
  }

  private notification(method: string, params: unknown): void {
    if (method === '$/progress' && isRecord(params) && (typeof params['token'] === 'string' || typeof params['token'] === 'number') && isRecord(params['value'])) {
      const kind = params['value']['kind']
      if (kind === 'begin') {
        this.work.add(params['token'])
        this.workSeen = true
      } else if (kind === 'end') this.work.delete(params['token'])
      for (const wake of [...this.waiters]) wake()
      return
    }
    if (method !== 'textDocument/publishDiagnostics' || !isRecord(params) || typeof params['uri'] !== 'string' || !Array.isArray(params['diagnostics'])) return
    const items = params['diagnostics'].filter((item): item is Diagnostic => isRecord(item) && typeof item['message'] === 'string' && isRecord(item['range']))
    this.published.set(params['uri'], { ...(typeof params['version'] === 'number' ? { version: params['version'] } : {}), items, seq: ++this.seq })
    for (const wake of [...this.waiters]) wake()
  }

  private serverRequest(method: string, params: unknown): unknown {
    const rootUri = pathToFileURL(this.launch.root).href
    switch (method) {
      case 'workspace/configuration': {
        const items = isRecord(params) && Array.isArray(params['items']) ? params['items'] : []
        return items.map(item => section(this.launch.config.settings, isRecord(item) ? item['section'] : undefined))
      }
      case 'workspace/workspaceFolders': return [{ uri: rootUri, name: basename(this.launch.root) }]
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/workDoneProgress/create':
      case 'window/showMessageRequest':
        return null
      // The tool is read-only: an edit the server proposes is refused.
      case 'workspace/applyEdit': return { applied: false, failureReason: 'Harness Forge applies no edits from a language server' }
      default: throw new ResponseError(`unhandled method ${method}`, -32601)
    }
  }

  /**
   * Send a request once the server is ready and done with the startup work it reports, within `requestTimeout`. Each
   * wait ends when `signal` aborts: DSH awaits a tool's `execute` before it looks at the signal, so a call that kept
   * waiting would hold the stopped turn (`dsh-tools` 0.4.0-rc.1, `await tool.execute(...)`).
   */
  async request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    await this.ready(signal)
    await this.startupWork(signal)
    const connection = this.connection
    if (connection === undefined) throw new Error(`the ${this.launch.name} language server is not running: ${this.failure ?? 'it ended'}`)
    this.lastUsed = Date.now()
    return connection.request(method, params, this.launch.config.requestTimeout, signal)
  }

  /**
   * Until the work the server reported since it started ends, at most {@link STARTUP_WORK_MS} after its start. A
   * server begins it once a document opens: one that has said nothing yet gets {@link WORK_BEGINS_MS} to say so.
   */
  private async startupWork(signal?: AbortSignal): Promise<void> {
    const deadline = this.startedAt + Math.min(STARTUP_WORK_MS, this.launch.config.requestTimeout)
    if (!this.workSeen && this.firstOpenAt > 0) await this.until(() => this.workSeen, Math.min(deadline, this.firstOpenAt + WORK_BEGINS_MS) - Date.now(), signal)
    await this.until(() => this.work.size === 0, deadline - Date.now(), signal)
  }

  /** Until `check` holds, the server ends, or `ms` pass; whether it holds. Rejects once `signal` aborts. */
  private until(check: () => boolean, ms: number, signal?: AbortSignal): Promise<boolean> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted === true) return reject(stoppedBy(signal))
      if (check() || ms <= 0) return resolve(check())
      const timer = setTimeout(() => { done(false) }, ms)
      timer.unref?.()
      const wake = (): void => { if (check() || this.connection === undefined) done(check()) }
      const abort = (): void => {
        finish()
        reject(stoppedBy(signal!))
      }
      const finish = (): void => {
        clearTimeout(timer)
        this.waiters.delete(wake)
        signal?.removeEventListener('abort', abort)
      }
      const done = (value: boolean): void => {
        finish()
        resolve(value)
      }
      this.waiters.add(wake)
      signal?.addEventListener('abort', abort, { once: true })
    })
  }

  /** The language id a file is opened with. */
  languageOf(file: string): string | undefined {
    return this.launch.config.extensionToLanguage[extname(file)]
  }

  /**
   * Give the server a document's text: `didOpen` the first time, `didChange` (full text) when it changed. Returns
   * its URI, the version it now has, and whether anything was sent.
   */
  async sync(file: string, text?: string, signal?: AbortSignal): Promise<{ readonly uri: string; readonly version: number; readonly changed: boolean }> {
    await this.ready(signal)
    const uri = pathToFileURL(file).href
    const content = text ?? readFileSync(file, 'utf8')
    const open = this.documents.get(uri)
    const connection = this.connection
    if (connection === undefined) throw new Error(`the ${this.launch.name} language server is not running`)
    if (open === undefined) {
      if (this.documents.size === 0) this.firstOpenAt = Date.now()
      this.documents.set(uri, { version: 1, text: content })
      connection.notify('textDocument/didOpen', { textDocument: { uri, languageId: this.languageOf(file) ?? 'plaintext', version: 1, text: content } })
      return { uri, version: 1, changed: true }
    }
    if (open.text === content) return { uri, version: open.version, changed: false }
    const version = open.version + 1
    this.documents.set(uri, { version, text: content })
    connection.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text: content }] })
    return { uri, version, changed: true }
  }

  /** `didSave`, for servers that check a file when it is saved. */
  saved(uri: string): void {
    this.connection?.notify('textDocument/didSave', { textDocument: { uri } })
  }

  /** The text the server has of an open document. */
  documentText(uri: string): string | undefined {
    return this.documents.get(uri)?.text
  }

  /** The last diagnostics published for a document. */
  diagnosticsOf(uri: string): Published | undefined {
    return this.published.get(uri)
  }

  /** The publication sequence now: a later publication has a higher one. */
  get publications(): number {
    return this.seq
  }

  /**
   * Wait for a publication for `uri` after `after` (a {@link publications} value) and of at least `version` when the
   * server says which; then `settleMs` more for one that follows. False when none came within `timeoutMs`.
   */
  async waitForDiagnostics(uri: string, after: number, version: number | undefined, timeoutMs: number, signal?: AbortSignal, settleMs = 150): Promise<boolean> {
    const fresh = (): boolean => {
      const published = this.published.get(uri)
      return published !== undefined && published.seq > after && (published.version === undefined || version === undefined || published.version >= version)
    }
    const deadline = Date.now() + timeoutMs
    if (!await this.until(fresh, deadline - Date.now(), signal)) return false
    // Some servers publish twice (syntax, then types): take the one that follows closely.
    const seen = this.published.get(uri)?.seq ?? 0
    await this.until(() => (this.published.get(uri)?.seq ?? 0) > seen, Math.min(settleMs, Math.max(0, deadline - Date.now())), signal)
    return true
  }

  /**
   * Shut the server down: `shutdown`, `exit`, and the process ended after `shutdownTimeout` (or `budgetMs`, if less).
   * One that is still starting is ended at once: no document is open in it, and it may never answer `initialize`.
   */
  async stop(budgetMs?: number): Promise<void> {
    this.stopping = true
    if (this.starting !== undefined) {
      await this.kill()
      await this.starting.catch(() => undefined)
    }
    const connection = this.connection
    const child = this.child
    const timeout = Math.min(this.launch.config.shutdownTimeout, budgetMs ?? Number.POSITIVE_INFINITY)
    if (connection !== undefined && child !== undefined && this.state === 'ready') {
      try {
        await connection.request('shutdown', undefined, timeout)
        connection.notify('exit')
      } catch {
        // It did not answer: it is ended below.
      }
      await exited(child, Math.min(timeout, 2000))
    }
    // Named: a server whose output ended before its process did is no longer `this.child` (`ended`).
    await this.kill(child)
    if (child !== undefined) await exited(child, KILL_WAIT_MS)
    this.state = 'stopped'
  }

  private async kill(child = this.child): Promise<void> {
    this.child = undefined
    this.connection?.close('it was stopped')
    this.connection = undefined
    if (child !== undefined && child.exitCode === null && child.signalCode === null) killProcessTree(child, { report: () => undefined })
  }
}
