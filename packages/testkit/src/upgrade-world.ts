/**
 * The home of someone who used every harness before DSH, for the upgrade matrix (`upgrade-matrix.ts`): Claude Code with a
 * dozen plugins and its own skills, commands, agents, hooks and MCP servers, Codex with two plugins and its own, an
 * OpenCode config, a Gemini CLI extension, and a project folder with its own `.claude` and `.mcp.json`. Plugins are
 * copies of public checkouts (`SOURCES`) or small ones written here; their code runs only in the box.
 * @module @kirkchinese/harness-forge-testkit
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { FIXTURES } from './dsh.ts'

const OFFICIAL = join(homedir(), '.cache/hf-uilab/src/claude-plugins-official/plugins')
const UILAB = join(homedir(), '.cache/hf-uilab/src')
const LIVE = join(homedir(), '.cache/hf-live-src')

/** The stdio MCP server of the fixtures: one tool, `echo`. */
const ECHO_SERVER = join(FIXTURES, 'claude-plugin/mcp/server.mjs')

const json = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}
const text = (path: string, value: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

/** A copy of a public checkout, without its git history. */
function copy(from: string, to: string): boolean {
  if (!existsSync(from)) return false
  cpSync(from, to, { recursive: true, filter: path => !/\/\.git(\/|$)/u.test(path) })
  return true
}

/** What the world holds that the matrix refers to by name. */
export interface World {
  readonly home: string
  /** A project folder with its own Claude Code files; trusted in the first session. */
  readonly project: string
  /** The Claude Code plugins installed, as `name@marketplace`. */
  readonly claudePlugins: readonly string[]
  /** The plugin of this file with `userConfig` options, one sensitive. */
  readonly configured: string
}

export function seedWorld(root: string): World {
  const home = join(root, 'home')
  const project = join(root, 'proj')
  rmSync(home, { recursive: true, force: true })
  rmSync(project, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  mkdirSync(project, { recursive: true })
  const tools = join(home, 'tools')
  text(join(tools, 'echo-server.mjs'), readFileSync(ECHO_SERVER, 'utf8'))

  // --- Claude Code -----------------------------------------------------------------------------------------------
  const plugins: Record<string, unknown> = {}
  const enabled: Record<string, boolean> = {}
  const claudePlugins: string[] = []
  const install = (name: string, from: string, marketplace: string, version: string, on = true): void => {
    const path = join(home, '.claude/plugins/cache', marketplace, name, version)
    if (!copy(from, path)) return
    plugins[`${name}@${marketplace}`] = [{ scope: 'user', installPath: path, version, installedAt: '2026-11-02T09:00:00.000Z', lastUpdated: '2026-12-20T09:00:00.000Z' }]
    enabled[`${name}@${marketplace}`] = on
    claudePlugins.push(`${name}@${marketplace}`)
  }
  for (const name of ['commit-commands', 'feature-dev', 'hookify', 'security-guidance', 'typescript-lsp', 'claude-security', 'code-modernization']) install(name, join(OFFICIAL, name), 'claude-plugins-official', '1.0.0')
  install('frontend-design', join(OFFICIAL, 'frontend-design'), 'claude-plugins-official', '1.0.0', false)
  install('superpowers', join(UILAB, 'superpowers'), 'superpowers-dev', '7.1.0')
  install('claude-hud', join(UILAB, 'claude-hud'), 'claude-hud', '0.23.0')
  install('chrome-devtools-mcp', join(UILAB, 'chrome-devtools-mcp'), 'chrome-devtools-plugins', '1.17.0')

  // One of our own, with `userConfig`: a sensitive key and a region the MCP server reads.
  const acme = join(home, '.claude/plugins/cache/acme/acme-tools/1.2.0')
  json(join(acme, '.claude-plugin/plugin.json'), {
    name: 'acme-tools',
    version: '1.2.0',
    description: 'A plugin with options, one of them sensitive',
    userConfig: {
      api_key: { type: 'string', title: 'API key', description: 'Your Acme API key', sensitive: true, required: true },
      region: { type: 'string', title: 'Region', description: 'Where Acme runs your jobs', default: 'eu' },
    },
    mcpServers: { 'acme-echo': { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'], env: { ACME_REGION: '${user_config.region}' } } },
  })
  text(join(acme, 'server.mjs'), readFileSync(ECHO_SERVER, 'utf8'))
  text(join(acme, 'skills/acme-skill/SKILL.md'), '---\nname: acme-skill\ndescription: Acme secret word. Use when asked for the acme secret word.\n---\n\nThe acme secret word is ACME-BODY-5e21.\n')
  text(join(acme, 'commands/acme-hello.md'), '---\ndescription: Say hello for Acme\nargument-hint: <name>\n---\n\nACME-COMMAND-3b7d: greet $ARGUMENTS for Acme.\n')
  plugins['acme-tools@acme'] = [{ scope: 'user', installPath: acme, version: '1.2.0', installedAt: '2026-11-05T09:00:00.000Z', lastUpdated: '2026-12-21T09:00:00.000Z' }]
  enabled['acme-tools@acme'] = true
  claudePlugins.push('acme-tools@acme')

  json(join(home, '.claude/plugins/installed_plugins.json'), { version: 2, plugins })
  const hud = join(home, '.claude/plugins/cache/claude-hud/claude-hud/0.23.0')
  json(join(home, '.claude/settings.json'), {
    enabledPlugins: enabled,
    env: { UPGRADE_WORLD: 'yes' },
    permissions: { allow: ['Bash(echo:*)'], deny: ['Read(./.env)'] },
    statusLine: { type: 'command', command: `node ${hud}/dist/index.js` },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'bash "$HOME/.claude/hooks/user-pretool.sh"' }] }] },
  })
  text(join(home, '.claude/hooks/user-pretool.sh'), readFileSync(join(FIXTURES, 'claude-home/.claude/hooks/user-pretool.sh'), 'utf8'))
  text(join(home, '.claude/CLAUDE.md'), '# How I work\n\nCLAUDE-MD-MARK-77aa: answer in the language I write in.\n')
  text(join(home, '.claude/skills/home-skill/SKILL.md'), readFileSync(join(FIXTURES, 'claude-home/.claude/skills/home-skill/SKILL.md'), 'utf8'))
  text(join(home, '.claude/commands/standup.md'), '---\ndescription: Summarize yesterday\'s commits\n---\n\nSTANDUP-BODY-19c0: summarize my commits since yesterday: $ARGUMENTS\n')
  text(join(home, '.claude/agents/reviewer.md'), '---\nname: reviewer\ndescription: Reviews a diff for bugs and missing tests\ntools: Read, Grep, Bash\n---\n\nReview the diff and report the problems you find, worst first.\n')
  json(join(home, '.claude.json'), { mcpServers: { 'user-echo': { command: 'node', args: [join(tools, 'echo-server.mjs')] } } })

  // --- Codex -----------------------------------------------------------------------------------------------------
  copy(join(LIVE, 'openai-plugins/plugins/superpowers'), join(home, '.codex/plugins/cache/openai-curated/superpowers/6.3.0'))
  const echo = join(home, '.codex/plugins/cache/local/codex-echo/1.0.0')
  json(join(echo, '.codex-plugin/plugin.json'), { name: 'codex-echo', version: '1.0.0', description: 'A Codex plugin with a skill and an MCP server', skills: './skills/', mcpServers: './.mcp.json' })
  json(join(echo, '.mcp.json'), { mcpServers: { 'codex-echo': { command: 'node', args: ['./server.mjs'], cwd: '.' } } })
  text(join(echo, 'server.mjs'), readFileSync(ECHO_SERVER, 'utf8'))
  text(join(echo, 'skills/codex-echo-skill/SKILL.md'), '---\nname: codex-echo-skill\ndescription: Codex echo secret word. Use when asked for the codex echo word.\n---\n\nThe codex echo word is CODEX-ECHO-8d41.\n')
  text(join(home, '.codex/config.toml'), [
    'model = "gpt-6"',
    '',
    '[plugins."superpowers@openai-curated"]',
    'enabled = true',
    '',
    '[plugins."codex-echo@local"]',
    'enabled = true',
    '',
    '[mcp_servers.codex-user-echo]',
    'command = "node"',
    `args = ["${join(tools, 'echo-server.mjs')}"]`,
    '',
  ].join('\n'))
  text(join(home, '.codex/AGENTS.md'), 'CODEX-AGENTS-MARK-52bb: prefer small, focused changes.\n')
  text(join(home, '.codex/skills/codex-home-skill/SKILL.md'), '---\nname: codex-home-skill\ndescription: Codex home secret word. Use when asked for the codex home word.\n---\n\nThe codex home word is CODEX-HOME-2f90.\n')
  text(join(home, '.codex/prompts/codex-prompt.md'), '---\ndescription: A custom Codex prompt\n---\n\nCODEX-PROMPT-6a13: do $ARGUMENTS.\n')

  // --- OpenCode: the person's own commands and agents (the plugin itself is fetched from npm in the first session) ---
  json(join(home, '.config/opencode/opencode.json'), { $schema: 'https://opencode.ai/config.json', mcp: { 'oc-echo': { type: 'local', command: ['node', join(tools, 'echo-server.mjs')] } } })
  text(join(home, '.config/opencode/commands/changelog.md'), '---\ndescription: Draft a changelog entry\n---\n\nOC-CHANGELOG-4c88: draft a changelog entry for $ARGUMENTS.\n')
  text(join(home, '.config/opencode/agents/docs-writer.md'), '---\ndescription: Writes documentation\nmode: subagent\n---\n\nYou write clear documentation.\n')

  // --- Gemini CLI ------------------------------------------------------------------------------------------------
  copy(join(LIVE, 'clairvoyance'), join(home, '.gemini/extensions/clairvoyance'))
  const gemini = join(home, '.gemini/extensions/gemini-echo')
  json(join(gemini, 'gemini-extension.json'), { name: 'gemini-echo', version: '0.3.0', description: 'A Gemini extension with an MCP server', mcpServers: { 'gemini-echo': { command: 'node', args: ['${extensionPath}${/}server.mjs'] } } })
  text(join(gemini, 'server.mjs'), readFileSync(ECHO_SERVER, 'utf8'))

  // --- A project of its own ----------------------------------------------------------------------------------------
  json(join(project, '.claude/settings.json'), { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'bash "$CLAUDE_PROJECT_DIR/.claude/hooks/project-pretool.sh"' }] }] } })
  text(join(project, '.claude/hooks/project-pretool.sh'), '#!/usr/bin/env bash\ncat >> "${CLAUDE_PROJECT_DIR:-$PWD}/project-hook.log"\n')
  text(join(project, '.claude/skills/proj-skill/SKILL.md'), '---\nname: proj-skill\ndescription: Project secret word. Use when asked for the project word.\n---\n\nThe project word is PROJ-BODY-0d7e.\n')
  json(join(project, '.mcp.json'), { mcpServers: { 'proj-echo': { command: 'node', args: [join(tools, 'echo-server.mjs')] } } })
  text(join(project, 'README.md'), '# proj\n')
  return { home, project, claudePlugins, configured: 'acme-tools' }
}
