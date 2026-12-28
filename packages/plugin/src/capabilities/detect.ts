/**
 * Which capability a part of a plugin needs, read from data: the kind of the part, its MCP configuration, the
 * connector file it names, and the tool names in its text. The first rule that applies decides:
 *
 * | Part | Needs | Read from |
 * | --- | --- | --- |
 * | a `statusline` UI part | `status-line` | the component kind (Claude Code `statusLine`) |
 * | an `lsp-server` part | `code-intelligence` | the component kind (Claude Code `lspServers`) |
 * | an `app-connector` part | `hosted-connector` | Codex `.app.json`, its services by name (`connectors.ts`) |
 * | an MCP server bound to its app | `browser-control` or `computer-use` (`serverCapability`) | `appBinding` (core): the app channels it forwards, the app runtime it runs |
 * | hooks whose only handlers call servers bound to their app | the same as those servers | the `mcp_tool` handlers and the servers they resolve to (`hookServerNeeds`) |
 * | a skill, command or agent calling Claude in Chrome or Claude Code's computer use | `browser-control`, `computer-use` | `mcp__claude-in-chrome__…` (https://code.claude.com/docs/en/chrome), `mcp__computer-use__…` (https://code.claude.com/docs/en/computer-use) in its text |
 * | a skill, command or agent calling the `cua` API of the Codex app's runtime | `computer-use`, or `browser-control` when it calls only its browser entry points | `cua.getApp(…)`, `cua.createBrowserTab(…)`, …: the entry points the runtime's `js` tool documents (its `.mcp.json` `NODE_REPL_TOOL_OVERRIDES`) |
 * | a skill, command or agent naming tools of its harness DSH calls otherwise | `tool-names` | `tool-names.ts` |
 *
 * A part bound to its app cannot run here whatever its capability's provider does; the provider stands in for it.
 * @module @kirkchinese/harness-forge
 */
import { appBinding, hookServerNeeds, readMarkdownAsset, type AppBinding, type ForeignComponent, type ForeignPlugin, type McpComponent } from '@kirkchinese/harness-forge-core'
import type { CapabilityId } from './registry.js'
import { connectorServices } from './connectors.js'
import { toolDialect, toolNameMentions } from './tool-names.js'
import { textCapability } from './text-calls.js'

/** What detection reads beyond the plugin. */
export interface DetectOptions {
  /** The environment its servers would start in; `process.env` when absent. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** The person's own settings of the plugin's harness, whose servers its hooks may call. */
  readonly settings?: ForeignPlugin | undefined
}

/** What a part needs, and why it cannot run here when that is so. */
export interface CapabilityNeed {
  readonly capability: CapabilityId
  /** The part works only inside its app: the binding, and the server that has it (for hooks, the server they call). */
  readonly bound?: AppBinding & { readonly server: string; readonly componentId: string }
  /** A hosted connector's services, as its `.app.json` names them. */
  readonly services?: readonly string[]
}

/**
 * The surfaces the Codex app's runtime is started with (`CUA_REPL_ENABLED_SURFACES`, in the bundled
 * `unified-computer-use` `.mcp.json`: `browser`, whose tool description adds "Native computer APIs are disabled").
 */
const SURFACES_VARIABLE = 'CUA_REPL_ENABLED_SURFACES'

/**
 * What a server bound to its app does, so what DSH must provide instead: the surfaces it is started with, else the
 * plugin's own word (`keywords` naming `browser`, as Codex's `browser` and `chrome` plugins do), else computer use.
 */
export function serverCapability(server: McpComponent | undefined, plugin: Pick<ForeignPlugin, 'manifest'>, prefer: 'server' | 'plugin' = 'server'): CapabilityId {
  const surfaces = (server?.env?.[SURFACES_VARIABLE] ?? '').split(',').map(item => item.trim()).filter(item => item.length > 0)
  const fromServer: CapabilityId | undefined = surfaces.length === 0 ? undefined : surfaces.every(item => item === 'browser') ? 'browser-control' : 'computer-use'
  const keywords = plugin.manifest['keywords']
  const fromPlugin: CapabilityId | undefined = Array.isArray(keywords) && keywords.some(word => typeof word === 'string' && word.toLowerCase() === 'browser') ? 'browser-control' : undefined
  return (prefer === 'server' ? fromServer ?? fromPlugin : fromPlugin ?? fromServer) ?? 'computer-use'
}

/** The text of a skill, command or agent, as the model reads it; empty when unreadable. */
function textOf(component: ForeignComponent): string {
  if (component.kind === 'command' || component.kind === 'agent') return component.body
  if (component.kind === 'skill') return readMarkdownAsset(component.bodyPath)?.body ?? ''
  return ''
}

/** A server a hook names, as its plugin declared it (`plugin:<plugin>:<server>` names one of the plugin's own). */
function declared(server: string): string {
  return /^plugin:[^:]+:(.+)$/u.exec(server)?.[1] ?? server
}

/** What a part needs; undefined when it needs nothing a host provides. */
export function capabilityNeed(plugin: ForeignPlugin, component: ForeignComponent, options: DetectOptions = {}): CapabilityNeed | undefined {
  const env = options.env ?? process.env
  switch (component.kind) {
    case 'ui':
      return component.surface === 'statusline' ? { capability: 'status-line' } : undefined
    case 'other':
      if (component.originalKind === 'lsp-server') return { capability: 'code-intelligence' }
      if (component.originalKind === 'app-connector') return { capability: 'hosted-connector', services: connectorServices(plugin, component) }
      return undefined
    case 'mcp': {
      if (component.notStarted !== undefined) return undefined
      const bound = appBinding(component, env)
      return bound === undefined ? undefined : { capability: serverCapability(component, plugin), bound: { ...bound, server: component.declaredName ?? component.name, componentId: component.id } }
    }
    case 'hooks': {
      const servers = component.mcpServers ?? []
      if (servers.length === 0 || component.handlerTypes.some(type => type !== 'mcp_tool')) return undefined
      const own = plugin.components.filter((part): part is McpComponent => part.kind === 'mcp')
      const resolved = hookServerNeeds(plugin, component, options.settings).map(need =>
        need.provider === 'settings' ? need.component : need.provider === 'plugin' ? own.find(part => (part.declaredName ?? part.name) === declared(need.server)) : undefined)
      const bindings = resolved.map(server => (server === undefined || server.notStarted !== undefined ? undefined : appBinding(server, env)))
      // Every server they call is bound: their runs say nothing of whether the plugin works here.
      if (bindings.length === 0 || bindings.some(binding => binding === undefined)) return undefined
      const server = resolved[0]!
      return { capability: serverCapability(server, plugin, 'plugin'), bound: { ...bindings[0]!, server: server.declaredName ?? server.name, componentId: server.id } }
    }
    case 'skill':
    case 'command':
    case 'agent': {
      const text = textOf(component)
      const needed = textCapability(text)
      if (needed !== undefined) return { capability: needed }
      const dialect = toolDialect(plugin.source)
      return dialect !== undefined && toolNameMentions(text, dialect).length > 0 ? { capability: 'tool-names' } : undefined
    }
    default:
      return undefined
  }
}

/** The capability a part needs, if any (see {@link capabilityNeed}). */
export function capabilityOf(plugin: ForeignPlugin, component: ForeignComponent, options?: DetectOptions): CapabilityId | undefined {
  return capabilityNeed(plugin, component, options)?.capability
}
