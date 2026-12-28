import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectGaps } from '../src/assess.js'
import { detectDialect, isPluginRoot, scanRoot } from '../src/dialects/registry.js'
import { scanPlugin } from '../src/manifest.js'
import { layoutContracts } from '../src/dialects/layout-contract.js'
import { scanOpenCodeProject } from '../src/dialects/opencode/scan.js'
import type { ForeignPlugin, McpComponent, SourceId } from '../src/types.js'

const temporary: string[] = []

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

const SKILL = (name: string): string => `---\nname: ${name}\ndescription: ${name}\n---\n\n${name}\n`
const MARKDOWN = (name: string): string => `---\ndescription: ${name}\n---\n\n${name}\n`
const HOOKS = (event: string): string => JSON.stringify({ hooks: { [event]: [{ hooks: [{ type: 'command', command: 'true' }] }] } })
const PORTABLE_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'

/** A plugin folder from a map of relative path to content (objects are written as JSON). */
function plugin(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-layout-'))
  temporary.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content), 'utf8')
  }
  return root
}

function names(scanned: ForeignPlugin, kind: string): string[] {
  return scanned.components.filter(component => component.kind === kind).map(component => component.name).sort()
}

function servers(scanned: ForeignPlugin): McpComponent[] {
  return scanned.components.filter((component): component is McpComponent => component.kind === 'mcp')
}

const CLAUDE_DOC = 'https://code.claude.com/docs/en/plugins/manifest-reference'
const CODEX_DOC = 'https://developers.openai.com/plugins/build/plugins'
const CODEX_LOADER = 'https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs'
const PORTABLE_DOC = 'https://agent-plugins.org/client-implementers/loading-and-discovery'
const CURSOR_DOC = 'https://cursor.com/docs/reference/plugins'
const COPILOT_DOC = 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference'
const KIMI_DOC = 'https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html'

interface Row {
  readonly rule: string
  readonly doc: string
  readonly source: SourceId
  readonly files: Record<string, unknown>
  readonly kind: string
  readonly expected: string[]
  /** A warning code the scan must report (or, with `!`, must not). */
  readonly warning?: string
}

/** One row per documented rule: the files a plugin ships, and the parts its harness reads from them. */
const ROWS: Row[] = [
  // Claude Code — "How each key combines with its default location".
  { rule: 'claude: skills adds to skills/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'skill', expected: ['default', 'extra'],
    files: { '.claude-plugin/plugin.json': { name: 'p', skills: './more' }, 'skills/default/SKILL.md': SKILL('default'), 'more/extra/SKILL.md': SKILL('extra') } },
  { rule: 'claude: commands replaces commands/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'command', expected: ['custom'], warning: 'default-ignored',
    files: { '.claude-plugin/plugin.json': { name: 'p', commands: './custom-commands' }, 'commands/old.md': MARKDOWN('old'), 'custom-commands/custom.md': MARKDOWN('custom') } },
  { rule: 'claude: a commands path inside commands/ keeps quiet', doc: CLAUDE_DOC, source: 'claude-code', kind: 'command', expected: ['deploy'], warning: '!default-ignored',
    files: { '.claude-plugin/plugin.json': { name: 'p', commands: ['./commands/deploy.md'] }, 'commands/deploy.md': MARKDOWN('deploy'), 'commands/other.md': MARKDOWN('other') } },
  { rule: 'claude: a commands map replaces commands/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'command', expected: ['about'], warning: 'default-ignored',
    files: { '.claude-plugin/plugin.json': { name: 'p', commands: { about: { content: 'About.' } } }, 'commands/old.md': MARKDOWN('old') } },
  { rule: 'claude: agents replaces agents/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'agent', expected: ['reviewer'], warning: 'default-ignored',
    files: { '.claude-plugin/plugin.json': { name: 'p', agents: ['./custom/reviewer.md'] }, 'agents/old.md': MARKDOWN('old'), 'custom/reviewer.md': MARKDOWN('reviewer') } },
  { rule: 'claude: outputStyles replaces output-styles/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'ui', expected: ['output-style-terse'], warning: 'default-ignored',
    files: { '.claude-plugin/plugin.json': { name: 'p', outputStyles: './styles/' }, 'output-styles/old.md': 'old', 'styles/terse.md': 'terse' } },
  { rule: 'claude: workflows replaces workflows/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'ui', expected: ['workflow-audit'],
    files: { '.claude-plugin/plugin.json': { name: 'p', workflows: ['./flows/audit.js'] }, 'workflows/old.js': '', 'flows/audit.js': '' } },
  { rule: 'claude: experimental.themes replaces themes/', doc: CLAUDE_DOC, source: 'claude-code', kind: 'ui', expected: ['theme-dracula'],
    files: { '.claude-plugin/plugin.json': { name: 'p', experimental: { themes: './my-themes/' } }, 'themes/old.json': {}, 'my-themes/dracula.json': {} } },
  { rule: 'claude: experimental.monitors replaces monitors/monitors.json', doc: CLAUDE_DOC, source: 'claude-code', kind: 'ui', expected: ['monitor-watch'],
    files: { '.claude-plugin/plugin.json': { name: 'p', experimental: { monitors: './config/watch.json' } }, 'monitors/monitors.json': [], 'config/watch.json': [] } },
  { rule: 'claude: hooks merges with hooks/hooks.json', doc: CLAUDE_DOC, source: 'claude-code', kind: 'hooks', expected: ['extra', 'hooks', 'inline'],
    files: { '.claude-plugin/plugin.json': { name: 'p', hooks: ['./config/extra.json', { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] }] }, 'hooks/hooks.json': HOOKS('SessionStart'), 'config/extra.json': HOOKS('PreToolUse') } },
  { rule: 'claude: lspServers merges with .lsp.json', doc: CLAUDE_DOC, source: 'claude-code', kind: 'other', expected: ['lsp-server-go', 'lsp-server-ts'],
    files: { '.claude-plugin/plugin.json': { name: 'p', lspServers: { go: { command: 'gopls' } } }, '.lsp.json': { go: { command: 'old' }, ts: { command: 'tsls' } } } },
  { rule: 'claude: never reads a dot-less mcp.json', doc: CLAUDE_DOC, source: 'claude-code', kind: 'mcp', expected: [],
    files: { '.claude-plugin/plugin.json': { name: 'p' }, 'mcp.json': { mcpServers: { portable: { command: 'x' } } } } },
  { rule: 'claude: no .codex-plugin keys, no gemini-extension.json', doc: CLAUDE_DOC, source: 'claude-code', kind: 'mcp', expected: ['own'],
    files: { '.claude-plugin/plugin.json': { name: 'p' }, '.mcp.json': { mcpServers: { own: { command: 'x' } } }, '.codex-plugin/plugin.json': { name: 'p', mcpServers: { codex: { command: 'y' } } }, 'gemini-extension.json': { name: 'p', mcpServers: { gemini: { command: 'z' } } } } },
  // Codex — https://developers.openai.com/plugins/build/plugins and its loader.
  { rule: 'codex: mcpServers path replaces .mcp.json', doc: CODEX_LOADER, source: 'codex', kind: 'mcp', expected: ['declared'], warning: 'default-ignored',
    files: { '.codex-plugin/plugin.json': { name: 'p', mcpServers: './.codex-mcp.json' }, '.mcp.json': { mcpServers: { claude: { command: 'x' } } }, '.codex-mcp.json': { mcpServers: { declared: { command: 'y' } } } } },
  { rule: 'codex: mcpServers object replaces .mcp.json', doc: CODEX_LOADER, source: 'codex', kind: 'mcp', expected: ['inline'],
    files: { '.codex-plugin/plugin.json': { name: 'p', mcpServers: { inline: { command: 'y' } } }, '.mcp.json': { mcpServers: { claude: { command: 'x' } } } } },
  { rule: 'codex: .mcp.json by default', doc: CODEX_LOADER, source: 'codex', kind: 'mcp', expected: ['claude'],
    files: { '.codex-plugin/plugin.json': { name: 'p' }, '.mcp.json': { mcpServers: { claude: { command: 'x' } } }, 'mcp.json': { mcpServers: { portable: { command: 'z' } } } } },
  { rule: 'codex: hooks replaces hooks/hooks.json', doc: CODEX_DOC, source: 'codex', kind: 'hooks', expected: ['session'], warning: 'default-ignored',
    files: { '.codex-plugin/plugin.json': { name: 'p', hooks: './hooks/session.json' }, 'hooks/hooks.json': HOOKS('Stop'), 'hooks/session.json': HOOKS('SessionStart') } },
  { rule: 'codex: skills replaces skills/', doc: CODEX_LOADER, source: 'codex', kind: 'skill', expected: ['picked'],
    files: { '.codex-plugin/plugin.json': { name: 'p', skills: './picked-skills/' }, 'skills/default/SKILL.md': SKILL('default'), 'picked-skills/picked/SKILL.md': SKILL('picked') } },
  { rule: 'codex: no agents in a Codex plugin', doc: CODEX_DOC, source: 'codex', kind: 'agent', expected: [],
    files: { '.codex-plugin/plugin.json': { name: 'p' }, 'agents/reviewer.md': MARKDOWN('reviewer') } },
  { rule: 'codex portable: only mcp.json, hooks from extensions.com.openai', doc: `${CODEX_DOC}#add-openai-specific-metadata`, source: 'codex', kind: 'mcp', expected: ['portable'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p', extensions: { 'com.openai': { hooks: './hooks/session.json' } } }, 'mcp.json': { mcpServers: { portable: { type: 'stdio', command: 'z' } } }, '.mcp.json': { mcpServers: { claude: { command: 'x' } } } } },
  { rule: 'codex portable: extensions.com.openai replaces the .codex-plugin overlay', doc: `${CODEX_DOC}#add-openai-specific-metadata`, source: 'codex', kind: 'hooks', expected: ['session'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p', extensions: { 'com.openai': { hooks: './hooks/session.json' } } }, '.codex-plugin/plugin.json': { name: 'p', hooks: './hooks/overlay.json' }, 'hooks/session.json': HOOKS('SessionStart'), 'hooks/overlay.json': HOOKS('Stop') } },
  // Agent Plugins — fixed locations only.
  { rule: 'agent-plugins: skills/ and mcp.json only', doc: PORTABLE_DOC, source: 'agent-plugins', kind: 'mcp', expected: ['portable'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p' }, 'mcp.json': { mcpServers: { portable: { type: 'stdio', command: 'z' } } }, '.mcp.json': { mcpServers: { claude: { command: 'x' } } } } },
  { rule: 'agent-plugins: no hooks or commands', doc: PORTABLE_DOC, source: 'agent-plugins', kind: 'hooks', expected: [],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p' }, 'hooks/hooks.json': HOOKS('Stop'), 'commands/x.md': MARKDOWN('x') } },
  // Cursor — "Grok Build plugin component discovery".
  { rule: 'cursor: skills replaces skills/', doc: CURSOR_DOC, source: 'cursor', kind: 'skill', expected: ['extra'], warning: 'default-ignored',
    files: { '.cursor-plugin/plugin.json': { name: 'p', skills: './more' }, 'skills/default/SKILL.md': SKILL('default'), 'more/extra/SKILL.md': SKILL('extra') } },
  { rule: 'cursor: commands are .md, .mdc, .markdown and .txt files', doc: CURSOR_DOC, source: 'cursor', kind: 'command', expected: ['a', 'b', 'c', 'd'],
    files: { '.cursor-plugin/plugin.json': { name: 'p' }, 'commands/a.md': MARKDOWN('a'), 'commands/b.mdc': MARKDOWN('b'), 'commands/c.markdown': MARKDOWN('c'), 'commands/d.txt': 'd', 'commands/e.json': {} } },
  { rule: 'cursor: agents are .md, .mdc and .markdown files', doc: CURSOR_DOC, source: 'cursor', kind: 'agent', expected: ['reviewer', 'tester'],
    files: { '.cursor-plugin/plugin.json': { name: 'p' }, 'agents/reviewer.mdc': MARKDOWN('reviewer'), 'agents/tester.md': MARKDOWN('tester'), 'agents/notes.txt': 'x' } },
  { rule: 'cursor: mcp.json by default, never .mcp.json', doc: CURSOR_DOC, source: 'cursor', kind: 'mcp', expected: ['portable'],
    files: { '.cursor-plugin/plugin.json': { name: 'p' }, 'mcp.json': { mcpServers: { portable: { command: 'x' } } }, '.mcp.json': { mcpServers: { claude: { command: 'y' } } } } },
  { rule: 'cursor: an mcpServers array replaces mcp.json', doc: CURSOR_DOC, source: 'cursor', kind: 'mcp', expected: ['extra', 'inline'], warning: 'default-ignored',
    files: { '.cursor-plugin/plugin.json': { name: 'p', mcpServers: [{ inline: { command: 'x' } }, './extra.json'] }, 'extra.json': { mcpServers: { extra: { url: 'https://example.com/mcp' } } }, 'mcp.json': { mcpServers: { old: { command: 'z' } } } } },
  { rule: 'cursor: rules, hooks and variables are gaps', doc: CURSOR_DOC, source: 'cursor', kind: 'other', expected: ['cursor-hooks', 'cursor-rule-style', 'cursor-rule-team-lint', 'cursor-variables'],
    files: { '.cursor-plugin/plugin.json': { name: 'p', variables: { type: 'object', properties: { API_TOKEN: { type: 'string' } } } }, 'rules/style.mdc': MARKDOWN('style'), 'rules/team/lint.md': MARKDOWN('lint'), 'hooks/hooks.json': JSON.stringify({ hooks: { afterFileEdit: [{ command: './x.sh' }] } }) } },
  { rule: 'cursor: a rules key replaces rules/', doc: CURSOR_DOC, source: 'cursor', kind: 'other', expected: ['cursor-rule-picked'],
    files: { '.cursor-plugin/plugin.json': { name: 'p', rules: ['./custom/picked.mdc'] }, 'rules/old.mdc': MARKDOWN('old'), 'custom/picked.mdc': MARKDOWN('picked') } },
  { rule: 'cursor: a root SKILL.md without skills/ is the skill', doc: CURSOR_DOC, source: 'cursor', kind: 'skill', expected: ['single'],
    files: { '.cursor-plugin/plugin.json': { name: 'p' }, 'SKILL.md': SKILL('single') } },
  { rule: 'cursor: an Agent Plugin is read with its fixed places', doc: CURSOR_DOC, source: 'cursor', kind: 'mcp', expected: ['portable'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p' }, 'mcp.json': { mcpServers: { portable: { type: 'stdio', command: 'z' } } }, 'commands/x.md': MARKDOWN('x') } },
  // GitHub Copilot CLI — "Legacy manifest fields" and "File locations".
  { rule: 'copilot: agents are .agent.md files named by their file', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'agent', expected: ['reviewer'],
    files: { '.github/plugin/plugin.json': { name: 'p' }, 'agents/reviewer.agent.md': SKILL('Review Bot'), 'agents/notes.md': MARKDOWN('notes') } },
  { rule: 'copilot: an agents path replaces agents/', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'agent', expected: ['picked'], warning: 'default-ignored',
    files: { '.github/plugin/plugin.json': { name: 'p', agents: 'more/' }, 'agents/old.agent.md': MARKDOWN('old'), 'more/picked.agent.md': MARKDOWN('picked') } },
  { rule: 'copilot: skills paths replace skills/', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'skill', expected: ['one', 'two'],
    files: { '.github/plugin/plugin.json': { name: 'p', skills: ['skills-a/', 'skills-b/'] }, 'skills/old/SKILL.md': SKILL('old'), 'skills-a/one/SKILL.md': SKILL('one'), 'skills-b/two/SKILL.md': SKILL('two') } },
  { rule: 'copilot: commands only where the manifest says', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'command', expected: ['deploy'],
    files: { '.github/plugin/plugin.json': { name: 'p', commands: 'cmds/' }, 'commands/old.md': MARKDOWN('old'), 'cmds/deploy.md': MARKDOWN('deploy') } },
  { rule: 'copilot: .mcp.json and .github/mcp.json, never mcp.json', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'mcp', expected: ['github', 'local'],
    files: { '.github/plugin/plugin.json': { name: 'p' }, '.mcp.json': { mcpServers: { local: { command: 'x' } } }, '.github/mcp.json': { mcpServers: { github: { command: 'y' } } }, 'mcp.json': { mcpServers: { portable: { command: 'z' } } } } },
  { rule: 'copilot: an mcpServers path replaces the files', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'mcp', expected: ['declared'], warning: 'default-ignored',
    files: { '.github/plugin/plugin.json': { name: 'p', mcpServers: 'servers.json' }, '.mcp.json': { mcpServers: { local: { command: 'x' } } }, 'servers.json': { mcpServers: { declared: { command: 'y' } } } } },
  { rule: 'copilot: hooks, LSP servers and extensions are gaps', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'other', expected: ['copilot-extensions', 'copilot-hooks', 'lsp-server-my-lsp'],
    files: { '.github/plugin/plugin.json': { name: 'p', extensions: 'ext/' }, 'hooks.json': JSON.stringify({ version: 1, hooks: { sessionStart: [{ bash: 'true' }] } }), 'lsp.json': { lspServers: { 'my-lsp': { command: 'ls', fileExtensions: { '.x': 'x' } } } } } },
  { rule: 'copilot: a root SKILL.md without skills/ is the skill', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'skill', expected: ['single'],
    files: { '.github/plugin/plugin.json': { name: 'p' }, 'SKILL.md': SKILL('single') } },
  { rule: 'copilot portable: Copilot parts in com.github.copilot, no root SKILL.md', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'agent', expected: ['helper', 'plain'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p' }, 'com.github.copilot/agents/helper.agent.md': MARKDOWN('helper'), 'com.github.copilot/agents/plain.md': MARKDOWN('plain'), 'agents/legacy.agent.md': MARKDOWN('legacy'), 'SKILL.md': SKILL('root') } },
  { rule: 'copilot portable: rules and hooks are gaps', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'other', expected: ['copilot-hooks', 'copilot-rule-style'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p' }, 'com.github.copilot/rules/style.md': 'style', 'com.github.copilot/hooks/hooks.json': {} } },
  { rule: 'copilot portable: each folder of com.github.copilot/extensions is a gap', doc: COPILOT_DOC, source: 'copilot-cli', kind: 'other', expected: ['copilot-extensions-board', 'copilot-extensions-draw'],
    files: { 'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'p' }, 'com.github.copilot/extensions/board/extension.json': {}, 'com.github.copilot/extensions/draw/extension.mjs': 'export {}', 'com.github.copilot/extensions/README.md': 'not one' } },
  // Kimi Code — "Plugin Manifest".
  { rule: 'kimi: no skills key reads the root SKILL.md, not skills/', doc: KIMI_DOC, source: 'kimi-code', kind: 'skill', expected: ['root'],
    files: { 'kimi.plugin.json': { name: 'p' }, 'SKILL.md': SKILL('root'), 'skills/inner/SKILL.md': SKILL('inner') } },
  { rule: 'kimi: a skills path is read', doc: KIMI_DOC, source: 'kimi-code', kind: 'skill', expected: ['inner'],
    files: { 'kimi.plugin.json': { name: 'p', skills: './skills/' }, 'SKILL.md': SKILL('root'), 'skills/inner/SKILL.md': SKILL('inner') } },
  { rule: 'kimi: agents/ by default, read recursively', doc: KIMI_DOC, source: 'kimi-code', kind: 'agent', expected: ['nested', 'reviewer'],
    files: { '.kimi-plugin/plugin.json': { name: 'p' }, 'agents/reviewer.md': MARKDOWN('reviewer'), 'agents/team/nested.md': MARKDOWN('nested') } },
  { rule: 'kimi: commands only from the commands key', doc: KIMI_DOC, source: 'kimi-code', kind: 'command', expected: ['frontend-component', 'report'],
    files: { 'kimi.plugin.json': { name: 'p', commands: './commands/' }, 'commands/report.md': MARKDOWN('report'), 'commands/frontend/component.md': MARKDOWN('component') } },
  { rule: 'kimi: no commands without the key', doc: KIMI_DOC, source: 'kimi-code', kind: 'command', expected: [],
    files: { 'kimi.plugin.json': { name: 'p' }, 'commands/report.md': MARKDOWN('report') } },
  { rule: 'kimi: kimi.plugin.json wins over .kimi-plugin/plugin.json', doc: KIMI_DOC, source: 'kimi-code', kind: 'mcp', expected: ['first'],
    files: { 'kimi.plugin.json': { name: 'p', mcpServers: { first: { command: 'x' } } }, '.kimi-plugin/plugin.json': { name: 'p', mcpServers: { second: { command: 'y' } } }, 'mcp.json': { mcpServers: { portable: { command: 'z' } } } } },
  { rule: 'kimi: systemPrompt and systemPromptPath are one instructions part; hooks and session start are gaps', doc: KIMI_DOC, source: 'kimi-code', kind: 'other', expected: ['instructions-system-prompt', 'kimi-hooks', 'kimi-session-start', 'kimi-skill-instructions'],
    files: { 'kimi.plugin.json': { name: 'p', hooks: [{ event: 'PreToolUse', command: 'true' }], systemPromptPath: './SYSTEM.md', systemPrompt: 'Be brief.', sessionStart: { skill: 'x' }, skillInstructions: 'More.' }, 'SYSTEM.md': 'x' } },
]

describe('layout contracts', () => {
  it.each(ROWS)('$rule', row => {
    const scanned = scanPlugin(plugin(row.files), { source: row.source }).plugin
    expect(names(scanned, row.kind), row.doc).toEqual(row.expected)
    if (row.warning?.startsWith('!') === true) expect(scanned.warnings.map(warning => warning.code)).not.toContain(row.warning.slice(1))
    else if (row.warning !== undefined) expect(scanned.warnings.map(warning => warning.code)).toContain(row.warning)
  })

  it('words a replaced default folder as Claude Code does', () => {
    const scanned = scanPlugin(plugin({ '.claude-plugin/plugin.json': { name: 'p', commands: './custom/' }, 'commands/old.md': MARKDOWN('old'), 'custom/new.md': MARKDOWN('new') }), { source: 'claude-code' }).plugin
    expect(scanned.warnings).toContainEqual(expect.objectContaining({ code: 'default-ignored', message: 'Default commands/ folder is ignored because the manifest sets "commands"' }))
  })

  it('gives every rule a doc, and says why where the harness does not document it', () => {
    for (const contract of layoutContracts()) {
      expect(contract.doc, contract.id).toMatch(/^https:\/\//u)
      for (const rule of contract.unmapped ?? []) expect(rule.doc, rule.kind).toMatch(/^https:\/\//u)
      for (const [part, rule] of Object.entries(contract.parts)) {
        expect(rule.doc, `${contract.id} ${part}`).toMatch(/^https:\/\//u)
        if (rule.combine === 'fixed') expect(rule.keys, `${contract.id} ${part}`).toEqual([])
        if (rule.undocumented !== undefined) expect(rule.undocumented.length, `${contract.id} ${part}`).toBeGreaterThan(20)
      }
    }
  })

  it('opencode: reads MCP servers under mcp only (https://opencode.ai/docs/mcp-servers/)', () => {
    const documented = scanOpenCodeProject(plugin({ 'opencode.json': { mcp: { docs: { type: 'local', command: ['docs'] } } } })).plugin
    const undocumented = scanOpenCodeProject(plugin({ 'opencode.json': { mcpServers: { docs: { command: 'docs' } } } })).plugin
    expect(names(documented, 'mcp')).toEqual(['docs'])
    expect(names(undocumented, 'mcp')).toEqual([])
  })

  it('merges .mcp.json with an inline manifest map, the later declaration winning', () => {
    const scanned = scanPlugin(plugin({
      '.claude-plugin/plugin.json': { name: 'p', mcpServers: { db: { command: 'node', args: ['new.js'] } } },
      '.mcp.json': { mcpServers: { db: { command: 'node', args: ['old.js'] }, cache: { command: 'redis' } } },
    }), { source: 'claude-code' }).plugin
    const db = servers(scanned).find(server => server.declaredName === 'db')
    expect(servers(scanned).map(server => server.id)).toEqual(['claude-code:p:mcp:db', 'claude-code:p:mcp:cache'])
    expect(db).toMatchObject({ args: ['new.js'], path: '.claude-plugin/plugin.json', declaredIn: '.claude-plugin/plugin.json#mcpServers' })
    expect(scanned.warnings).toContainEqual(expect.objectContaining({ code: 'mcp-replaced', severity: 'info' }))
  })

  it('reads an mcpServers array in order, a later file replacing an earlier inline map', () => {
    const scanned = scanPlugin(plugin({
      '.claude-plugin/plugin.json': { name: 'p', mcpServers: [{ db: { command: 'first' } }, './mcp/servers.json'] },
      'mcp/servers.json': { mcpServers: { db: { command: 'second' } } },
    }), { source: 'claude-code' }).plugin
    expect(servers(scanned).map(server => [server.name, server.command, server.path])).toEqual([['db', 'second', 'mcp/servers.json']])
  })
})

/** The files of github.com/blazickjp/arxiv-mcp-server that say where its server is. */
const ARXIV = {
  '.claude-plugin/plugin.json': { $schema: 'https://www.schemastore.org/claude-code-plugin-manifest.json', name: 'arxiv-mcp-server', version: '0.4.4' },
  '.codex-plugin/plugin.json': { name: 'arxiv-mcp-server', mcpServers: './.codex-mcp.json', skills: './skills/' },
  '.codex-mcp.json': { mcpServers: { arxiv: { command: 'uvx', args: ['arxiv-mcp-server'] } } },
  '.mcp.json': { mcpServers: { arxiv: { type: 'stdio', command: 'uvx', args: ['arxiv-mcp-server'] } } },
  'mcp.json': { mcpServers: { arxiv: { command: 'uvx', args: ['arxiv-mcp-server'] } } },
  'skills/arxiv-mcp-server/SKILL.md': SKILL('arxiv-mcp-server'),
}

/** The manifests of github.com/ChromeDevTools/chrome-devtools-mcp: one per harness, each with its own copy of the server. */
const CHROME_DEVTOOLS = {
  '.claude-plugin/plugin.json': { name: 'chrome-devtools-mcp', mcpServers: { 'chrome-devtools': { command: 'npx', args: ['--prefix', '${CLAUDE_PLUGIN_DATA}', 'chrome-devtools-mcp@1.14.0'] } } },
  '.codex-plugin/plugin.json': { name: 'chrome-devtools-mcp', skills: './skills/', mcpServers: { 'chrome-devtools': { command: 'npx', args: ['chrome-devtools-mcp@1.14.0'] } } },
  '.cursor-plugin/plugin.json': { name: 'devtools-for-agents', mcpServers: { 'chrome-devtools': { command: 'npx', args: ['chrome-devtools-mcp@1.14.0'] } } },
  '.github/plugin/plugin.json': { name: 'chrome-devtools-mcp', mcpServers: { 'chrome-devtools': { command: 'npx', args: ['chrome-devtools-mcp@1.14.0'] } } },
  '.kimi-code-plugin/plugin.json': { name: 'chrome-devtools', mcpServers: { 'chrome-devtools': { command: 'npx', args: ['chrome-devtools-mcp@1.14.0'] } } },
  'gemini-extension.json': { name: 'chrome-devtools-mcp', mcpServers: { 'chrome-devtools': { command: 'npx', args: ['chrome-devtools-mcp@1.14.0'] } } },
  'plugin.json': { $schema: PORTABLE_SCHEMA, name: 'chrome-devtools-mcp' },
  'mcp.json': { $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json', mcpServers: { 'chrome-devtools': { type: 'stdio', command: 'npx', args: ['--prefix', '${PLUGIN_DATA}', 'chrome-devtools-mcp@1.14.0'] } } },
  'skills/chrome-devtools/SKILL.md': SKILL('chrome-devtools'),
}

describe('Gemini CLI extensions', () => {
  it('discovers the root manifest before layout guesses and reads only its own servers and skills', () => {
    const root = plugin({
      'gemini-extension.json': {
        name: 'sample', version: '1.0.0', description: 'A sample extension',
        mcpServers: {
          local: { command: 'node', args: ['${extensionPath}${/}server.js'], cwd: '${workspacePath}', env: { ROOT: '${extensionPath}' } },
          remote: { httpUrl: 'https://example.com/mcp', headers: { Demo: 'value' } },
          events: { url: 'https://example.com/sse' },
        },
      },
      'package.json': { name: 'unrelated' },
      '.mcp.json': { mcpServers: { claude: { command: 'ignored' } } },
      'mcp.json': { mcpServers: { portable: { command: 'ignored' } } },
      'skills/demo/SKILL.md': SKILL('demo'),
    })
    expect(detectDialect(root, false)?.id).toBe('gemini-cli')
    const scanned = scanRoot(root)
    expect(scanned).toMatchObject({ id: 'gemini-cli:sample', version: '1.0.0', ref: { manifestKind: 'gemini-cli' } })
    expect(names(scanned, 'skill')).toEqual(['demo'])
    expect(servers(scanned)).toMatchObject([
      { name: 'local', transport: 'stdio', command: 'node', args: ['${extensionPath}${/}server.js'], cwd: '${workspacePath}', env: { ROOT: '${extensionPath}' } },
      { name: 'remote', transport: 'streamable-http', url: 'https://example.com/mcp', headers: { Demo: 'value' } },
      { name: 'events', transport: 'sse', url: 'https://example.com/sse' },
    ])
    expect(servers(scanned).some(server => server.notStarted !== undefined)).toBe(false)
    expect(scanned.warnings.map(warning => warning.code)).not.toContain('other-harness-manifests')
  })

  it('reads TOML commands, agents and contextFileName; reports the other Gemini features as gaps without reading Claude components', () => {
    const scanned = scanRoot(plugin({
      'gemini-extension.json': {
        name: 'demo', contextFileName: 'guide.md', settings: [{ name: 'Mode', envVar: 'MODE' }], themes: [{ name: 'ink' }],
        excludeTools: ['example'], plan: { directory: 'plans' }, migratedTo: 'https://example.com/extension',
      },
      'commands/group/example.toml': 'description = "An example"\nprompt = "example {{args}}"',
      'commands/broken.toml': 'prompt = ',
      'commands/empty.toml': 'description = "no prompt"',
      'commands/other.md': MARKDOWN('other'),
      'agents/reviewer.md': MARKDOWN('reviewer'),
      'agents/far.md': '---\nkind: remote\nname: far\nagent_card_url: https://example.com/card\n---\n',
      'agents/several.md': '---\n- kind: remote\n  name: one\n  agent_card_url: https://example.com/1\n- kind: remote\n  name: two\n  agent_card_url: https://example.com/2\n---\n',
      'hooks/hooks.json': HOOKS('SessionStart'),
      'policies/demo.toml': '',
      'guide.md': 'Custom context',
      'GEMINI.md': 'Ignored',
    }))
    expect(Object.fromEntries(scanned.components.map(component => [`${component.kind}:${component.name}`, component.path]))).toEqual({
      'command:group-example': 'commands/group/example.toml',
      'agent:reviewer': 'agents/reviewer.md',
      // Reached over the Agent2Agent protocol: no agent DSH could run.
      'other:gemini-remote-agent-far': 'agents/far.md',
      'other:gemini-remote-agent-several': 'agents/several.md',
      'other:instructions-guide': 'guide.md',
      'other:gemini-hooks': 'hooks/hooks.json',
      'other:gemini-policy-demo': 'policies/demo.toml',
      'other:gemini-settings': 'gemini-extension.json',
      'other:gemini-themes': 'gemini-extension.json',
      'other:gemini-tools': 'gemini-extension.json',
      'other:gemini-plan': 'gemini-extension.json',
      'other:gemini-migration': 'gemini-extension.json',
    })
    expect(scanned.components.find(component => component.kind === 'command')).toMatchObject({ invocationName: 'group:example', namespace: 'group', syntax: 'gemini', description: 'An example', body: 'example {{args}}' })
    // A file that is not TOML, or has no prompt, is skipped with a warning, as Gemini CLI skips it.
    expect(scanned.warnings.map(warning => warning.code)).toEqual(expect.arrayContaining(['command-unreadable', 'command-invalid']))
    expect(new Set(scanned.components.map(component => component.id)).size).toBe(scanned.components.length)
    const gaps = collectGaps(scanned).filter(gap => gap.kind === 'unsupported-component')
    expect(gaps.map(gap => gap.componentId).sort()).toEqual(scanned.components.filter(component => component.kind === 'other' && component.originalKind !== 'instructions').map(component => component.id).sort())
    for (const gap of gaps) expect(gap.detail).toContain('Gemini')
  })

  it('keeps a server\'s includeTools and excludeTools as its tool lists, a tool written with arguments matched by its name', () => {
    const scanned = scanRoot(plugin({
      'gemini-extension.json': {
        name: 'lists',
        mcpServers: {
          some: { command: 'node', includeTools: ['search', 'fetch(url)', 7], excludeTools: ['delete'] },
          none: { command: 'node', includeTools: [] },
          all: { command: 'node' },
        },
      },
    }), 'gemini-cli')
    expect(servers(scanned).map(server => [server.name, server.enabledTools, server.disabledTools])).toEqual([
      ['some', ['search', 'fetch'], ['delete']],
      ['none', [], undefined],
      ['all', undefined, undefined],
    ])
  })

  it('reads the default GEMINI.md only when it exists and no contextFileName overrides it; an array names several', () => {
    const scanned = scanRoot(plugin({ 'gemini-extension.json': { name: 'sample' }, 'GEMINI.md': 'Context' }))
    expect(scanned.components).toMatchObject([{ kind: 'other', originalKind: 'instructions', path: 'GEMINI.md', imports: true, chars: 7 }])
    const several = scanRoot(plugin({ 'gemini-extension.json': { name: 'sample', contextFileName: ['A.md', 'missing.md', 'B.md'] }, 'A.md': 'a', 'B.md': 'b', 'GEMINI.md': 'ignored' }))
    expect(several.components.map(component => component.path)).toEqual(['A.md', 'B.md'])
    expect(scanRoot(plugin({ 'gemini-extension.json': { name: 'sample' }, 'GEMINI.md': '  \n' })).components).toEqual([])
  })

  it('does not fall back to a different manifest or interpret mcpServers as a file', () => {
    const other = { 'plugin.json': { name: 'portable', $schema: PORTABLE_SCHEMA }, 'mcp.json': { mcpServers: { unrelated: { command: 'ignored' } } } }
    for (const [manifest, code] of [['{', 'manifest-invalid'], [{ name: 'demo', mcpServers: './mcp.json' }, 'mcp-invalid']] as const) {
      const scanned = scanRoot(plugin({ 'gemini-extension.json': manifest, ...other }), 'gemini-cli')
      expect(servers(scanned)).toEqual([])
      expect(scanned.warnings.map(warning => warning.code)).toContain(code)
    }
  })
})

describe('real plugin shapes', () => {
  it('reads arxiv-mcp-server as Claude Code: one arxiv server, from .mcp.json', () => {
    const scanned = scanPlugin(plugin(ARXIV), { source: 'claude-code' }).plugin
    expect(servers(scanned).map(server => [server.id, server.path])).toEqual([['claude-code:arxiv-mcp-server:mcp:arxiv', '.mcp.json']])
    expect(scanned.warnings).toContainEqual({ code: 'other-harness-manifests', message: 'also has manifests for Codex; using the Claude Code one', severity: 'info' })
  })

  it('reads arxiv-mcp-server as Codex: the server its manifest names', () => {
    const scanned = scanPlugin(plugin(ARXIV), { source: 'codex' }).plugin
    expect(servers(scanned).map(server => [server.id, server.path])).toEqual([['codex:arxiv-mcp-server:mcp:arxiv', '.codex-mcp.json']])
  })

  it('reads chrome-devtools-mcp as Claude Code: the inline server, and notes the other harnesses', () => {
    const scanned = scanPlugin(plugin(CHROME_DEVTOOLS), { source: 'claude-code' }).plugin
    expect(servers(scanned)).toEqual([expect.objectContaining({
      id: 'claude-code:chrome-devtools-mcp:mcp:chrome-devtools',
      args: ['--prefix', '${CLAUDE_PLUGIN_DATA}', 'chrome-devtools-mcp@1.14.0'],
      declaredIn: '.claude-plugin/plugin.json#mcpServers',
    })])
    expect(scanned.warnings.find(warning => warning.code === 'other-harness-manifests')?.message)
      .toBe('also has manifests for Codex, Cursor, GitHub Copilot, Kimi Code, Gemini CLI, Agent Plugins; using the Claude Code one')
  })

  it('reads only the Gemini extension of chrome-devtools-mcp when requested', () => {
    const root = plugin(CHROME_DEVTOOLS)
    expect(detectDialect(root)?.id).toBe('claude-code')
    const scanned = scanRoot(root, 'gemini-cli')
    expect(servers(scanned)).toEqual([expect.objectContaining({
      id: 'gemini-cli:chrome-devtools-mcp:mcp:chrome-devtools',
      args: ['chrome-devtools-mcp@1.14.0'],
      path: 'gemini-extension.json',
      declaredIn: 'gemini-extension.json#mcpServers',
    })])
    expect(scanned.warnings.find(warning => warning.code === 'other-harness-manifests')?.message)
      .toBe('also has manifests for Claude Code, Codex, Cursor, GitHub Copilot, Kimi Code, Agent Plugins; using the Gemini CLI one')
  })

  it('reads chrome-devtools-mcp as Cursor: one server, from .cursor-plugin/plugin.json', () => {
    const scanned = scanRoot(plugin(CHROME_DEVTOOLS), 'cursor')
    expect(scanned).toMatchObject({ id: 'cursor:devtools-for-agents', ref: { manifestKind: 'cursor' } })
    expect(servers(scanned).map(server => [server.id, server.path, server.declaredIn])).toEqual([['cursor:devtools-for-agents:mcp:chrome-devtools', '.cursor-plugin/plugin.json', '.cursor-plugin/plugin.json#mcpServers']])
    expect(names(scanned, 'skill')).toEqual(['chrome-devtools'])
  })

  it('reads chrome-devtools-mcp as Copilot CLI: its root Agent Plugins manifest wins over .github/plugin/plugin.json', () => {
    // "A root plugin.json that targets Agent Plugins takes precedence", and plugin.json comes before .github/plugin/plugin.json.
    const scanned = scanRoot(plugin(CHROME_DEVTOOLS), 'copilot-cli')
    expect(servers(scanned).map(server => [server.id, server.path])).toEqual([['copilot-cli:chrome-devtools-mcp:mcp:chrome-devtools', 'mcp.json']])
    const legacy = { ...CHROME_DEVTOOLS } as Record<string, unknown>
    delete legacy['plugin.json']
    const read = scanRoot(plugin(legacy), 'copilot-cli')
    expect(servers(read).map(server => [server.id, server.declaredIn])).toEqual([['copilot-cli:chrome-devtools-mcp:mcp:chrome-devtools', '.github/plugin/plugin.json#mcpServers']])
  })

  it('does not read chrome-devtools-mcp as Kimi Code: .kimi-code-plugin/plugin.json is no manifest Kimi Code reads', () => {
    const root = plugin(CHROME_DEVTOOLS)
    expect(servers(scanRoot(root, 'kimi-code'))).toEqual([])
    const kimi = plugin({ '.kimi-code-plugin/plugin.json': CHROME_DEVTOOLS['.kimi-code-plugin/plugin.json'] })
    expect(detectDialect(kimi, false)).toBeUndefined()
  })

  it('reads a plugin with six harness manifests through each dialect once', () => {
    const root = plugin(CHROME_DEVTOOLS)
    const read = (source: SourceId): string[][] => servers(scanPlugin(root, { source }).plugin).map(server => [server.name, server.path ?? '', (server.args ?? []).join(' ')])
    expect(read('claude-code')).toEqual([['chrome-devtools', '.claude-plugin/plugin.json', '--prefix ${CLAUDE_PLUGIN_DATA} chrome-devtools-mcp@1.14.0']])
    // Codex reads the portable root manifest first, and its components stay in their fixed places.
    expect(read('codex')).toEqual([['chrome-devtools', 'mcp.json', '--prefix ${PLUGIN_DATA} chrome-devtools-mcp@1.14.0']])
    expect(read('agent-plugins')).toEqual([['chrome-devtools', 'mcp.json', '--prefix ${PLUGIN_DATA} chrome-devtools-mcp@1.14.0']])
  })
})

describe('Cursor, Copilot CLI and Kimi Code manifests', () => {
  it('tells each dialect by its manifest file alone', () => {
    expect(detectDialect(plugin({ '.cursor-plugin/plugin.json': { name: 'c' } }), false)?.id).toBe('cursor')
    expect(detectDialect(plugin({ '.github/plugin/plugin.json': { name: 'g' } }), false)?.id).toBe('copilot-cli')
    expect(detectDialect(plugin({ 'kimi.plugin.json': { name: 'k' } }), false)?.id).toBe('kimi-code')
    expect(detectDialect(plugin({ '.kimi-plugin/plugin.json': { name: 'k' } }), false)?.id).toBe('kimi-code')
  })

  it('does not take a repository with a .github folder for a Copilot CLI plugin', () => {
    const root = plugin({ '.github/workflows/ci.yml': 'on: push', '.github/plugin/README.md': 'not a manifest' })
    expect(isPluginRoot(root, false)).toBe(false)
    expect(detectDialect(root, false)).toBeUndefined()
  })

  it('reads Copilot CLI servers: "local" is stdio and tools other than "*" are the only ones offered', () => {
    const scanned = scanRoot(plugin({
      '.github/plugin/plugin.json': { name: 'p', mcpServers: {
        some: { type: 'local', command: 'node', tools: ['search', 'fetch'] },
        all: { type: 'local', command: 'node', tools: ['*'] },
        remote: { type: 'http', url: 'https://example.com/mcp', tools: [] },
      } },
    }), 'copilot-cli')
    expect(servers(scanned).map(server => [server.name, server.transport, server.enabledTools])).toEqual([
      ['some', 'stdio', ['search', 'fetch']],
      ['all', 'stdio', undefined],
      ['remote', 'streamable-http', []],
    ])
  })

  it('reads Kimi Code servers: bearerTokenEnvVar, tool lists, timeouts, SSE and enabled: false', () => {
    const scanned = scanRoot(plugin({
      'kimi.plugin.json': { name: 'p', mcpServers: {
        docs: { url: 'https://example.com/mcp', bearerTokenEnvVar: 'DOCS_TOKEN', enabledTools: ['read'], disabledTools: ['write'], startupTimeoutMs: 5000, toolTimeoutMs: 60000 },
        events: { transport: 'sse', url: 'https://example.com/sse' },
        off: { command: './bin/server', enabled: false },
      } },
    }), 'kimi-code')
    const [docs, events, off] = servers(scanned)
    expect(docs).toMatchObject({ transport: 'streamable-http', headers: { Authorization: 'Bearer ${DOCS_TOKEN}' }, enabledTools: ['read'], disabledTools: ['write'], startupTimeoutMs: 5000, toolTimeoutMs: 60000 })
    expect(events).toMatchObject({ transport: 'sse' })
    expect(off).toMatchObject({ command: './bin/server', notStarted: { code: 'disabled-in-plugin' } })
  })

  it('says a Cursor server loads an envFile Harness Forge does not read', () => {
    const scanned = scanRoot(plugin({ '.cursor-plugin/plugin.json': { name: 'p' }, 'mcp.json': { mcpServers: { db: { command: 'node', envFile: '.env' } } } }), 'cursor')
    expect(scanned.warnings.map(warning => warning.code)).toContain('mcp-env-file')
  })

  it('names a Kimi Code manifest in the other-harness note, and the file Kimi Code does not read too', () => {
    const scanned = scanPlugin(plugin({ '.claude-plugin/plugin.json': { name: 'p' }, 'kimi.plugin.json': { name: 'p' }, '.kimi-plugin/plugin.json': { name: 'p' } }), { source: 'claude-code' }).plugin
    expect(scanned.warnings.find(warning => warning.code === 'other-harness-manifests')?.message).toBe('also has manifests for Kimi Code; using the Claude Code one')
  })
})

describe('text a plugin adds to every session', () => {
  it('Cursor: a rule with alwaysApply: true is an instructions part without its frontmatter; the others stay gaps', () => {
    const scanned = scanRoot(plugin({
      '.cursor-plugin/plugin.json': { name: 'rules' },
      'rules/always.mdc': '---\ndescription: d\nalwaysApply: true\n---\nAlways rule.',
      'rules/ts.mdc': '---\nglobs: "**/*.ts"\nalwaysApply: false\n---\nTS rule.',
      'rules/manual.md': 'Manual rule.',
    }), 'cursor')
    expect(scanned.components.map(component => `${component.kind}:${component.name}`).sort()).toEqual(['other:cursor-rule-manual', 'other:cursor-rule-ts', 'other:instructions-always'])
    expect(scanned.components.find(component => component.name === 'instructions-always')).toMatchObject({ originalKind: 'instructions', frontmatter: true, label: 'Cursor rule that always applies', chars: 'Always rule.'.length })
  })

  it('Kimi Code: systemPrompt and systemPromptPath are one part, the inline text first, at most 32 KB each', () => {
    const scanned = scanRoot(plugin({ 'kimi.plugin.json': { name: 'k', systemPrompt: 'Inline.', systemPromptPath: './SYSTEM.md' }, 'SYSTEM.md': 'From file.' }), 'kimi-code')
    expect(scanned.components).toMatchObject([{ originalKind: 'instructions', name: 'instructions-system-prompt', path: 'SYSTEM.md', declaredIn: 'kimi.plugin.json#systemPrompt', text: 'Inline.', maxBytes: 32768, chars: 'Inline.\n\nFrom file.'.length }])
    expect(collectGaps(scanned).filter(gap => gap.kind === 'unsupported-component')).toEqual([])
  })
})
