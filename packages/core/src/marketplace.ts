/**
 * Read-only marketplace indexes. Harness Forge intentionally supports the
 * common local/relative and git/npm declarations first; unsupported source
 * kinds are reported instead of guessed.
 * @module @kirkchinese/harness-forge-core
 */
import { writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { HarnessError } from './contracts.js'
import { CLAUDE_MARKETPLACE_ENTRY, layoutContract } from './dialects/layout-contract.js'
import { isFile, isInside, isPlainObject, readJsonObject } from './paths.js'
import type { SourceId } from './types.js'

/** A marketplace index source kind. */
export type MarketplaceSourceKind = 'path' | 'git' | 'npm' | 'archive' | 'command' | 'unknown'

/** Where one marketplace entry's plugin lives. */
export interface MarketplaceSource {
  readonly kind: MarketplaceSourceKind
  /** Absolute local path for `path` sources. */
  readonly path?: string
  /** Repository URL for `git` sources. */
  readonly url?: string
  /** Subdirectory inside a git repository. */
  readonly subpath?: string
  readonly ref?: string
  readonly sha?: string
  /** npm package name. */
  readonly package?: string
  readonly version?: string
  /** npm registry URL. */
  readonly registry?: string
  /** Zip URL of an `archive` source is `url`; this is its pinned digest. */
  readonly sha256?: string
  /** Original declaration for diagnostics. */
  readonly raw: unknown
}

/** One entry in a marketplace index. */
export interface MarketplaceEntry {
  readonly name: string
  readonly description?: string
  readonly version?: string
  readonly license?: string
  readonly category?: string
  readonly tags: readonly string[]
  readonly source: MarketplaceSource
  /** The entry as written: with no `plugin.json` of its own, the plugin's manifest (Claude Code's rule). */
  readonly fields: Readonly<Record<string, unknown>>
  /** The harness of the marketplace file that lists it: its plugin is read as that harness reads it. */
  readonly harness: SourceId
  /** Why the harness itself does not offer it here (a Kimi Code entry for another system or client). */
  readonly unavailable?: string
}

/** A parsed marketplace index: one file, or every marketplace file of one folder together. */
export interface MarketplaceIndex {
  readonly name: string
  readonly description?: string
  readonly owner?: string
  readonly root: string
  /** The file read first; {@link files} lists every one. */
  readonly manifestPath: string
  /** The harness most of its entries are read as (the first file's on a tie): the marketplace's label. */
  readonly harness: SourceId
  /** Each marketplace file read, with its harness, in the order of {@link MARKETPLACE_FILES}. */
  readonly files: ReadonlyArray<{ readonly harness: SourceId; readonly manifestPath: string }>
  readonly entries: readonly MarketplaceEntry[]
  readonly warnings: readonly string[]
}

/** Marketplace parsing failure with a stable code. */
export class MarketplaceError extends HarnessError {
  constructor(
    code: 'manifest-not-found' | 'manifest-invalid' | 'plugins-missing' | 'entry-not-found' | 'unsupported-source',
    message: string,
  ) {
    super(code, message)
    this.name = 'MarketplaceError'
  }
}

/** One harness's marketplace file in a repository, with where the harness documents it. */
export interface MarketplaceFile {
  readonly harness: SourceId
  /** Relative to the marketplace root, `/`-separated. */
  readonly path: string
  readonly docs: string
}

/**
 * The marketplace files a repository may have, one per harness. A folder with several is one marketplace: the
 * union of their entries by name, the first file in this order listing a name winning it ({@link readMarketplace}).
 */
export const MARKETPLACE_FILES: readonly MarketplaceFile[] = [
  { harness: 'claude-code', path: '.claude-plugin/marketplace.json', docs: 'https://code.claude.com/docs/en/plugins/plugin-marketplaces' },
  { harness: 'codex', path: '.agents/plugins/marketplace.json', docs: 'https://developers.openai.com/codex/plugins/build' },
  // "Place it at `.cursor-plugin/marketplace.json` in the repository root" (Multi-plugin repositories); cursor/plugins:
  // "The root `.cursor-plugin/marketplace.json` lists all plugins".
  { harness: 'cursor', path: '.cursor-plugin/marketplace.json', docs: 'https://cursor.com/docs/reference/plugins' },
  // "creating a `marketplace.json` file and saving it to the `.github/plugin/` directory of the repository".
  { harness: 'copilot-cli', path: '.github/plugin/marketplace.json', docs: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#marketplacejson' },
]

/** Kimi Code's catalogue: a JSON file or URL of its own, with no place in a repository ("Custom marketplace JSON"). */
export const KIMI_MARKETPLACE_DOCS = 'https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html#custom-marketplace-json'

/** The harness whose marketplace file this is, by its place in the table, or undefined. */
export function marketplaceFileHarness(manifestPath: string): SourceId | undefined {
  const normalized = manifestPath.replace(/\\/gu, '/')
  return MARKETPLACE_FILES.find(file => normalized.endsWith(`/${file.path}`) || normalized === file.path)?.harness
}

/** The marketplace files a folder has, in table order. */
export function marketplaceFilesIn(dir: string): Array<{ readonly file: MarketplaceFile; readonly path: string }> {
  return MARKETPLACE_FILES.map(file => ({ file, path: join(dir, ...file.path.split('/')) })).filter(candidate => isFile(candidate.path))
}

/**
 * Read a marketplace index from a directory or a direct manifest path. A directory's marketplace files
 * ({@link MARKETPLACE_FILES}) are read together; one with none is read from a bare `marketplace.json`.
 * @param path - directory or JSON manifest.
 * @param files - the directory's marketplace files to read; by default every one it has.
 * @returns parsed index.
 * @throws {MarketplaceError} when no manifest or invalid JSON is found.
 */
export function readMarketplace(path: string, files?: ReturnType<typeof marketplaceFilesIn>): MarketplaceIndex {
  const absolute = resolve(path)
  if (isFile(absolute)) return readOne(absolute)
  const found = files ?? marketplaceFilesIn(absolute)
  if (found.length === 0) {
    const bare = join(absolute, 'marketplace.json')
    if (isFile(bare)) return readOne(bare)
    throw new MarketplaceError('manifest-not-found', `no marketplace.json found under ${absolute}`)
  }
  const [first, ...rest] = found
  const indexes = [readOne(first!.path, first!.file.harness)]
  const warnings: string[] = []
  // A later file that does not parse leaves the others: before it was read at all, the first file was the marketplace.
  for (const other of rest) {
    try {
      indexes.push(readOne(other.path, other.file.harness))
    } catch (error: unknown) {
      warnings.push(`${other.file.path} is not read: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return indexes.length === 1 && warnings.length === 0 ? indexes[0]! : mergeMarketplaces(indexes, warnings)
}

function readOne(manifestPath: string, harness?: SourceId): MarketplaceIndex {
  const data = readJsonObject(manifestPath)
  if (data === undefined) {
    throw new MarketplaceError('manifest-invalid', `cannot parse marketplace manifest ${manifestPath}`)
  }
  return parseMarketplace(data, marketplaceRoot(manifestPath), manifestPath, harness !== undefined ? { harness } : {})
}

/** Several files of one folder as one marketplace: the first file's name and owner, the union of entries by name. */
function mergeMarketplaces(indexes: readonly MarketplaceIndex[], warnings: readonly string[]): MarketplaceIndex {
  const first = indexes[0]!
  const names = new Set<string>()
  const entries: MarketplaceEntry[] = []
  for (const index of indexes) {
    // Two entries of one file with the same name stay as that file has them; another file's entry of a name is left.
    const own = index.entries.filter(entry => !names.has(entry.name))
    for (const entry of own) names.add(entry.name)
    entries.push(...own)
  }
  return {
    ...first,
    harness: labelOf(entries, first.harness),
    files: indexes.flatMap(index => index.files),
    entries,
    warnings: [...indexes.flatMap(index => index.warnings), ...warnings],
  }
}

/** The harness most entries are read as; `fallback` on a tie or with no entries. */
function labelOf(entries: readonly MarketplaceEntry[], fallback: SourceId): SourceId {
  const counts = new Map<SourceId, number>()
  for (const entry of entries) counts.set(entry.harness, (counts.get(entry.harness) ?? 0) + 1)
  let best = fallback
  for (const [harness, count] of counts) if (count > (counts.get(best) ?? 0)) best = harness
  return best
}

/** The marketplace root is the folder holding the marketplace file's own folder (`.claude-plugin`, `.agents/plugins`, …). */
function marketplaceRoot(manifestPath: string): string {
  const normalized = manifestPath.replace(/\\/gu, '/')
  const file = MARKETPLACE_FILES.find(item => normalized.endsWith(`/${item.path}`))
  let root = dirname(manifestPath)
  if (file !== undefined) for (let depth = file.path.split('/').length - 1; depth > 0; depth--) root = dirname(root)
  return root
}

/** Options of {@link parseMarketplace}. */
export interface ParseMarketplaceOptions {
  /**
   * False for a `marketplace.json` fetched by URL: there are no files beside it,
   * so its relative entries cannot be installed (Claude Code's rule).
   */
  readonly filesAvailable?: boolean
  /** The harness whose file it is; by default the one of its place ({@link marketplaceFileHarness}), else Kimi Code's for its catalogue format, else Claude Code. */
  readonly harness?: SourceId
  /** The URL a hosted file was fetched from: a Kimi Code entry's relative zip is downloaded from beside it. */
  readonly url?: string
}

/** Whether a document is Kimi Code's catalogue: entries named by `id`, not `name` ("Custom marketplace JSON"). */
function isKimiCatalogue(data: Record<string, unknown>): boolean {
  const plugins = data['plugins']
  return Array.isArray(plugins) && plugins.length > 0 && plugins.every(entry => isPlainObject(entry) && typeof entry['id'] === 'string' && entry['name'] === undefined)
}

/** Parse a marketplace document rooted at `root`. */
export function parseMarketplace(
  data: Record<string, unknown>,
  root: string,
  manifestPath = join(root, 'marketplace.json'),
  options: ParseMarketplaceOptions = {},
): MarketplaceIndex {
  const warnings: string[] = []
  const kimi = isKimiCatalogue(data)
  const harness = options.harness ?? marketplaceFileHarness(manifestPath) ?? (kimi ? 'kimi-code' : 'claude-code')
  const name = typeof data['name'] === 'string' && data['name'].trim().length > 0 ? data['name'].trim() : 'unnamed-marketplace'
  const description = typeof data['description'] === 'string'
    ? data['description']
    : isPlainObject(data['metadata']) && typeof data['metadata']['description'] === 'string' ? data['metadata']['description'] : undefined
  const owner = isPlainObject(data['owner']) && typeof data['owner']['name'] === 'string'
    ? data['owner']['name']
    : undefined
  const metadata = isPlainObject(data['metadata']) ? data['metadata'] : {}
  const pluginRoot = typeof metadata['pluginRoot'] === 'string' ? metadata['pluginRoot'] : undefined
  const context: SourceContext = {
    root,
    warnings,
    harness,
    filesAvailable: options.filesAvailable !== false,
    ...(pluginRoot !== undefined ? { pluginRoot } : {}),
    ...(options.url !== undefined ? { url: options.url } : {}),
  }
  const plugins = data['plugins']
  if (!Array.isArray(plugins)) throw new MarketplaceError('plugins-missing', `marketplace ${name} has no plugins array`)
  const entries: MarketplaceEntry[] = []
  for (const [index, raw] of plugins.entries()) {
    if (!isPlainObject(raw)) {
      warnings.push(`entry ${index + 1} is not an object`)
      continue
    }
    const nameKey = kimi ? 'id' : 'name'
    const entryName = typeof raw[nameKey] === 'string' ? raw[nameKey].trim() : ''
    if (entryName.length === 0) {
      warnings.push(`entry ${index + 1} has no ${nameKey}`)
      continue
    }
    const source = kimi ? kimiSource(raw['source'], context, entryName) : parseSource(raw['source'], context, entryName)
    if (source === undefined) continue
    const unavailable = kimi ? kimiUnavailable(raw) : undefined
    entries.push({
      name: entryName,
      ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
      ...(typeof raw['version'] === 'string' ? { version: raw['version'] } : {}),
      ...(typeof raw['license'] === 'string' ? { license: raw['license'] } : {}),
      ...(typeof raw['category'] === 'string' ? { category: raw['category'] } : kimi && typeof raw['tier'] === 'string' ? { category: raw['tier'] } : {}),
      tags: (Array.isArray(raw['tags']) ? raw['tags'] : kimi && Array.isArray(raw['keywords']) ? raw['keywords'] : []).filter((tag): tag is string => typeof tag === 'string'),
      source,
      fields: raw,
      harness,
      ...(unavailable !== undefined ? { unavailable } : {}),
    })
  }
  return {
    name: kimi && name === 'unnamed-marketplace' ? 'kimi-code' : name,
    ...(description !== undefined ? { description } : {}),
    ...(owner !== undefined ? { owner } : {}),
    root,
    manifestPath,
    harness,
    files: [{ harness, manifestPath }],
    entries,
    warnings,
  }
}

interface SourceContext {
  readonly root: string
  readonly warnings: string[]
  readonly harness: SourceId
  readonly filesAvailable: boolean
  readonly pluginRoot?: string
  readonly url?: string
}

/** A relative entry path inside the marketplace root, or undefined (with a warning) when it leaves it. */
function insideRoot(declared: string, context: SourceContext, entryName: string, raw: unknown): MarketplaceSource | undefined {
  if (!context.filesAvailable) {
    context.warnings.push(`entry ${entryName} uses a relative path, which a marketplace.json fetched by URL cannot provide`)
    return { kind: 'unknown', raw }
  }
  const path = resolve(context.root, declared)
  if (!isInside(context.root, path)) {
    context.warnings.push(`entry ${entryName} source escapes the marketplace root: ${declared}`)
    return undefined
  }
  return { kind: 'path', path, raw }
}

/**
 * A relative path source as the file's harness reads it:
 * - Cursor: "Path to plugin directory" from the repository root, `metadata.pluginRoot` the "prefix path for all plugin
 *   sources" (Multi-plugin repositories, https://cursor.com/docs/reference/plugins);
 * - Copilot CLI: "relative to the root of the repository. It is not necessary to use `./`" (cli-plugin-reference,
 *   `marketplace.json`), `metadata.pluginRoot` before a bare path as Claude Code has it;
 * - Claude Code and Codex: `./` and absolute paths from the root; a bare name under `metadata.pluginRoot`
 *   (Claude Code v2.1.239+).
 */
function relativeSource(declared: string, context: SourceContext, entryName: string, raw: unknown): MarketplaceSource | undefined {
  const bare = !declared.startsWith('.') && !isAbsolute(declared)
  if (context.harness === 'cursor') return insideRoot(context.pluginRoot !== undefined && !isAbsolute(declared) ? join(context.pluginRoot, declared) : declared, context, entryName, raw)
  if (context.harness === 'copilot-cli' && bare) return insideRoot(join(context.pluginRoot ?? '.', declared), context, entryName, raw)
  if (!bare) return insideRoot(declared, context, entryName, raw)
  if (context.pluginRoot !== undefined && /^[^/\\]+$/u.test(declared)) return insideRoot(join(context.pluginRoot, declared), context, entryName, raw)
  context.warnings.push(`entry ${entryName} has an unsupported relative source: ${declared}`)
  return { kind: 'unknown', raw }
}

/** The folder a `path` names inside a repository: undefined for its root, null (with a warning) when it leaves it. */
function subpathOf(raw: Record<string, unknown>, context: SourceContext, entryName: string): string | undefined | null {
  const subpath = typeof raw['path'] === 'string' ? raw['path'].replace(/^\.\//u, '') : undefined
  if (subpath !== undefined && (subpath.split(/[\\/]/u).includes('..') || isAbsolute(subpath))) {
    context.warnings.push(`entry ${entryName} source path escapes its repository: ${subpath}`)
    return null
  }
  return subpath !== undefined && subpath.length > 0 && subpath !== '.' ? subpath : undefined
}

function parseSource(raw: unknown, context: SourceContext, entryName: string): MarketplaceSource | undefined {
  const { warnings } = context
  if (typeof raw === 'string') return relativeSource(raw, context, entryName, raw)
  if (!isPlainObject(raw)) {
    warnings.push(`entry ${entryName} has no source`)
    return undefined
  }
  const type = typeof raw['source'] === 'string' ? raw['source'] : ''
  if (type === 'local' || type === 'path' || type === '') {
    const declared = typeof raw['path'] === 'string' ? raw['path'] : undefined
    if (declared === undefined) {
      warnings.push(`entry ${entryName} local source has no path`)
      return { kind: 'unknown', raw }
    }
    return context.harness === 'cursor' || context.harness === 'copilot-cli' ? relativeSource(declared, context, entryName, raw) : insideRoot(declared, context, entryName, raw)
  }
  const pins = {
    ...(typeof raw['ref'] === 'string' ? { ref: raw['ref'] } : {}),
    ...(typeof raw['sha'] === 'string' ? { sha: raw['sha'] } : {}),
  }
  if (type === 'github' || type === 'url' || type === 'git' || type === 'git-subdir') {
    const url = typeof raw[type === 'github' ? 'repo' : 'url'] === 'string' ? raw[type === 'github' ? 'repo' : 'url'] as string : undefined
    if (url === undefined) return { kind: 'unknown', raw }
    // `path` is the plugin's folder in the repository, for `github` as for `url` (Copilot CLI: `"repo": "owner/repo",
    // "path": "plugins/my-plugin"`), with the same escape check everywhere.
    const subpath = subpathOf(raw, context, entryName)
    if (subpath === null) return undefined
    // github and git-subdir take GitHub owner/repo shorthand; url and git take a full URL.
    const full = type === 'github' ? `https://github.com/${url}.git` : type === 'git-subdir' && /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u.test(url) ? `https://github.com/${url}.git` : url
    return { kind: 'git', url: full, ...(subpath !== undefined ? { subpath } : {}), ...pins, raw }
  }
  if (type === 'npm') {
    const pkg = typeof raw['package'] === 'string' ? raw['package'] : undefined
    if (pkg === undefined) return { kind: 'unknown', raw }
    return {
      kind: 'npm',
      package: pkg,
      ...(typeof raw['version'] === 'string' ? { version: raw['version'] } : {}),
      ...(typeof raw['registry'] === 'string' ? { registry: raw['registry'] } : {}),
      raw,
    }
  }
  if (type === 'archive') {
    return {
      kind: 'archive',
      ...(typeof raw['url'] === 'string' ? { url: raw['url'] } : {}),
      ...(typeof raw['sha256'] === 'string' ? { sha256: raw['sha256'] } : {}),
      raw,
    }
  }
  if (type === 'command') return { kind: 'command', raw }
  return { kind: 'unknown', raw }
}

/**
 * A Kimi Code catalogue entry's `source`: "local path, zip URL, GitHub or GitLab repository/subdirectory URL, or Git
 * repository URL" ({@link KIMI_MARKETPLACE_DOCS}), in the forms `/plugins install` documents: GitHub `tree/<ref>[/<path>]`,
 * `releases/tag/<tag>` and `commit/<sha>`, GitLab `-/tree/<ref>/<path>`, and `#<ref>[:<path>]` after a git URL.
 */
function kimiSource(raw: unknown, context: SourceContext, entryName: string): MarketplaceSource | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    context.warnings.push(`entry ${entryName} has no source`)
    return undefined
  }
  const declared = raw.trim()
  if (!/^[a-z][a-z0-9+.-]*:/iu.test(declared) && !/^[\w.-]+@[\w.-]+:/u.test(declared)) {
    // A zip beside a hosted catalogue is downloaded from beside it (Kimi's own catalogue lists `./official/<id>.zip`).
    if (/\.zip$/iu.test(declared)) {
      if (context.url !== undefined && !isAbsolute(declared)) return { kind: 'archive', url: new URL(declared, context.url).href, raw }
      context.warnings.push(`entry ${entryName} is a zip file in the marketplace's folder, which Harness Forge does not unpack`)
      return { kind: 'unknown', raw }
    }
    return insideRoot(declared, context, entryName, raw)
  }
  let url: URL | undefined
  try {
    url = new URL(declared)
  } catch {
    url = undefined
  }
  if (url !== undefined && /\.zip$/iu.test(url.pathname)) return { kind: 'archive', url: url.href, raw }
  if (url !== undefined && url.hostname === 'github.com') {
    const [owner, repo, kind, ...rest] = url.pathname.replace(/^\/+|\/+$/gu, '').split('/')
    if (owner !== undefined && repo !== undefined && repo.length > 0) {
      const base = `https://github.com/${owner}/${repo.replace(/\.git$/u, '')}.git`
      if (kind === undefined) return { kind: 'git', url: base, raw }
      if (kind === 'tree' && rest.length > 0) return { kind: 'git', url: base, ref: rest[0]!, ...(rest.length > 1 ? { subpath: rest.slice(1).join('/') } : {}), raw }
      if (kind === 'releases' && rest[0] === 'tag' && rest[1] !== undefined) return { kind: 'git', url: base, ref: rest[1], raw }
      if (kind === 'commit' && rest[0] !== undefined) return { kind: 'git', url: base, sha: rest[0], raw }
    }
  }
  if (url !== undefined && url.pathname.includes('/-/tree/')) {
    // GitLab: the first segment after tree/ is taken as the ref (a branch with `/` in its name is not told apart).
    const [project, after] = url.pathname.split('/-/tree/') as [string, string]
    const [ref, ...rest] = after.split('/')
    return { kind: 'git', url: `${url.origin}${project}.git`, ...(ref !== undefined && ref.length > 0 ? { ref } : {}), ...(rest.length > 0 ? { subpath: rest.join('/') } : {}), raw }
  }
  const hash = declared.indexOf('#')
  if (hash < 0) return { kind: 'git', url: declared, raw }
  const [ref, subpath] = declared.slice(hash + 1).split(':') as [string, string | undefined]
  if (subpath !== undefined && (subpath.split(/[\\/]/u).includes('..') || isAbsolute(subpath))) {
    context.warnings.push(`entry ${entryName} source path escapes its repository: ${subpath}`)
    return undefined
  }
  return { kind: 'git', url: declared.slice(0, hash), ...(ref.length > 0 ? { ref } : {}), ...(subpath !== undefined && subpath.length > 0 ? { subpath } : {}), raw }
}

/** Kimi Code's names for this computer's system in `platforms`. */
const KIMI_PLATFORMS: Readonly<Record<string, string>> = { darwin: 'macos', win32: 'windows', linux: 'linux' }

/** Why Kimi Code CLI on this computer does not offer an entry: its `clients` leave out `cli`, or its `platforms` this system. */
function kimiUnavailable(raw: Record<string, unknown>): string | undefined {
  const listOfStrings = (value: unknown): string[] | undefined => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined
  const clients = listOfStrings(raw['clients'])
  if (clients !== undefined && !clients.includes('cli')) return `Kimi Code offers it only in ${clients.join(', ')}, not in its CLI`
  const platforms = listOfStrings(raw['platforms'])
  const here = KIMI_PLATFORMS[process.platform]
  if (platforms !== undefined && (here === undefined || !platforms.includes(here))) return `Kimi Code offers it only on ${platforms.join(', ')}`
  return undefined
}

// ---------------------------------------------------------------------------
// A Claude Code marketplace entry read as a manifest
// ---------------------------------------------------------------------------

/** The marketplace entry a Claude Code plugin was installed from: what the scanner combines with its `plugin.json`. */
export interface EntryManifest {
  readonly name: string
  /** The entry as written in `marketplace.json`. */
  readonly fields: Readonly<Record<string, unknown>>
  /** Whether the entry's source is the marketplace root (`"./"`, `"."`): then its `skills` are the only skills. */
  readonly atMarketplaceRoot: boolean
}

/** A problem combining an entry, worded as Claude Code words it. */
export interface EntryProblem {
  readonly code: 'entry-conflict' | 'entry-hooks-unsupported'
  readonly message: string
}

/** The manifest a plugin is read with after its marketplace entry is combined in. */
export interface CombinedManifest {
  readonly manifest: Record<string, unknown>
  /** The entry lists skills from the marketplace root: the default `skills/` is not scanned. */
  readonly skillsReplaceDefault: boolean
  /** Hook events whose manifest matchers the entry's replace ("the entry's matchers for an event replace the manifest's"). */
  readonly replacedHookEvents: readonly string[]
  /** Set when the plugin does not load (a `strict: false` conflict). */
  readonly conflict?: string
  readonly problems: readonly EntryProblem[]
}

/** Harness Forge's record, in its own copy of a plugin, of the marketplace entry the copy was installed from. */
export const ENTRY_RECORD_FILE = join('.claude-plugin', 'harness-forge-entry.json')

/** The entry of `index` as a manifest, with whether its source is the marketplace root. */
export function entryManifestOf(index: Pick<MarketplaceIndex, 'root'>, entry: MarketplaceEntry): EntryManifest {
  return { name: entry.name, fields: entry.fields, atMarketplaceRoot: entry.source.kind === 'path' && entry.source.path !== undefined && resolve(entry.source.path) === resolve(index.root) }
}

/** The manifest an entry is with no `plugin.json`: every field but the entry's own ("the entry is the manifest"). */
export function entryAsManifest(entry: EntryManifest): Record<string, unknown> {
  const manifest: Record<string, unknown> = { name: entry.name }
  for (const [key, value] of Object.entries(entry.fields)) if (!CLAUDE_MARKETPLACE_ENTRY.entryOnly.includes(key) && key !== 'name') manifest[key] = value
  return manifest
}

/** Whether the entry declares any of the six component fields. */
function declaredComponents(entry: EntryManifest): string[] {
  return CLAUDE_MARKETPLACE_ENTRY.componentKeys.filter(key => entry.fields[key] !== undefined)
}

const listOf = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value]
/** One spelling of a relative path, to read a path appended twice once. */
const pathKey = (value: unknown): unknown => typeof value === 'string' ? value.replace(/^\.\//u, '').replace(/\/+$/u, '') || '.' : value

/**
 * Combine a Claude Code marketplace entry with the plugin's own `plugin.json` (undefined when there is none), as
 * {@link CLAUDE_MARKETPLACE_ENTRY} documents.
 */
export function combineEntry(ownManifest: Record<string, unknown> | undefined, entry: EntryManifest, options: { readonly forgeCopy?: boolean } = {}): CombinedManifest {
  const contract = CLAUDE_MARKETPLACE_ENTRY
  // A plugin.json that is the entry itself, as earlier Harness Forge versions wrote it into their copy, is no plugin.json.
  // Only in such a copy. Anywhere else an identical plugin.json is the plugin's own, and the strict-mode row applies as
  // Claude Code reads it (marketplace-reference.md#strict-mode): `strict: false` with plugin.json present and the entry
  // declaring components is a conflict, "the plugin fails to load".
  const own = options.forgeCopy === true && ownManifest !== undefined && writtenFromEntry(ownManifest, entry) ? undefined : ownManifest
  const problems: EntryProblem[] = []
  const entryHooks = entry.fields['hooks']
  const hooksOk = entryHooks === undefined || isPlainObject(entryHooks)
  if (!hooksOk) problems.push({ code: 'entry-hooks-unsupported', message: `marketplace entry ${entry.name} declares hooks as a path or array: ${contract.hooksUnsupported}` })
  const skillsReplaceDefault = entry.atMarketplaceRoot && entry.fields['skills'] !== undefined
  if (own === undefined) {
    const manifest = entryAsManifest(entry)
    if (!hooksOk) delete manifest['hooks']
    return { manifest, skillsReplaceDefault, replacedHookEvents: [], problems }
  }
  const declared = declaredComponents(entry)
  const strict = typeof entry.fields['strict'] === 'boolean' ? entry.fields['strict'] : contract.strictDefault
  if (declared.length === 0) return { manifest: own, skillsReplaceDefault: false, replacedHookEvents: [], problems }
  if (!strict) {
    const conflict = `Plugin ${entry.name} ${contract.conflict}`
    return { manifest: own, skillsReplaceDefault: false, replacedHookEvents: [], conflict, problems: [...problems, { code: 'entry-conflict', message: conflict }] }
  }
  const manifest: Record<string, unknown> = { ...own }
  const rules = layoutContract('claude-code').parts
  for (const key of contract.appended) {
    if (entry.fields[key] === undefined) continue
    // A key whose manifest value replaces its default folder: plugin.json without it reads that folder, which stays.
    const rule = rules[key]
    const base = own[key] !== undefined ? listOf(own[key]) : rule?.combine === 'replace' ? rule.defaults.map(location => `./${location}`) : []
    const seen = new Set(base.map(pathKey))
    manifest[key] = [...base, ...listOf(entry.fields[key]).filter(value => !seen.has(pathKey(value)) && (seen.add(pathKey(value)), true))]
  }
  let replacedHookEvents: string[] = []
  if (hooksOk && isPlainObject(entryHooks)) {
    replacedHookEvents = Object.keys(entryHooks)
    const kept = listOf(own['hooks']).map(value => isPlainObject(value) ? Object.fromEntries(Object.entries(value).filter(([event]) => !replacedHookEvents.includes(event))) : value)
      .filter(value => !isPlainObject(value) || Object.keys(value).length > 0)
    manifest['hooks'] = kept.length === 0 ? entryHooks : [...kept, entryHooks]
  }
  return { manifest, skillsReplaceDefault, replacedHookEvents, problems }
}

/** Write the entry a copy was installed from into Harness Forge's own copy, for every later read of it. */
export function recordEntry(root: string, entry: EntryManifest): void {
  writeFileSync(join(root, ENTRY_RECORD_FILE), `${JSON.stringify({ name: entry.name, atMarketplaceRoot: entry.atMarketplaceRoot, fields: entry.fields }, null, 2)}\n`, 'utf8')
}

function recordedEntry(root: string): EntryManifest | undefined {
  const data = readJsonObject(join(root, ENTRY_RECORD_FILE))
  if (data === undefined || typeof data['name'] !== 'string' || !isPlainObject(data['fields'])) return undefined
  return { name: data['name'], fields: data['fields'], atMarketplaceRoot: data['atMarketplaceRoot'] === true }
}

/** The marketplace index in a folder, or undefined when there is none or it does not parse. */
function marketplaceAt(root: string): MarketplaceIndex | undefined {
  const file = join(root, '.claude-plugin', 'marketplace.json')
  if (!isFile(file)) return undefined
  try {
    return readMarketplace(file)
  } catch {
    return undefined
  }
}

/** The `.claude/plugins` folder a path is under, with the path's segments below it. */
function claudePluginsOf(root: string): { readonly plugins: string; readonly below: string[] } | undefined {
  const parts = resolve(root).split(sep)
  for (let index = parts.length - 2; index >= 1; index--) {
    if (parts[index] === '.claude' && parts[index + 1] === 'plugins') return { plugins: parts.slice(0, index + 2).join(sep) || sep, below: parts.slice(index + 2) }
  }
  return undefined
}

/** Where Claude Code keeps a marketplace's local copy: `known_marketplaces.json`, else `plugins/marketplaces/<name>`. */
function claudeMarketplaceRoot(plugins: string, market: string): string {
  const known = readJsonObject(join(plugins, 'known_marketplaces.json'))?.[market]
  const location = isPlainObject(known) && typeof known['installLocation'] === 'string' ? known['installLocation'] : undefined
  return location ?? join(plugins, 'marketplaces', market)
}

/**
 * The marketplace entry a Claude Code plugin folder is read with, or undefined for a folder loaded as it is (Claude
 * Code "doesn't read `marketplace.json`" for `--plugin-dir`):
 * 1. the entry Harness Forge recorded in its own copy ({@link ENTRY_RECORD_FILE});
 * 2. a version in Claude Code's install cache, `plugins/cache/<marketplace>/<entry>/<version>`: that entry of the
 *    marketplace's local copy ("the entry name in `marketplace.json` … is what the cache directory is named after");
 * 3. a folder inside a marketplace's local copy, `plugins/marketplaces/<marketplace>/…`: the entry whose source is it;
 * 4. a copy Harness Forge made before it recorded entries, recognized by the `plugin.json` it wrote: the entry itself.
 * @param name - the plugin's name, to choose among several entries with the same folder.
 * @param options.forgeCopy - the root is a copy in Harness Forge's own store, where step 4 applies; elsewhere a
 *   `plugin.json` that equals an entry is just the plugin's own.
 */
export function entryOfPluginRoot(root: string, name?: string, options: { readonly forgeCopy?: boolean } = {}): EntryManifest | undefined {
  const recorded = recordedEntry(root)
  if (recorded !== undefined) return recorded
  const claude = claudePluginsOf(root)
  if (claude?.below[0] === 'cache' && claude.below.length === 4) {
    const [, market, entryName] = claude.below as [string, string, string, string]
    const index = marketplaceAt(claudeMarketplaceRoot(claude.plugins, market))
    const entry = index?.entries.find(item => item.name === entryName)
    return index !== undefined && entry !== undefined ? entryManifestOf(index, entry) : undefined
  }
  if (claude?.below[0] === 'marketplaces' && claude.below.length >= 2) {
    const index = marketplaceAt(join(claude.plugins, 'marketplaces', claude.below[1]!))
    if (index !== undefined) return pick(index, root, name)
  }
  if (options.forgeCopy !== true) return undefined
  const index = marketplaceAt(root)
  const own = readJsonObject(join(root, '.claude-plugin', 'plugin.json'))
  if (index === undefined || own === undefined) return undefined
  const entry = pick(index, root, stringOf(own['name']) ?? name)
  return entry !== undefined && writtenFromEntry(own, entry) ? entry : undefined
}

/** Entry fields earlier Harness Forge versions copied into the plugin.json it wrote for an entry ("dependencies" too). */
const LEGACY_KEPT = ['dependencies']

/** Whether a plugin.json is the entry itself, as Harness Forge writes or once wrote it into its copy. */
function writtenFromEntry(own: Record<string, unknown>, entry: EntryManifest): boolean {
  const manifest = entryAsManifest(entry)
  const legacy = { ...manifest, ...Object.fromEntries(LEGACY_KEPT.filter(key => entry.fields[key] !== undefined).map(key => [key, entry.fields[key]])) }
  return sameJson(own, manifest) || sameJson(own, legacy)
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** The entry of `index` whose source is `root`: the one named `name`, else the only one. */
function pick(index: MarketplaceIndex, root: string, name: string | undefined): EntryManifest | undefined {
  const here = index.entries.filter(entry => entry.source.kind === 'path' && entry.source.path !== undefined && resolve(entry.source.path) === resolve(root))
  const entry = (name !== undefined ? here.find(item => item.name === name) : undefined) ?? (here.length === 1 ? here[0] : undefined)
  return entry !== undefined ? entryManifestOf(index, entry) : undefined
}

function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJson(item, b[index]))
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => key in b && sameJson(a[key], b[key]))
  }
  return a === b
}

/**
 * Whether a folder is a marketplace and not a plugin: it has a marketplace file ({@link MARKETPLACE_FILES}) and no
 * plugin part was read from it. Claude Code reading such a folder as a plugin "doesn't read `marketplace.json`, so a
 * plugin under `plugins/` doesn't load" (troubleshooting, "--plugin-dir at a marketplace root").
 */
export function isMarketplaceOnly(root: string, partCount: number): boolean {
  return partCount === 0 && marketplaceFilesIn(root).length > 0
}

/** Where Claude Code documents that a marketplace root is not a plugin. */
export const MARKETPLACE_NOT_PLUGIN_DOC = 'https://code.claude.com/docs/en/plugins/troubleshooting#--plugin-dir-at-a-marketplace-root-doesnt-load-the-plugins-under-plugins'
