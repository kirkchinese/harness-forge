import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultDiscoveryRoots, discoverPlugins, scanCopilotUser, scanCursorUser, scanGeminiUser, scanKimiCodeUser, scanOpenCodeUser } from '../src/index.js'
import type { ForeignPlugin, McpComponent } from '../src/types.js'

const temporary: string[] = []
/** The variables that move these folders: the person's own must not leak into the test. */
const MOVED = ['COPILOT_HOME', 'KIMI_CODE_HOME', 'GEMINI_CLI_HOME', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR', 'CODEX_HOME'] as const
const saved = new Map<string, string | undefined>()

beforeEach(() => {
  for (const name of MOVED) {
    saved.set(name, process.env[name])
    delete process.env[name]
  }
})

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

/** A home folder from a map of relative path to content (objects are written as JSON). */
function home(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-home-'))
  temporary.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content), 'utf8')
  }
  return root
}

const SKILL = (name: string): string => `---\nname: ${name}\ndescription: ${name}\n---\n\n${name}\n`
const MARKDOWN = (name: string): string => `---\ndescription: ${name}\n---\n\n${name}\n`

function parts(plugin: ForeignPlugin | undefined): string[] {
  return (plugin?.components ?? []).map(component => `${component.kind}:${component.name}`).sort()
}

function server(plugin: ForeignPlugin | undefined, name: string): McpComponent | undefined {
  return plugin?.components.find((component): component is McpComponent => component.kind === 'mcp' && component.name === name)
}

describe('a person\'s own settings', () => {
  it('Cursor: ~/.cursor skills, agents, commands and mcp.json, hooks.json as a gap', () => {
    const root = home({
      '.cursor/skills/review/SKILL.md': SKILL('review'),
      '.cursor/agents/verifier.md': MARKDOWN('verifier'),
      '.cursor/commands/deploy.md': MARKDOWN('deploy'),
      '.cursor/mcp.json': { mcpServers: { docs: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${env:DOCS_TOKEN}' } } } },
      '.cursor/hooks.json': { version: 1, hooks: { stop: [{ command: './hooks/x.sh' }] } },
      '.cursor/rules/old.mdc': MARKDOWN('worker only'),
    })
    const user = scanCursorUser(root)
    expect(user).toMatchObject({ id: 'cursor:user', manifest: { scope: 'user' } })
    expect(parts(user)).toEqual(['agent:verifier', 'command:deploy', 'mcp:docs', 'other:cursor-hooks', 'skill:review'])
    // The header stays as written: it is read from the environment when the server connects.
    expect(server(user, 'docs')).toMatchObject({ path: 'mcp.json', headers: { Authorization: 'Bearer ${env:DOCS_TOKEN}' } })
  })

  it('Copilot CLI: $COPILOT_HOME skills, .agent.md agents, mcp-config.json and instructions for every file; path-specific instructions and hooks as gaps', () => {
    const root = home({
      'copilot/skills/deploy/SKILL.md': SKILL('deploy'),
      'copilot/agents/reviewer.agent.md': MARKDOWN('reviewer'),
      'copilot/mcp-config.json': { mcpServers: { playwright: { type: 'local', command: 'npx', args: ['@playwright/mcp@latest'], tools: ['*'] } } },
      'copilot/copilot-instructions.md': 'Prefer small diffs.',
      'copilot/instructions/code-style.instructions.md': 'Use tabs.',
      'copilot/instructions/all.instructions.md': '---\napplyTo: "**"\n---\nAlways test.',
      'copilot/instructions/python.instructions.md': '---\napplyTo: "**/*.py"\n---\nUse type hints.',
      'copilot/settings.json': '// comments are allowed\n{ "hooks": { "sessionStart": [] } }',
    })
    process.env['COPILOT_HOME'] = join(root, 'copilot')
    const user = scanCopilotUser(root)
    expect(parts(user)).toEqual(['agent:reviewer', 'mcp:playwright', 'other:copilot-hooks', 'other:copilot-instructions-python', 'other:instructions-all', 'other:instructions-code-style', 'other:instructions-copilot-instructions', 'skill:deploy'])
    // The frontmatter is not part of the text, and the details say how much it adds.
    expect(user?.components.find(component => component.name === 'instructions-all')).toMatchObject({ originalKind: 'instructions', path: 'instructions/all.instructions.md', frontmatter: true, chars: 'Always test.'.length })
    expect(server(user, 'playwright')).toMatchObject({ transport: 'stdio', command: 'npx', path: 'mcp-config.json' })
    expect(server(user, 'playwright')?.enabledTools).toBeUndefined()
  })

  it('Kimi Code: skills, agents, mcp.json and AGENTS.md; SYSTEM.md and config.toml hooks as gaps', () => {
    const root = home({
      '.kimi-code/skills/review-pr/SKILL.md': SKILL('review-pr'),
      '.kimi-code/agents/reviewer.md': MARKDOWN('reviewer'),
      '.kimi-code/mcp.json': { mcpServers: { linear: { url: 'https://mcp.linear.app/mcp', bearerTokenEnvVar: 'LINEAR_TOKEN' }, off: { command: 'x', enabled: false } } },
      '.kimi-code/AGENTS.md': 'Global rules.',
      '.kimi-code/SYSTEM.md': 'You are…',
      '.kimi-code/config.toml': '[[hooks]]\nevent = "PreToolUse"\ncommand = "true"\n',
    })
    const user = scanKimiCodeUser(root)
    expect(parts(user)).toEqual(['agent:reviewer', 'mcp:linear', 'mcp:off', 'other:instructions-agents', 'other:kimi-hooks', 'other:kimi-system-prompt', 'skill:review-pr'])
    expect(user?.components.find(component => component.name === 'instructions-agents')).toMatchObject({ originalKind: 'instructions', label: 'Kimi Code global instructions', file: join(root, '.kimi-code', 'AGENTS.md'), chars: 13 })
    expect(server(user, 'linear')).toMatchObject({ path: 'mcp.json', headers: { Authorization: 'Bearer ${LINEAR_TOKEN}' } })
    expect(server(user, 'linear')?.declaredIn).toBeUndefined()
    expect(server(user, 'off')?.notStarted).toEqual({ reason: 'disabled', code: 'disabled-in-config', detail: 'disabled in mcp.json' })
  })

  it('Gemini CLI: settings.json servers, skills, TOML commands, agents and the context files context.fileName names', () => {
    const root = home({
      '.gemini/settings.json': '{\n  // a comment\n  "mcpServers": { "remote": { "httpUrl": "https://example.com/mcp" } },\n}',
      '.gemini/skills/notes/SKILL.md': SKILL('notes'),
      '.gemini/commands/git/commit.toml': 'prompt = "commit"',
      '.gemini/agents/helper.md': MARKDOWN('helper'),
      '.gemini/GEMINI.md': 'Context',
    })
    const user = scanGeminiUser(root)
    expect(parts(user)).toEqual(['agent:helper', 'command:git-commit', 'mcp:remote', 'other:instructions-gemini', 'skill:notes'])
    expect(server(user, 'remote')).toMatchObject({ transport: 'streamable-http', url: 'https://example.com/mcp', path: 'settings.json' })
    expect(user?.components.find(component => component.kind === 'command')).toMatchObject({ invocationName: 'git:commit', syntax: 'gemini', body: 'commit' })
    expect(user?.components.find(component => component.name === 'instructions-gemini')).toMatchObject({ label: 'Gemini CLI context', imports: true, chars: 7 })
    // `context.fileName` names the files instead.
    const named = home({ '.gemini/settings.json': { context: { fileName: ['AGENTS.md', 'CONTEXT.md'] } }, '.gemini/AGENTS.md': 'A', '.gemini/GEMINI.md': 'G' })
    expect(parts(scanGeminiUser(named))).toEqual(['other:instructions-agents'])
  })

  it('OpenCode: the global config\'s servers, agents, commands, skills and AGENTS.md, then OPENCODE_CONFIG and OPENCODE_CONFIG_DIR', () => {
    const root = home({
      '.config/opencode/opencode.jsonc': '{\n  // V2 places servers under mcp.servers\n  "mcp": { "servers": { "context7": { "type": "remote", "url": "https://mcp.context7.com/mcp", "disabled": true }, "db": { "type": "local", "command": ["npx", "db-mcp"] } } },\n}',
      '.config/opencode/agents/docs-writer.md': MARKDOWN('Writes docs'),
      '.config/opencode/command/changelog.md': MARKDOWN('Draft a changelog entry'),
      '.config/opencode/skills/release/SKILL.md': SKILL('release'),
      '.config/opencode/AGENTS.md': 'Be terse.',
      'rules/style.md': 'Style.',
      'rules/tests.md': 'Tests.',
      'rules/notes.txt': 'Not matched.',
      'custom.json': { mcp: { db: { type: 'local', command: ['node', 'db.js'], environment: { DB: 'x' } } } },
      'custom-dir/commands/changelog.md': MARKDOWN('Custom changelog'),
    })
    writeFileSync(join(root, '.config/opencode/opencode.jsonc'), `{\n  // V2 places servers under mcp.servers\n  "mcp": { "servers": { "context7": { "type": "remote", "url": "https://mcp.context7.com/mcp", "disabled": true }, "db": { "type": "local", "command": ["npx", "db-mcp"] } } },\n  "instructions": ["~/rules/*.md", ${JSON.stringify(join(root, 'rules', 'tests.md'))}, "CONTRIBUTING.md", "https://example.com/rules.md"],\n}`)
    const plain = scanOpenCodeUser(root, {})
    expect(parts(plain)).toEqual(['agent:docs-writer', 'command:changelog', 'mcp:context7', 'mcp:db', 'other:instructions-agents', 'other:instructions-style', 'other:instructions-tests', 'other:opencode-project-instructions', 'skill:release'])
    // A file named twice is one part; a project's entry and a URL stay a gap, named.
    expect(plain?.components.find(component => component.name === 'opencode-project-instructions')?.description).toContain('CONTRIBUTING.md, https://example.com/rules.md')
    expect(plain?.components.find(component => component.name === 'instructions-style')).toMatchObject({ path: join(root, 'rules', 'style.md').replaceAll('\\', '/') })
    expect(server(plain, 'context7')?.notStarted).toBeDefined()
    expect(server(plain, 'db')).toMatchObject({ command: 'npx', args: ['db-mcp'], path: 'opencode.jsonc' })
    const custom = scanOpenCodeUser(root, { OPENCODE_CONFIG: join(root, 'custom.json'), OPENCODE_CONFIG_DIR: join(root, 'custom-dir') })
    expect(server(custom, 'db')).toMatchObject({ command: 'node', args: ['db.js'], env: { DB: 'x' } })
    expect(custom?.components.find(component => component.kind === 'command')?.description).toBe('Custom changelog')
  })

  it('OpenCode with only V1 servers under mcp, and none at all', () => {
    const root = home({ '.config/opencode/opencode.json': { mcp: { context7: { type: 'remote', url: 'https://mcp.context7.com/mcp', enabled: false } } } })
    expect(parts(scanOpenCodeUser(root, {}))).toEqual(['mcp:context7'])
    expect(scanOpenCodeUser(root, {})?.components[0]).toMatchObject({ notStarted: { code: 'disabled-in-config', detail: 'disabled in opencode.json' } })
    expect(scanOpenCodeUser(home({ '.config/opencode/opencode.json': { model: 'x' } }), {})).toBeUndefined()
  })
})

describe('discovery by default', () => {
  it('finds each harness\'s installed plugins and the person\'s own settings', () => {
    const root = home({
      '.cursor/mcp.json': { mcpServers: { docs: { command: 'docs' } } },
      '.cursor/plugins/local/mine/.cursor-plugin/plugin.json': { name: 'mine', mcpServers: { a: { command: 'a' } } },
      '.cursor/plugins/local/portable/plugin.json': { $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'portable' },
      '.cursor/plugins/local/portable/mcp.json': { mcpServers: { b: { type: 'stdio', command: 'b' } } },
      '.copilot/agents/reviewer.agent.md': MARKDOWN('reviewer'),
      '.copilot/installed-plugins/awesome-copilot/tools/.github/plugin/plugin.json': { name: 'tools', mcpServers: { c: { command: 'c' } } },
      '.copilot/installed-plugins/_direct/acme-x/plugin.json': { name: 'x', mcpServers: { d: { command: 'd' } } },
      '.kimi-code/skills/s/SKILL.md': SKILL('s'),
      '.kimi-code/plugins/managed/kimi-finance/kimi.plugin.json': { name: 'kimi-finance', mcpServers: { e: { command: 'e' } } },
      '.kimi-code/plugins/managed/kimi-finance~1/kimi.plugin.json': { name: 'kimi-finance', mcpServers: { e: { command: 'e' } } },
      '.gemini/settings.json': { mcpServers: { f: { command: 'f' } } },
      '.gemini/extensions/workspace/gemini-extension.json': { name: 'workspace', mcpServers: { g: { command: 'g' } } },
      '.config/opencode/agents/docs-writer.md': MARKDOWN('docs'),
    })
    const found = discoverPlugins(defaultDiscoveryRoots(root), { home: root }).plugins
    const summary = found.map(plugin => [plugin.source, plugin.name, plugin.origin, plugin.installKey ?? '']).sort()
    expect(summary).toEqual([
      // An Agent Plugin Cursor loads is Cursor's, and runs with Cursor's variables.
      ['cursor', 'portable', 'installed', 'portable'],
      ['copilot-cli', 'tools', 'installed', 'tools@awesome-copilot'],
      ['copilot-cli', 'user', 'user', ''],
      ['copilot-cli', 'x', 'installed', '_direct/acme-x'],
      ['cursor', 'mine', 'installed', 'mine'],
      ['cursor', 'user', 'user', ''],
      ['gemini-cli', 'user', 'user', ''],
      ['gemini-cli', 'workspace', 'installed', 'workspace'],
      ['kimi-code', 'kimi-finance', 'installed', 'kimi-finance'],
      ['kimi-code', 'user', 'user', ''],
      ['opencode', 'user', 'user', ''],
    ].sort())
  })

  it('leaves out a Cursor local plugin linked from outside the folder, as Cursor does', () => {
    const root = home({ 'elsewhere/.cursor-plugin/plugin.json': { name: 'outside', mcpServers: { a: { command: 'a' } } } })
    mkdirSync(join(root, '.cursor', 'plugins', 'local'), { recursive: true })
    symlinkSync(join(root, 'elsewhere'), join(root, '.cursor', 'plugins', 'local', 'outside'), 'dir')
    expect(discoverPlugins([join(root, '.cursor', 'plugins', 'local')], { home: root }).plugins).toEqual([])
  })
})
