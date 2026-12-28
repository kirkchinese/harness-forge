/**
 * The LSP row: Claude Code's code intelligence (https://code.claude.com/docs/en/plugins/code-intelligence.md) for
 * the LSP servers migrated plugins declare. It mounts each declared server (started only when a file of its types is
 * used), offers the model the `LSP` tool while any server is declared, and after an edit of a file a server handles
 * gives the model the new problems the server reports. Servers stop when idle and when the row stops. It provides
 * the `code-intelligence` capability.
 *
 * A server runs the code of the project it opens, so it starts only in a trusted workspace (`forge/trust.ts`): in
 * another the tool says so, edits get no diagnostics, and the workspace's trust banner names the servers that wait.
 * Trusting it takes effect on the next request; taking trust back stops its servers.
 * @module @kirkchinese/harness-forge/lsp
 */
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { HarnessError } from '@kirkchinese/harness-forge-core'
import { ProvidedCapability, registryOf } from '../capabilities/registry.js'
import { dshService, dshToolDefinitions, onDsh } from '../dsh/host.js'
import type { Disposer } from '../forge/contract.js'
import type { HeldPart } from '../forge/projects.js'
import { mounted, Parts, rowEffect } from '../forge/row.js'
import { WAITING_FOR_TRUST } from '../forge/trust.js'
import { FORGE_SERVICE, type HarnessForge } from '../forge/service.js'
import { plainJson } from '../shared/plain-json.js'
import { ensureDataFor, environmentDialect, expandField, partContract } from '../shared/plugin-environment.js'
import { loggerOf } from '../shared/util.js'
import { findExecutable, installHint, invalid, parseServerConfig } from './config.js'
import { beforeEdit, diagnoseEdit, diagnosticsReport, EDIT_WAIT_MS, LATE_WAIT_MS, type BeforeEdit } from './diagnostics.js'
import { NotInstalled } from './server.js'
import { LspServers } from './servers.js'
import { LSP_PARAMETERS, LSP_TOOL, lspDescription, lspInput, runLsp, type LspAnswer } from './tool.js'

export const name = 'harness-forge-lsp'
export const inject = [FORGE_SERVICE]

/** The LSP row. */
export function apply(ctx: Context): void {
  rowEffect(ctx, 'lsp', forge => startLsp(ctx, forge))
}

/** DSH's tools that write files, whose edits are checked (`dsh-tool-fs`, `dsh-tool-str-replace-editor`). */
const EDIT_TOOLS: ReadonlySet<string> = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor'])

interface ToolRegistry {
  register(definition: Record<string, unknown>): () => void
}

interface ExecLike {
  readonly name: string
  readonly arguments: unknown
  readonly callId?: string
  readonly agent?: { readonly session: { readonly header: { readonly id: string } }; inject?(message: unknown): void }
  readonly signal: AbortSignal
}

/** The new problems as context for the model, the way the hooks row adds context: a system reminder. */
function diagnosticsMessage(text: string): unknown {
  return createUserMessage({ content: [{ type: 'text', text: `<system-reminder>\n${text}\n</system-reminder>` }], source: { kind: 'harness-forge', event: 'lsp-diagnostics' } } as never)
}

/** Start the LSP row on the shared service. Returns its teardown. */
export function startLsp(ctx: Context, forge: HarnessForge): Disposer {
  const trust = forge.projects.trust
  /** The servers that would have started in an untrusted workspace, by workspace and part, for its banner. */
  const held = new Map<string, HeldPart>()
  const servers = new LspServers({
    environment: extra => forge.shell.environment(extra),
    observe: (componentId, ok, detail) => { forge.observe(componentId, 'lsp', ok, detail) },
    trust: root => trust.state(root),
    refused: (server, workspace, root) => {
      held.set(`${workspace}\0${server.componentId}`, {
        workspace,
        cwd: root,
        part: { pluginId: server.pluginId ?? '', componentId: server.componentId, kind: 'lsp', name: `${server.name} (${server.pluginName})`, does: 'starts a language server, which runs the project\'s code', message: WAITING_FOR_TRUST },
      })
    },
  })
  const cwdOf = (exec: ExecLike): Promise<string> => exec.agent === undefined ? Promise.resolve(process.cwd()) : forge.directory(exec.agent, exec.signal).catch(() => process.cwd())

  const parts = new Parts(ctx, forge, 'lsp')
  const capability = new ProvidedCapability(registryOf(forge), { capability: 'code-intelligence', by: 'forge', name: 'Harness Forge', status: 'available' })
  parts.add('capability', () => () => { capability.dispose() })
  parts.add('servers', () => () => servers.dispose())
  parts.add('trust', () => {
    const stopHolding = forge.projects.holdForTrust(() => [...held.values()].filter(item => servers.list().some(server => server.componentId === item.part.componentId)))
    const stopListening = trust.onChange((workspace, trusted) => {
      if (!trusted) {
        void servers.stopUntrusted()
        return
      }
      for (const [key, item] of held) {
        if (item.workspace === workspace) held.delete(key)
      }
    })
    return () => {
      stopListening()
      stopHolding()
    }
  })

  // The tool exists only while a server is declared, and never over a tool of that name DSH or another plugin has.
  parts.add('LSP tool', () => {
    let registration: (() => void) | undefined
    const sync = (): void => {
      registration?.()
      registration = undefined
      const extensions = servers.extensions()
      if (extensions.length === 0) {
        capability.set('available')
        return
      }
      const registry = dshService(ctx, 'tools') as ToolRegistry | undefined
      if (registry === undefined) return
      if (dshToolDefinitions(ctx)?.some(tool => tool.name === LSP_TOOL) === true) {
        loggerOf(ctx)?.warn?.(`harness-forge: lsp: a tool named ${LSP_TOOL} is already registered; Harness Forge's is not offered`)
        capability.set('available', `another tool is named ${LSP_TOOL}`)
        return
      }
      registration = registry.register({
        name: LSP_TOOL,
        description: lspDescription(extensions),
        parameters: LSP_PARAMETERS,
        output: {
          schema: { type: 'object', additionalProperties: true },
          render: (_args: unknown, value: unknown) => [{ type: 'text', text: (value as LspAnswer).text }],
        },
        isConcurrencySafe: () => true,
        execute: async (args: unknown, exec: ExecLike) => plainJson(await runLsp(servers, lspInput(args), await cwdOf(exec), exec.signal), LSP_TOOL),
      })
      capability.set('active', extensions.join(' '))
    }
    const stop = servers.onChange(sync)
    sync()
    return () => {
      stop()
      registration?.()
    }
  })

  // Diagnostics after edits: the text before the edit is read as the call is about to run, the new problems told
  // with its result, or with the next request when the server takes longer.
  const pending = new Map<string | ExecLike, { readonly edits: readonly BeforeEdit[]; readonly cwd: string }>()
  parts.add('before edits', () => onDsh(ctx, 'tools/pre-execute', (async (exec: ExecLike, next: () => Promise<unknown>) => {
    if (EDIT_TOOLS.has(exec.name) && servers.list().length > 0) {
      const cwd = await cwdOf(exec)
      const edits = beforeEdit(servers, exec.name, exec.arguments, cwd)
      if (edits.length > 0) pending.set(exec.callId ?? exec, { edits, cwd })
    }
    return next()
  }) as never, { owner: 'lsp' }))
  parts.add('after edits', () => onDsh(ctx, 'tools/post-execute', (async (exec: ExecLike, result: { readonly isError?: boolean }, next: () => Promise<{ readonly kind: string; readonly additionalContexts?: readonly unknown[] }>) => {
    const key = exec.callId ?? exec
    const before = pending.get(key)
    pending.delete(key)
    const downstream = await next()
    if (before === undefined || result.isError === true || downstream.kind !== 'accept') return downstream
    const work = diagnoseEdit(servers, before.edits, before.cwd, LATE_WAIT_MS / 2).then(found => diagnosticsReport(found, before.cwd))
    const late = Symbol('late')
    let timer: ReturnType<typeof setTimeout> | undefined
    const report = await Promise.race([work, new Promise<typeof late>((resolve) => { timer = setTimeout(() => { resolve(late) }, EDIT_WAIT_MS) })])
    if (timer !== undefined) clearTimeout(timer)
    if (report === late) {
      // Told with the next request instead; the edit's result does not wait for a slow server.
      void Promise.race([work, new Promise<undefined>((resolve) => { setTimeout(() => { resolve(undefined) }, LATE_WAIT_MS).unref?.() })])
        .then((text) => { if (text !== undefined) exec.agent?.inject?.(diagnosticsMessage(text)) }, () => undefined)
      return downstream
    }
    if (report === undefined) return downstream
    return { ...downstream, additionalContexts: [...downstream.additionalContexts ?? [], diagnosticsMessage(report)] }
  }) as never, { owner: 'lsp' }))

  parts.add('lsp mounter', () => forge.registerMounter('lsp', {
    mount: async ({ component, plugin, dataDir, userConfig }) => {
      if (component.kind !== 'other' || component.originalKind !== 'lsp-server') throw new HarnessError('component-failed', `action expects an LSP server: ${component.id}`)
      const declared = component.metadata?.['lspServer'] as { readonly name?: unknown; readonly config?: unknown } | undefined
      const serverName = typeof declared?.name === 'string' ? declared.name : component.name
      const config = parseServerConfig(declared?.config)
      // Claude Code's own words: `Invalid LSP server config for ".lsp.json"`.
      if (invalid(config)) throw new HarnessError('component-failed', `Invalid LSP server config for "${serverName}": ${config.invalid}`)
      const places = { pluginRoot: plugin.root, dataDir, options: userConfig ?? forge.userConfigValues(plugin) }
      const contract = partContract(environmentDialect(plugin.source), 'lsp')
      ensureDataFor(contract, places, [config.command, ...config.args, ...Object.values(config.env)])
      const hint = installHint(plugin.root)
      const pluginName = plugin.displayName ?? plugin.name
      const { dispose, shadowed } = servers.declare({ componentId: component.id, pluginId: plugin.id, pluginName, name: serverName, config, places, ...(hint !== undefined ? { installHint: hint } : {}) })
      const extensions = Object.keys(config.extensionToLanguage).join(' ')
      const message = `${serverName} for ${extensions}${shadowed.length > 0 ? `; not used for ${shadowed.join(' ')}: an earlier server handles them` : ''}`
      const command = expandField(config.command, contract, places)
      if (findExecutable(command, forge.shell.environment({})) === undefined) {
        // Declared all the same: it starts once the program is installed, without mounting it again.
        return { outcome: { ...mounted(component, 'L1b'), status: 'failed', message: new NotInstalled(command, pluginName, hint).message }, disposer: dispose }
      }
      return { outcome: mounted(component, 'L1b', message), disposer: dispose }
    },
  }))
  return () => parts.dispose()
}
