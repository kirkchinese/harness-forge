import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isMarketplaceOnly, MARKETPLACE_FILES, marketplaceFileHarness, parseMarketplace, readMarketplace } from '../src/marketplace.js'
import { DEFAULT_MARKETPLACES } from '../src/remote.js'

const temporary: string[] = []

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-market-files-'))
  temporary.push(root)
  return root
}

function write(root: string, file: string, value: unknown): void {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), JSON.stringify(value), 'utf8')
}

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('marketplace files of each harness', () => {
  it('has one file per harness, Claude Code first', () => {
    expect(MARKETPLACE_FILES.map(file => [file.harness, file.path])).toEqual([
      ['claude-code', '.claude-plugin/marketplace.json'],
      ['codex', '.agents/plugins/marketplace.json'],
      ['cursor', '.cursor-plugin/marketplace.json'],
      ['copilot-cli', '.github/plugin/marketplace.json'],
    ])
    expect(marketplaceFileHarness('/x/.github/plugin/marketplace.json')).toBe('copilot-cli')
    expect(marketplaceFileHarness('https://example.com/a/.cursor-plugin/marketplace.json')).toBe('cursor')
    expect(marketplaceFileHarness('/x/marketplace.json')).toBeUndefined()
  })

  it('reads a Cursor marketplace: bare paths from the root, the file harness on each entry', () => {
    const root = tempRoot()
    write(root, '.cursor-plugin/marketplace.json', { name: 'c', owner: { name: 'C' }, plugins: [{ name: 'teaching', source: 'teaching' }, { name: 'gmail', source: 'third_party/gmail' }] })
    const index = readMarketplace(root)
    expect(index.harness).toBe('cursor')
    expect(index.entries.map(entry => [entry.name, entry.harness, entry.source.path])).toEqual([
      ['teaching', 'cursor', join(root, 'teaching')],
      ['gmail', 'cursor', join(root, 'third_party', 'gmail')],
    ])
  })

  it('puts Cursor\'s pluginRoot before every relative source, and keeps it inside the root', () => {
    const root = tempRoot()
    write(root, '.cursor-plugin/marketplace.json', { name: 'c', metadata: { pluginRoot: 'plugins' }, plugins: [{ name: 'a', source: 'a' }, { name: 'b', source: './b' }, { name: 'c', source: { path: 'c' } }, { name: 'out', source: '../../out' }] })
    const index = readMarketplace(root)
    expect(index.entries.map(entry => entry.source.path)).toEqual([join(root, 'plugins', 'a'), join(root, 'plugins', 'b'), join(root, 'plugins', 'c')])
    expect(index.warnings.join('\n')).toContain('escapes the marketplace root')
  })

  it('reads Copilot CLI\'s "plugins/x" as "./plugins/x", under pluginRoot when it is set', () => {
    const root = tempRoot()
    write(root, '.github/plugin/marketplace.json', { name: 'g', plugins: [{ name: 'x', source: 'plugins/x' }, { name: 'y', source: './plugins/y' }] })
    expect(readMarketplace(root).entries.map(entry => [entry.harness, entry.source.path])).toEqual([['copilot-cli', join(root, 'plugins', 'x')], ['copilot-cli', join(root, 'plugins', 'y')]])
    const rooted = tempRoot()
    write(rooted, '.github/plugin/marketplace.json', { name: 'g', metadata: { pluginRoot: './extensions' }, plugins: [{ name: 'x', source: 'x' }] })
    expect(readMarketplace(rooted).entries[0]?.source.path).toBe(join(rooted, 'extensions', 'x'))
  })

  it('keeps Claude Code\'s rule for a bare path: only a single name, under pluginRoot', () => {
    const root = tempRoot()
    write(root, '.claude-plugin/marketplace.json', { name: 'm', plugins: [{ name: 'a', source: 'plugins/a' }] })
    const index = readMarketplace(root)
    expect(index.entries[0]?.source.kind).toBe('unknown')
    expect(index.warnings.join('\n')).toContain('unsupported relative source')
  })

  it('reads the path of a github source as its folder, in every marketplace file, with the escape check', () => {
    const root = tempRoot()
    const source = { source: 'github', repo: 'microsoft/work-iq', path: 'plugins/workiq' }
    write(root, '.github/plugin/marketplace.json', { name: 'g', plugins: [{ name: 'workiq', source }, { name: 'bad', source: { ...source, path: '../x' } }, { name: 'root', source: { ...source, path: './' } }] })
    const index = readMarketplace(root)
    expect(index.entries.map(entry => [entry.name, entry.source.url, entry.source.subpath])).toEqual([
      ['workiq', 'https://github.com/microsoft/work-iq.git', 'plugins/workiq'],
      ['root', 'https://github.com/microsoft/work-iq.git', undefined],
    ])
    expect(index.warnings.join('\n')).toContain('bad source path escapes its repository')
    const claude = parseMarketplace({ name: 'm', plugins: [{ name: 'workiq', source }] }, root, join(root, '.claude-plugin', 'marketplace.json'))
    expect(claude.entries[0]?.source.subpath).toBe('plugins/workiq')
  })

  it('reads a folder with several files as one marketplace: the union by name, the first file winning a name', () => {
    const root = tempRoot()
    write(root, '.claude-plugin/marketplace.json', { name: 'both', owner: { name: 'O' }, plugins: [{ name: 'pstack', source: './claude/pstack' }] })
    write(root, '.agents/plugins/marketplace.json', { name: 'codex-name', plugins: [{ name: 'pstack', source: { source: 'local', path: './codex/pstack' } }, { name: 'only-codex', source: { source: 'local', path: './codex/only' } }] })
    write(root, '.cursor-plugin/marketplace.json', { name: 'cursor-name', plugins: [{ name: 'c1', source: 'c1' }, { name: 'c2', source: 'c2' }, { name: 'c3', source: 'c3' }] })
    const index = readMarketplace(root)
    expect(index.name).toBe('both')
    expect(index.owner).toBe('O')
    expect(index.manifestPath).toBe(join(root, '.claude-plugin', 'marketplace.json'))
    expect(index.files.map(file => file.harness)).toEqual(['claude-code', 'codex', 'cursor'])
    expect(index.entries.map(entry => [entry.name, entry.harness])).toEqual([['pstack', 'claude-code'], ['only-codex', 'codex'], ['c1', 'cursor'], ['c2', 'cursor'], ['c3', 'cursor']])
    expect(index.entries[0]?.source.path).toBe(join(root, 'claude', 'pstack'))
    // The label is the harness most entries are read as.
    expect(index.harness).toBe('cursor')
  })

  it('reads a Claude Code and a Codex file exactly as before when it is the only one', () => {
    const root = tempRoot()
    write(root, '.claude-plugin/marketplace.json', { name: 'm', plugins: [{ name: 'a', source: './a' }] })
    const index = readMarketplace(root)
    expect(index.harness).toBe('claude-code')
    expect(index.entries).toEqual([{ name: 'a', tags: [], source: { kind: 'path', path: join(root, 'a'), raw: './a' }, fields: { name: 'a', source: './a' }, harness: 'claude-code' }])
  })

  it('leaves a later file that does not parse with a warning', () => {
    const root = tempRoot()
    write(root, '.claude-plugin/marketplace.json', { name: 'm', plugins: [{ name: 'a', source: './a' }] })
    mkdirSync(join(root, '.cursor-plugin'), { recursive: true })
    writeFileSync(join(root, '.cursor-plugin', 'marketplace.json'), '{', 'utf8')
    const index = readMarketplace(root)
    expect(index.entries.map(entry => entry.name)).toEqual(['a'])
    expect(index.warnings.join('\n')).toContain('.cursor-plugin/marketplace.json is not read')
  })

  it('tells a Cursor or Copilot CLI marketplace from a plugin', () => {
    const root = tempRoot()
    write(root, '.cursor-plugin/marketplace.json', { name: 'c', plugins: [] })
    expect(isMarketplaceOnly(root, 0)).toBe(true)
  })

  it('lists the new default marketplaces with their harness and documentation', () => {
    expect(DEFAULT_MARKETPLACES.filter(market => market.harness === 'cursor' || market.harness === 'copilot-cli').map(market => market.input)).toEqual(['cursor/plugins', 'github/awesome-copilot#marketplace', 'github/copilot-plugins'])
    for (const market of DEFAULT_MARKETPLACES) expect(market.docs).toMatch(/^https:\/\//u)
  })
})

describe('Kimi Code catalogue', () => {
  const catalogue = (plugins: unknown[]): Record<string, unknown> => ({ version: '2', plugins })

  it('reads entries by id, with the forms of source Kimi Code documents', () => {
    const index = parseMarketplace(catalogue([
      { id: 'zip', displayName: 'Zip', source: './official/zip.zip' },
      { id: 'repo', source: 'https://github.com/acme/kimi-plugin' },
      { id: 'sub', source: 'https://github.com/acme/mono/tree/v1/packages/board' },
      { id: 'tag', source: 'https://github.com/acme/kimi-plugin/releases/tag/v2' },
      { id: 'commit', source: `https://github.com/acme/kimi-plugin/commit/${'b'.repeat(40)}` },
      { id: 'lab', source: 'https://gitlab.example.com/acme/team/plugins/-/tree/main/packages/board' },
      { id: 'frag', source: 'https://git.example.com/acme/plugins#main:packages/board' },
      { id: 'out', source: 'https://git.example.com/acme/plugins#main:../x' },
    ]), '/none', 'https://cdn.example.com/kimi-code/plugins/marketplace.json', { filesAvailable: false, url: 'https://cdn.example.com/kimi-code/plugins/marketplace.json' })
    expect(index.harness).toBe('kimi-code')
    expect(index.name).toBe('kimi-code')
    const sources = Object.fromEntries(index.entries.map(entry => [entry.name, entry.source]))
    expect(sources['zip']).toMatchObject({ kind: 'archive', url: 'https://cdn.example.com/kimi-code/plugins/official/zip.zip' })
    expect(sources['repo']).toMatchObject({ kind: 'git', url: 'https://github.com/acme/kimi-plugin.git' })
    expect(sources['sub']).toMatchObject({ kind: 'git', url: 'https://github.com/acme/mono.git', ref: 'v1', subpath: 'packages/board' })
    expect(sources['tag']).toMatchObject({ kind: 'git', ref: 'v2' })
    expect(sources['commit']).toMatchObject({ kind: 'git', sha: 'b'.repeat(40) })
    expect(sources['lab']).toMatchObject({ kind: 'git', url: 'https://gitlab.example.com/acme/team/plugins.git', ref: 'main', subpath: 'packages/board' })
    expect(sources['frag']).toMatchObject({ kind: 'git', url: 'https://git.example.com/acme/plugins', ref: 'main', subpath: 'packages/board' })
    expect(sources['out']).toBeUndefined()
    expect(index.warnings.join('\n')).toContain('out source path escapes its repository')
  })

  it('says why an entry for another client or system is not offered', () => {
    const other = process.platform === 'win32' ? 'macos' : 'windows'
    const index = parseMarketplace(catalogue([
      { id: 'desktop', source: 'https://github.com/a/b', clients: ['desktop'] },
      { id: 'elsewhere', source: 'https://github.com/a/c', platforms: [other] },
      { id: 'here', source: 'https://github.com/a/d', clients: ['desktop', 'cli'] },
    ]), '/none', 'https://example.com/marketplace.json', { filesAvailable: false })
    expect(index.entries.map(entry => [entry.name, entry.unavailable])).toEqual([
      ['desktop', 'Kimi Code offers it only in desktop, not in its CLI'],
      ['elsewhere', `Kimi Code offers it only on ${other}`],
      ['here', undefined],
    ])
  })

  it('reads a local folder source of a catalogue file inside its folder', () => {
    const root = tempRoot()
    write(root, 'marketplace.json', catalogue([{ id: 'mine', source: './mine' }, { id: 'away', source: '../away' }]))
    const index = readMarketplace(join(root, 'marketplace.json'))
    expect(index.entries.map(entry => [entry.name, entry.harness, entry.source.path])).toEqual([['mine', 'kimi-code', join(root, 'mine')]])
  })
})
