/**
 * The Kimi Code dialect: plugins with `kimi.plugin.json` or `.kimi-plugin/plugin.json`
 * (https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html#plugin-manifest), the plugins Kimi Code
 * copied into `$KIMI_CODE_HOME/plugins/managed/`, and the person's own `$KIMI_CODE_HOME` (default `~/.kimi-code`).
 *
 * The data directory (https://www.kimi.com/code/docs/en/kimi-code-cli/configuration/data-locations.html): `AGENTS.md`,
 * `mcp.json`, `skills/`, `agents/` and `plugins/`, with `SYSTEM.md` and the `[[hooks]]` of `config.toml` beside them.
 * "Files installed from local paths or zip URLs are copied to `plugins/managed/<id>/`"; where a plugin installed from
 * Git is kept, and the format of `plugins/installed.json` (which records whether each is on), is not documented, so
 * neither is read.
 * @module @kirkchinese/harness-forge-core
 */
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { scanPlugin } from '../../manifest.js'
import { isDirectory, isFile, isPlainObject, readJsonObject, readText } from '../../paths.js'
import type { ForeignPlugin } from '../../types.js'
import type { Dialect } from '../types.js'
import { fileGap, hasFile, installedIn, scanUserFolder } from '../user-folder.js'

/** "To relocate the data directory, override it with the `KIMI_CODE_HOME` environment variable". */
export function kimiCodeHome(home = homedir()): string {
  return process.env['KIMI_CODE_HOME'] ?? join(home, '.kimi-code')
}

const managedPlugins = (home: string): string => join(kimiCodeHome(home), 'plugins', 'managed')

const isKimiRoot = (directory: string): boolean => hasFile(directory, ['kimi.plugin.json'], ['.kimi-plugin', 'plugin.json'])

export const kimiCodeDialect: Dialect = {
  id: 'kimi-code',
  label: 'Kimi Code',
  markers: [{ tier: 'manifest', test: isKimiRoot }],
  scan: (root, options) => scanPlugin(root, { source: 'kimi-code', ...options }).plugin,
  discoveryRoots: home => [managedPlugins(home)],
  user: {
    root: home => kimiCodeHome(home),
    anchor: managedPlugins,
    scan: home => scanKimiCodeUser(home),
    emptyMessage: 'holds no Kimi Code skills, agents, MCP servers, instructions or hooks',
  },
  harnessPlugins: {
    roots: home => [managedPlugins(home)],
    // On Windows an update in use goes "into a sibling `<id>~…` folder": the plugin is the `<id>` one.
    list: home => installedIn(managedPlugins(home), root => !basename(root).includes('~') && isKimiRoot(root)),
  },
}

/**
 * The person's own Kimi Code assets: Kimi-specific skills and agents, the MCP servers of `mcp.json`
 * (https://www.kimi.com/code/docs/en/kimi-code-cli/customization/mcp.html#configuration), the global `AGENTS.md`
 * (added to every session, as Kimi Code adds it), and as gaps `SYSTEM.md` and the hook rules of `config.toml`.
 * @returns undefined when the folder holds none of them.
 */
export function scanKimiCodeUser(home: string): ForeignPlugin | undefined {
  const root = kimiCodeHome(home)
  const servers = readJsonObject(join(root, 'mcp.json'))?.['mcpServers']
  return scanUserFolder({
    source: 'kimi-code',
    kind: 'kimi-code',
    root,
    description: 'Kimi Code user assets (~/.kimi-code)',
    manifest: {
      ...(isDirectory(join(root, 'skills')) ? { skills: 'skills' } : {}),
      ...(isDirectory(join(root, 'agents')) ? { agents: 'agents' } : {}),
      ...(isPlainObject(servers) ? { mcpServers: servers } : {}),
    },
    mcpFile: 'mcp.json',
    manifestPath: join(root, 'mcp.json'),
    instructions: [{ file: 'AGENTS.md', label: 'Kimi Code global instructions', description: 'Kimi Code global instructions added to every session' }],
    gaps: [
      ...fileGap(root, 'SYSTEM.md', 'kimi-system-prompt', 'SYSTEM.md replaces Kimi Code\'s own system prompt, which DSH does not have'),
      ...(hasHookRules(join(root, 'config.toml')) ? [{ kind: 'kimi-hooks', path: 'config.toml', description: 'Kimi Code hook rules have no adapter' }] : []),
    ],
    tracked: { mcpServers: isPlainObject(servers) ? servers : {} },
  })
}

/** Whether `config.toml` has `[[hooks]]` rules (https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html#configuration). */
function hasHookRules(path: string): boolean {
  if (!isFile(path)) return false
  try {
    const hooks = (parseToml(readText(path) ?? '') as Record<string, unknown>)['hooks']
    return Array.isArray(hooks) && hooks.length > 0
  } catch {
    return false
  }
}
