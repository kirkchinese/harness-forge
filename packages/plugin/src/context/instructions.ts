/**
 * Claude Code's instruction files and Codex's global `AGENTS.md` in the system
 * prompt, controlled independently so each can be switched off (for example,
 * when a memory plugin already injects `CLAUDE.md` or when the user does not
 * want `~/.codex/AGENTS.md` injected). DSH reads `AGENTS.md`, `CLAUDE.md` and
 * their `.local.md` overlays from its project root down, so those are not
 * repeated here. Claude Code's and Codex's files yield when the Recollect
 * plugin (service `recollect`) runs: it owns their injection then.
 *
 * The same section carries the text other harnesses add to every session, as
 * the instructions parts of migrated plugins and of a person's own settings
 * (`InstructionsComponent`, mounted here): each part while it is mounted, read
 * at every step with the same budget, size caps and imports. A text the prompt
 * has already (DSH's own files, Claude Code's or Codex's, another part's) is
 * added once.
 * @module @kirkchinese/harness-forge
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { codexHome, loadInstructions, normalizedText, renderInstructions, type AddedInstructions, type ForeignPlugin, type InstructionFile, type InstructionSet, type InstructionsComponent } from '@kirkchinese/harness-forge-core'
import { dshService } from '../dsh/host.js'
import type { ContextApi, ContextStatus } from '../forge/contract.js'
import type { HarnessForge } from '../forge/service.js'
import { messageOf } from '../shared/util.js'
import { DEFAULT_INSTRUCTION_SETTINGS, instructionSettings, readSettings, type InstructionSettings } from '../workbench/settings.js'

/**
 * The files DSH injects verbatim from its project root down to the working directory
 * (`@deepseek-ai/dsh-agent-instructions`: `AGENTS.md`, `CLAUDE.md` and their `.local.md` overlays).
 */
const HOST_LOADS = ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md'] as const

/** DSH's own global instruction files: `AGENTS.md` in its home (`DSH_HOME`) and in the agents home (`DSH_AGENTS_HOME`). */
function dshGlobalFiles(home: string): string[] {
  return [join(process.env['DSH_HOME'] ?? join(home, '.dsh'), 'AGENTS.md'), join(process.env['DSH_AGENTS_HOME'] ?? join(home, '.agents'), 'AGENTS.md')]
}

/** Whose text a part is, as its heading says. */
function addedLabel(component: InstructionsComponent, plugin: ForeignPlugin): string {
  const scope = plugin.manifest['scope']
  return scope === 'user' || scope === 'project' ? `${component.label}, from the user's own settings` : `${component.label} of the plugin ${plugin.name}`
}

/** The prompt text one workspace's files make: DSH's own loader caps each chain at this much too. */
const MAX_BYTES = 65_536

/** The DSH service whose presence makes this part yield. */
const YIELDS_TO = 'recollect' as const

interface WorkingDirectoryLike {
  readonly defaultDirectory?: string
  get(session: unknown): string | undefined
}

/** What a system-prompt assembly offers the section: the agent (or its scope) whose session is being prompted. */
interface Assembly {
  readonly agent?: { readonly session?: unknown }
  readonly scope?: { readonly session?: unknown }
}

export class ContextInstructions {
  private readonly reported = new Set<string>()
  /** The instructions parts mounted, in the order mounted. */
  private readonly added = new Map<string, { readonly source: AddedInstructions; readonly chars: number; observed: boolean }>()
  private readonly readToggles: () => InstructionSettings

  constructor(
    private readonly ctx: Context,
    private readonly forge: HarnessForge,
    readToggles?: () => InstructionSettings,
  ) {
    this.readToggles = readToggles ?? (() => {
      const statePath = (this.forge as { readonly statePath?: string }).statePath
      return statePath === undefined ? DEFAULT_INSTRUCTION_SETTINGS : instructionSettings(readSettings(statePath))
    })
  }

  /** The plugin that owns instruction injection when it runs, else undefined. */
  yieldingTo(): string | undefined {
    return dshService(this.ctx, YIELDS_TO) === undefined ? undefined : YIELDS_TO
  }

  /**
   * A mounted Codex user import carries the global instructions already; they
   * are not added twice. Runtime observation upgrades `mounted` to `verified`,
   * so both statuses mean the component is live.
   */
  private codexMounted(): boolean {
    return this.forge.list().some(
      record => record.source === 'codex' && (record.outcomes ?? []).some(
        outcome => (outcome.status === 'mounted' || outcome.status === 'verified') && outcome.componentId.endsWith(':other:agents-md'),
      ),
    )
  }

  /**
   * Add one instructions part to the section, from now on. Returns its removal.
   * @param observe - told once, the first time its text is in a prompt.
   */
  addPart(component: InstructionsComponent, plugin: ForeignPlugin, observe?: (detail: string) => void): () => void {
    const scope = plugin.manifest['scope']
    const own = scope === 'user' || scope === 'project'
    const source: AddedInstructions = {
      partId: component.id,
      label: addedLabel(component, plugin),
      ...(component.file !== undefined ? { file: component.file } : {}),
      ...(component.text !== undefined ? { text: component.text, textPath: component.declaredIn ?? `${plugin.root}#systemPrompt` } : {}),
      ...(component.imports === true ? { imports: true } : {}),
      ...(component.frontmatter === true ? { frontmatter: true } : {}),
      ...(component.maxBytes !== undefined ? { maxBytes: component.maxBytes } : {}),
      trusted: own,
      ...(own ? {} : { within: plugin.root }),
    }
    const entry = { source, chars: component.chars, observed: observe === undefined }
    this.added.set(component.id, entry)
    this.observers.set(component.id, observe)
    return () => {
      if (this.added.get(component.id) === entry) {
        this.added.delete(component.id)
        this.observers.delete(component.id)
      }
    }
  }

  private readonly observers = new Map<string, ((detail: string) => void) | undefined>()

  private load(cwd: string, toggles: InstructionSettings, codexMounted: boolean, withAdded = true): InstructionSet {
    const home = homedir()
    // Claude Code's and Codex's files are Recollect's while it runs; the parts other harnesses add are not.
    const yielding = this.yieldingTo() !== undefined
    const codex = codexHome(home)
    return loadInstructions({
      cwd,
      home,
      codexHome: codex,
      hostLoads: HOST_LOADS,
      skipClaude: yielding || !toggles.claude,
      skipCodex: yielding || !toggles.codex || codexMounted,
      ...(withAdded ? { added: [...this.added.values()].map(entry => entry.source) } : {}),
      // Codex's global file, when its own section adds it, is in the prompt already.
      alreadyIn: [...dshGlobalFiles(home), ...(codexMounted && toggles.codex ? [join(codex, 'AGENTS.override.md'), join(codex, 'AGENTS.md')] : [])],
    })
  }

  /** Find Codex's global file on disk (even when mounted via `codex:user` or switched off), for status reporting. */
  private probeCodexFile(cwd: string): { readonly path: string; readonly bytes: number } | undefined {
    const home = homedir()
    const file = loadInstructions({ cwd, home, codexHome: codexHome(home), skipClaude: true }).files[0]
    return file === undefined ? undefined : { path: file.path, bytes: file.bytes }
  }

  /** What the instruction files of `cwd` are, for the workbench. */
  status(cwd: string | undefined): ContextStatus {
    const yielding = this.yieldingTo()
    const directory = cwd ?? this.defaultDirectory()
    const toggles = this.readToggles()
    const mountedByImport = this.codexMounted()
    const { files, hostFiles, duplicates, stopped } = this.load(directory, toggles, mountedByImport)
    const added = files.filter(file => file.partId !== undefined).map(file => ({ partId: file.partId!, path: file.path, bytes: file.bytes }))
    const more = { ...(added.length > 0 ? { added } : {}), ...(duplicates.length > 0 ? { duplicates } : {}) }
    if (yielding !== undefined) return { active: false, yieldingTo: yielding, files: files.map(file => ({ path: file.path, bytes: file.bytes })), ...more }
    const claudeFiles = files.filter(file => file.kind !== 'codex' && file.partId === undefined).map(file => ({ path: file.path, bytes: file.bytes }))
    const codexFiles = files.filter(file => file.kind === 'codex').map(file => ({ path: file.path, bytes: file.bytes }))
    const codexFile = codexFiles[0] ?? this.probeCodexFile(directory)
    return {
      active: true,
      files: files.map(file => ({ path: file.path, bytes: file.bytes })),
      hostFiles,
      claude: { enabled: toggles.claude, files: claudeFiles },
      codex: {
        enabled: toggles.codex,
        mountedByImport,
        ...(codexFile !== undefined ? { file: codexFile } : {}),
        files: codexFiles,
      },
      ...(stopped !== undefined ? { stopped } : {}),
      ...more,
    }
  }

  /** The texts the prompt has without any instructions part, by normalized text: see `ContextApi.promptTexts`. */
  promptTexts(cwd: string | undefined): ReadonlyMap<string, string> {
    const set = this.load(cwd ?? this.defaultDirectory(), this.readToggles(), this.codexMounted(), false)
    const texts = new Map(set.hostTexts)
    for (const file of set.files) {
      const normal = normalizedText(file.content)
      if (!texts.has(normal)) texts.set(normal, file.path)
    }
    return texts
  }

  private defaultDirectory(): string {
    return (dshService(this.ctx, 'workingDirectory') as WorkingDirectoryLike | undefined)?.defaultDirectory ?? process.cwd()
  }

  /** The prompt text for one assembly: empty while yielding, and when a failure keeps it from being read. */
  text(assembly: Assembly): string {
    const yielding = this.yieldingTo() !== undefined
    if (yielding && this.added.size === 0) return ''
    const directory = this.directoryOf(assembly)
    try {
      const toggles = this.readToggles()
      if (!toggles.claude && !toggles.codex && this.added.size === 0) return ''
      const { files, stopped } = this.load(directory, toggles, this.codexMounted())
      const rendered = renderInstructions(files, MAX_BYTES, stopped)
      this.observeAdded(files, rendered.included)
      return rendered.text
    } catch (error: unknown) {
      // Once per directory: a step runs this again and again.
      if (!this.reported.has(directory)) {
        this.reported.add(directory)
        this.forge.fault('context', new Error(`instruction files of ${directory} could not be read: ${messageOf(error)}`))
      }
      return ''
    }
  }

  /** Tell each part, once, that its text reached a prompt. */
  private observeAdded(files: readonly InstructionFile[], included: readonly { readonly path: string }[]): void {
    const shown = new Set(included.map(item => item.path))
    for (const file of files) {
      if (file.partId === undefined || file.importedBy !== undefined || !shown.has(file.path)) continue
      const entry = this.added.get(file.partId)
      if (entry === undefined || entry.observed) continue
      entry.observed = true
      this.observers.get(file.partId)?.(`adds ${String(entry.chars)} characters to the system prompt`)
    }
  }

  private directoryOf(assembly: Assembly): string {
    const service = dshService(this.ctx, 'workingDirectory') as WorkingDirectoryLike | undefined
    const session = assembly.agent?.session ?? assembly.scope?.session
    return (session === undefined ? undefined : service?.get(session)) ?? service?.defaultDirectory ?? process.cwd()
  }

  /** Add the section to every system prompt. Returns the disposer. */
  install(): () => void {
    const prompt = dshService(this.ctx, 'systemPrompt') as {
      section(section: { name: string; order: number; text: (context: Assembly) => string; interpolate?: boolean }): () => void
      getSectionOrder(name: string): number
    } | undefined
    if (prompt === undefined) return () => {}
    return prompt.section({
      name: 'harness-forge:instructions',
      order: prompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') - 3,
      interpolate: false,
      text: assembly => this.text(assembly),
    })
  }

  api(): ContextApi {
    return { status: cwd => this.status(cwd), promptTexts: cwd => this.promptTexts(cwd) }
  }
}
