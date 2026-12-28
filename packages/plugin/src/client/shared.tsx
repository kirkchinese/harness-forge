/**
 * What the pages share: the overview's shapes as the Host sends them, the
 * translation function, plain-language verdicts and a part's reasons.
 * @module @kirkchinese/harness-forge/client
 */
import type zh from './locale/zh.json'
import { useText } from './paths.js'

export type Key = keyof typeof zh
export type TFn = (key: Key) => string

/** Replace `{name}` placeholders. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/gu, (whole, key: string) => (key in values ? String(values[key]) : whole))
}

/** "a, b and c", in the interface language. */
export function joinAnd(list: readonly string[], t: TFn): string {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(t('listSeparator'))}${t('listAnd')}${list[list.length - 1]!}`
}

export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export type PartState = 'works' | 'partial' | 'needs-port' | 'unsupported' | 'failed' | 'inactive' | 'off' | 'provided' | 'needs-settings' | 'needs-configuration'
export type ReasonCode = 'events-never-raised' | 'cannot-block' | 'handlers-inert' | 'output-style' | 'experimental-runtime' | 'no-equivalent-ui' | 'not-mapped' | 'hosted-connector' | 'unknown-transport' | 'disabled-in-plugin' | 'disabled-in-config' | 'disabled-in-claude-code' | 'needs-chatgpt-sign-in' | 'run-failed' | 'setup-failed' | 'unreadable' | 'folder-gone' | 'not-followed' | 'row-off' | 'needs-own-settings' | 'hook-server-missing' | 'skill-needs-own-settings' | 'skill-server-missing' | 'host-only-tool' | 'mentions-tools' | 'needs-configuration' | 'other' | 'no-url' | 'no-command' | 'user-config-undeclared' | 'user-config-shell-form' | 'app-only' | 'needs-capability' | 'tool-call-failed'
/** A dialect id: `claude-code`, `codex`, `opencode`, or a common format such as `agent-skills`. */
export type Source = string

/**
 * Why a part is in its state; a `needs-own-settings` reason names the server and the settings that provide it, a
 * `host-only-tool` reason the tool and the harness that has it.
 */
export interface PartReason {
  readonly code: ReasonCode
  readonly detail: string
  readonly settings?: { readonly harness: Source; readonly file: string }
  readonly harness?: Source
  /** The tool whose last call failed (`tool-call-failed`). */
  readonly tool?: string
}

export interface Part {
  readonly id: string
  readonly kind: string
  readonly name: string
  readonly state: PartState
  readonly checked: boolean
  readonly reasons: readonly PartReason[]
  /** What the person should know that does not change the state: tools a skill mentions that DSH may not have. */
  readonly notes?: readonly PartReason[]
  readonly portGap?: string
  readonly adapter?: string
  /** Another part serves this one: a settings entry a plugin supplies, or (`sameAs`) another copy of the same part. */
  readonly providedBy?: { readonly name: string; readonly adapter?: string; readonly sameAs?: SameAs }
  /** What it needs from DSH, and who provides that here (absent: no one). */
  readonly capability?: string
  readonly provider?: CapabilityProvider
  /** A hosted connector: each service's official MCP server, which the person may add in DSH instead. */
  readonly replacements?: readonly Replacement[]
  /** An MCP server that only works inside its app: whether the person started it anyway. */
  readonly startAnyway?: boolean
  /** It acts when a session starts: a session already open keeps what it started with. */
  readonly atStart?: true
  readonly description?: string
  /** What a person types to use it: `/commit`. */
  readonly use?: string
  /** What it runs or when: a hook's events, a server's command or address. */
  readonly detail?: string
}

export interface Item {
  readonly id: string
  readonly name: string
  readonly source: Source
  readonly root: string
  readonly own: boolean
  readonly installed: boolean
  readonly version?: string
  readonly parts: readonly Part[]
  /** Downloaded by Get plugins: removing it deletes its files. */
  readonly fetched?: true
  /** Not migrated and switched off in its own harness: "Migrate all" leaves it out. */
  readonly enabled?: false
  /** Not migrated, and whether its harness runs it cannot be told, with why: "Migrate all" leaves it out. */
  readonly enabledUnknown?: 'missing' | 'ambiguous' | 'dynamic' | 'escape'
  /** Migrated, but its harness no longer runs it: nothing of it runs until the person keeps or removes it. */
  readonly detached?: { readonly reason: 'uninstalled' | 'switched-off' | 'never-installed' | 'misread'; readonly harness: Source; readonly folderGone: boolean }
  /** The last update its harness made, which the migrated plugin followed. */
  readonly updated?: { readonly harness: Source; readonly from?: string; readonly to?: string; readonly at: string }
  /** It declares `userConfig` options: how many, and the required ones with no value yet. */
  readonly config?: { readonly options: number; readonly unset: readonly string[] }
  readonly description?: string
  readonly author?: string
  readonly homepage?: string
  readonly repository?: string
  readonly license?: string
  /** What reading it noted, problems first. */
  readonly scanNotes?: ReadonlyArray<{ readonly message: string; readonly problem: boolean }>
  /** The same plugin in several harnesses: every copy, the one used first. */
  readonly origins?: readonly Origin[]
  /** Plugins in other harnesses that look like this one but are kept apart. */
  readonly alike?: ReadonlyArray<{ readonly name: string; readonly source: Source; readonly root: string; readonly version?: string }>
}

/** Why copies count as one plugin. */
export type Basis = 'repository' | 'marketplace' | 'content' | 'parts'

/** One copy of a plugin found in several harnesses. */
export interface Origin {
  readonly source: Source
  readonly root: string
  readonly version?: string
  /** The copy migrated, or the one Migrate takes. */
  readonly chosen: boolean
  /** How many of its parts would work here (one that works in part counts half), of how many. */
  readonly works: number
  readonly parts: number
  readonly basis?: Basis
  /** The MCP servers DSH names otherwise once this copy takes over from the one migrated, and so their tools. */
  readonly renamedServers?: readonly ServerRename[]
}

/** An MCP server's name in DSH before and after a switch or a merge. */
export interface ServerRename {
  readonly from: string
  readonly to: string
}

/** A data folder no copy uses any more after a switch or a merge: it stays where it is until the person deletes it. */
export interface DataLeft {
  readonly pluginId: string
  readonly source: string
  readonly path: string
}

/** The other copy that serves a part (`providedBy.sameAs`): DSH's own skill, or a part of another plugin or settings. */
export interface SameAs {
  readonly by: 'dsh' | 'forge'
  readonly name: string
  readonly pluginId?: string
  readonly componentId?: string
  readonly source?: Source
  readonly path?: string
}

/** How the person gets a provider that does not run yet. */
export type ProviderInstall =
  | { readonly kind: 'setting'; readonly where: string }
  | { readonly kind: 'npm'; readonly spec: string }
  | { readonly kind: 'get-plugins'; readonly input: string }
  /** Harness Forge installs it in one step (`installCapability`). */
  | { readonly kind: 'forge'; readonly provider: string }

/** Who provides a capability here: in use (`active`), to install or add (`available`), or there and switched off. */
export interface CapabilityProvider {
  readonly capability: string
  readonly by: 'dsh' | 'forge' | 'adapter' | 'plugin'
  readonly name: string
  readonly status: 'active' | 'available' | 'off'
  readonly detail?: string
  readonly offer?: string
  readonly install?: ProviderInstall
  /** An adapter in use that Harness Forge steps back for: Harness Forge provides it again once the adapter is removed. */
  readonly yields?: true
}

/** A hosted connector's service, with its official MCP server. */
export interface Replacement {
  readonly service: string
  readonly label: string
  readonly url: string
  readonly docs: string
  readonly provider?: CapabilityProvider
}

/** A capability some listed plugin needs, with who provides it and the plugins that need it. */
export interface Capability {
  readonly id: string
  readonly state: 'provided' | 'offered' | 'missing'
  readonly provider?: CapabilityProvider
  readonly plugins: ReadonlyArray<{ readonly id: string; readonly name: string; readonly installed: boolean; readonly parts: readonly string[] }>
  /** Fill with AI can write one adapter for all of them. */
  readonly portable: boolean
}

/** A plugin an older Harness Forge migrated from several harnesses, offered to be merged into `keep`. */
export interface MergeOffer {
  readonly name: string
  readonly basis: Basis
  readonly keep: { readonly id: string; readonly source: Source; readonly version?: string }
  readonly remove: ReadonlyArray<{ readonly id: string; readonly source: Source; readonly version?: string; readonly shared: number; readonly lost: readonly string[]; readonly renamedServers?: readonly ServerRename[] }>
}

/** How far applying migrated plugins has got (at startup, or after a harness changed some). */
export interface Applying {
  readonly done: number
  readonly total: number
}

/** A workspace of open sessions, with its trust and the project parts that wait for it. */
export interface Workspace {
  readonly workspace: string
  readonly trusted: boolean
  readonly sources: readonly string[]
  /** "Not now" was chosen: the banner stays hidden. */
  readonly dismissed: boolean
  readonly waiting: ReadonlyArray<{ readonly componentId: string; readonly kind: Part['kind']; readonly name: string; readonly does: string; readonly message: string }>
}

export interface Harness {
  readonly source: Source
  /** Product name; not translated. */
  readonly label: string
  readonly items: readonly Item[]
  readonly toMigrate: number
}

/** Product names of the built-in dialects; not translated. Others show their id. */
const HARNESS_NAMES: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  'agent-plugins': 'Agent Plugins',
  'agent-skills': 'Agent Skills',
  'gemini-cli': 'Gemini CLI',
  cursor: 'Cursor',
  'copilot-cli': 'GitHub Copilot CLI',
  'kimi-code': 'Kimi Code',
}

export function harnessName(source: Source): string {
  return HARNESS_NAMES[source] ?? source
}

export const STATE_LABEL: Record<PartState, Key> = {
  works: 'stateWorks',
  partial: 'statePartial',
  'needs-port': 'stateNeedsPort',
  unsupported: 'stateUnsupported',
  failed: 'stateFailed',
  inactive: 'stateInactive',
  off: 'stateOff',
  provided: 'stateProvided',
  'needs-settings': 'stateNeedsSettings',
  'needs-configuration': 'stateNeedsConfiguration',
}

/** Reasons for parts a dialect reports without mounting them. Other kinds keep the generic label. */
const UNMAPPED_REASONS = new Map<string, Key>([
  ['gemini-remote-agent', 'reasonGeminiRemoteAgent'],
  ['gemini-policy', 'reasonGeminiPolicy'],
  ['gemini-hooks', 'reasonGeminiHooks'],
  ['gemini-settings', 'reasonGeminiSettings'],
  ['gemini-themes', 'reasonGeminiThemes'],
  ['gemini-tools', 'reasonGeminiTools'],
  ['gemini-plan', 'reasonGeminiPlan'],
  ['gemini-migration', 'reasonGeminiMigration'],
  ['cursor-rule', 'reasonCursorRule'],
  ['cursor-hooks', 'reasonCursorHooks'],
  ['cursor-variables', 'reasonCursorVariables'],
  ['copilot-hooks', 'reasonCopilotHooks'],
  ['copilot-extensions', 'reasonCopilotExtensions'],
  ['copilot-rule', 'reasonCopilotRule'],
  ['copilot-instructions', 'reasonCopilotInstructions'],
  ['kimi-hooks', 'reasonKimiHooks'],
  ['kimi-system-prompt', 'reasonKimiSystemPrompt'],
  ['kimi-session-start', 'reasonKimiSessionStart'],
  ['kimi-skill-instructions', 'reasonKimiSkillInstructions'],
  ['opencode-project-instructions', 'reasonOpenCodeProjectInstructions'],
])

export const REASON_LABEL: Record<ReasonCode, Key | undefined> = {
  'events-never-raised': 'reasonEventsNeverRaised',
  'cannot-block': 'reasonCannotBlock',
  'handlers-inert': 'reasonHandlersInert',
  'output-style': 'reasonOutputStyle',
  'experimental-runtime': 'reasonExperimentalRuntime',
  'no-equivalent-ui': 'reasonNoEquivalentUi',
  'not-mapped': 'reasonNotMapped',
  'hosted-connector': 'reasonHostedConnector',
  'unknown-transport': 'reasonUnknownTransport',
  'disabled-in-plugin': 'reasonDisabledInPlugin',
  'disabled-in-config': 'reasonDisabledInConfig',
  'disabled-in-claude-code': 'reasonDisabledInClaudeCode',
  'needs-chatgpt-sign-in': 'reasonNeedsChatgptSignIn',
  'no-url': 'reasonNoUrl',
  'no-command': 'reasonNoCommand',
  'user-config-undeclared': 'reasonUserConfigUndeclared',
  'user-config-shell-form': 'reasonUserConfigShellForm',
  'run-failed': 'reasonRunFailed',
  'setup-failed': 'reasonSetupFailed',
  unreadable: 'reasonUnreadable',
  'folder-gone': 'reasonFolderGone',
  'not-followed': 'reasonNotFollowed',
  'row-off': 'reasonRowOff',
  'needs-own-settings': 'reasonNeedsOwnSettings',
  'hook-server-missing': 'reasonHookServerMissing',
  'skill-needs-own-settings': 'reasonSkillNeedsOwnSettings',
  'skill-server-missing': 'reasonSkillServerMissing',
  'host-only-tool': 'reasonHostOnlyTool',
  'mentions-tools': 'noteMentionsTools',
  'needs-configuration': 'reasonNeedsConfiguration',
  'app-only': 'reasonAppOnly',
  'needs-capability': 'reasonNeedsCapability',
  'tool-call-failed': 'noteToolCallFailed',
  other: undefined,
}

const KIND_LABEL: Record<string, Key> = {
  skill: 'kindSkill',
  command: 'kindCommand',
  agent: 'kindAgent',
  mcp: 'kindMcp',
  hooks: 'kindHooks',
  code: 'kindCode',
  ui: 'kindUi',
  settings: 'kindSettings',
  other: 'kindOther',
  // A language server held back until its workspace is trusted (the trust banner).
  lsp: 'kindLsp',
}

/** The Harness Forge rows by the name the Host gives them. */
export const ROW_TITLE: Record<string, Key> = {
  skills: 'rowSkills',
  commands: 'rowCommands',
  agents: 'rowAgents',
  hooks: 'rowHooks',
  mcp: 'rowMcp',
  mods: 'rowMods',
  opencode: 'rowOpencode',
  sessions: 'rowSessions',
  context: 'rowContext',
  porter: 'rowPorter',
  statusline: 'rowStatusline',
  lsp: 'rowLsp',
}

export function kindLabel(kind: string, t: TFn): string {
  const key = KIND_LABEL[kind]
  return key !== undefined ? t(key) : kind
}

/** A migrated part that failed to start, as Diagnostics lists it: its kind, name and, for hooks, its events. */
export function mountLabel(mount: { readonly kind: string; readonly name: string; readonly events?: readonly string[] }, t: TFn): string {
  const kind = kindLabel(mount.kind, t)
  return mount.events !== undefined && mount.events.length > 0
    ? fill(t('diagMountEvents'), { kind, name: mount.name, events: mount.events.join(t('listSeparator')) })
    : fill(t('diagMountPart'), { kind, name: mount.name })
}

/** A part that can't fully run in DSH (the Gaps screen lists these). */
export function isGap(part: Part): boolean {
  return part.adapter === undefined && (part.state === 'partial' || part.state === 'needs-port' || part.state === 'unsupported' || part.state === 'failed')
}

/** The states in which a part runs: off, a row that is off, or a gap runs nothing. */
const RUNNING: ReadonlySet<PartState> = new Set(['works', 'partial'])
/** A name whose possessive takes a bare apostrophe in English (superpowers'). */
const ENDS_IN_S = /s$/iu

/** Whether a part acts at the start of a session and runs now. */
function startsWithSession(part: Part): boolean {
  return part.atStart === true && RUNNING.has(part.state)
}

/** The plugins with a running part that acts at the start of a session. */
function startingWithSession(items: readonly Item[]): Item[] {
  return items.filter(item => item.parts.some(startsWithSession))
}

/** Whether a plugin's parts other than those acting at the start of a session already run. */
function othersRun(item: Item): boolean {
  return item.parts.some(part => !startsWithSession(part) && RUNNING.has(part.state))
}

/**
 * That these plugins' SessionStart hooks run only when a new session starts, naming them: the sentence for one,
 * one line listing several. Nothing when none of them has one that runs.
 */
export function sessionStartNote(items: readonly Item[], t: TFn): string | undefined {
  const starting = startingWithSession(items)
  if (starting.length === 0) return undefined
  const others = starting.every(othersRun)
  if (starting.length === 1) {
    const name = itemName(starting[0]!, t)
    const owner = fill(t(ENDS_IN_S.test(name) ? 'possessiveEndingS' : 'possessive'), { name })
    return fill(t(others ? 'startsHookOne' : 'startsHookOneAlone'), { owner })
  }
  return fill(t(others ? 'startsHookMany' : 'startsHookManyAlone'), { names: starting.map(item => itemName(item, t)).join(t('listSeparator')) })
}

/** The plugins that are migrated now but were not before (`before`: the ids of those that were). */
export function newlyMigrated(before: ReadonlySet<string>, items: readonly Item[]): Item[] {
  return items.filter(item => item.installed && !before.has(item.id))
}

/** Parts the person or a row switched off don't count toward a verdict. */
function counted(item: Item): readonly Part[] {
  return item.parts.filter(part => part.state !== 'off' && part.state !== 'inactive' && part.state !== 'provided')
}

export type Verdict = 'works' | 'partly' | 'none'

export function verdictOf(item: Item): { verdict: Verdict; works: number; total: number } {
  const parts = counted(item)
  const works = parts.filter(part => part.state === 'works').length
  const partly = parts.filter(part => part.state === 'partial').length
  const total = parts.length
  const verdict: Verdict = total === 0 || works === total ? 'works' : works + partly === 0 ? 'none' : 'partly'
  return { verdict, works, total }
}

/** Reasons whose specifics are worded into the sentence rather than shown after it. */
const SENTENCE_REASONS: ReadonlySet<ReasonCode> = new Set(['needs-own-settings', 'hook-server-missing', 'skill-needs-own-settings', 'skill-server-missing', 'host-only-tool', 'mentions-tools', 'app-only', 'needs-capability'])

const CAPABILITY_NAME: Readonly<Record<string, Key>> = {
  'status-line': 'capabilityStatusLine',
  'code-intelligence': 'capabilityCodeIntelligence',
  'tool-names': 'capabilityToolNames',
  'computer-use': 'capabilityComputerUse',
  'browser-control': 'capabilityBrowserControl',
  'hosted-connector': 'capabilityHostedConnector',
}

/** A capability's name; one only an adapter knows is shown by its id. */
export function capabilityName(id: string, t: TFn): string {
  const key = CAPABILITY_NAME[id]
  return key !== undefined ? t(key) : id
}

/** Whether a record id is the person's own settings of a harness (`claude-code:user`) rather than a plugin. */
const isOwnSettings = (pluginId: string | undefined): boolean => pluginId?.endsWith(':user') === true

/**
 * Why another copy serves a part, and what happens if it goes: DSH's own skill, the same skill or server of another
 * plugin or of the person's settings, or (`installed` false) the copy that will serve it once migrated.
 */
function SameAsLine({ part, sameAs, installed, t }: { part: Pick<Part, 'kind'>; sameAs: SameAs; installed: boolean; t: TFn }): JSX.Element {
  const shown = useText()
  const harness = harnessName(sameAs.source ?? '')
  const server = part.kind === 'mcp'
  const text = sameAs.by === 'dsh'
    ? fill(t('sameAsDsh'), { path: shown(sameAs.path ?? sameAs.name) })
    : !installed
      ? fill(t('sameAsLater'), { name: sameAs.name, harness })
      : isOwnSettings(sameAs.pluginId)
        ? fill(t(server ? 'sameAsOwnServer' : 'sameAsOwnSkill'), { harness })
        : fill(t(server ? 'sameAsServer' : 'sameAsSkill'), { name: sameAs.name, harness })
  return (
    <>
      <div className="hf-reason">{text}</div>
      {sameAs.by === 'dsh' ? null : <div className="hf-reason hf-faint">{t('sameAsHint')}</div>}
    </>
  )
}

/** A part's reasons in words, with the specifics in small monospace; then its notes. */
export function Reasons({ part, t, installed = true }: { part: Pick<Part, 'reasons'> & Partial<Pick<Part, 'providedBy' | 'notes' | 'kind'>>; t: TFn; installed?: boolean }): JSX.Element | null {
  const shown = useText()
  const provider = part.providedBy
  if (provider?.sameAs !== undefined) return <SameAsLine part={{ kind: part.kind ?? 'skill' }} sameAs={provider.sameAs} installed={installed} t={t} />
  if (provider !== undefined) return (
    <div className="hf-reason">
      {fill(t('providedBy'), { name: provider.name })}
      {provider.adapter !== undefined ? ` · ${fill(t('coveredBy'), { name: provider.adapter })}` : ''}
    </div>
  )
  const notes = part.notes ?? []
  if (part.reasons.length === 0 && notes.length === 0) return null
  return (
    <>
      {[...part.reasons, ...notes].map((reason, index) => {
        const unmapped = reason.code === 'not-mapped' ? UNMAPPED_REASONS.get(reason.detail) : undefined
        if (unmapped !== undefined) return <div key={index} className="hf-reason">{t(unmapped)}</div>
        const lead = REASON_LABEL[reason.code]
        // One failed call says nothing about the part: a quiet note naming the tool, with what it answered.
        if (reason.code === 'tool-call-failed') return (
          <div key={index} className="hf-reason hf-faint">
            {fill(t('noteToolCallFailed'), { tool: reason.tool ?? '' })}{reason.detail.length > 0 ? <> <span className="hf-code">{shown(reason.detail)}</span></> : null}
          </div>
        )
        // A server or tool is worded into the sentence, with the harness and the file of the settings providing it.
        if (lead !== undefined && SENTENCE_REASONS.has(reason.code)) {
          const harness = harnessName(reason.settings?.harness ?? reason.harness ?? '')
          return <div key={index} className={reason.code === 'mentions-tools' ? 'hf-reason hf-faint' : 'hf-reason'}>{fill(t(lead), { server: reason.detail, tool: reason.detail, tools: reason.detail, capability: capabilityName(reason.detail, t).toLowerCase(), harness, file: shown(reason.settings?.file ?? '') })}</div>
        }
        // A row-off detail names the row, which the screens word themselves; a not-followed one the harness, worded here.
        const detail = reason.code === 'row-off' || reason.code === 'not-followed' ? '' : shown(reason.detail)
        return (
          <div key={index} className="hf-reason">
            {lead !== undefined ? <span>{reason.code === 'not-followed' ? fill(t(lead), { harness: harnessName(reason.detail) }) : t(lead)} </span> : null}
            {detail.length > 0 ? <span className="hf-code">{detail}</span> : null}
          </div>
        )
      })}
    </>
  )
}

/** An item's display name: the person's own settings, or the plugin name. */
export function itemName(item: Item, t: TFn): string {
  return item.own ? t('ownSettings') : item.name
}
