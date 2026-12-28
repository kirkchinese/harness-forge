import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { codexDialect, copilotCliDialect, cursorDialect, defaultDiscoveryRoots, dialects } from '@kirkchinese/harness-forge-core'
import { readSettings, settingsPathFor, writeSettings } from '../src/workbench/settings.js'
import { Workbench } from '../src/workbench/workbench.js'

const temporary: string[] = []

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-settings-'))
  temporary.push(root)
  return root
}

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('workbench settings', () => {
  it('round-trips discovery roots and budget', () => {
    const root = tempRoot()
    const statePath = join(root, '.harness-forge', 'state.json')
    writeSettings(statePath, {
      schemaVersion: 1,
      discoveryRoots: [join(root, 'plugins')],
      autoDiscover: false,
      contextBudgetTokens: 12000,
      instructions: { claude: false, codex: true },
    })
    const settings = readSettings(statePath)
    expect(settings.discoveryRoots).toEqual([join(root, 'plugins')])
    expect(settings.autoDiscover).toBe(false)
    expect(settings.contextBudgetTokens).toBe(12000)
    expect(settings.instructions).toEqual({ claude: false, codex: true })
    expect(settingsPathFor(statePath)).toContain('settings.json')
  })

  it('falls back to defaults for a missing file', () => {
    const settings = readSettings(join(tempRoot(), '.harness-forge', 'state.json'))
    expect(settings.autoDiscover).toBe(true)
    expect(settings.discoveryRoots.length).toBeGreaterThan(0)
    expect(settings.instructions).toEqual({ claude: true, codex: true })
  })
})

/** The default roots of 0.6.5, from the dialects it had. */
function defaultsOf065(): string[] {
  return dialects().filter(dialect => ['claude-code', 'codex', 'opencode', 'agent-skills'].includes(dialect.id)).flatMap(dialect => dialect.discoveryRoots?.(homedir()) ?? [])
}

/** A settings file as 0.6.x wrote it: the whole list, and no `defaultRoots`. */
function legacyFile(roots: readonly string[]): string {
  const statePath = join(tempRoot(), '.harness-forge', 'state.json')
  mkdirSync(dirname(statePath), { recursive: true })
  writeFileSync(settingsPathFor(statePath), JSON.stringify({ schemaVersion: 1, discoveryRoots: roots, autoDiscover: true, instructions: { claude: true, codex: true } }, null, 2))
  return statePath
}

describe('default roots added after the settings were saved', () => {
  const codex = codexDialect.discoveryRoots!(homedir())[0]!
  const cursor = cursorDialect.discoveryRoots!(homedir())[0]!
  const copilot = copilotCliDialect.discoveryRoots!(homedir())[0]!

  it('a file of 0.6.5 with its defaults gets every folder Harness Forge finds by default now', () => {
    const roots = readSettings(legacyFile(defaultsOf065())).discoveryRoots
    expect(new Set(roots)).toEqual(new Set(defaultDiscoveryRoots()))
    expect(roots).toContain(cursor)
    expect(roots).toContain(copilot)
  })

  it('a default the person removed before the upgrade does not come back, and their own folder is kept', () => {
    const own = join(tempRoot(), 'my-plugins')
    const roots = readSettings(legacyFile([...defaultsOf065().filter(root => root !== codex), own])).discoveryRoots
    expect(roots).not.toContain(codex)
    expect(roots).toContain(own)
    expect(roots).toContain(cursor)
  })

  it('a default removed after the upgrade stays removed, through the settings page', () => {
    const statePath = legacyFile(defaultsOf065())
    const workbench = new Workbench({ ledger: { statePath } } as never)
    const shown = workbench.settings().discoveryRoots
    expect(shown).toContain(cursor)
    // The page sends the whole list back, without the folder the person removed.
    workbench.saveSettings({ discoveryRoots: shown.filter(root => root !== cursor) })
    expect(readSettings(statePath).discoveryRoots).not.toContain(cursor)
    expect(readSettings(statePath).discoveryRoots).toContain(copilot)
    expect(JSON.parse(readFileSync(settingsPathFor(statePath), 'utf8')).defaultRoots).toEqual(defaultDiscoveryRoots())
  })

  it('writes through a temporary file of its own and leaves none behind', () => {
    const statePath = join(tempRoot(), '.harness-forge', 'state.json')
    mkdirSync(dirname(statePath), { recursive: true })
    writeFileSync(`${settingsPathFor(statePath)}.tmp`, 'another writer')
    writeSettings(statePath, { schemaVersion: 1, discoveryRoots: [codex], autoDiscover: true })
    expect(readSettings(statePath).discoveryRoots).toEqual([codex])
    expect(readFileSync(`${settingsPathFor(statePath)}.tmp`, 'utf8')).toBe('another writer')
    expect(readdirSync(dirname(statePath)).sort()).toEqual(['settings.json', 'settings.json.tmp'])
  })
})
