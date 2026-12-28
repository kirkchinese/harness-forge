import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compareVersions, groupSame, identityOf, mcpLaunch, normalizeRepository, partDigest, runsBetter, sameness, type PluginIdentity } from '../src/identity.js'
import type { McpComponent } from '../src/types.js'
import { discoverPlugins } from '../src/discover.js'
import { scanRoot } from '../src/dialects/registry.js'

const temporary: string[] = []

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-identity-'))
  temporary.push(root)
  return root
}

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function skill(root: string, name: string, body = `${name} does one thing.`): void {
  write(join(root, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n\n${body}\n`)
}

/**
 * One repository shipping a plugin for Claude Code and for Codex, as chrome-devtools-mcp 1.17.0 does: one `skills/`
 * folder, the server in each manifest, its data folder spelt by each harness, the repository only in Codex's.
 */
function multiHarness(root: string, codex: Record<string, unknown> = {}): void {
  write(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'devtools', version: '1.17.0', mcpServers: { devtools: { command: 'npx', args: ['--prefix', '${CLAUDE_PLUGIN_DATA}', 'devtools-mcp@1.17.0'] } } }))
  write(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'devtools', version: '1.17.0', repository: 'https://github.com/example/devtools', skills: './skills/', mcpServers: { devtools: { command: 'npx', args: ['--prefix', '${PLUGIN_DATA}', 'devtools-mcp@1.17.0'] } }, ...codex }))
  skill(root, 'a11y')
  skill(root, 'lcp')
  write(join(root, 'skills', 'lcp', 'references', 'metrics.md'), 'LCP under 2.5 s.\n')
}

const id = (root: string, source: string, entry?: string): PluginIdentity => identityOf(scanRoot(root, source), entry)

describe('plugin identity', () => {
  it('reads one repository\'s Claude Code and Codex manifests as one plugin by content, the data folder spelt either way', () => {
    const root = tempRoot()
    multiHarness(root)
    const claude = id(root, 'claude-code')
    const codex = id(root, 'codex')
    expect(claude.parts.map(part => part.key)).toEqual(['mcp:devtools', 'skill:a11y', 'skill:lcp'])
    expect(sameness(claude, codex)).toEqual({ same: true, basis: 'content' })
    // The same files in another folder (another harness's cache) are the same plugin too.
    const copy = join(tempRoot(), 'cache', 'devtools', '1.17.0')
    cpSync(root, copy, { recursive: true })
    expect(sameness(claude, id(copy, 'codex'))).toEqual({ same: true, basis: 'content' })
  })

  it('tells a skill by every file of its folder: a changed reference is another skill', () => {
    const root = tempRoot()
    multiHarness(root)
    const before = scanRoot(root, 'codex')
    const lcp = before.components.find(part => part.name === 'lcp')!
    const digest = partDigest(before, lcp)
    write(join(root, 'skills', 'lcp', 'references', 'metrics.md'), 'LCP under 4 s.\n')
    expect(partDigest(before, lcp)).not.toBe(digest)
    const other = tempRoot()
    multiHarness(other)
    write(join(other, 'skills', 'lcp', 'references', 'metrics.md'), 'LCP under 2.5 s.\r\n')
    // Line endings are not content.
    expect(partDigest(scanRoot(other, 'codex'), scanRoot(other, 'codex').components.find(part => part.name === 'lcp')!)).toBe(digest)
  })

  it('reads at most 8 MiB of a skill\'s folder, the rest by size, and reads nothing again while files stay', () => {
    const root = tempRoot()
    multiHarness(root)
    // Ten 1 MiB assets: the ninth no longer fits.
    for (let index = 0; index < 10; index++) write(join(root, 'skills', 'lcp', 'assets', `${String(index)}.bin`), 'a'.repeat(1024 * 1024))
    const lcpFolder = join(root, 'skills', 'lcp')
    const files = ['SKILL.md', join('references', 'metrics.md'), ...Array.from({ length: 10 }, (_, index) => join('assets', `${String(index)}.bin`))]
    const then = new Date('2026-01-01T00:00:00Z')
    for (const file of files) utimesSync(join(lcpFolder, file), then, then)
    const plugin = scanRoot(root, 'codex')
    const lcp = plugin.components.find(part => part.name === 'lcp')!
    const digest = partDigest(plugin, lcp)
    /** Write `text` over a file of the same size and give it back its time, as a file that did not change looks. */
    const unchangedLooking = (path: string, text: string): void => {
      writeFileSync(path, text)
      utimesSync(path, then, then)
    }
    unchangedLooking(join(root, 'skills', 'lcp', 'assets', '9.bin'), 'b'.repeat(1024 * 1024))
    expect(partDigest(plugin, lcp)).toBe(digest)
    // A file read once is not read again while its size and time stay.
    unchangedLooking(join(root, 'skills', 'lcp', 'assets', '0.bin'), 'b'.repeat(1024 * 1024))
    unchangedLooking(join(root, 'skills', 'lcp', 'SKILL.md'), 'x'.repeat(statSync(join(root, 'skills', 'lcp', 'SKILL.md')).size))
    expect(partDigest(plugin, lcp)).toBe(digest)
    // Past the budget only the size counts, so another harness's copy with other times is the same skill.
    utimesSync(join(root, 'skills', 'lcp', 'assets', '9.bin'), new Date(0), new Date(0))
    expect(partDigest(plugin, lcp)).toBe(digest)
    writeFileSync(join(root, 'skills', 'lcp', 'assets', '9.bin'), 'shorter')
    expect(partDigest(plugin, lcp)).not.toBe(digest)
  })

  it('tells an MCP server by what limits it too: allowed and refused tools as sets, approvals, timeouts', () => {
    const server = (extra: Partial<McpComponent> = {}): McpComponent => ({ id: 'p:mcp:context7', kind: 'mcp', name: 'context7', path: '/p', transport: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp'], ...extra })
    const plugin = { root: '/p' }
    const plain = mcpLaunch(plugin, server())
    expect(mcpLaunch(plugin, server({ enabledTools: ['resolve-library-id'] }))).not.toBe(plain)
    expect(mcpLaunch(plugin, server({ enabledTools: ['a', 'b'] }))).toBe(mcpLaunch(plugin, server({ enabledTools: ['b', 'a'] })))
    expect(mcpLaunch(plugin, server({ disabledTools: ['a'] }))).not.toBe(plain)
    expect(mcpLaunch(plugin, server({ toolApproval: { askByDefault: true, tools: {} } }))).not.toBe(plain)
    expect(mcpLaunch(plugin, server({ toolTimeoutMs: 5000 }))).not.toBe(plain)
    expect(mcpLaunch(plugin, server({ startupTimeoutMs: 5000 }))).not.toBe(plain)
    // Cursor's and Copilot CLI's names for the plugin's folders are the same folders.
    expect(mcpLaunch(plugin, server({ args: ['${CURSOR_PLUGIN_ROOT}/x', '${COPILOT_PLUGIN_DATA}'] }))).toBe(mcpLaunch(plugin, server({ args: ['${CLAUDE_PLUGIN_ROOT}/x', '${PLUGIN_DATA}'] })))
  })

  it('takes the same name and repository as one plugin whatever its parts, as superpowers ships hooks differently per harness', () => {
    const root = tempRoot()
    write(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'powers', version: '7.1.0', repository: 'https://github.com/obra/powers' }))
    write(join(root, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }))
    skill(root, 'brainstorming')
    const codex = tempRoot()
    write(join(codex, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'powers', version: '6.0.0', repository: 'git+https://github.com/obra/powers.git', skills: './skills/' }))
    skill(codex, 'brainstorming', 'An older text.')
    expect(sameness(id(root, 'claude-code'), id(codex, 'codex'))).toEqual({ same: true, basis: 'repository' })
  })

  it('takes the same marketplace entry of two harnesses as one plugin, unless their repositories differ', () => {
    const a = tempRoot()
    write(join(a, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.0.0' }))
    skill(a, 'notes')
    const b = tempRoot()
    write(join(b, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.1.0', skills: './skills/' }))
    skill(b, 'notes', 'Rewritten.')
    expect(sameness(id(a, 'claude-code', 'notes@acme'), id(b, 'codex', 'notes@acme'))).toEqual({ same: true, basis: 'marketplace' })
    expect(sameness(id(a, 'claude-code', 'notes@acme'), id(b, 'codex', 'notes@other'))).toEqual({ same: false, alike: true })
    write(join(b, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.1.0', repository: 'https://github.com/someone/notes', skills: './skills/' }))
    write(join(a, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.0.0', repository: 'https://github.com/else/notes' }))
    expect(sameness(id(a, 'claude-code', 'notes@acme'), id(b, 'codex', 'notes@acme'))).toEqual({ same: false })
  })

  it('takes a same-named plugin with at least 80% of its parts equal as one, as chrome-devtools-mcp\'s Gemini CLI extension (8 of 9)', () => {
    const root = tempRoot()
    multiHarness(root)
    for (const name of ['cookies', 'memory', 'trace']) skill(root, name)
    write(join(root, 'gemini-extension.json'), JSON.stringify({ name: 'devtools', version: '1.17.0', mcpServers: { devtools: { command: 'npx', args: ['devtools-mcp@1.17.0'] } } }))
    const gemini = id(root, 'gemini-cli')
    const claude = id(root, 'claude-code')
    expect(gemini.parts.filter(part => claude.parts.some(other => other.key === part.key && other.digest === part.digest))).toHaveLength(5)
    expect(sameness(gemini, claude)).toEqual({ same: true, basis: 'parts' })
  })

  it('keeps apart, as alike, a same-named plugin that shares half its parts by name only, as drawio\'s Gemini CLI extension', () => {
    const claude = tempRoot()
    write(join(claude, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'drawio', version: '1.3.4', mcpServers: { drawio: { type: 'http', url: 'https://mcp.draw.io/mcp' } } }))
    skill(claude, 'drawio')
    const gemini = tempRoot()
    write(join(gemini, 'gemini-extension.json'), JSON.stringify({ name: 'drawio', version: '1.0.0', mcpServers: { drawio: { command: 'npx', args: ['-y', '@drawio/mcp'] } } }))
    expect(sameness(id(gemini, 'gemini-cli'), id(claude, 'claude-code'))).toEqual({ same: false, alike: true })
    // Another name is another plugin, whatever it shares.
    const other = tempRoot()
    write(join(other, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'diagrams', version: '1.3.4', mcpServers: { drawio: { type: 'http', url: 'https://mcp.draw.io/mcp' } } }))
    skill(other, 'drawio', 'Other text.')
    expect(sameness(id(other, 'claude-code'), id(claude, 'claude-code'))).toEqual({ same: false })
  })

  it('groups copies across harnesses only, the one that runs best first, and names the look-alikes', () => {
    const root = tempRoot()
    multiHarness(root)
    write(join(root, 'gemini-extension.json'), JSON.stringify({ name: 'devtools', version: '1.18.0', mcpServers: { devtools: { command: 'npx', args: ['devtools-mcp@1.18.0'] } } }))
    const alike = tempRoot()
    write(join(alike, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'devtools', version: '0.1.0' }))
    skill(alike, 'a11y', 'Not the same.')
    skill(alike, 'lcp', 'Not the same either.')
    const items = [
      { source: 'claude-code', identity: id(root, 'claude-code') },
      { source: 'codex', identity: { ...id(root, 'codex'), works: 1 } },
      { source: 'claude-code', identity: id(alike, 'claude-code') },
    ]
    const groups = groupSame(items, item => item.identity, item => item.source)
    expect(groups.map(group => group.members.map(item => item.source))).toEqual([['claude-code', 'codex'], ['claude-code']])
    expect(groups[0]!.basis).toBe('content')
    expect(groups[0]!.alike).toEqual([items[2]])
    // Two plugins of one harness are never one: it runs both.
    expect(groupSame([items[0]!, { ...items[0]!, identity: { ...items[0]!.identity } }], item => item.identity, item => item.source).map(group => group.members.length)).toEqual([1, 1])
  })

  it('ranks the copy with more working parts first, then the newer version', () => {
    expect(runsBetter({ works: 3, version: '1.0.0' }, { works: 2, version: '9.0.0' })).toBeLessThan(0)
    expect(runsBetter({ works: 2, version: '1.10.0' }, { works: 2, version: '1.9.2' })).toBeLessThan(0)
    expect(runsBetter({ works: 2 }, { works: 2, version: '0.0.1' })).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0')).toBe(0)
  })

  it('normalizes repository spellings to one', () => {
    for (const url of ['https://github.com/Obra/Powers', 'git+https://github.com/obra/powers.git', 'git@github.com:obra/powers.git', 'https://www.github.com/obra/powers/', 'github.com/obra/powers#main']) {
      expect(normalizeRepository(url)).toBe('github.com/obra/powers')
    }
  })

  it('gives discovered plugins their identity with the install key, and none to the person\'s own assets', () => {
    const root = tempRoot()
    multiHarness(join(root, 'devtools'))
    const found = discoverPlugins([root]).plugins
    expect(found).toHaveLength(1)
    expect(found[0]!.identity?.parts.map(part => part.key)).toEqual(['mcp:devtools', 'skill:a11y', 'skill:lcp'])
  })
})

/** The checkouts the testkit's UI lab (`pnpm ui`) keeps, when it has run here: real pairs the rules were written from. */
const REAL = join(homedir(), '.cache', 'hf-uilab', 'src')

describe.skipIf(!existsSync(REAL))('plugin identity on real repositories', () => {
  const real = (path: string, source: string): PluginIdentity => identityOf(scanRoot(join(REAL, path), source))
  it.each([
    ['arxiv-mcp-server', 'claude-code', 'arxiv-mcp-server', 'codex', { same: true, basis: 'content' }],
    ['chrome-devtools-mcp', 'claude-code', 'chrome-devtools-mcp', 'codex', { same: true, basis: 'content' }],
    ['chrome-devtools-mcp', 'gemini-cli', 'chrome-devtools-mcp', 'claude-code', { same: true, basis: 'parts' }],
    ['superpowers', 'claude-code', 'superpowers', 'codex', { same: true, basis: 'repository' }],
    ['superpowers', 'gemini-cli', 'superpowers', 'claude-code', { same: true, basis: 'parts' }],
    ['drawio-mcp/plugins/claude-code', 'claude-code', 'drawio-mcp/plugins/codex/drawio', 'codex', { same: true, basis: 'repository' }],
    ['drawio-mcp', 'gemini-cli', 'drawio-mcp/plugins/claude-code', 'claude-code', { same: false, alike: true }],
    ['claude-hud', 'claude-code', 'superpowers', 'codex', { same: false }],
  ])('%s (%s) and %s (%s)', (a, sa, b, sb, verdict) => {
    expect(sameness(real(a, sa), real(b, sb))).toEqual(verdict)
  })
})
