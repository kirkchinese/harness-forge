import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { claudeStatusLineProvider, scanClaudeUserAssets, scanPlugin } from '../src/index.js'

/** Temporary folders made by these tests, removed once all of them have run. */
const temporary: string[] = []
afterAll(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temporary.push(dir)
  return dir
}

describe('status lines', () => {
  it('names the user\'s statusLine setting as a status-line surface', () => {
    const home = tempDir('hf-statusline-')
    mkdirSync(join(home, '.claude'), { recursive: true })
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'node ~/hud.mjs' } }))
    const ui = scanClaudeUserAssets(home)?.components.find(component => component.kind === 'ui')
    expect(ui).toMatchObject({ kind: 'ui', surface: 'statusline', name: 'statusline-settings', description: 'status line: node ~/hud.mjs' })
  })

  it('names a plugin whose installer writes statusLine into settings.json', () => {
    const root = tempDir('hf-hud-')
    mkdirSync(join(root, '.claude-plugin'), { recursive: true })
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'hud' }))
    writeFileSync(join(root, 'install.mjs'), "// points Claude Code's statusLine at the HUD in ~/.claude/settings.json\nexport {}\n")
    mkdirSync(join(root, 'tests'), { recursive: true })
    writeFileSync(join(root, 'tests', 'other.mjs'), '// statusLine settings.json\n')
    const ui = scanPlugin(root, { source: 'claude-code' }).plugin.components.filter(component => component.kind === 'ui')
    expect(ui).toEqual([expect.objectContaining({ name: 'statusline', surface: 'statusline', path: 'install.mjs' })])
  })

  it('attributes direct and interpreted commands through the root, install records or cache identity', () => {
    const home = tempDir('hf-hud-owner-')
    const plugins = join(home, '.claude', 'plugins')
    const root = join(plugins, 'cache', 'market', 'hud', '2.0')
    const oldCache = join(plugins, 'cache', 'market', 'hud', '1.0')
    const oldInstall = join(home, 'old hud')
    const unrelated = join(plugins, 'cache', 'market', 'hud-extra', '1.0')
    for (const dir of [root, oldCache, oldInstall, unrelated]) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'hud.mjs'), '')
    }
    mkdirSync(join(root, '.claude-plugin'))
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'hud' }))
    writeFileSync(join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'hud@market': [{ installPath: root }, { installPath: oldInstall }] } }))
    const plugin = scanPlugin(root, { source: 'claude-code' }).plugin
    for (const command of [`"${join(root, 'hud.mjs')}"`, 'node "$HOME/old hud/hud.mjs"', `node "${join(oldCache, 'hud.mjs')}"`]) {
      expect(claudeStatusLineProvider(command, [plugin], home)).toMatchObject({ plugin, component: { id: 'claude-code:hud:ui:statusline', surface: 'statusline' } })
    }
    expect(claudeStatusLineProvider(`node "${join(unrelated, 'hud.mjs')}"`, [plugin], home)).toBeUndefined()
    expect(claudeStatusLineProvider(`echo "${join(root, 'hud.mjs')}"`, [plugin], home)).toBeUndefined()
    expect(claudeStatusLineProvider(`node "${join(root, 'hud.mjs')}"`, [], home)).toBeUndefined()
  })

  it('attributes what a plugin\'s setup writes: a launcher kept outside the cache, or a script that starts the newest version in it (claude-hud)', () => {
    const home = tempDir('hf-hud-setup-')
    const plugins = join(home, '.claude', 'plugins')
    const install = (market: string, name: string): string => {
      const root = join(plugins, 'cache', market, name, '1.0')
      mkdirSync(join(root, '.claude-plugin'), { recursive: true })
      writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name }))
      return root
    }
    const roots = { hud: install('market', 'hud'), other: install('market', 'other') }
    writeFileSync(join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'hud@market': [{ installPath: roots.hud }], 'other@market': [{ installPath: roots.other }] } }))
    for (const dir of ['hud', 'data/hud-market', 'data/other-market', 'marketplaces']) mkdirSync(join(plugins, dir), { recursive: true })
    for (const file of ['hud/statusline.mjs', 'data/hud-market/line.mjs', 'data/other-market/line.mjs', 'marketplaces/line.mjs']) writeFileSync(join(plugins, file), '')
    const [hud, other] = [roots.hud, roots.other].map(root => scanPlugin(root, { source: 'claude-code' }).plugin)
    const owner = (command: string): string | undefined => claudeStatusLineProvider(command, [other!, hud!], home)?.plugin.name
    // `hud install` (0.14 and later), also as Git Bash on Windows runs it.
    expect(owner(`'/usr/bin/node' '${join(plugins, 'hud', 'statusline.mjs')}'`)).toBe('hud')
    expect(owner('exec "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/hud/statusline.mjs"')).toBe('hud')
    // The data folder Claude Code gives it.
    expect(owner(`node "${join(plugins, 'data/hud-market/line.mjs')}"`)).toBe('hud')
    expect(owner(`node "${join(plugins, 'data/other-market/line.mjs')}"`)).toBe('other')
    expect(owner(`node "${join(plugins, 'marketplaces/line.mjs')}"`)).toBeUndefined()
    // The scripts of the setups before 0.14.
    const script = (market: string, name: string): string => `bash -c 'plugin_dir=$(ls -d "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/${market}/${name}/*/ 2>/dev/null | tail -1); exec "/usr/bin/node" "\${plugin_dir}dist/index.js"'`
    expect(owner(script('market', 'hud'))).toBe('hud')
    expect(owner(script('*', 'hud'))).toBe('hud')
    expect(owner(script('elsewhere', 'hud'))).toBeUndefined()
    expect(owner(script('*', 'gone'))).toBeUndefined()
    // Two plugins named, or nothing started: whose line it is cannot be told.
    expect(owner(`${script('*', 'hud')}; ${script('*', 'other')}`)).toBeUndefined()
    expect(owner(`echo "${plugins}/cache/market/hud/1.0/hud.mjs"`)).toBeUndefined()
  })

  it('notes a statusLine in plugin.json, which Claude Code does not read, instead of a status-line part (co2-tracker, super-claude-for-sap)', () => {
    const root = tempDir('hf-manifest-statusline-')
    mkdirSync(join(root, '.claude-plugin'), { recursive: true })
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'claude-carbon', statusLine: { type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/statusline.js' } }))
    const plugin = scanPlugin(root, { source: 'claude-code' }).plugin
    expect(plugin.components.filter(component => component.kind === 'ui')).toEqual([])
    expect(plugin.warnings.find(warning => warning.code === 'statusline-not-read')).toMatchObject({
      severity: 'info',
      path: '.claude-plugin/plugin.json',
      message: 'statusLine in plugin.json is not read by Claude Code; a status line comes from your own settings',
    })
  })

  it('does not take a plugin that never writes settings for a status line', () => {
    const root = tempDir('hf-plain-')
    mkdirSync(join(root, '.claude-plugin'), { recursive: true })
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'plain' }))
    writeFileSync(join(root, 'tool.mjs'), '// mentions statusLine only\n')
    expect(scanPlugin(root, { source: 'claude-code' }).plugin.components.filter(component => component.kind === 'ui')).toEqual([])
  })
})