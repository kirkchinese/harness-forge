/**
 * The language servers migrated plugins declare, and those running. A server is started lazily, for the file
 * types it declares, one per workspace root, and shut down after {@link IDLE_MS} without a request and when the row
 * stops (DSH exiting or the row switched off). "When two enabled servers claim the same extension, the first
 * registered handles those files and the other isn't used for them, whether the servers come from one plugin or
 * two" (https://code.claude.com/docs/en/plugins/components.md#lsp-servers).
 *
 * A server runs the code of the project it opens (rust-analyzer runs build scripts and proc macros, others load the
 * project's plugins), outside DSH's sandbox: it starts only in a workspace Harness Forge calls trusted, the check
 * project hooks and commands pass (`forge/trust.ts`), whatever the session's permission mode. A file outside its
 * root is given to it only from a trusted folder too, as servers load the project of a file they are given: gopls
 * "checks whether the file is contained in a module … and configures the build accordingly"
 * (https://github.com/golang/tools/blob/master/gopls/doc/workspace.md), and tsserver opens a configured project for "a
 * loose file that has 'tsconfig.json' or 'jsconfig.json' anywhere in one of containing folders" (`tsserverlibrary.d.ts`).
 * @module @kirkchinese/harness-forge/lsp
 */
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path'
import { expandField, exportedEnvironment, partContract, type PartPlaces } from '../shared/plugin-environment.js'
import type { LspServerConfig } from './config.js'
import { LanguageServer, type ServerEvents } from './server.js'

/** How long a server may go without a request before it is shut down. */
export const IDLE_MS = 10 * 60_000
/** How often idle servers are looked for. */
const SWEEP_MS = 60_000
/** How long shutting every server down may take when the row stops. */
const STOP_BUDGET_MS = 5_000

/** One server a mounted part declares. */
export interface DeclaredServer {
  readonly componentId: string
  readonly pluginId?: string
  readonly pluginName: string
  /** The server's declared name. */
  readonly name: string
  readonly config: LspServerConfig
  /** Where the part's variables point (`${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}`, its options). */
  readonly places: Omit<PartPlaces, 'projectDir'>
  readonly installHint?: string
}

/** What the servers run on. */
export interface ServersHost {
  /** The environment a process of plugin code starts from, with `extra` layered over it. */
  environment(extra: Readonly<Record<string, string>>): NodeJS.ProcessEnv
  /** A server of this part started, or failed, with why. */
  observe(componentId: string, ok: boolean, detail: string): void
  /** The trust of the workspace that holds a server's root; without it every workspace is (tests). */
  trust?(root: string): { readonly trusted: boolean; readonly workspace: string }
  /** A server would have started in an untrusted workspace, or opened a file of one. */
  refused?(server: DeclaredServer, workspace: string, root: string): void
  readonly clientVersion?: string
}

/** A server is not started: the workspace it would open is not trusted. */
export class Untrusted extends Error {
  constructor(readonly workspace: string) {
    super(`The folder ${workspace} is not trusted, so Harness Forge starts no language server in it: trust it in Harness Forge → Overview ("Trust this folder").`)
    this.name = 'Untrusted'
  }
}

export class LspServers {
  private readonly declared: DeclaredServer[] = []
  private readonly running = new Map<string, LanguageServer>()
  /** The servers being shut down, until their processes have ended: the row waits for them when it stops. */
  private readonly stopping = new Set<Promise<void>>()
  private readonly listeners = new Set<() => void>()
  private sweep: ReturnType<typeof setInterval> | undefined

  constructor(private readonly host: ServersHost) {}

  /**
   * Add a part's server; returns its removal (which stops its running servers) and the extensions an earlier server
   * already handles, which this one is not used for.
   */
  declare(server: DeclaredServer): { readonly dispose: () => Promise<void>; readonly shadowed: readonly string[] } {
    const shadowed = Object.keys(server.config.extensionToLanguage).filter(extension => this.handlerOf(`x${extension}`) !== undefined)
    this.declared.push(server)
    this.changed()
    return {
      shadowed,
      dispose: async () => {
        const at = this.declared.indexOf(server)
        if (at >= 0) this.declared.splice(at, 1)
        const stopped = this.stopAll(key => key.startsWith(`${server.componentId}\0`))
        this.changed()
        await stopped
      },
    }
  }

  /** Told when servers are added or removed. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener()
  }

  /** Every server declared now, in the order they were. */
  list(): readonly DeclaredServer[] {
    return this.declared
  }

  /** Every extension some server handles. */
  extensions(): string[] {
    return [...new Set(this.declared.flatMap(server => Object.keys(server.config.extensionToLanguage)))]
  }

  /** The server that handles a file: the first declared for its extension. */
  handlerOf(file: string): DeclaredServer | undefined {
    const extension = extname(file)
    return extension.length === 0 ? undefined : this.declared.find(server => Object.hasOwn(server.config.extensionToLanguage, extension))
  }

  /** The workspace root a server runs in: its `workspaceFolder`, else the session's working directory. */
  rootOf(server: DeclaredServer, cwd: string): string {
    const folder = server.config.workspaceFolder
    if (folder === undefined) return cwd
    const expanded = expandField(folder, partContract('claude-code', 'lsp'), { ...server.places, projectDir: cwd })
    return isAbsolute(expanded) ? expanded : resolve(cwd, expanded)
  }

  /**
   * Whether a server may run for `cwd` and open `file`: the workspace of its root is trusted, and a file outside that
   * root lies in a trusted folder. Told to the host when it may not.
   */
  permits(server: DeclaredServer, cwd: string, file?: string): boolean {
    const refused = this.refusal(server, cwd, file)
    if (refused === undefined) return true
    this.host.refused?.(server, refused.workspace, refused.root)
    return false
  }

  /** The untrusted workspace that keeps a server from running for `cwd` or opening `file`, and where it would. */
  private refusal(server: DeclaredServer, cwd: string, file: string | undefined): { readonly workspace: string; readonly root: string } | undefined {
    const root = this.rootOf(server, cwd)
    const trust = this.host.trust?.(root)
    if (trust === undefined) return undefined
    if (!trust.trusted) return { workspace: trust.workspace, root }
    if (file === undefined) return undefined
    const inside = relative(root, file)
    if (inside.length > 0 && !inside.startsWith('..') && !isAbsolute(inside)) return undefined
    const own = this.host.trust!(dirname(file))
    return own.trusted ? undefined : { workspace: own.workspace, root: dirname(file) }
  }

  /**
   * The running server of a declaration for a root, made (not yet started) when there is none, to open `file`.
   * @throws {Untrusted} when the workspace of its root is not trusted, or `file` lies outside that root in a folder
   *   that is not.
   */
  instance(server: DeclaredServer, cwd: string, file?: string): LanguageServer {
    const root = this.rootOf(server, cwd)
    const refused = this.refusal(server, cwd, file)
    if (refused !== undefined) {
      this.host.refused?.(server, refused.workspace, refused.root)
      throw new Untrusted(refused.workspace)
    }
    this.ensureSweep()
    const key = `${server.componentId}\0${root}`
    let instance = this.running.get(key)
    if (instance === undefined) {
      const contract = partContract('claude-code', 'lsp')
      const places: PartPlaces = { ...server.places, projectDir: root }
      const expand = (text: string): string => expandField(text, contract, places)
      const env = Object.fromEntries(Object.entries(server.config.env).map(([name, value]) => [name, expand(value)]))
      const events: ServerEvents = {
        started: () => { this.host.observe(server.componentId, true, `${server.name} started in ${root}`) },
        failed: (reason) => { this.host.observe(server.componentId, false, reason) },
      }
      instance = new LanguageServer({
        name: server.name,
        plugin: server.pluginName,
        command: expand(server.config.command),
        args: server.config.args.map(expand),
        // The part's own `env`, then what Claude Code exports to LSP processes ("after its own configured env").
        env: this.host.environment({ ...env, ...exportedEnvironment(contract, places) }),
        root,
        config: server.config,
        ...(server.installHint !== undefined ? { installHint: server.installHint } : {}),
        ...(this.host.clientVersion !== undefined ? { clientVersion: this.host.clientVersion } : {}),
      }, events)
      this.running.set(key, instance)
    }
    return instance
  }

  /** The running servers, for reading what they published. */
  instances(): readonly LanguageServer[] {
    return [...this.running.values()]
  }

  private ensureSweep(): void {
    if (this.sweep !== undefined) return
    this.sweep = setInterval(() => { void this.stopIdle() }, SWEEP_MS)
    this.sweep.unref?.()
  }

  /**
   * Shut down the servers idle for {@link IDLE_MS}, and forget those idle as long that never started (a program not
   * installed); the next request starts them again.
   */
  async stopIdle(now = Date.now(), idleMs = IDLE_MS): Promise<void> {
    await this.stopAll((_key, instance) => now - instance.lastUsed > idleMs)
  }

  /** Shut down the servers whose workspace is no longer trusted: trust was taken back. */
  async stopUntrusted(): Promise<void> {
    await this.stopAll(key => this.host.trust?.(key.slice(key.indexOf('\0') + 1)).trusted === false)
  }

  /** Forget and shut down the running servers `chosen` names; ends when their processes have. */
  private async stopAll(chosen: (key: string, instance: LanguageServer) => boolean): Promise<void> {
    const stops = [...this.running].filter(([key, instance]) => chosen(key, instance)).map(([key, instance]) => {
      this.running.delete(key)
      const stop = instance.stop(STOP_BUDGET_MS).finally(() => { this.stopping.delete(stop) })
      this.stopping.add(stop)
      return stop
    })
    await Promise.all(stops)
  }

  /** Stop every server, and wait for those already being stopped: the row stops. */
  async dispose(): Promise<void> {
    if (this.sweep !== undefined) clearInterval(this.sweep)
    this.sweep = undefined
    this.listeners.clear()
    void this.stopAll(() => true)
    await Promise.all(this.stopping)
  }
}
