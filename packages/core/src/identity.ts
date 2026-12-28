/**
 * When two scanned plugins, two skills or two MCP servers are the same thing. A person who uses Claude Code and Codex
 * often installs one plugin in both (many repositories ship a manifest per harness: `.claude-plugin/plugin.json` and
 * `.codex-plugin/plugin.json` beside one `skills/` folder), keeps the same skills in `~/.claude/skills`,
 * `~/.codex/skills` and `~/.agents/skills` (which DSH loads itself), and configures the same MCP server in
 * `~/.claude.json` and `~/.codex/config.toml`. Migrating each copy mounts it twice: hooks run twice, skills and
 * commands get suffixed names, servers start twice.
 *
 * A wrong merge loses something the person uses; a missed one only repeats it. So only strong evidence makes two
 * plugins the same, and a near-match that is not strong enough is reported as "alike", never merged:
 *
 * | Rule | Evidence | Example (tested on the repositories themselves) |
 * | --- | --- | --- |
 * | `repository` | the same plugin name and the same repository (normalized URL), neither contradicted | `superpowers` 7.1.0 read as Claude Code and as Codex: `https://github.com/obra/superpowers`; their hooks differ (a file, an inline object), the plugin is one |
 * | `marketplace` | the same marketplace entry (`<name>@<marketplace>` of both harness records), the repositories not contradicting it | `chrome-devtools-mcp@chrome-devtools-plugins` in Claude Code and in Codex |
 * | `content` | every part equal by content ({@link PluginIdentity.content}), at least one part | `chrome-devtools-mcp` 1.17.0 for Claude Code (no repository in its manifest) and Codex: eight skills and the server, whose `${CLAUDE_PLUGIN_DATA}` and `${PLUGIN_DATA}` are one folder |
 * | `parts` | the same name, at least two parts each, and at least 80% of all their parts equal by content | `chrome-devtools-mcp` as a Gemini CLI extension and as a Claude Code plugin: the eight skills are equal, the server is launched without `--prefix` (8 of 9) |
 * | alike, not merged | the same name and at least half of all their parts sharing kind and name (not content) | `drawio` 1.3.4 (Claude Code: a skill and a remote server) and the `drawio` 1.0.0 Gemini CLI extension (a local server): 1 of 2 |
 *
 * Two different repositories never make one plugin, except by equal content. A part is equal by content when its kind,
 * its name and its digest ({@link partDigest}) are; the names of the paths that hold it do not count, and neither does
 * a harness's own spelling of the plugin's folders (`${CLAUDE_PLUGIN_ROOT}`, `${PLUGIN_ROOT}`, `${extensionPath}`, the
 * folder itself) or its data folder (`${CLAUDE_PLUGIN_DATA}`, `${PLUGIN_DATA}`): Harness Forge gives each the same.
 *
 * Of the copies of one plugin, the one that runs best in DSH is migrated ({@link runsBetter}): the most parts that work
 * (a part with a gap that only limits it counts half), then the newer version, then the harness listed first.
 * @module @kirkchinese/harness-forge-core
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { assess } from './assess.js'
import { leadsToShare } from './paths.js'
import type { ForeignComponent, ForeignPlugin, Gap, McpComponent } from './types.js'
import { isInstructions } from './types.js'

/** One part as identity compares it: `<kind>:<name>`, and the digest of what it does. */
export interface PartPrint {
  readonly key: string
  readonly digest: string
  /**
   * An MCP server's name as the plugin declares it (`component.name`): what the name DSH registers it under follows
   * from, with the plugin's harness and name (a Claude Code plugin's is `plugin_<plugin>_<server>`).
   */
  readonly server?: string
}

/** What tells one plugin from another, computed once per scan (see {@link identityOf}). */
export interface PluginIdentity {
  /** The plugin's own name, lower case. */
  readonly name: string
  /** Its manifest's `repository`, normalized ({@link normalizeRepository}). */
  readonly repository?: string
  /** Its harness record's `<name>@<marketplace>`, lower case, when a harness installed it from a marketplace. */
  readonly entry?: string
  readonly version?: string
  /** Its parts, by key. */
  readonly parts: readonly PartPrint[]
  /** The digest of every part together; empty for a plugin without parts. */
  readonly content: string
  /** How many of its parts work in DSH, as the scan predicts: a part only limited by a gap counts half. */
  readonly works: number
}

/** Why two plugins are one ({@link sameness}). */
export type SamenessBasis = 'repository' | 'marketplace' | 'content' | 'parts'

export type Sameness =
  | { readonly same: true; readonly basis: SamenessBasis }
  /** `alike`: the same name and many parts in common, not enough to be sure. */
  | { readonly same: false; readonly alike?: true }

/** Share of all parts equal by content for a same-named near-match. */
const SAME_PARTS_SHARE = 0.8
/** Share of all parts in common by kind and name for two same-named plugins to look alike. */
const ALIKE_PARTS_SHARE = 0.5
/** A skill folder's files beyond these are not read: its digest says how many there were and how large. */
const MAX_SKILL_FILES = 256
const MAX_HASHED_BYTES = 1024 * 1024
/**
 * What is read of one skill's folder in all: past it, the rest of its files count by size, as larger ones do, so a skill
 * with large bundled assets (fonts, PDFs, models) never holds the event loop for long on a refresh. Not by modification
 * time: two harnesses' copies of one skill have different ones.
 */
const MAX_SKILL_BYTES = 8 * 1024 * 1024
/** Digests of files read already, by path, size and modification time: a second overview reads none of them again. */
const fileDigests = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly digest: string }>()
const MAX_CACHED_DIGESTS = 8192
const SKIPPED_FOLDERS = new Set(['node_modules', '.git'])

/**
 * Gaps that keep a part from working at all; the others (events DSH never raises, inert handler types, a runtime that
 * is experimental here, a difference in meaning) leave it working in part.
 */
const BLOCKING_GAPS: ReadonlySet<Gap['kind']> = new Set(['ui-surface', 'unsupported-component', 'unsupported-transport', 'external-requirement', 'runtime-failure'])
const LIMITING_GAPS: ReadonlySet<Gap['kind']> = new Set(['missing-host-api', 'unsupported-event', 'unsupported-handler', 'semantic-difference', 'other'])

/** Compute a plugin's identity. `entry` is its harness record's key (`HarnessPluginEntry.key`), where there is one. */
export function identityOf(plugin: ForeignPlugin, entry?: string): PluginIdentity {
  const parts = plugin.components
    .map(component => ({ key: partKey(component), digest: partDigest(plugin, component), ...(component.kind === 'mcp' ? { server: component.name } : {}) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.digest < b.digest ? -1 : 1))
  const repository = plugin.repository === undefined ? undefined : normalizeRepository(plugin.repository)
  return {
    name: (plugin.displayName ?? plugin.name).toLowerCase(),
    ...(repository !== undefined && repository.length > 0 ? { repository } : {}),
    ...(entry !== undefined && entry.includes('@') ? { entry: entry.toLowerCase() } : {}),
    ...(plugin.version !== undefined ? { version: plugin.version } : {}),
    parts,
    content: parts.length === 0 ? '' : sha256(parts.map(part => `${part.key}=${part.digest}`).join('\n')),
    works: workingParts(plugin),
  }
}

/** Whether two plugins are the same thing, by the rules in the module table. */
export function sameness(a: PluginIdentity, b: PluginIdentity): Sameness {
  if (a.content.length > 0 && a.content === b.content) return { same: true, basis: 'content' }
  // Two repositories are two plugins, whatever else they share.
  const contradicted = a.repository !== undefined && b.repository !== undefined && a.repository !== b.repository
  if (contradicted) return { same: false }
  if (a.name !== b.name) return { same: false }
  if (a.repository !== undefined && a.repository === b.repository) return { same: true, basis: 'repository' }
  if (a.entry !== undefined && a.entry === b.entry) return { same: true, basis: 'marketplace' }
  const keys = new Set([...a.parts, ...b.parts].map(part => part.key))
  if (keys.size === 0) return { same: false }
  const prints = new Set(a.parts.map(part => `${part.key}=${part.digest}`))
  const equal = b.parts.filter(part => prints.has(`${part.key}=${part.digest}`)).length
  if (a.parts.length >= 2 && b.parts.length >= 2 && equal / keys.size >= SAME_PARTS_SHARE) return { same: true, basis: 'parts' }
  const named = new Set(a.parts.map(part => part.key))
  const shared = new Set(b.parts.filter(part => named.has(part.key)).map(part => part.key)).size
  return shared / keys.size >= ALIKE_PARTS_SHARE ? { same: false, alike: true } : { same: false }
}

/**
 * Whether `a` runs better in DSH than `b`: more working parts, then the newer version. Negative when `a` is better,
 * positive when `b` is, zero when neither is.
 */
export function runsBetter(a: Pick<PluginIdentity, 'works' | 'version'>, b: Pick<PluginIdentity, 'works' | 'version'>): number {
  if (a.works !== b.works) return b.works - a.works
  return compareVersions(b.version, a.version)
}

/** One set of plugins that are the same thing, and the plugins that only look like them. */
export interface SameGroup<T> {
  /** Every copy, the one that runs best first ({@link runsBetter}, then the order given). */
  readonly members: readonly T[]
  /** The strongest rule that joined them; absent for a group of one. */
  readonly basis?: SamenessBasis
  /** Plugins of other groups that look alike: kept apart, and said. */
  readonly alike: readonly T[]
}

/**
 * Group items that are the same plugin. Items of one source are never joined: a harness that lists two plugins runs
 * both. Only items that share a name, a repository or a content digest are compared, so the cost grows with the
 * copies, not with the square of the plugins. The order given decides ties and the order of the groups.
 */
export function groupSame<T>(items: readonly T[], identity: (item: T) => PluginIdentity, source: (item: T) => string): Array<SameGroup<T>> {
  const parent = items.map((_item, index) => index)
  const find = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]!]!
    return index
  }
  const basisOf = new Map<number, SamenessBasis>()
  const alike: Array<[number, number]> = []
  const buckets = new Map<string, number[]>()
  items.forEach((item, index) => {
    const id = identity(item)
    for (const key of [`n:${id.name}`, ...(id.content.length > 0 ? [`c:${id.content}`] : [])]) buckets.set(key, [...buckets.get(key) ?? [], index])
  })
  const compared = new Set<string>()
  for (const bucket of buckets.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i]!
        const b = bucket[j]!
        const pair = `${String(a)}:${String(b)}`
        if (compared.has(pair) || source(items[a]!) === source(items[b]!)) continue
        compared.add(pair)
        const verdict = sameness(identity(items[a]!), identity(items[b]!))
        if (verdict.same) {
          const [ra, rb] = [find(a), find(b)]
          if (ra !== rb) {
            const root = Math.min(ra, rb)
            parent[Math.max(ra, rb)] = root
            const known = basisOf.get(ra) ?? basisOf.get(rb)
            basisOf.set(root, known !== undefined && BASIS_ORDER.indexOf(known) < BASIS_ORDER.indexOf(verdict.basis) ? known : verdict.basis)
          }
        } else if (verdict.alike === true) alike.push([a, b])
      }
    }
  }
  const groups = new Map<number, number[]>()
  items.forEach((_item, index) => groups.set(find(index), [...groups.get(find(index)) ?? [], index]))
  return [...groups.entries()].map(([root, members]) => {
    const sorted = [...members].sort((a, b) => runsBetter(identity(items[a]!), identity(items[b]!)) || a - b)
    const others = new Set(alike.flatMap(([a, b]) => (find(a) === root && find(b) !== root ? [b] : find(b) === root && find(a) !== root ? [a] : [])))
    const basis = members.length > 1 ? basisOf.get(root) : undefined
    return { members: sorted.map(index => items[index]!), ...(basis !== undefined ? { basis } : {}), alike: [...others].sort((a, b) => a - b).map(index => items[index]!) }
  })
}

/** The strongest rule first: what a group says when several joined it. */
const BASIS_ORDER: readonly SamenessBasis[] = ['content', 'repository', 'marketplace', 'parts']

/** `<kind>:<name>` of a part; a command by the name its harness invokes it by. */
export function partKey(component: ForeignComponent): string {
  const name = component.kind === 'command' ? component.invocationName ?? component.name : component.kind === 'mcp' ? component.declaredName ?? component.name : component.name
  return `${component.kind}:${name.toLowerCase()}`
}

/**
 * The digest of what a part does, the same for a copy in another folder or read through another harness: a skill's
 * `SKILL.md` and the files of its folder, a command's or agent's text, an MCP server's launch ({@link mcpLaunch}), a
 * hooks part's configuration and modules, a code or UI part's file. Line endings and a harness's names for the
 * plugin's folders are normalized.
 */
export function partDigest(plugin: Pick<ForeignPlugin, 'root'>, component: ForeignComponent): string {
  const text = (value: string): string => normalizeText(value, plugin.root)
  switch (component.kind) {
    case 'skill': return skillDigest(component.bodyPath, component.resourceBase, plugin.root)
    case 'command':
    case 'agent': return sha256(`${component.kind}\0${text(component.body)}\0${stableJson(component.frontmatter)}`)
    case 'mcp': return sha256(mcpLaunch(plugin, component))
    case 'hooks': return sha256([component.configPath.length > 0 ? fileText(component.configPath, plugin.root) : text(stableJson(component.inline ?? {})), ...component.modules.map(path => fileText(path, plugin.root))].join('\0'))
    case 'code': return sha256(`${component.runtime}\0${component.entryPath === undefined ? '' : fileText(component.entryPath, plugin.root)}`)
    case 'ui': return sha256(`${component.surface}\0${component.specPath === undefined ? '' : fileText(component.specPath, plugin.root)}`)
    case 'settings': return sha256(component.files.map(path => fileText(path, plugin.root)).join('\0'))
    case 'other': return isInstructions(component)
      ? sha256(`instructions\0${text(component.text ?? '')}\0${component.file === undefined ? '' : fileText(component.file, plugin.root)}`)
      : sha256(`${component.originalKind}\0${component.path ?? ''}`)
  }
}

/**
 * What starts an MCP server and what the model gets from it, as one string: its transport, command, arguments, working
 * folder and environment, or its URL and headers, and the limits on its tools (the tools allowed and refused, which ask
 * first, the timeouts, whether it starts at all). Two servers with the same launch and the same name are one server;
 * started twice, they only cost twice. Header and environment values count (a different token is a different account),
 * hashed with the rest; tool lists count as sets.
 */
export function mcpLaunch(plugin: Pick<ForeignPlugin, 'root'>, component: McpComponent): string {
  const text = (value: string): string => normalizeText(value, plugin.root)
  const sorted = (values: readonly string[]): string[] => [...new Set(values)].sort()
  return stableJson({
    ...(component.enabledTools !== undefined ? { enabledTools: sorted(component.enabledTools) } : {}),
    ...(component.disabledTools !== undefined ? { disabledTools: sorted(component.disabledTools) } : {}),
    ...(component.toolApproval !== undefined ? { toolApproval: component.toolApproval } : {}),
    ...(component.startupTimeoutMs !== undefined ? { startupTimeoutMs: component.startupTimeoutMs } : {}),
    ...(component.toolTimeoutMs !== undefined ? { toolTimeoutMs: component.toolTimeoutMs } : {}),
    ...(component.notStarted !== undefined ? { notStarted: component.notStarted.code } : {}),
    transport: component.transport,
    ...(component.command !== undefined ? { command: text(component.command) } : {}),
    ...(component.args !== undefined ? { args: component.args.map(text) } : {}),
    ...(component.cwd !== undefined ? { cwd: text(component.cwd) } : {}),
    ...(component.env !== undefined ? { env: Object.fromEntries(Object.entries(component.env).map(([key, value]) => [key, text(value)])) } : {}),
    ...(component.url !== undefined ? { url: text(component.url) } : {}),
    ...(component.headers !== undefined ? { headers: Object.fromEntries(Object.entries(component.headers).map(([key, value]) => [key.toLowerCase(), text(value)])) } : {}),
  })
}

/**
 * The digest of a skill: its `SKILL.md`, and, for a skill with a folder of its own, every other file in it by path and
 * content (a file over 1 MiB, past the 256th, or no longer within the 8 MiB read in all, by size).
 * A flat `<name>.md` skill shares its folder: only it counts. What was read once is not read again while its size and
 * modification time stay ({@link cachedDigest}).
 */
export function skillDigest(bodyPath: string, resourceBase: string, root = dirname(bodyPath)): string {
  const hash = createHash('sha256').update(leadsToShare(bodyPath) ? 'unreadable' : cachedDigest(`${bodyPath}\0${root}`, bodyPath, () => fileText(bodyPath, root)))
  if (basename(bodyPath).toLowerCase() !== 'skill.md' || dirname(bodyPath) !== resourceBase) return hash.digest('hex')
  const files: string[] = []
  const walk = (dir: string): void => {
    if (files.length > MAX_SKILL_FILES || leadsToShare(dir)) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) walk(join(dir, entry.name))
      else if (entry.isFile() && join(dir, entry.name) !== bodyPath) files.push(join(dir, entry.name))
    }
  }
  walk(resourceBase)
  let left = MAX_SKILL_BYTES
  for (const [index, path] of files.entries()) {
    hash.update(`\0${relative(resourceBase, path).replace(/\\/gu, '/')}\0`)
    try {
      const { size } = statSync(path)
      if (index < MAX_SKILL_FILES && size <= MAX_HASHED_BYTES && size <= left) {
        left -= size
        hash.update(cachedDigest(path, path, () => withoutCarriageReturns(readFileSync(path))))
      } else hash.update(`size:${String(size)}`)
    } catch {
      hash.update('missing')
    }
  }
  return hash.digest('hex')
}

/**
 * The digest of what `read` gives for the file at `path`, kept under `key` with the file's size and modification time
 * and read again only when either changes. A file that cannot be stat'ed is read as it is.
 */
function cachedDigest(key: string, path: string, read: () => Buffer | string): string {
  let stat
  try {
    stat = statSync(path)
  } catch {
    return sha256(String(read()))
  }
  const cached = fileDigests.get(key)
  if (cached !== undefined && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.digest
  const digest = createHash('sha256').update(read()).digest('hex')
  if (fileDigests.size >= MAX_CACHED_DIGESTS) fileDigests.delete(fileDigests.keys().next().value!)
  fileDigests.set(key, { size: stat.size, mtimeMs: stat.mtimeMs, digest })
  return digest
}

/** A repository URL as identity compares it: host and path, lower case, without scheme, user, `.git` or a trailing slash. */
export function normalizeRepository(value: string): string {
  return value.trim().toLowerCase()
    .replace(/^git\+/u, '')
    .replace(/^[a-z]+:\/\//u, '')
    .replace(/^[^@/]+@([^:/]+):/u, '$1/')
    .replace(/^[^@/]+@/u, '')
    .replace(/^www\./u, '')
    .replace(/#.*$/u, '')
    .replace(/\/+$/u, '')
    .replace(/\.git$/u, '')
}

/** Compare two versions by their numbers (`1.10.0` after `1.9.2`); a missing version is the oldest. */
export function compareVersions(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0
  if (a === undefined) return -1
  if (b === undefined) return 1
  const numbers = (value: string): number[] => value.split(/[^0-9]+/u).filter(part => part.length > 0).map(Number)
  const [x, y] = [numbers(a), numbers(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return Math.sign(d)
  }
  return 0
}

/** A text file's bytes with CRLF line endings as LF; a binary file (a NUL in its first 8 KiB) as it is. */
function withoutCarriageReturns(bytes: Buffer): Buffer | string {
  if (bytes.subarray(0, 8192).includes(0)) return bytes
  return bytes.toString('latin1').replace(/\r\n/gu, '\n')
}

function workingParts(plugin: ForeignPlugin): number {
  const gaps = assess(plugin).gaps
  let works = 0
  for (const component of plugin.components) {
    if (component.kind === 'other' || (component.kind === 'mcp' && component.notStarted !== undefined)) continue
    const own = gaps.filter(gap => gap.componentId === component.id)
    if (own.some(gap => BLOCKING_GAPS.has(gap.kind))) continue
    works += own.some(gap => LIMITING_GAPS.has(gap.kind)) ? 0.5 : 1
  }
  return works
}

/**
 * Text with a harness's own names for the plugin's folders made one: the root (`${CLAUDE_PLUGIN_ROOT}`,
 * `${CURSOR_PLUGIN_ROOT}`, `${PLUGIN_ROOT}`, Gemini CLI's `${extensionPath}`, the folder's path) and the data folder
 * (`${CLAUDE_PLUGIN_DATA}`, `${COPILOT_PLUGIN_DATA}`, `${PLUGIN_DATA}`), and line endings.
 */
function normalizeText(value: string, root: string): string {
  let out = value.replace(/\r\n/gu, '\n')
    .replace(/\$\{(?:CLAUDE_PLUGIN_ROOT|CURSOR_PLUGIN_ROOT|PLUGIN_ROOT|extensionPath)\}|\$(?:CLAUDE_PLUGIN_ROOT|CURSOR_PLUGIN_ROOT|PLUGIN_ROOT)\b/gu, '<root>')
    .replace(/\$\{(?:CLAUDE_PLUGIN_DATA|COPILOT_PLUGIN_DATA|PLUGIN_DATA)\}|\$(?:CLAUDE_PLUGIN_DATA|COPILOT_PLUGIN_DATA|PLUGIN_DATA)\b/gu, '<data>')
  if (root.length > 1) out = out.split(root).join('<root>')
  return out
}

function fileText(path: string, root: string): string {
  if (leadsToShare(path)) return 'unreadable'
  try {
    return normalizeText(readFileSync(path, 'utf8'), root)
  } catch {
    return 'missing'
  }
}

/** JSON with object keys sorted, so two equal values always print alike. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (item !== null && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : item))
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
