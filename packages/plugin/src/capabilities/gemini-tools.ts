/**
 * Gemini CLI's tool names and DSH's for the same tool, for an agent's `tools` list and for the note on the tool names
 * a Gemini CLI command or agent mentions (`tool-names.ts`). Gemini CLI's names are its tools reference
 * (https://geminicli.com/docs/reference/tools/, read 2026-12-27), with `search_file_content`, the "Legacy alias" of
 * `grep_search`; the agent `tools` wildcards are its sub-agents reference
 * (https://geminicli.com/docs/core/subagents/#tool-wildcards). Every DSH name is a tool of DSH 0.4.0-rc.1.
 * @module @kirkchinese/harness-forge
 */
import { CATALOG_TOOLS } from '../mcp/catalog.js'
import { mcpServerName } from '../mcp/mount.js'

/** Gemini CLI tool → DSH tools, first the closest. */
const TABLE: Readonly<Record<string, readonly string[]>> = {
  run_shell_command: ['bash', 'pwsh'],
  read_file: ['read', 'read_image'],
  // "Reads and concatenates content from multiple files": DSH finds them, then reads them.
  read_many_files: ['read', 'glob'],
  // "Lists the names of files and subdirectories within a specified path".
  list_directory: ['glob'],
  write_file: ['write'],
  replace: ['edit'],
  glob: ['glob'],
  grep_search: ['grep'],
  search_file_content: ['grep'],
  web_fetch: ['web_fetch'],
  google_web_search: ['web_search'],
  write_todos: ['todo_write'],
  ask_user: ['ask_user_question'],
  exit_plan_mode: ['exit_plan_mode'],
  activate_skill: ['skill'],
  list_mcp_resources: ['list_mcp_resources'],
  read_mcp_resource: ['read_mcp_resource'],
}

/**
 * Gemini CLI's tools DSH has nothing for: plan mode is entered by the person in DSH; the experimental task tracker,
 * Gemini CLI's own documentation, a sub-agent's `complete_task` (DSH's agents end with their answer) and
 * `update_topic`.
 */
export const GEMINI_NO_DSH_EQUIVALENT: readonly string[] = [
  'enter_plan_mode', 'get_internal_docs', 'complete_task', 'update_topic',
  'tracker_create_task', 'tracker_update_task', 'tracker_get_task', 'tracker_list_tasks', 'tracker_add_dependency', 'tracker_visualize',
]

/** Every name Gemini CLI gives its own tools, as a command or agent written for it names them. */
export const GEMINI_TOOL_NAMES: readonly string[] = [...Object.keys(TABLE), ...GEMINI_NO_DSH_EQUIVALENT]

/** DSH's tools for one Gemini CLI tool; none when DSH has no equivalent (or the name is not one). */
export function dshToolsForGemini(name: string): string[] {
  return [...(TABLE[name] ?? [])]
}

/**
 * One entry of a Gemini CLI agent's `tools` list as DSH tool names (MCP tools as the tool filter reads them,
 * `mcp__<server>__<tool>`): `all` for `*` ("Grant access to all available built-in and discovered tools"); `mcp_*` for
 * every MCP tool; `mcp_<server>_*` for one server's; `mcp_<server>_<tool>` for one tool, whichever `_` ends the server's
 * name; a built-in through {@link dshToolsForGemini}. An MCP entry is also reachable through the capability catalog,
 * as a Claude Code one is (`dshToolsFor`). Empty when DSH has nothing for it.
 */
export function geminiToolEntry(entry: string): string[] | 'all' {
  const name = entry.trim()
  if (name === '*') return 'all'
  const mcp = (entries: readonly string[]): string[] => entries.length === 0 ? [] : [...entries, ...CATALOG_TOOLS]
  if (name === 'mcp_*') return mcp(['mcp__*'])
  if (name.startsWith('mcp_')) {
    const rest = name.slice('mcp_'.length)
    if (rest.endsWith('_*')) return mcp([`mcp__${mcpServerName(rest.slice(0, -2))}__*`])
    const splits: string[] = []
    for (let at = rest.indexOf('_'); at > 0 && at < rest.length - 1; at = rest.indexOf('_', at + 1)) splits.push(`mcp__${mcpServerName(rest.slice(0, at))}__${rest.slice(at + 1)}`)
    return mcp(splits)
  }
  // An MCP tool named `<server>__<tool>`, as earlier Gemini CLI versions qualified them.
  const qualified = /^(.+?)__(.+)$/u.exec(name)
  if (qualified !== null) return mcp([`mcp__${mcpServerName(qualified[1]!)}__${qualified[2]!}`])
  return dshToolsForGemini(name)
}
