/**
 * Gemini CLI extensions: https://geminicli.com/docs/extensions/reference/#extension-format. "Gemini CLI loads
 * extensions from `<home>/.gemini/extensions`", where `<home>` is `GEMINI_CLI_HOME` when set
 * (https://geminicli.com/docs/reference/configuration/#environment-variables), and the person's own `~/.gemini`:
 * the MCP servers of `settings.json` (https://geminicli.com/docs/tools/mcp-server/), user skills in `skills/`
 * (https://geminicli.com/docs/cli/skills/), the user commands of `commands/`
 * (https://geminicli.com/docs/cli/custom-commands/), agents of `agents/` (https://geminicli.com/docs/core/subagents/),
 * the global context file (`GEMINI.md`, or the names `context.fileName` gives, https://geminicli.com/docs/cli/gemini-md/),
 * and as gaps policies of `policies/` and `settings.json` hooks. Where Gemini CLI keeps which extensions are switched
 * off is not documented, so it is not read.
 * @module @kirkchinese/harness-forge-core
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { scanPlugin } from '../../manifest.js'
import { isFile, isPlainObject, readText } from '../../paths.js'
import type { ForeignPlugin } from '../../types.js'
import type { Dialect } from '../types.js'
import { stripJsonc } from '../opencode/scan.js'
import { installedIn, scanUserFolder } from '../user-folder.js'

/** `~/.gemini`, under `GEMINI_CLI_HOME` when it is set ("The CLI will create a `.gemini` folder inside this directory"). */
export function geminiHome(home = homedir()): string {
  return join(process.env['GEMINI_CLI_HOME'] ?? home, '.gemini')
}

const extensionsFolder = (home: string): string => join(geminiHome(home), 'extensions')

const isExtension = (directory: string): boolean => isFile(join(directory, 'gemini-extension.json'))

export const geminiCliDialect: Dialect = {
  id: 'gemini-cli',
  label: 'Gemini CLI',
  markers: [{ tier: 'manifest', test: isExtension }],
  scan: (root, options) => scanPlugin(root, { source: 'gemini-cli', ...options }).plugin,
  discoveryRoots: home => [extensionsFolder(home)],
  user: {
    root: home => geminiHome(home),
    anchor: extensionsFolder,
    scan: home => scanGeminiUser(home),
    // Its `skills/` is also the common skills format's default root (see `agent-skills`); read here, with the settings.
    covers: home => [join(geminiHome(home), 'skills')],
    emptyMessage: 'holds no Gemini CLI skills, MCP servers, commands, agents or context',
  },
  harnessPlugins: {
    roots: home => [extensionsFolder(home)],
    // "Each extension must have a `gemini-extension.json` file in its root directory"; `gemini extensions link` adds a link.
    list: home => installedIn(extensionsFolder(home), isExtension),
  },
}

/**
 * The person's own Gemini CLI assets, read through the extension layout: `settings.json` `mcpServers` in the shape an
 * extension declares them, `skills/`, and the gaps its contract names.
 * @returns undefined when `~/.gemini` holds none of them.
 */
export function scanGeminiUser(home: string): ForeignPlugin | undefined {
  const root = geminiHome(home)
  const settings = readSettings(join(root, 'settings.json'))
  const servers = isPlainObject(settings?.['mcpServers']) ? settings['mcpServers'] : undefined
  // "you can configure this in your settings.json file … `context.fileName` property", a name or an array of names.
  const context = isPlainObject(settings?.['context']) ? settings['context']['fileName'] : undefined
  const fileNames = typeof context === 'string' ? [context] : Array.isArray(context) ? context.filter((name): name is string => typeof name === 'string') : undefined
  return scanUserFolder({
    source: 'gemini-cli',
    kind: 'gemini-cli',
    root,
    description: 'Gemini CLI user assets (~/.gemini)',
    manifest: { ...(servers !== undefined ? { mcpServers: servers } : {}), ...(fileNames !== undefined ? { contextFileName: fileNames } : {}) },
    mcpFile: 'settings.json',
    manifestPath: join(root, 'settings.json'),
    contractGaps: true,
    gaps: settings?.['hooks'] !== undefined ? [{ kind: 'gemini-hooks', path: 'settings.json', description: 'Gemini CLI hook events and payloads have no adapter' }] : [],
    tracked: { mcpServers: servers ?? {}, ...(fileNames !== undefined ? { contextFileName: fileNames } : {}) },
  })
}

/** `settings.json` with comments stripped, as Gemini CLI reads its settings files (strip-json-comments); undefined when absent or not an object. */
function readSettings(path: string): Record<string, unknown> | undefined {
  const text = readText(path)
  if (text === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(stripJsonc(text))
    return isPlainObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}
