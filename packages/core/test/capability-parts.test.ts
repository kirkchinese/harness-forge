import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { assess, scanPlugin } from '../src/index.js'

const temporary: string[] = []
afterAll(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function plugin(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hf-capability-parts-'))
  temporary.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

describe('parts Harness Forge provides itself', () => {
  it('keeps each LSP server declaration, as merged by name, for the LSP row', () => {
    const root = plugin({
      '.claude-plugin/plugin.json': JSON.stringify({
        name: 'langs',
        license: 'MIT',
        lspServers: { go: { command: 'gopls', extensionToLanguage: { '.go': 'go' } } },
      }),
      '.lsp.json': JSON.stringify({
        go: { command: 'old-gopls', extensionToLanguage: { '.go': 'go' } },
        typescript: { command: 'typescript-language-server', args: ['--stdio'], extensionToLanguage: { '.ts': 'typescript' } },
      }),
    })
    const scanned = scanPlugin(root, { source: 'claude-code' }).plugin
    const servers = scanned.components.filter(part => part.kind === 'other' && part.originalKind === 'lsp-server')
    expect(servers.map(part => part.metadata?.['lspServer'])).toEqual([
      // The manifest's server replaces the one of the same name in `.lsp.json`.
      { name: 'go', config: { command: 'gopls', extensionToLanguage: { '.go': 'go' } }, declaredIn: '.claude-plugin/plugin.json#lspServers' },
      { name: 'typescript', config: { command: 'typescript-language-server', args: ['--stdio'], extensionToLanguage: { '.ts': 'typescript' } } },
    ])
    // No gap: the LSP row runs them.
    expect(assess(scanned).gaps.filter(gap => servers.some(part => part.id === gap.componentId))).toEqual([])
  })

  it('gives a status line no gap, and other UI surfaces theirs', () => {
    const root = plugin({
      '.claude-plugin/plugin.json': JSON.stringify({ name: 'hud', license: 'MIT' }),
      'install.mjs': "// writes statusLine into ~/.claude/settings.json\nexport {}\n",
      'monitors/monitors.json': JSON.stringify([{ name: 'tail', command: 'tail -f log' }]),
    })
    const scanned = scanPlugin(root, { source: 'claude-code' }).plugin
    const gaps = assess(scanned).gaps
    const statusline = scanned.components.find(part => part.kind === 'ui' && part.surface === 'statusline')!
    const monitor = scanned.components.find(part => part.kind === 'ui' && part.surface === 'monitor')!
    expect(gaps.filter(gap => gap.componentId === statusline.id)).toEqual([])
    expect(gaps.filter(gap => gap.componentId === monitor.id).map(gap => gap.kind)).toEqual(['ui-surface'])
  })
})
