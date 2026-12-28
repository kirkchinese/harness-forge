/**
 * The Cursor dialect: `.cursor-plugin/plugin.json` plugins (https://cursor.com/docs/reference/plugins), the plugins
 * in `~/.cursor/plugins/local`, and the person's own `~/.cursor`.
 *
 * What each Cursor surface reads from the home folder (https://cursor.com/docs/customize-cursor, "What each surface
 * reads from your home folder"): `~/.cursor/skills/`, `~/.cursor/agents/`, `~/.cursor/commands/`, `~/.cursor/mcp.json`,
 * `~/.cursor/hooks.json` and `~/.cursor/plugins/local/`. `~/.agents/skills/` is not Cursor's own folder, and
 * `~/.cursor/rules/` only a self-hosted worker's; User Rules live in Cursor's settings, not in a file. Cursor documents
 * no folder for the plugins it installs from a marketplace, so those are not found.
 * @module @kirkchinese/harness-forge-core
 */
import { join } from 'node:path'
import { scanPlugin } from '../../manifest.js'
import { usesAgentPluginSchema } from '../../schema.js'
import { isDirectory, isFile, isInside, readJsonObject, realOrLexical } from '../../paths.js'
import type { ForeignPlugin } from '../../types.js'
import type { Dialect } from '../types.js'
import { fileGap, installedIn, scanUserFolder } from '../user-folder.js'

const cursorHome = (home: string): string => join(home, '.cursor')

/** "Before you publish, put either plugin format in `~/.cursor/plugins/local`" (https://cursor.com/docs/plugins#test-plugins-locally). */
const localPlugins = (home: string): string => join(cursorHome(home), 'plugins', 'local')

const isCursorManifest = (directory: string): boolean => isFile(join(directory, '.cursor-plugin', 'plugin.json'))

export const cursorDialect: Dialect = {
  id: 'cursor',
  label: 'Cursor',
  markers: [{ tier: 'manifest', test: isCursorManifest }],
  scan: (root, options) => scanPlugin(root, { source: 'cursor', ...options }).plugin,
  discoveryRoots: home => [localPlugins(home)],
  user: {
    root: cursorHome,
    anchor: localPlugins,
    scan: home => scanCursorUser(home),
    emptyMessage: 'holds no Cursor skills, agents, commands, hooks or MCP servers',
  },
  harnessPlugins: {
    roots: home => [localPlugins(home)],
    // "Include either a root plugin.json for an Agent Plugin or .cursor-plugin/plugin.json"; "Symlinks in
    // ~/.cursor/plugins/local load only when the target resolves to a directory inside that folder".
    list: (home) => {
      const folder = localPlugins(home)
      return installedIn(folder, root => isInside(realOrLexical(folder), realOrLexical(root))
        && (isCursorManifest(root) || usesAgentPluginSchema(readJsonObject(join(root, 'plugin.json')) ?? {})))
    },
  },
}

/**
 * The person's own Cursor assets (`~/.cursor`): skills, subagents and commands in Cursor's plugin formats, the MCP
 * servers of `mcp.json` (https://cursor.com/docs/mcp#configuration-locations), and `hooks.json` as a gap.
 * @returns undefined when `~/.cursor` holds none of them.
 */
export function scanCursorUser(home: string): ForeignPlugin | undefined {
  const root = cursorHome(home)
  const present = (path: string): boolean => isDirectory(join(root, path))
  return scanUserFolder({
    source: 'cursor',
    kind: 'cursor',
    root,
    description: 'Cursor user assets (~/.cursor)',
    manifest: {
      ...(present('skills') ? { skills: 'skills' } : {}),
      ...(present('agents') ? { agents: 'agents' } : {}),
      ...(present('commands') ? { commands: 'commands' } : {}),
      ...(isFile(join(root, 'mcp.json')) ? { mcpServers: 'mcp.json' } : {}),
    },
    manifestPath: join(root, 'mcp.json'),
    gaps: fileGap(root, 'hooks.json', 'cursor-hooks', 'Cursor hook events and payloads have no adapter'),
    tracked: { mcpServers: readJsonObject(join(root, 'mcp.json'))?.['mcpServers'] ?? {} },
  })
}
