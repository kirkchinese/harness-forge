/**
 * Workbench settings persisted beside the installation ledger. Settings are a
 * small, explicit JSON file rather than YAML so the UI and service agree on the
 * same source of truth.
 * @module @kirkchinese/harness-forge
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { defaultDiscoveryRoots } from '@kirkchinese/harness-forge-core'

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
}

/** Normalized instruction toggles with defaults applied. */
export function instructionSettings(settings: Pick<HarnessSettings, 'instructions'> | undefined): InstructionSettings {
  return {
    claude: settings?.instructions?.claude ?? DEFAULT_INSTRUCTION_SETTINGS.claude,
    codex: settings?.instructions?.codex ?? DEFAULT_INSTRUCTION_SETTINGS.codex,
  }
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

/** Settings file lives beside `state.json`/`receipts/`. */
export function settingsPathFor(statePath: string): string {
  return join(dirname(statePath), 'settings.json')
}

/** Read settings, falling back to defaults when the file is absent/invalid. */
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
  const roots = Array.isArray(record['discoveryRoots'])
    ? [...new Set(record['discoveryRoots'].filter((value): value is string => typeof value === 'string' && value.trim().length > 0).map(value => resolve(value)))]
    : defaults.discoveryRoots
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
  return {
    schemaVersion: 1,
    discoveryRoots: roots.length > 0 ? roots : defaults.discoveryRoots,
    autoDiscover,
    ...(contextBudgetTokens !== undefined ? { contextBudgetTokens } : {}),
    instructions,
  }
}

/** Persist settings atomically. */
export function writeSettings(statePath: string, settings: HarnessSettings): void {
  const path = settingsPathFor(statePath)
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  renameSync(temporary, path)
}
