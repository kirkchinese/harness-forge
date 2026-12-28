import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { childId } from '../../naming.js'
import { isFile, isInside, isPlainObject, readJsonObject, realOrLexical } from '../../paths.js'
import type { ForeignPlugin, UiComponent } from '../../types.js'

/** A settings entry that configures a Claude Code plugin's status line. */
export interface ClaudeStatusLineProvider {
  readonly plugin: ForeignPlugin
  readonly component: UiComponent
}

/** The folders Claude Code itself keeps in `~/.claude/plugins`; any other there is a plugin's own. */
const PLUGIN_STORES: ReadonlySet<string> = new Set(['cache', 'data', 'marketplaces', 'repos'])

/** Read a direct executable or interpreter + script without running any shell code. */
function commandFile(command: string, home: string): string | undefined {
  // Keep quoted paths whole; don't scan later arguments for something that merely looks like a plugin file.
  const words = command.trim().match(/(?:"[^"]*"|'[^']*'|\\[^\r\n]|[^\s"'\\;&|<>])+/gu)
    ?.map(word => word.replace(/"([^"]*)"|'([^']*)'|\\([ \t])/gu, (_match, double: string | undefined, single: string | undefined, escaped: string | undefined) => double ?? single ?? escaped ?? '')) ?? []
  while (/^\w+=/u.test(words[0] ?? '')) words.shift()
  if (words[0] === 'exec') words.shift()
  if (words[0] !== undefined && basename(words[0]) === 'env') {
    words.shift()
    while (/^\w+=/u.test(words[0] ?? '')) words.shift()
  }
  const first = words[0]
  if (first === undefined) return undefined
  const runner = /^(?:node(?:js)?|bun|deno|bash|sh|zsh|python(?:\d(?:\.\d+)?)?|ruby|perl)(?:\.exe)?$/u.test(basename(first))
  const word = words[runner ? (words[1] === '--' || (words[1] === 'run' && /^(?:bun|deno)$/u.test(basename(first))) ? 2 : 1) : 0]
  if (word === undefined) return undefined
  const path = word.replace(/^\$\{CLAUDE_CONFIG_DIR:-(.*?)\}(?=[\\/])/u, '$1').replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/])/u, home)
  return isAbsolute(path) && isFile(path) ? path : undefined
}

/**
 * The plugin a shell script starts from Claude Code's cache: a setup may write a script that finds the newest version
 * there and `exec`s it, as claude-hud's did before 0.14 (`bash -c 'plugin_dir=$(ls -d …/plugins/cache/claude-hud/
 * claude-hud/… | tail -1); exec "node" "${plugin_dir}dist/index.js"'`, later with `*` for the marketplace). Undefined
 * when it starts nothing that way or names more than one plugin.
 */
function scriptPlugin(command: string): { readonly market: string; readonly name: string } | undefined {
  if (!/(?:^|[\s;&|'"])exec\s/u.test(command)) return undefined
  const named = new Map([...command.matchAll(/[\\/]plugins[\\/]cache[\\/]([\w.-]+|\*)[\\/]([\w.-]+)[\\/]/gu)].map(([, market, name]) => [`${name}@${market}`, { market: market!, name: name! }]))
  return named.size === 1 ? [...named.values()][0] : undefined
}

/** Locate the owner among the plugins Forge actually discovered, not arbitrary cache entries. */
export function claudeStatusLineProvider(command: string, plugins: readonly ForeignPlugin[], home: string): ClaudeStatusLineProvider | undefined {
  const file = commandFile(command, home)
  const script = file === undefined ? scriptPlugin(command) : undefined
  if (file === undefined && script === undefined) return undefined
  const store = join(home, '.claude', 'plugins')
  const claudePlugins = plugins.filter(plugin => plugin.source === 'claude-code' && plugin.manifest['scope'] !== 'user' && plugin.manifest['scope'] !== 'project')
  const index = readJsonObject(join(store, 'installed_plugins.json'))?.['plugins']
  const installed = isPlainObject(index) ? Object.entries(index) : []
  const segment = (value: string | undefined): value is string => value !== undefined && value !== '' && value !== '.' && value !== '..' && !/[\\/]/u.test(value)
  /** How closely a plugin owns what the command runs: the length of its folder around the file, 0 for not at all. */
  const depth = (plugin: ForeignPlugin): number => {
    const records = installed.flatMap(([key, entries]) => {
      const paths = (Array.isArray(entries) ? entries : []).flatMap(entry => isPlainObject(entry) && typeof entry['installPath'] === 'string' && isAbsolute(entry['installPath']) ? [entry['installPath']] : [])
      const [name, market] = key.split('@')
      return paths.some(path => realOrLexical(path) === realOrLexical(plugin.root)) ? [{ key, name, market, paths }] : []
    })
    if (file === undefined) {
      const named = records.length === 0 ? script?.name === plugin.name : records.some(({ name, market }) => script?.name === name && (script?.market === '*' || script?.market === market))
      return named ? 1 : 0
    }
    const roots = [
      plugin.root,
      // A setup may keep its launcher outside the versioned cache: claude-hud's copies it to `~/.claude/plugins/claude-hud`.
      ...(segment(plugin.name) && !PLUGIN_STORES.has(plugin.name) ? [join(store, plugin.name)] : []),
      ...records.flatMap(({ key, name, market, paths }) => [
        ...paths,
        ...(segment(name) && segment(market) ? [join(store, 'cache', market, name)] : []),
        // `${CLAUDE_PLUGIN_DATA}` (https://code.claude.com/docs/en/plugins-reference.md, "Persistent data directory").
        join(store, 'data', key.replace(/[^\w-]/gu, '-')),
      ]),
    ]
    const realFile = realOrLexical(file)
    return Math.max(0, ...roots.filter(root => isInside(root, file) || isInside(realOrLexical(root), realFile)).map(root => root.length))
  }
  // Prefer the deepest root when discovered directories overlap.
  const matches = claudePlugins.map(plugin => ({ plugin, depth: depth(plugin) })).filter(match => match.depth > 0).sort((a, b) => b.depth - a.depth)
  const plugin = matches[0]?.plugin
  if (plugin === undefined) return undefined
  const declared = plugin.components.find((part): part is UiComponent => part.kind === 'ui' && part.surface === 'statusline')
  const component: UiComponent = declared ?? {
    id: childId(plugin.id, 'ui', 'statusline'),
    kind: 'ui',
    surface: 'statusline',
    name: 'statusline',
    ...(file !== undefined ? { specPath: file } : {}),
    ...(file !== undefined && isInside(plugin.root, file) ? { path: relative(plugin.root, file).split(sep).join('/') } : {}),
    description: 'status line configured in Claude Code settings',
  }
  return { plugin, component }
}

export function claudeSettingsStatusLine(plugin: ForeignPlugin): { readonly component: UiComponent; readonly command: string } | undefined {
  if (plugin.source !== 'claude-code' || plugin.manifest['scope'] !== 'user') return undefined
  const component = plugin.components.find((part): part is UiComponent => part.kind === 'ui' && part.name === 'statusline-settings' && part.surface === 'statusline')
  const spec = component?.metadata?.['statusLine']
  return component !== undefined && isPlainObject(spec) && typeof spec['command'] === 'string' ? { component, command: spec['command'] } : undefined
}
