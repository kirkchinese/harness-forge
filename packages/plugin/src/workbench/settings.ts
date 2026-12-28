/**
 * Workbench settings persisted beside the installation ledger. Settings are a
 * small, explicit JSON file rather than YAML so the UI and service agree on the
 * same source of truth.
 * @module @kirkchinese/harness-forge
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { defaultDiscoveryRoots, dialects, type SourceId } from '@kirkchinese/harness-forge-core'
import { replaceFile } from '../shared/write-file.js'

/** Which instruction files Harness Forge injects into new sessions. */
export interface InstructionSettings {
  /** Claude Code's instruction files (`~/.claude/CLAUDE.md`, `.claude/CLAUDE.md`, `@path` imports). */
  readonly claude: boolean
  /** Codex's global instructions (`~/.codex/AGENTS.override.md` / `AGENTS.md`). */
  readonly codex: boolean
}

export const DEFAULT_INSTRUCTION_SETTINGS: InstructionSettings = {
  claude: true,
  codex: true,
}

/** User-visible workbench settings. */
export interface HarnessSettings {
  readonly schemaVersion: 1
  readonly discoveryRoots: readonly string[]
  readonly autoDiscover: boolean
  readonly contextBudgetTokens?: number
  /** Independent toggles for Claude (`CLAUDE.md`) and Codex (`AGENTS.md`) instruction injection. */
  readonly instructions?: InstructionSettings
  /**
   * The harness the person chose to migrate a plugin found in several from, by the plugin's name in lower case (see
   * `duplicates.ts`). Absent: the copy that runs best.
   */
  readonly origins?: Readonly<Record<string, string>>
  /** Whether the status line row draws the active status line (on unless switched off). */
  readonly statusLine?: boolean
}

/** Normalized instruction toggles with defaults applied. */
export function instructionSettings(settings: Pick<HarnessSettings, 'instructions'> | undefined): InstructionSettings {
  return {
    claude: settings?.instructions?.claude ?? DEFAULT_INSTRUCTION_SETTINGS.claude,
    codex: settings?.instructions?.codex ?? DEFAULT_INSTRUCTION_SETTINGS.codex,
  }
}

/** Whether the status line is on: it is unless the person switched it off. */
export function statusLineEnabled(settings: Pick<HarnessSettings, 'statusLine'> | undefined): boolean {
  return settings?.statusLine !== false
}

/**
 * Default roots: the folders where the harnesses keep their plugins and
 * settings. Not the folder DSH was started from: that is arbitrary (often the
 * home folder), and a workspace's own `.claude/` is read per session instead.
 */
export function defaultSettings(): HarnessSettings {
  return {
    schemaVersion: 1,
    discoveryRoots: defaultDiscoveryRoots(),
    autoDiscover: true,
    instructions: { ...DEFAULT_INSTRUCTION_SETTINGS },
  }
}

/**
 * The harnesses whose folders were the default roots up to 0.6.5. A settings file written then does not say which
 * defaults it knew: they are these harnesses' folders, computed as now (the home folder and OpenCode's config
 * folder of this run).
 */
const DEFAULTS_UP_TO_0_6_5: ReadonlySet<SourceId> = new Set(['claude-code', 'codex', 'opencode', 'agent-skills'])

function legacyDefaultRoots(): string[] {
  return dialects().filter(dialect => DEFAULTS_UP_TO_0_6_5.has(dialect.id)).flatMap(dialect => dialect.discoveryRoots?.(homedir()) ?? [])
}

function pathList(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => resolve(item)))]
    : undefined
}

/** Settings file lives beside `state.json`/`receipts/`. */
export function settingsPathFor(statePath: string): string {
  return join(dirname(statePath), 'settings.json')
}

/**
 * Read settings, falling back to defaults when the file is absent/invalid. Saved roots are the whole list as it was
 * then; a default folder that was not known when it was saved (a harness Harness Forge has learnt since) is added to
 * it, while one the person removed stays removed.
 */
export function readSettings(statePath: string): HarnessSettings {
  const defaults = defaultSettings()
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(settingsPathFor(statePath), 'utf8')) as unknown
  } catch {
    return defaults
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return defaults
  const record = raw as Record<string, unknown>
  const saved = pathList(record['discoveryRoots']) ?? []
  const known = new Set(pathList(record['defaultRoots']) ?? legacyDefaultRoots().map(root => resolve(root)))
  const roots = [...saved, ...defaults.discoveryRoots.filter(root => !known.has(resolve(root)) && !saved.includes(resolve(root)))]
  const autoDiscover = typeof record['autoDiscover'] === 'boolean' ? record['autoDiscover'] : defaults.autoDiscover
  const contextBudgetTokens = typeof record['contextBudgetTokens'] === 'number' && Number.isFinite(record['contextBudgetTokens']) && record['contextBudgetTokens'] > 0
    ? Math.round(record['contextBudgetTokens'])
    : undefined
  const rawInstructions = typeof record['instructions'] === 'object' && record['instructions'] !== null && !Array.isArray(record['instructions'])
    ? record['instructions'] as Record<string, unknown>
    : undefined
  const instructions: InstructionSettings = {
    claude: typeof rawInstructions?.['claude'] === 'boolean' ? rawInstructions['claude'] : DEFAULT_INSTRUCTION_SETTINGS.claude,
    codex: typeof rawInstructions?.['codex'] === 'boolean' ? rawInstructions['codex'] : DEFAULT_INSTRUCTION_SETTINGS.codex,
  }
  const origins = typeof record['origins'] === 'object' && record['origins'] !== null && !Array.isArray(record['origins'])
    ? Object.fromEntries(Object.entries(record['origins'] as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0))
    : {}
  return {
    schemaVersion: 1,
    discoveryRoots: saved.length > 0 ? roots : defaults.discoveryRoots,
    autoDiscover,
    ...(contextBudgetTokens !== undefined ? { contextBudgetTokens } : {}),
    instructions,
    ...(Object.keys(origins).length > 0 ? { origins } : {}),
    ...(record['statusLine'] === false ? { statusLine: false } : {}),
  }
}

/** Persist settings atomically, with the default roots known now (see `readSettings`). */
export function writeSettings(statePath: string, settings: HarnessSettings): void {
  const { schemaVersion, discoveryRoots, ...rest } = settings
  const saved = { schemaVersion, discoveryRoots, defaultRoots: defaultDiscoveryRoots(), ...rest }
  replaceFile(settingsPathFor(statePath), `${JSON.stringify(saved, null, 2)}\n`)
}
