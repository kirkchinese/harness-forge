/**
 * A person's own folder of a harness that keeps its skills, agents, commands and MCP servers in its plugin shapes
 * (`~/.cursor`, `~/.copilot`, `~/.kimi-code`, `~/.gemini`), read as one plugin `<source>:user` whose manifest carries
 * `scope: "user"`, as `claude-code:user` is. The folder is read through the dialect's own layout contract with a
 * manifest built for it: only the places the harness documents for a person, never its plugin defaults. What DSH
 * cannot use becomes an `other` component, so it shows as a gap; text the harness adds to every session becomes an
 * instructions part (`instructions`). Nothing is migrated until the person migrates it.
 *
 * Installed plugins (`installedIn`) are the folders of a harness's install directory that hold one of its manifests,
 * each read through that harness's dialect.
 * @module @kirkchinese/harness-forge-core
 */
import { basename, join } from 'node:path'
import { scanPlugin } from '../manifest.js'
import { notStartedBy } from './codex/mcp-server.js'
import { childId } from '../naming.js'
import { fingerprintPlugin } from '../fingerprint.js'
import { childDirectories, isDirectory, isFile, readText } from '../paths.js'
import type { ForeignComponent, ForeignPlugin, ManifestKind, OtherComponent, SourceId } from '../types.js'
import type { HarnessPluginList } from './types.js'
import { instructionsPart, type InstructionsSpec } from './instructions-part.js'

/** A gap a person's folder may hold: a file the harness reads, with why DSH does not. */
export interface UserGap {
  /** The `other` component's `originalKind`; its name too, unless `name` is given. */
  readonly kind: string
  /** Relative to the folder. */
  readonly path: string
  readonly description: string
  readonly name?: string
}

/** What one harness's own folder holds and how to read it. */
export interface UserFolder {
  readonly source: SourceId
  readonly kind: ManifestKind
  readonly root: string
  readonly description: string
  /** The manifest the folder is read through: the paths and inline MCP map the harness reads for a person. */
  readonly manifest: Record<string, unknown>
  /** The file the MCP servers come from, relative to the folder, as their provenance. */
  readonly mcpFile?: string
  /** The settings file shown as where these assets are configured. */
  readonly manifestPath: string
  readonly gaps?: readonly UserGap[]
  /** Text the harness adds to every session from this folder (files relative to it), as parts DSH adds too. */
  readonly instructions?: readonly InstructionsSpec[]
  /** Keep the gaps the dialect's contract finds (its `unmapped` folders and files), where the person's folder has the same ones. */
  readonly contractGaps?: true
  /** Kept in the manifest so that changes to them change the fingerprint. */
  readonly tracked?: Record<string, unknown>
}

/** The parts of the dialect's read a person's folder keeps: the others are plugin layout, not a person's. */
const KEPT: ReadonlySet<ForeignComponent['kind']> = new Set(['skill', 'command', 'agent', 'mcp'])

/**
 * A person's own folder as one plugin.
 * @returns undefined when the folder holds nothing to bring over.
 */
export function scanUserFolder(folder: UserFolder): ForeignPlugin | undefined {
  if (!isDirectory(folder.root)) return undefined
  const base = scanPlugin(folder.root, { source: folder.source, name: 'user', manifest: { kind: folder.kind, data: folder.manifest } }).plugin
  const kept = (component: ForeignComponent): boolean => KEPT.has(component.kind) || (folder.contractGaps === true && component.kind === 'other')
  const components: ForeignComponent[] = base.components.filter(kept).map((component) => {
    if (component.kind !== 'mcp') return component
    // Switched off in the person's own settings, not by a plugin: the file says where.
    const file = folder.mcpFile ?? component.path
    const off = component.notStarted?.code === 'disabled-in-plugin' ? { notStarted: notStartedBy('disabled-in-config', file === undefined ? undefined : basename(file)) } : {}
    if (folder.mcpFile === undefined) return { ...component, ...off }
    // Declared inline in a built manifest: the file it came from is the provenance, not a manifest key.
    const { declaredIn: _declaredIn, ...rest } = component
    return { ...rest, path: folder.mcpFile, ...off }
  })
  const usedNames = new Set(components.map(component => component.name))
  for (const spec of folder.instructions ?? []) {
    const part = instructionsPart(base.id, folder.root, { ...spec, ...(spec.file !== undefined ? { file: join(folder.root, spec.file) } : {}) }, usedNames)
    if (part !== undefined) components.push(part)
  }
  for (const gap of folder.gaps ?? []) {
    const name = gap.name ?? gap.kind
    const other: OtherComponent = { id: childId(base.id, 'other', name), kind: 'other', originalKind: gap.kind, name, path: gap.path, description: gap.description }
    components.push(other)
  }
  if (components.length === 0) return undefined
  const manifest = { name: 'user', scope: 'user', description: folder.description, ...folder.tracked }
  const plugin: ForeignPlugin = {
    ...base,
    description: folder.description,
    components,
    manifest,
    ref: { ...base.ref, manifestPath: folder.manifestPath, manifestKind: folder.kind },
  }
  return { ...plugin, fingerprint: fingerprintPlugin(plugin) }
}

/** A gap for a file that exists and is not empty. */
export function fileGap(root: string, path: string, kind: string, description: string): UserGap[] {
  return (readText(join(root, path)) ?? '').trim().length > 0 ? [{ kind, path, description }] : []
}

/**
 * The plugins in a harness's install folder: each child folder (`depth` 2 for `<marketplace>/<plugin>`) that `isRoot`
 * accepts, keyed by its path below the folder. A missing folder records nothing.
 */
export function installedIn(folder: string, isRoot: (root: string) => boolean, depth: 1 | 2 = 1, key: (path: readonly string[]) => string = path => path.join('/')): HarnessPluginList {
  const entries: Array<{ root: string; key: string }> = []
  const visit = (directory: string, path: readonly string[]): void => {
    for (const child of childDirectories(directory)) {
      const root = join(directory, child)
      if (path.length + 1 < depth) visit(root, [...path, child])
      else if (isRoot(root)) entries.push({ root, key: key([...path, child]) })
    }
  }
  if (isDirectory(folder)) visit(folder, [])
  return { entries, unresolved: [], unread: [] }
}

/** Whether any of the files exists under `root`. */
export function hasFile(root: string, ...paths: readonly string[][]): boolean {
  return paths.some(path => isFile(join(root, ...path)))
}
