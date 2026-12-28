/**
 * The GitHub Copilot CLI dialect: plugins with a legacy manifest (`.github/plugin/plugin.json` is the place only Copilot
 * CLI reads) or an Agent Plugins 1.0 root manifest
 * (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference), the plugins Copilot CLI
 * installed, and the person's own `$COPILOT_HOME` (default `~/.copilot`).
 *
 * The configuration directory (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference):
 * `skills/`, `agents/` (`.agent.md`), `mcp-config.json`, `copilot-instructions.md` and `instructions/*.instructions.md`
 * (added to every session, but those whose `applyTo` names some files only),
 * hooks in `settings.json` and `hooks/`, and `installed-plugins/`. Whether an installed plugin is on is kept in
 * `config.json`, "automatically managed application state" whose format is not documented, so it is not read.
 * @module @kirkchinese/harness-forge-core
 */
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { scanPlugin } from '../../manifest.js'
import { isDirectory, isFile, isPlainObject, readJsonObject, readText, stem } from '../../paths.js'
import type { ForeignPlugin } from '../../types.js'
import type { Dialect } from '../types.js'
import { stripJsonc } from '../opencode/scan.js'
import { readMarkdownAsset } from '../../frontmatter.js'
import { fileGap, hasFile, installedIn, scanUserFolder, type UserGap } from '../user-folder.js'

/** "To override the default `~/.copilot` location, set the `COPILOT_HOME` environment variable". */
export function copilotHome(home = homedir()): string {
  return process.env['COPILOT_HOME'] ?? join(home, '.copilot')
}

/** "Plugins installed from a marketplace are stored under `installed-plugins/{marketplace-name}/{plugin-name}/`. Directly installed plugins are stored under `installed-plugins/_direct/`." */
const installedPlugins = (home: string): string => join(copilotHome(home), 'installed-plugins')

/** The folder holds a manifest Copilot CLI reads, in any of its places. */
const hasCopilotManifest = (root: string): boolean =>
  hasFile(root, ['plugin.json'], ['.plugin', 'plugin.json'], ['.github', 'plugin', 'plugin.json'], ['.claude-plugin', 'plugin.json'])

export const copilotCliDialect: Dialect = {
  id: 'copilot-cli',
  label: 'GitHub Copilot CLI',
  // The file, not the folder: most repositories have a `.github/` for their CI.
  markers: [{ tier: 'manifest', test: directory => isFile(join(directory, '.github', 'plugin', 'plugin.json')) }],
  scan: (root, options) => scanPlugin(root, { source: 'copilot-cli', ...options }).plugin,
  discoveryRoots: home => [installedPlugins(home)],
  user: {
    root: home => copilotHome(home),
    anchor: installedPlugins,
    scan: home => scanCopilotUser(home),
    emptyMessage: 'holds no Copilot CLI skills, agents, MCP servers, instructions or hooks',
  },
  harnessPlugins: {
    roots: home => [installedPlugins(home)],
    // `copilot plugin install plugin@marketplace` names a marketplace install; a direct install keeps its source id.
    list: home => installedIn(installedPlugins(home), hasCopilotManifest, 2, ([marketplace = '', plugin = '']) => marketplace === '_direct' ? `_direct/${plugin}` : `${plugin}@${marketplace}`),
  },
}

/**
 * The person's own Copilot CLI assets: personal skills and agents, the MCP servers of `mcp-config.json`, and as gaps
 * the personal instructions and the hooks.
 * @returns undefined when the folder holds none of them.
 */
export function scanCopilotUser(home: string): ForeignPlugin | undefined {
  const root = copilotHome(home)
  const settings = readJsonc(join(root, 'settings.json'))
  // "Additional personal instruction files … are loaded alongside `copilot-instructions.md` and apply to all your
  // sessions"; a file whose `applyTo` names some files only is a path-specific instruction, which stays a gap.
  const files = listFiles(join(root, 'instructions'), '.instructions.md')
  const always = files.filter(file => appliesToEveryFile(join(root, 'instructions', file)))
  const instructions = files.filter(file => !always.includes(file)).map((file): UserGap => ({
    kind: 'copilot-instructions',
    name: `copilot-instructions-${stem(stem(file))}`,
    path: `instructions/${file}`,
    description: 'Copilot CLI personal instructions are not added to DSH sessions',
  }))
  const label = 'Copilot CLI personal instructions'
  const description = 'Copilot CLI personal instructions added to every session'
  const hooks = settings?.['hooks'] !== undefined || listFiles(join(root, 'hooks'), '').length > 0
  return scanUserFolder({
    source: 'copilot-cli',
    kind: 'copilot-cli',
    root,
    description: 'GitHub Copilot CLI user assets (~/.copilot)',
    manifest: {
      ...(isDirectory(join(root, 'skills')) ? { skills: 'skills' } : {}),
      ...(isDirectory(join(root, 'agents')) ? { agents: 'agents' } : {}),
      ...(isFile(join(root, 'mcp-config.json')) ? { mcpServers: 'mcp-config.json' } : {}),
    },
    manifestPath: join(root, 'mcp-config.json'),
    instructions: [
      { file: 'copilot-instructions.md', label, description },
      ...always.map(file => ({ name: stem(stem(file)), file: `instructions/${file}`, label, description, frontmatter: true as const })),
    ],
    gaps: [
      ...instructions,
      ...(hooks ? [{ kind: 'copilot-hooks', path: settings?.['hooks'] !== undefined ? 'settings.json' : 'hooks', description: 'Copilot CLI hook events and payloads have no adapter' }] : []),
    ],
    tracked: { mcpServers: readJsonObject(join(root, 'mcp-config.json'))?.['mcpServers'] ?? {} },
  })
}

/**
 * Whether a `*.instructions.md` file applies to every file: no `applyTo` in its frontmatter, or one whose patterns
 * include `**` or `**` + `/*` (https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions).
 */
function appliesToEveryFile(path: string): boolean {
  const applyTo = readMarkdownAsset(path)?.data['applyTo']
  if (applyTo === undefined) return true
  const patterns = (typeof applyTo === 'string' ? applyTo.split(',') : Array.isArray(applyTo) ? applyTo.filter((item): item is string => typeof item === 'string') : []).map(item => item.trim())
  return patterns.some(pattern => pattern === '**' || pattern === '**/*')
}

/** A JSON-with-comments file ("The file supports JSON with comments"), or undefined. */
function readJsonc(path: string): Record<string, unknown> | undefined {
  const text = readText(path)
  if (text === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(stripJsonc(text))
    return isPlainObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** The files of a folder with the suffix, sorted; none when it is missing. */
function listFiles(dir: string, suffix: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith(suffix)).map(entry => entry.name).sort()
  } catch {
    return []
  }
}
