/**
 * A person's own OpenCode settings beside their plugin files, part of `opencode:user`:
 *
 * - MCP servers of the global config `~/.config/opencode/opencode.json(c)`, then of the file `OPENCODE_CONFIG` names
 *   ("Custom config is loaded between global and project configs", https://opencode.ai/v1/docs/config.md#custom-path),
 *   under `mcp.servers` ("V2 does not place server names directly under mcp", https://opencode.ai/docs/mcp-servers/) or,
 *   in a V1 config, under `mcp`; a server with `disabled: true` (V2) or `enabled: false` (V1) is kept, not started;
 * - agents and commands of `agents/` and `commands/` (singular names "are also supported for backwards
 *   compatibility") in the global config directory and in `OPENCODE_CONFIG_DIR`, which "will be searched for agents,
 *   commands, modes, and plugins just like the standard `.opencode` directory" and "can override" the global one
 *   (https://opencode.ai/v1/docs/config.md#custom-directory);
 * - skills of `~/.config/opencode/skills/<name>/SKILL.md` (https://opencode.ai/docs/skills/);
 * - the global rules `~/.config/opencode/AGENTS.md`, and the local files the configs' `instructions` list names by a
 *   `~/` or absolute path (the file name may be a glob), added to every session as OpenCode adds them
 *   (https://opencode.ai/docs/instructions/: "Configured instructions load after AGENTS.md files, in the order they
 *   are listed. Entries from every config document are combined."). A relative entry is "Searched in each directory
 *   from the workspace up to the project root", a project's file, and a URL is fetched: both stay a gap.
 *
 * Packages the config's `plugin` list names are plugins of their own (`harnessPlugins` in `index.ts`).
 * @module @kirkchinese/harness-forge-core
 */
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { instructionsPart } from '../instructions-part.js'
import { childId, uniqueName } from '../../naming.js'
import { parseSkillFrontmatter, readMarkdownAsset } from '../../frontmatter.js'
import { childDirectories, isFile, isInside, isPlainObject, leadsToShare, readText, stem, toPosix } from '../../paths.js'
import type { AgentComponent, CommandComponent, ForeignComponent, McpComponent, OtherComponent, SkillComponent } from '../../types.js'
import { notStartedBy } from '../codex/mcp-server.js'
import { readOpenCodeConfig, stripJsonc } from './scan.js'

/** Where the person's settings are read from. */
export interface OpenCodeUserPlaces {
  /** The global config directory. */
  readonly configDir: string
  /** `OPENCODE_CONFIG`: a config file read after the global one. */
  readonly configFile?: string
  /** `OPENCODE_CONFIG_DIR`: a directory read after the global one. */
  readonly customDir?: string
  /** The home directory `~/` entries of `instructions` resolve against (default: the user's). */
  readonly home?: string
}

/** The places of the environment DSH runs in. */
export function openCodeUserPlaces(configDir: string, env: NodeJS.ProcessEnv = process.env): OpenCodeUserPlaces {
  const configFile = env['OPENCODE_CONFIG']
  const customDir = env['OPENCODE_CONFIG_DIR']
  return {
    configDir,
    ...(configFile !== undefined && configFile.length > 0 ? { configFile } : {}),
    ...(customDir !== undefined && customDir.length > 0 ? { customDir } : {}),
  }
}

/** The person's settings as components of `pluginIdValue`, and the MCP map they come from (for the fingerprint). */
export function openCodeUserComponents(pluginIdValue: string, places: OpenCodeUserPlaces): { readonly components: ForeignComponent[]; readonly mcp: Record<string, unknown> } {
  const root = places.configDir
  const config = { ...readOpenCodeConfig(root) }
  const custom = places.configFile === undefined ? undefined : readJsonc(places.configFile)
  // A later config "overrides matching settings"; a server of the same name is replaced as a whole.
  const servers = { ...openCodeServers(config), ...openCodeServers(custom ?? {}) }
  const components: ForeignComponent[] = []
  // A file of the custom directory is named by its full path.
  const at = (file: string): string => toPosix(isInside(root, file) ? relative(root, file) : file)
  const globalFile = isFile(join(root, 'opencode.json')) ? 'opencode.json' : 'opencode.jsonc'

  const usedSkills = new Set<string>()
  for (const folder of ['skills', 'skill']) {
    const skillsRoot = join(root, folder)
    for (const child of childDirectories(skillsRoot)) {
      const bodyPath = join(skillsRoot, child, 'SKILL.md')
      const asset = isFile(bodyPath) ? readMarkdownAsset(bodyPath) : undefined
      if (asset === undefined) continue
      const parsed = parseSkillFrontmatter(asset.data, child)
      const name = uniqueName(parsed.frontmatter.name, usedSkills, `${pluginIdValue}:${bodyPath}`)
      usedSkills.add(name)
      const skill: SkillComponent = { id: childId(pluginIdValue, 'skill', name), kind: 'skill', name, path: at(bodyPath), description: parsed.frontmatter.description, bodyPath, resourceBase: join(skillsRoot, child), frontmatter: parsed.frontmatter }
      components.push(skill)
    }
  }

  // The custom directory is read last: an agent or command of the same name there wins.
  const directories = [root, ...(places.customDir !== undefined ? [places.customDir] : [])]
  const agents = new Map<string, AgentComponent>()
  const commands = new Map<string, CommandComponent>()
  for (const directory of directories) {
    for (const file of ['agents', 'agent'].flatMap(folder => markdownFiles(join(directory, folder)))) {
      const asset = readMarkdownAsset(file)
      if (asset === undefined) continue
      const name = stem(file)
      agents.set(name, { id: childId(pluginIdValue, 'agent', name), kind: 'agent', name, path: at(file), description: typeof asset.data['description'] === 'string' ? asset.data['description'] : '', bodyPath: file, body: asset.body, frontmatter: asset.data })
    }
    for (const file of ['commands', 'command'].flatMap(folder => markdownFiles(join(directory, folder)))) {
      const asset = readMarkdownAsset(file)
      if (asset === undefined) continue
      const name = stem(file)
      commands.set(name, { id: childId(pluginIdValue, 'command', name), kind: 'command', name, path: at(file), description: typeof asset.data['description'] === 'string' ? asset.data['description'] : '', bodyPath: file, body: asset.body, frontmatter: asset.data })
    }
  }
  components.push(...agents.values(), ...commands.values())

  for (const [name, raw] of Object.entries(servers)) {
    if (!isPlainObject(raw)) continue
    components.push(openCodeMcpServer(pluginIdValue, name, raw, places.configFile !== undefined && custom !== undefined && name in openCodeServers(custom) ? places.configFile : globalFile))
  }

  const usedNames = new Set(components.map(component => component.name))
  const label = 'OpenCode rules'
  const description = 'OpenCode rules added to every session'
  const rules = instructionsPart(pluginIdValue, root, { file: join(root, 'AGENTS.md'), label, description }, usedNames)
  if (rules !== undefined) components.push(rules)
  const entries = [...instructionEntries(config), ...instructionEntries(custom ?? {})]
  for (const file of [...new Set(entries.flatMap(entry => localInstructionFiles(entry, places.home)))]) {
    const part = instructionsPart(pluginIdValue, root, { name: stem(basename(file)), file, label, description }, usedNames)
    if (part !== undefined) components.push(isInside(root, file) ? part : { ...part, path: toPosix(file) })
  }
  const elsewhere = entries.filter(entry => !isLocalEntry(entry))
  if (elsewhere.length > 0) {
    const other: OtherComponent = { id: childId(pluginIdValue, 'other', 'opencode-project-instructions'), kind: 'other', originalKind: 'opencode-project-instructions', name: 'opencode-project-instructions', path: globalFile, description: `OpenCode instructions of each project or fetched from a URL are not added to DSH sessions: ${elsewhere.join(', ')}` }
    components.push(other)
  }
  return { components, mcp: servers }
}

/** The `instructions` entries of a config. */
function instructionEntries(config: Record<string, unknown>): string[] {
  const value = config['instructions']
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0) : []
}

/** An entry that names a file of the person's own: a `~/` path ("Resolved from your home directory") or an absolute one. */
function isLocalEntry(entry: string): boolean {
  return entry.startsWith('~/') || isAbsolute(entry)
}

/** The files a `~/` or absolute entry names: "Used as written; the file name may be a glob". */
function localInstructionFiles(entry: string, home: string | undefined): string[] {
  if (!isLocalEntry(entry)) return []
  const path = entry.startsWith('~/') ? join(home ?? homedir(), entry.slice(2)) : entry
  const name = basename(path)
  if (!/[*?[]/u.test(name)) return isFile(path) ? [path] : []
  const pattern = new RegExp(`^${name.replace(/[.+^${}()|\\]/gu, '\\$&').replace(/\*/gu, '[^/]*').replace(/\?/gu, '[^/]')}$`, 'u')
  try {
    return readdirSync(dirname(path), { withFileTypes: true }).filter(item => item.isFile() && pattern.test(item.name)).map(item => join(dirname(path), item.name)).sort()
  } catch {
    return []
  }
}

/** A config's servers: V2's `mcp.servers`, else V1's `mcp` (a V1 server may itself be called "servers": it has a `type`). */
function openCodeServers(config: Record<string, unknown>): Record<string, unknown> {
  const mcp = config['mcp']
  if (!isPlainObject(mcp)) return {}
  const v2 = mcp['servers']
  return isPlainObject(v2) && v2['type'] === undefined && v2['command'] === undefined ? v2 : mcp
}

/**
 * One OpenCode server: a `local` one's `command` is the "Executable followed by its arguments" and `environment` its
 * variables; a `remote` one's `url` and `headers` (https://opencode.ai/docs/mcp-servers/).
 */
function openCodeMcpServer(pluginIdValue: string, name: string, raw: Record<string, unknown>, file: string): McpComponent {
  const argv = Array.isArray(raw['command']) ? raw['command'].filter((arg): arg is string => typeof arg === 'string') : typeof raw['command'] === 'string' ? [raw['command']] : []
  const url = typeof raw['url'] === 'string' ? raw['url'] : undefined
  const transport = raw['type'] === 'remote' || url !== undefined ? 'streamable-http' : argv.length > 0 ? 'stdio' : 'unknown'
  const strings = (value: unknown): Record<string, string> | undefined => isPlainObject(value)
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    : undefined
  const env = strings(raw['environment'])
  const headers = strings(raw['headers'])
  const off = raw['disabled'] === true || raw['enabled'] === false
  const notStarted = off ? notStartedBy('disabled-in-config', basename(file))
    : transport === 'unknown' ? notStartedBy('unknown-transport')
      : transport === 'streamable-http' && (url ?? '').trim().length === 0 ? notStartedBy('no-url') : undefined
  return {
    id: childId(pluginIdValue, 'mcp', name),
    kind: 'mcp',
    name,
    declaredName: name,
    path: toPosix(file),
    description: `user-scope ${transport} MCP server`,
    transport,
    ...(argv[0] !== undefined ? { command: argv[0] } : {}),
    ...(argv.length > 1 ? { args: argv.slice(1) } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(env !== undefined ? { env } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(notStarted !== undefined ? { notStarted } : {}),
  }
}

/** A JSONC file, or undefined. */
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

/** The Markdown files of a folder and its subfolders, sorted; none when it is missing. */
function markdownFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    if (leadsToShare(dir)) return
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(path)
      }
    } catch {
      // A folder that is missing or cannot be listed holds none.
    }
  }
  walk(root)
  return out.sort((a, b) => a.localeCompare(b, 'en'))
}
