/**
 * The capability the calls a text tells the model to make need, beyond tool names: Claude in Chrome
 * (`mcp__claude-in-chrome__…`, https://code.claude.com/docs/en/chrome), Claude Code's computer use
 * (`mcp__computer-use__…`, https://code.claude.com/docs/en/computer-use), and the `cua` API of the Codex app's
 * runtime: the entry points its `js` tool documents (the bundled `unified-computer-use` `.mcp.json`,
 * `NODE_REPL_TOOL_OVERRIDES`).
 * @module @kirkchinese/harness-forge
 */
import type { CapabilityId } from './registry.js'

/** The `cua` entry points that operate native applications, and those that operate browsers (`getState` reads both). */
const CUA_NATIVE = /\bcua\.(?:getApp|getApps|getWindow|getWindows|launchApp)\s*\(/u
const CUA_BROWSER = /\bcua\.(?:createBrowserTab|getBrowser|getTab|getState)\s*\(/u

/** The capability a text's calls need, beyond tool names. */
export function textCapability(text: string): CapabilityId | undefined {
  if (/\bmcp__claude-in-chrome__/u.test(text)) return 'browser-control'
  if (/\bmcp__computer-use__/u.test(text) || CUA_NATIVE.test(text)) return 'computer-use'
  if (CUA_BROWSER.test(text)) return 'browser-control'
  return undefined
}
