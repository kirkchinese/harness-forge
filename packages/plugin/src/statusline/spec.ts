/**
 * A `statusLine` setting as Claude Code reads it (https://code.claude.com/docs/en/statusline.md, "Manually configure
 * a status line"): `type` `"command"`, the `command` that runs in a shell, an optional `padding` ("extra horizontal
 * spacing (in characters)", default 0) and an optional `refreshInterval` ("re-runs your command every N seconds …
 * The minimum is `1`"). `hideVimModeIndicator` concerns a vim mode DSH does not have and is read as nothing.
 * @module @kirkchinese/harness-forge/statusline
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeStatusLineProvider, type ForeignPlugin } from '@kirkchinese/harness-forge-core'

/** A status line to run. */
export interface StatusLineSpec {
  readonly command: string
  /** Characters of extra spacing on each side; 0 by default. */
  readonly padding: number
  /** Seconds between timed runs, at least 1; absent runs only on events. */
  readonly refreshInterval?: number
}

/** A setting that cannot run, and why, in English (`invalid` notes say it as it is). */
export interface InvalidStatusLine {
  readonly invalid: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read one `statusLine` value: undefined when there is none, `invalid` when it cannot run. */
export function statusLineSpec(value: unknown): StatusLineSpec | InvalidStatusLine | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) return { invalid: 'statusLine is not an object' }
  // The documentation sets `type` to "command"; a setting that names another type is not one this reads.
  if (value['type'] !== undefined && value['type'] !== 'command') return { invalid: `statusLine type ${JSON.stringify(value['type'])} is not "command"` }
  const command = value['command']
  if (typeof command !== 'string' || command.trim().length === 0) return { invalid: 'statusLine has no command' }
  const padding = typeof value['padding'] === 'number' && Number.isFinite(value['padding']) && value['padding'] > 0 ? Math.min(Math.floor(value['padding']), 40) : 0
  const interval = value['refreshInterval']
  return {
    command,
    padding,
    ...(typeof interval === 'number' && Number.isFinite(interval) && interval > 0 ? { refreshInterval: Math.max(1, interval) } : {}),
  }
}

/** Whether a read setting can run. */
export function runnable(spec: StatusLineSpec | InvalidStatusLine | undefined): spec is StatusLineSpec {
  return spec !== undefined && !('invalid' in spec)
}

/**
 * The status line the person's Claude Code user settings (`~/.claude/settings.json`) set now, read afresh: a plugin's
 * own setup (claude-hud's `/hud`) writes it there, as "Plugins can't set statusLine themselves" (claude-hud's
 * `install.mjs`).
 */
export function claudeUserStatusLine(home: string = homedir()): unknown {
  try {
    const settings = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')) as unknown
    return isRecord(settings) ? settings['statusLine'] : undefined
  } catch {
    return undefined
  }
}

/**
 * The status line of a plugin that sets one up: the person's Claude Code setting, when its command runs a file of
 * this plugin (the attribution `claudeStatusLineProvider` makes for the overview). Undefined while its setup has not
 * pointed the setting at it.
 */
export function pluginStatusLine(plugin: ForeignPlugin, home: string = homedir()): StatusLineSpec | InvalidStatusLine | undefined {
  const spec = statusLineSpec(claudeUserStatusLine(home))
  if (!runnable(spec)) return undefined
  return claudeStatusLineProvider(spec.command, [plugin], home)?.plugin === plugin ? spec : undefined
}
