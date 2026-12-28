/**
 * The `tool-names` capability: a skill, command or agent written for Claude Code, Codex or Gemini CLI names that
 * harness's tools (`Bash`, `TodoWrite`, `Task`, `apply_patch`, `update_plan`, `run_shell_command`, …), which DSH calls
 * by other names or does not have.
 * When one is loaded, a short note after its text gives DSH's name for each tool its text names, and says which have
 * none here, so the model neither guesses nor calls a tool that is not there. The author's text is never changed: the
 * note comes after it, once per load, and only for names that occur in the text.
 *
 * A name counts as a mention in the shapes that name a tool: a compound name (`TodoWrite`, `AskUserQuestion`,
 * `apply_patch`) anywhere as a word; a name that is also a plain word (`Bash`, `Read`, `Task`, `shell`) only in
 * backticks, before "tool", or with a rule's specifier (`Bash(git status:*)`). A name DSH has as it is (`web_search`,
 * `list_agents`) needs no note.
 *
 * A text that calls the Codex app's `cua` API, Claude Code's computer use or Claude in Chrome (`text-calls.ts`) gets
 * the tools that really are there for it: those of the provider registered with DSH's seam now, read from the live
 * registry by that provider's prefix (`offers.ts`); or, while none is, that DSH has nothing for it here.
 * @module @kirkchinese/harness-forge
 */
import { dshToolsFor, HARNESS_TOOL_NAMES, NO_DSH_EQUIVALENT, type HookDialect } from '../hooks/vocabulary.js'
import { hostOnlyTools } from '../forge/host-tools.js'
import { dshService, dshToolDefinitions } from '../dsh/host.js'
import { registeredName, registryIn, type CapabilityId } from './registry.js'
import { textCapability } from './text-calls.js'
import { toolPrefixesOf } from './offers.js'
import { dshToolsForGemini, GEMINI_NO_DSH_EQUIVALENT, GEMINI_TOOL_NAMES } from './gemini-tools.js'

/** The harnesses whose tool names a text may speak: those of the hooks vocabulary, and Gemini CLI's (`gemini-tools.ts`). */
export type ToolDialect = HookDialect | 'gemini-cli'

/**
 * DSH's model-facing tools, as DSH 0.4.0-rc.1 lists them (docs/tool-catalog.md, "Tool Package Map"), with
 * `subagent_fork` (`@deepseek-ai/dsh-subagent-fork-in-process`). What the note names when it is not told which tools
 * the running DSH registered. The catalog's `lsp` is left out: DSH does not ship its package
 * (`@deepseek-ai/dsh-tool-lsp`), and where one is installed the registry names it.
 */
export const DSH_TOOLS: ReadonlySet<string> = new Set([
  'bash', 'pwsh', 'read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'str_replace_editor', 'web_fetch', 'web_search',
  'todo_write', 'subagent', 'subagent_fork', 'list_subagent_models', 'send_message', 'wait_agent', 'list_agents', 'interrupt_agent',
  'job_output', 'job_kill', 'job_list', 'ask_user_question', 'exit_plan_mode', 'skill', 'enter_worktree', 'exit_worktree',
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource', 'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
  'create_goal', 'get_goal', 'update_goal', 'present', 'run_code', 'terminal_open', 'terminal_send', 'terminal_read', 'terminal_list',
  'terminal_close', 'terminal_signal', 'plugin_manager', 'cordis_inspect',
])

/** What the note reads of the running DSH. */
export interface ToolLookup {
  /** Whether DSH has a tool of this name. */
  has(name: string): boolean
  /** The provider registered now with DSH's seam of a capability, and its tools in the registry; none while nothing is. */
  provided?(capability: CapabilityId): { readonly name: string; readonly tools: readonly string[] } | undefined
}

/** DSH's seam of each capability a text's calls can need. */
const SEAMS: Readonly<Partial<Record<CapabilityId, 'computerUse' | 'browserUse'>>> = { 'computer-use': 'computerUse', 'browser-control': 'browserUse' }

/**
 * What DSH has: one of {@link DSH_TOOLS}, or a tool the running DSH registered (a plugin's), and the provider of a
 * capability with its tools. The registry's list alone is not enough for the first: an agent's own tools (`subagent`,
 * `skill`) are registered per agent. Harness Forge's `LSP` counts while its LSP row runs: the tool registers only once
 * a plugin's server is declared, and an agent mounted before that plugin keeps the note it was given at mount.
 */
export function knownTools(ctx: object | undefined): ToolLookup {
  let registered: readonly string[] = []
  try {
    registered = (dshToolDefinitions(ctx) ?? []).map(definition => definition.name)
  } catch {
    // A composition without tool schema projection: DSH's own list.
  }
  const names = new Set(registered)
  const capabilities = registryIn(ctx)
  const lspRuns = (): boolean => capabilities?.of('code-intelligence').some(provider => provider.by === 'forge') === true
  return {
    has: name => DSH_TOOLS.has(name) || names.has(name) || (name === 'LSP' && lspRuns()),
    provided: (capability) => {
      const seam = SEAMS[capability]
      const name = seam === undefined ? undefined : registeredName(dshService(ctx, seam))
      if (name === undefined) return undefined
      const prefixes = toolPrefixesOf(capability, name)
      return { name, tools: registered.filter(tool => prefixes.some(prefix => tool.startsWith(prefix))) }
    },
  }
}

/** A lookup from what the caller gave: a lookup, a predicate, or nothing (DSH 0.4.0-rc.1's list). */
function lookupOf(available: ToolLookup | ((name: string) => boolean) | undefined): ToolLookup {
  if (available === undefined) return { has: name => DSH_TOOLS.has(name) }
  return typeof available === 'function' ? { has: available } : available
}

/** At most this many of a provider's tools are named; the rest are counted. */
const PROVIDER_TOOLS_SHOWN = 8

/** The harness label the note names. */
const HARNESS_LABEL: Readonly<Record<ToolDialect, string>> = { 'claude-code': 'Claude Code', codex: 'Codex', 'gemini-cli': 'Gemini CLI' }

/** What was loaded, as the note calls it. */
export type LoadedKind = 'skill' | 'command' | 'agent'

/** One name a text mentions, and what DSH has for it. */
export interface ToolNameMapping {
  readonly name: string
  /** DSH's names for it; empty when DSH has none. */
  readonly dsh: readonly string[]
}

const escape = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** A name that is a word of its own (`Bash`, `Task`, `LSP`, `shell`) or a product (`PowerShell`), so it needs a tool-shaped context. */
function ambiguous(name: string): boolean {
  if (name === 'PowerShell') return true
  if (name.includes('_')) return false
  return !/^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$/u.test(name)
}

/** Where `name` is mentioned as a tool in `text`, or -1. */
function mentionAt(text: string, name: string): number {
  const word = escape(name)
  const pattern = ambiguous(name)
    ? new RegExp(`\`${word}(?:\\([^\`]*\\))?\`|\\b${word}\\s+tools?\\b|\\b${word}\\(`, 'u')
    : new RegExp(`(?<![A-Za-z0-9_])${word}(?![A-Za-z0-9_])`, 'u')
  return pattern.exec(text)?.index ?? -1
}

/** The harness a part's text speaks: Claude Code's, Codex's and Gemini CLI's own names only. */
export function toolDialect(source: string | undefined): ToolDialect | undefined {
  return source === 'claude-code' || source === 'codex' || source === 'gemini-cli' ? source : undefined
}

/**
 * The tool names of `harness` a text mentions that DSH calls otherwise or lacks, in the order first mentioned.
 * @param available - whether the running DSH registered a tool; without it, DSH 0.4.0-rc.1's list ({@link DSH_TOOLS}).
 */
export function toolNameMentions(text: string, harness: ToolDialect, available: (name: string) => boolean = name => DSH_TOOLS.has(name)): ToolNameMapping[] {
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash'
  const gemini = harness === 'gemini-cli'
  const names = gemini ? GEMINI_TOOL_NAMES : [...new Set([...HARNESS_TOOL_NAMES[harness], ...hostOnlyTools(harness)])]
  const found = names.map(name => ({ name, at: mentionAt(text, name) })).filter(item => item.at >= 0).sort((a, b) => a.at - b.at)
  const out: ToolNameMapping[] = []
  for (const { name } of found) {
    if (available(name)) continue
    const none = gemini ? GEMINI_NO_DSH_EQUIVALENT.includes(name) : NO_DSH_EQUIVALENT[harness].includes(name) || hostOnlyTools(harness).includes(name)
    const mapped = none ? [] : (gemini ? dshToolsForGemini(name) : dshToolsFor(name, harness))
      // One shell tool per platform; `agent` was DSH 0.2's name for `subagent`, `subagent_fork` a variant of it.
      .filter(dsh => !(dsh === 'bash' || dsh === 'pwsh') || dsh === shell)
      .filter(dsh => dsh !== 'agent' && dsh !== 'subagent_fork')
      .filter(available)
    out.push({ name, dsh: [...new Set(mapped)].slice(0, 2) })
  }
  return out
}

/** The note for a loaded text, or undefined when it names no tool DSH calls otherwise. */
export function toolNameNote(text: string, harness: ToolDialect | undefined, kind: LoadedKind, available?: ToolLookup | ((name: string) => boolean)): string | undefined {
  if (harness === undefined) return undefined
  const lookup = lookupOf(available)
  const mentions = toolNameMentions(text, harness, name => lookup.has(name))
  const capability = textCapability(text)
  const calls = capability === undefined ? undefined : capabilityLine(capability, lookup)
  if (mentions.length === 0 && calls === undefined) return undefined
  const mapped = mentions.filter(item => item.dsh.length > 0)
  const missing = mentions.filter(item => item.dsh.length === 0)
  const parts = [
    `[Harness Forge: this ${kind} was written for ${HARNESS_LABEL[harness]}, whose tool names differ from DSH's.`,
    ...(mapped.length > 0 ? [`In DSH, use ${mapped.map(item => `${item.dsh.map(code).join(' or ')} for ${code(item.name)}`).join(', ')}.`] : []),
    ...(missing.length > 0 ? [`DSH has no ${missing.map(item => code(item.name)).join(', ')}: do not call ${missing.length > 1 ? 'them' : 'it'}.`] : []),
    ...(calls !== undefined ? [calls] : []),
  ]
  return `${parts.join(' ')}]`
}

const code = (name: string): string => `\`${name}\``

/** What the note says of a capability the text's calls need: the tools of its provider here, or that there is none. */
function capabilityLine(capability: CapabilityId, lookup: ToolLookup): string | undefined {
  if (lookup.provided === undefined) return undefined
  const what = capability === 'computer-use' ? 'computer use' : 'browser control'
  const provider = lookup.provided(capability)
  if (provider === undefined) return `The ${what} it calls is not available in DSH here: do not call those tools.`
  if (provider.tools.length === 0) return `For the ${what} it calls, use the tools of ${provider.name}, which provides it in DSH.`
  const shown = provider.tools.slice(0, PROVIDER_TOOLS_SHOWN).map(code).join(', ')
  const more = provider.tools.length > PROVIDER_TOOLS_SHOWN ? ` and ${String(provider.tools.length - PROVIDER_TOOLS_SHOWN)} more of its tools` : ''
  return `For the ${what} it calls, use ${provider.name}'s tools instead, which DSH has: ${shown}${more}.`
}

/** A loaded text with its note after it; the text itself as written. */
export function withToolNameNote(text: string, harness: ToolDialect | undefined, kind: LoadedKind, available?: ToolLookup | ((name: string) => boolean)): string {
  const note = toolNameNote(text, harness, kind, available)
  return note === undefined ? text : `${text}${text.endsWith('\n') ? '' : '\n'}\n${note}\n`
}
