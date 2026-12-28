/**
 * The hook contract between assessment and the runtime broker: which foreign
 * hook events the broker serves on DSH, and which handler types it executes.
 * Anything outside these sets is reported as a gap, never silently dropped.
 * @module @kirkchinese/harness-forge-core
 */
import type { SourceId } from './types.js'

/** Events the broker serves; {@link CANNOT_STOP_HOOK_EVENTS} names those whose hooks run too late to stop them. */
export const SERVED_HOOK_EVENTS: ReadonlySet<string> = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'UserPromptExpansion',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PostToolUseFailure',
  'Notification',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'PreCompact',
  'PostCompact',
  'SessionEnd',
  // Raised by the broker as well (the table in the plugin's `hooks/broker.ts`), so not "never raised".
  'PostToolBatch',
  'CwdChanged',
  'FileChanged',
  'Interrupt',
  'PreModelRequest',
  'PostModelRequest',
])

/**
 * Events a hook can stop in its own harness but not in DSH, which commits them before hooks see them. Claude Code:
 * PreCompact alone, since it ignores the decisions of Notification, StopFailure and PostCompact hooks as well
 * (https://code.claude.com/docs/en/hooks.md, "Exit code 2 behavior per event"). Codex: `continue: false` stops the
 * turn before and after a compaction (https://developers.openai.com/codex/hooks, "PreCompact", "PostCompact").
 */
export const CANNOT_STOP_HOOK_EVENTS: Readonly<Partial<Record<SourceId, ReadonlySet<string>>>> = {
  'claude-code': new Set(['PreCompact']),
  codex: new Set(['PreCompact', 'PostCompact']),
}

/**
 * Handler types the broker executes (on the events Claude Code runs them on:
 * model handlers where Claude Code allows them, none at SessionStart).
 */
export const EXECUTED_HOOK_HANDLERS: ReadonlySet<string> = new Set(['command', 'http', 'mcp_tool', 'prompt', 'agent'])
