/**
 * Model-facing Harness Forge tools. They are thin adapters over the same
 * service the workbench uses, so a model can discover, inspect and install a
 * plugin without inventing a second code path.
 * @module @kirkchinese/harness-forge
 */
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { detectDialect, dialectIds } from '@kirkchinese/harness-forge-core'
import type { HarnessForge } from '../forge/service.js'
import { Workbench } from './workbench.js'
import { dshService } from '../dsh/host.js'
import { forgeVerifyDeps, verifyCapability, verifyPort } from '../porting/verify-port.js'
import { VERIFY_TOOL } from '../porting/prompt.js'
import { plainJson } from '../shared/plain-json.js'

interface ToolRegistry {
  register(definition: Record<string, unknown>): () => void
}

const inputSchema = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
  type: 'object',
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false,
})

const SOURCE_DESCRIPTION = 'The harness the plugin is written for; omit to detect it from the folder'

const pathProperty = { type: 'string', description: 'Absolute plugin root' }
const sourceProperty = { type: 'string', enum: dialectIds(), description: SOURCE_DESCRIPTION }

/** The plugin root and the dialect to read it as: the one the model named, else the one the folder speaks. */
function rootArguments(args: unknown): { path: string; source: string } {
  const input = args as { path?: unknown; source?: unknown }
  const path = typeof input.path === 'string' ? input.path : ''
  if (path.length === 0) throw new Error('path is required: the absolute plugin root')
  const accepted = dialectIds()
  const acceptedText = `pass source, one of: ${accepted.join(', ')}`
  if (typeof input.source === 'string') {
    if (!(accepted as string[]).includes(input.source)) throw new Error(`unknown source ${JSON.stringify(input.source)}; ${acceptedText}`)
    return { path, source: input.source }
  }
  const dialect = detectDialect(resolve(path))
  if (dialect === undefined) throw new Error(`cannot tell which harness ${path} is written for; ${acceptedText}`)
  return { path, source: dialect.id }
}

function textOutput(): Record<string, unknown> {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  }
}

/** Register the `harness_*` tool family; returns one disposer. */
export function registerModelTools(ctx: Context, forge: HarnessForge): () => void {
  const tools = dshService(ctx, 'tools') as ToolRegistry | undefined
  if (tools === undefined) return () => {}
  const workbench = new Workbench(forge)
  const register = (definition: Record<string, unknown>): (() => void) => {
    const execute = definition['execute'] as (...args: unknown[]) => unknown
    const name = String(definition['name'])
    return tools.register({ ...definition, execute: async (...args: unknown[]) => plainJson(await execute(...args), name) })
  }
  const disposers = [
    register({
      name: 'harness_status',
      description: 'List installed Harness Forge plugins, component mounts, compatibility vectors and gaps.',
      parameters: inputSchema({}),
      output: textOutput(),
      execute: async () => ({ plugins: forge.list(), host: workbench.hostCapabilities() }),
    }),
    register({
      name: 'harness_discover',
      description: 'Discover the plugins and settings of other coding agents (Claude Code, Codex, OpenCode, Gemini CLI, Cursor, …) on this computer.',
      parameters: inputSchema({}),
      output: textOutput(),
      execute: async () => workbench.discover(),
    }),
    register({
      name: 'harness_capabilities',
      description: 'Return the installed capability catalog, per-plugin compatibility and context-budget usage.',
      parameters: inputSchema({}),
      output: textOutput(),
      execute: async () => workbench.capabilities(),
    }),
    register({
      name: 'harness_scan',
      description: 'Scan one foreign plugin root without installing it.',
      parameters: inputSchema({
        path: pathProperty,
        source: sourceProperty,
      }, ['path']),
      output: textOutput(),
      execute: async (args: unknown) => {
        const { path, source } = rootArguments(args)
        return forge.scan(path, source)
      },
    }),
    register({
      name: 'harness_plan',
      description: 'Build the reversible action plan for one foreign plugin root.',
      parameters: inputSchema({
        path: pathProperty,
        source: sourceProperty,
      }, ['path']),
      output: textOutput(),
      execute: async (args: unknown) => {
        const { path, source } = rootArguments(args)
        return forge.plan(path, source)
      },
    }),
    register({
      name: 'harness_mcp_login',
      description: 'Open the browser sign-in page of an imported remote MCP server that requires OAuth (its status shows "sign-in required"). The server connects when the user finishes; tell the user to complete the sign-in in the browser.',
      parameters: inputSchema({ server: { type: 'string', description: 'MCP server name, e.g. plugin_context7_context7' } }, ['server']),
      output: textOutput(),
      execute: async (args: unknown, exec: unknown) => {
        const server = String((args as { server?: unknown }).server ?? '')
        const mcp = forge.lookup('mcp')
        if (mcp === undefined) throw new Error('the Harness Forge mcp row is off')
        const sessionId = (exec as { agent?: { session?: { header?: { id?: string } } } } | undefined)?.agent?.session?.header?.id
        return { server, signInUrl: mcp.startSignIn(server, sessionId), waiting: mcp.pendingSignIns(sessionId) }
      },
    }),
    register({
      name: 'harness_install',
      description: 'Install one foreign plugin root and execute its hooks, MCP servers and code shims.',
      parameters: inputSchema({
        path: pathProperty,
        source: sourceProperty,
      }, ['path']),
      output: textOutput(),
      execute: async (args: unknown) => {
        const { path, source } = rootArguments(args)
        return forge.install(path, source)
      },
    }),
    register({
      name: VERIFY_TOOL,
      description: 'Check that an installed adapter now covers a plugin part Harness Forge could not run, or provides a capability plugins need: an installed package declares it in package.json ("harnessForge.ports" for a part, "harnessForge.provides" for a capability), its DSH bundle is enabled, its plugins started without a fault, and a capability\'s contract check passes against the running DSH. Pass pluginId and componentId for a part, or capability alone, as the porting brief says. Answers { covered, checks[] } and records the result in Harness Forge\'s Gaps screen. Call it after installing an adapter, before reporting the port done; when covered is false, fix what the failing check says and call it again.',
      parameters: inputSchema({
        pluginId: { type: 'string', description: 'The original plugin\'s id, as the porting brief gives it (e.g. claude-code:claude-hud)' },
        componentId: { type: 'string', description: 'The part\'s component id, as the porting brief gives it' },
        capability: { type: 'string', description: 'The capability the adapter provides, as the porting brief gives it (e.g. browser-control); instead of pluginId and componentId' },
      }),
      output: textOutput(),
      execute: async (args: unknown, exec: unknown) => {
        const input = args as { pluginId?: unknown; componentId?: unknown; capability?: unknown }
        const sessionId = (exec as { agent?: { session?: { header?: { id?: string } } } } | undefined)?.agent?.session?.header?.id
        const deps = forgeVerifyDeps(forge, workbench)
        if (typeof input.capability === 'string' && input.capability.length > 0) return verifyCapability(deps, input.capability, sessionId)
        if (typeof input.pluginId !== 'string' || typeof input.componentId !== 'string') throw new Error('pass pluginId and componentId for a part, or capability for a capability, as the porting brief gives them')
        return verifyPort(deps, input.pluginId, input.componentId, sessionId)
      },
    }),
  ]
  return () => { for (const dispose of disposers) dispose() }
}
