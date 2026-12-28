/**
 * The workbench's plain-language view: for each harness (Claude Code, Codex,
 * OpenCode) the person's plugins and own assets, and for each part one of
 * five states with the reason. Levels, plans and receipts stay in the
 * details; this is what a person who never heard of them reads.
 *
 * | State | When |
 * | --- | --- |
 * | `works` | set up in DSH (or covered by an installed adapter) with nothing known missing; `checked` says whether a run here was observed |
 * | `partial` | set up, but something it uses does not carry over, or a run of it failed in part |
 * | `needs-port` | DSH has no equivalent; DSH's creation mode can write an adapter from its brief |
 * | `unsupported` | DSH has no equivalent and none can be written from what the plugin declares |
 * | `failed` | setting it up or running it failed |
 * | `needs-settings` | its hooks call (or a skill declares) an MCP server from the person's own settings of that harness, which are not migrated (or that server is off there) |
 * | `needs-configuration` | it uses a plugin `userConfig` option that is required and has no value yet (or a remote server's URL uses one with none); it starts once the person gives it |
 * | `inactive` | the part of Harness Forge that runs it is switched off |
 * | `off` | the person switched this part off |
 *
 * A part that needs a capability of its host (`capabilities/`) says which (`capability`) and who provides it here
 * (`provider`). Its provider in use stands in for it: the part reads `works`, never `checked`, as for an adapter. A part
 * that only works inside its app (an MCP server bound to it, or hooks that only call such servers) never reads `works`
 * otherwise, and its runs count for nothing: `unsupported` with `app-only` while a provider is offered or off,
 * `needs-port` (Fill with AI for the capability) while there is none. A tool call that returned an error is not
 * evidence that its server does not work: it is a note
 * (`tool-call-failed`) until the tool fails the same way twice in a row (`:repeated`, see `forge/repeated.ts`), which
 * makes the part `partial` in the server's own words while another tool of it has answered, `failed` while none has.
 * A server bound to its app and started anyway is read strictly: each failed call counts, a repeat fails the part.
 *
 * A reason is a code the browser words in the person's language, plus the
 * specifics (event names, the error) as they are. A note is worded the same
 * way but leaves the state as it is: a skill naming tools DSH may not have, a tool whose last call failed. A plugin not
 * migrated yet shows the states its parts would have, predicted from its scan.
 * @module @kirkchinese/harness-forge
 */
import { basename, dirname } from 'node:path'
import type { DetachedReason, InstalledPluginRecord } from '../forge/state.js'
import { hookDependency, skillDependency, type HookDependency, type OwnSettings, type ServerTools } from '../forge/hook-dependency.js'
import { itemDetails, partDetails, type ItemDetails, type PartDetails } from './item-details.js'
import { missingOptions, unsetRequired, userConfigOptions, type UserConfigValue } from '../shared/user-config.js'
import { adapterPackageName, assess, dialects, type ComponentOutcome, type ForeignComponent, type ForeignPlugin, type Gap, type Observation, type PluginIdProblem, type SameAs, type SamenessBasis } from '@kirkchinese/harness-forge-core'
import { capabilitySpec, type CapabilityId, type CapabilityProvider } from '../capabilities/registry.js'
import { capabilityNeed, type CapabilityNeed } from '../capabilities/detect.js'
import { officialServer } from '../capabilities/connectors.js'
import { callOf, countsAsFailure, REPEATED_SIGNAL } from '../forge/repeated.js'

export type PartState = 'works' | 'partial' | 'needs-port' | 'unsupported' | 'failed' | 'inactive' | 'off' | 'provided' | 'needs-settings' | 'needs-configuration'

export type ReasonCode =
  | 'events-never-raised'
  | 'cannot-block'
  | 'handlers-inert'
  | 'output-style'
  | 'experimental-runtime'
  | 'no-equivalent-ui'
  | 'not-mapped'
  | 'hosted-connector'
  | 'unknown-transport'
  | 'disabled-in-plugin'
  | 'disabled-in-config'
  | 'disabled-in-claude-code'
  | 'needs-chatgpt-sign-in'
  | 'no-url'
  | 'no-command'
  | 'user-config-undeclared'
  | 'user-config-shell-form'
  | 'run-failed'
  | 'setup-failed'
  | 'unreadable'
  | 'folder-gone'
  | 'not-followed'
  | 'row-off'
  | 'needs-own-settings'
  | 'hook-server-missing'
  | 'skill-needs-own-settings'
  | 'skill-server-missing'
  | 'host-only-tool'
  | 'mentions-tools'
  | 'needs-configuration'
  | 'app-only'
  | 'needs-capability'
  | 'tool-call-failed'
  | 'other'

/**
 * Why a part is in its state: a code the browser words, and the specifics. A `needs-own-settings` reason names the
 * server in `detail`, and the harness and file of the settings that provide it; a `host-only-tool` reason names the
 * tool, and in `harness` the harness that has it. An `app-only` reason names the server bound to its app in `detail`
 * and that app's harness in `harness`; a `needs-capability` reason names the capability. A `tool-call-failed` note
 * names the tool in `tool` and gives the error in `detail`.
 */
export interface PartReason {
  readonly code: ReasonCode
  readonly detail: string
  readonly settings?: { readonly harness: string; readonly file: string }
  readonly harness?: string
  readonly tool?: string
}

export interface OverviewPart extends PartDetails {
  readonly id: string
  readonly kind: ForeignComponent['kind']
  readonly name: string
  readonly state: PartState
  /** Whether a run in DSH was observed (a `works` part that is only set up says so). */
  readonly checked: boolean
  readonly reasons: readonly PartReason[]
  /** What the person should know that does not change the state (`mentions-tools`, `tool-call-failed`). */
  readonly notes?: readonly PartReason[]
  /** The gap an adapter can close (needs-port, and partial parts an adapter could complete). */
  readonly portGap?: string
  /** The installed adapter that covers this part. */
  readonly adapter?: string
  /**
   * Another part supplies this one; only that part counts toward the overview. A settings entry a plugin supplies, or
   * (`sameAs`) a skill or MCP server another copy of serves: DSH's own skill, or the same part of another migrated plugin
   * or own settings (see `duplicates.ts`).
   */
  readonly providedBy?: { readonly name: string; readonly adapter?: string; readonly sameAs?: SameAs }
  /** It acts when a session starts (see {@link actsAtSessionStart}): a session already open keeps what it started with. */
  readonly atStart?: true
  /** The capability it needs from its host (see `capabilities/detect.ts`). */
  readonly capability?: CapabilityId
  /** Who provides that capability here: in use (`active`), or offered (`available`, `off`). Absent: no one. */
  readonly provider?: CapabilityProvider
  /** A hosted connector: each service's official MCP server, which the person may add in DSH instead. */
  readonly replacements?: readonly ConnectorReplacement[]
  /**
   * An MCP server that only works inside its app: `false` while it is left out (switching the part on starts it
   * anyway, `setPartEnabled`), `true` once started anyway (switching it off leaves it out again).
   */
  readonly startAnyway?: boolean
}

/** The official MCP server that replaces one service of a hosted connector, and who provides it here. */
export interface ConnectorReplacement {
  readonly service: string
  readonly label: string
  readonly url: string
  readonly docs: string
  readonly provider?: CapabilityProvider
}

/** What a part's capability is, and who provides it, as `partOf` reads it. */
export interface PartCapability {
  readonly need: CapabilityNeed
  readonly provider?: CapabilityProvider
  readonly replacements?: readonly ConnectorReplacement[]
  /** The server bound to its app was started anyway: the part runs, and says it only works inside its app. */
  readonly startedAnyway?: true
}

/**
 * How the overview finds what each part needs and who provides it. Without one, needs are read from the plugin and
 * nothing provides them.
 */
export interface CapabilityResolver {
  need(plugin: ForeignPlugin, component: ForeignComponent, settings: ForeignPlugin | undefined): CapabilityNeed | undefined
  /** The provider in use for a capability, else the one offered. */
  provider(capability: CapabilityId): CapabilityProvider | undefined
  /** Who replaces one service of a hosted connector. */
  connector(service: string): CapabilityProvider | undefined
  /** Whether the person started a server that only works inside its app anyway (a record's `startAnyway`). */
  startedAnyway?(componentId: string): boolean
}

/** Needs read from the plugin, provided by no one. */
export const NO_PROVIDERS: CapabilityResolver = {
  need: (plugin, component, settings) => capabilityNeed(plugin, component, { settings }),
  provider: () => undefined,
  connector: () => undefined,
}

/** A capability some listed plugin needs, as the overview lists it. */
export interface OverviewCapability {
  readonly id: CapabilityId
  /** `provided`: a provider is in use; `offered`: one can be installed, added or switched on; `missing`: none here. */
  readonly state: 'provided' | 'offered' | 'missing'
  /** The provider in use, else the one offered. Absent for none, and for hosted connectors (each part has its own). */
  readonly provider?: CapabilityProvider
  /** The plugins that need it, each with the ids of its parts that do. */
  readonly plugins: ReadonlyArray<{ readonly id: string; readonly name: string; readonly installed: boolean; readonly parts: readonly string[] }>
  /** Fill with AI can write one adapter for every plugin here that needs it: there is no provider, and it may. */
  readonly portable: boolean
}

export interface OverviewItem extends ItemDetails {
  readonly id: string
  readonly name: string
  readonly source: string
  readonly root: string
  /** The person's own assets (`~/.claude`, `~/.codex`) rather than a plugin. */
  readonly own: boolean
  readonly installed: boolean
  readonly version?: string
  readonly parts: readonly OverviewPart[]
  readonly counts: Readonly<Record<PartState, number>>
  /** Of the parts that work, how many have run here and been checked. */
  readonly checked: number
  /** Installed from the network ("Get plugins"), not found in a harness's own folders. */
  readonly fetched?: true
  /**
   * Not migrated, and switched off in its own harness (Claude Code `enabledPlugins`, Codex `enabled = false`):
   * listed, but "Migrate all" leaves it out (see {@link migratable}).
   */
  readonly enabled?: false
  /**
   * Not migrated, and whether its harness runs it cannot be told, saying why: an OpenCode plugin whose id its source
   * does not settle, under an entry that switches plugins by id. "Migrate all" leaves it out too.
   */
  readonly enabledUnknown?: PluginIdProblem
  /** Migrated, but its harness no longer runs it (see `forge/follow.ts`): nothing of it runs until kept or removed. */
  readonly detached?: { readonly reason: DetachedReason; readonly harness: string; readonly folderGone: boolean }
  /** The last update its harness made, which the migrated plugin followed. */
  readonly updated?: { readonly harness: string; readonly from?: string; readonly to?: string; readonly at: string }
  /** Parts a fresh read of its folder no longer produced, dropped from the record (see `RederivedRecord`). */
  readonly rederived?: { readonly at: string; readonly dropped: readonly string[] }
  /** It declares `userConfig` options: how many, and the required ones with no value yet (the Configure form). */
  readonly config?: { readonly options: number; readonly unset: readonly string[] }
  /** The same plugin found in several harnesses: every copy, the one migrated (or to migrate) first (see `duplicates.ts`). */
  readonly origins?: readonly ItemOrigin[]
  /** Plugins in other harnesses that look like this one but are not surely the same: kept apart. */
  readonly alike?: ReadonlyArray<Pick<ItemOrigin, 'source' | 'root' | 'version'> & { readonly name: string }>
}

/** One copy of a plugin found in several harnesses ({@link OverviewItem.origins}). */
export interface ItemOrigin {
  readonly source: string
  readonly root: string
  readonly version?: string
  /** The copy migrated, or the one "Migrate" takes: the person's choice, else the one that runs best. */
  readonly chosen: boolean
  /** How many of its parts would work here, a part only limited counting half; and how many it has. */
  readonly works: number
  readonly parts: number
  /** Why the copies are one (see core `identity.ts`): set on the chosen copy. */
  readonly basis?: SamenessBasis
  /**
   * The MCP servers DSH registers under another name when this copy takes over from the one migrated (a Claude Code
   * plugin's is `plugin_<plugin>_<server>`, another harness's keeps its name): their tools get other names. Set on a
   * copy not chosen of a plugin migrated already, when there is one.
   */
  readonly renamedServers?: readonly ServerRename[]
}

/** An MCP server's name in DSH before and after a switch or a merge. */
export interface ServerRename {
  readonly from: string
  readonly to: string
}

/**
 * A plugin migrated more than once, from several harnesses, by an older Harness Forge: offered to be merged into
 * `keep`, never merged without the person. `remove` says what merging removes: each copy, the parts only it has, and how
 * many of its parts `keep` has too.
 */
export interface MergeOffer {
  readonly name: string
  readonly basis: SamenessBasis
  readonly keep: { readonly id: string; readonly source: string; readonly version?: string }
  /** `renamedServers`: the removed copy's MCP servers `keep` has too, under another DSH name (see {@link ItemOrigin.renamedServers}). */
  readonly remove: ReadonlyArray<{ readonly id: string; readonly source: string; readonly version?: string; readonly shared: number; readonly lost: readonly string[]; readonly renamedServers?: readonly ServerRename[] }>
}

/**
 * Whether "Migrate all" takes a plugin: not migrated yet, and surely not switched off in the harness it came from.
 * The one rule for the overview's count, the button's label and the batch itself; a plugin it leaves out can still
 * be migrated on its own.
 */
export function migratable(item: { readonly installed: boolean; readonly enabled?: boolean; readonly enabledUnknown?: PluginIdProblem }): boolean {
  return !item.installed && item.enabled !== false && item.enabledUnknown === undefined
}

export interface OverviewHarness {
  readonly source: string
  /** Product name; not translated. */
  readonly label: string
  readonly items: readonly OverviewItem[]
  readonly counts: Readonly<Record<PartState, number>>
  /** Of the parts that work, how many have run here and been checked. */
  readonly checked: number
  /** How many items "Migrate all" takes ({@link migratable}). */
  readonly toMigrate: number
}

export interface Overview {
  /** What was found on this computer in each harness's own folders. */
  readonly harnesses: readonly OverviewHarness[]
  /** Plugins installed from the network: migrated, but in no harness's folders. */
  readonly fetched: readonly OverviewItem[]
  /** The capabilities the listed plugins need, with who provides each (see {@link OverviewCapability}). */
  readonly capabilities: readonly OverviewCapability[]
  /** Plugins migrated twice, offered to be merged (see `duplicates.ts`); absent when there are none. */
  readonly merges?: readonly MergeOffer[]
}

/** An installed adapter and the parts it brings: plugin name and component name of the original. */
export interface AdapterCoverage {
  readonly name: string
  readonly ports: ReadonlyArray<{ readonly plugin: string; readonly component: string }>
  /** The capabilities it provides to every plugin that needs them (`harnessForge.provides`). */
  readonly provides?: readonly string[]
  /** Its package directory (a local install's source directory). */
  readonly dir?: string
}

/** The installed adapter that covers a part: one declaring it in `harnessForge.ports`, or named for it (`adapterPackageName`). */
export function coveringAdapter(plugin: Pick<ForeignPlugin, 'name'>, component: Pick<ForeignComponent, 'name'>, adapters: readonly AdapterCoverage[]): string | undefined {
  return adapters.find(adapter =>
    adapter.name === adapterPackageName(plugin, component) || adapter.ports.some(port => port.plugin === plugin.name && port.component === component.name))?.name
}

/** Harnesses always shown, found or not; other dialects only when they found something. */
const ALWAYS_SHOWN: ReadonlySet<string> = new Set(['claude-code', 'codex', 'opencode'])

function emptyCounts(): Record<PartState, number> {
  return { works: 0, partial: 0, 'needs-port': 0, unsupported: 0, failed: 0, inactive: 0, off: 0, provided: 0, 'needs-settings': 0, 'needs-configuration': 0 }
}

/** The specifics after "…: " in a gap summary (event or handler names), else the summary. */
function specifics(summary: string): string {
  const at = summary.indexOf(': ')
  return at >= 0 ? summary.slice(at + 2) : summary
}

/** Why a part DSH does not run was left out: the code its own configuration or approval gave, else what the outcome said. */
function skippedReason(component: ForeignComponent, outcome: ComponentOutcome | undefined): { code: ReasonCode; detail: string } {
  const by = outcome?.skippedBy === 'same-as' ? undefined : outcome?.skippedBy
  const code = by ?? (component.kind === 'mcp' ? component.notStarted?.code : undefined)
  return code !== undefined ? { code, detail: '' } : { code: 'other', detail: outcome?.message ?? '' }
}

function reasonOf(gap: Gap, component?: ForeignComponent): { code: ReasonCode; detail: string } {
  switch (gap.kind) {
    case 'unsupported-event': return { code: 'events-never-raised', detail: specifics(gap.summary) }
    case 'semantic-difference': return gap.id.endsWith(':output-style') ? { code: 'output-style', detail: '' } : { code: 'cannot-block', detail: specifics(gap.summary) }
    case 'unsupported-handler': return { code: 'handlers-inert', detail: specifics(gap.summary) }
    case 'missing-host-api': return { code: 'experimental-runtime', detail: gap.detail }
    case 'ui-surface': return { code: 'no-equivalent-ui', detail: '' }
    case 'unsupported-component': return { code: 'not-mapped', detail: gap.summary.replace(/ is not mapped to DSH$/u, '') }
    case 'unsupported-transport': return { code: 'unknown-transport', detail: '' }
    case 'external-requirement': return component?.kind === 'mcp' && component.notStarted !== undefined ? skippedReason(component, undefined) : { code: 'other', detail: gap.summary }
    case 'runtime-failure': return { code: 'setup-failed', detail: gap.summary }
    // The handlers that do not start, each named by the options it uses; the other handlers of the file run.
    case 'other': {
      const code = gap.id.endsWith(':undeclared-option') ? 'user-config-undeclared' as const : gap.id.endsWith(':shell-form-option') ? 'user-config-shell-form' as const : undefined
      return component?.kind === 'hooks' && code !== undefined
        ? { code, detail: [...new Set((component.blockedHandlers ?? []).filter(handler => handler.code === code).flatMap(handler => handler.options))].join(', ') }
        : { code: 'other', detail: gap.summary }
    }
    default: return { code: 'other', detail: gap.summary }
  }
}

/** Gaps an adapter written in DSH's creation mode can close: the parts the overview says need an adapter. */
export function portable(gap: Gap): boolean {
  return gap.kind === 'ui-surface' || gap.kind === 'unsupported-component' || gap.kind === 'unsupported-event' || gap.kind === 'unsupported-handler'
}

/** The hook event DSH raises once as a session starts. */
const SESSION_START_EVENT = 'SessionStart'

/**
 * Whether a part acts only when a session starts: a SessionStart hook runs once as the session begins, so a session
 * already open does not get it. Everything else takes effect at once: skills, commands, agents and MCP tools are
 * looked up when they are used, the other hooks run at their events, and system-prompt sections (output styles,
 * Codex's global instructions, instruction files) are read again at every step, because DSH assembles the system
 * prompt once per step (dsh-system-prompt: "The agent loop calls `assemble(context)` once per proposed step").
 */
export function actsAtSessionStart(component: ForeignComponent): boolean {
  return component.kind === 'hooks' && component.events.includes(SESSION_START_EVENT)
}

/**
 * The state of one part, from what happened when it was set up and run (or, before migration, from its gaps).
 * @param capability - what it needs from its host and who provides that here (see {@link CapabilityResolver}).
 */
export function partOf(component: ForeignComponent, gaps: readonly Gap[], outcome: ComponentOutcome | undefined, adapter: string | undefined, off = false, dependency?: HookDependency, unset: readonly string[] = [], capability?: PartCapability): OverviewPart {
  const stated = stateOfPart(component, gaps, outcome, adapter, off, dependency, unset, capability)
  const notes = stated.state === 'off' || stated.adapter !== undefined ? [] : [...stated.notes ?? [], ...dependencyNotes(dependency)]
  const part = withCapability(notes.length > 0 ? { ...stated, notes } : stated, stated.state === 'off' || stated.adapter !== undefined ? undefined : capability)
  return actsAtSessionStart(component) ? { ...part, atStart: true } : part
}

/** A part with its capability and who provides it. */
function withCapability(part: OverviewPart, capability: PartCapability | undefined): OverviewPart {
  if (capability === undefined) return part
  return {
    ...part,
    capability: capability.need.capability,
    ...(capability.provider !== undefined ? { provider: capability.provider } : {}),
    ...((capability.replacements ?? []).length > 0 ? { replacements: capability.replacements } : {}),
  }
}

/** The harness whose app a bound server belongs to, as a reason names it. */
const APP_HARNESS: Readonly<Record<NonNullable<CapabilityNeed['bound']>['app'], string>> = { 'codex-app': 'codex' }

/** What a part depends on, as the dependency model finds it: a hooks part's servers, a skill's servers and tools. */
export function dependencyOf(plugin: ForeignPlugin, component: ForeignComponent, settings: OwnSettings, serverTools?: ServerTools): HookDependency | undefined {
  if (component.kind === 'hooks') return hookDependency(plugin, component, settings)
  if (component.kind === 'skill') return skillDependency(plugin, component, settings, serverTools)
  return undefined
}

/** The notes a dependency gives: the names a skill mentions that DSH may not have. */
export function dependencyNotes(dependency: HookDependency | undefined): PartReason[] {
  return (dependency?.mentions ?? []).length > 0 ? [{ code: 'mentions-tools', detail: dependency!.mentions!.join(', ') }] : []
}

/** Whether a dependency changes a part's state; one that only notes mentions does not. */
function blocks(dependency: HookDependency | undefined): dependency is HookDependency {
  return dependency !== undefined && (dependency.missing.length > 0 || dependency.needsSettings.length > 0 || (dependency.hostOnly ?? []).length > 0)
}

/**
 * The reasons a part's dependency gives: the servers no one provides, then those the person's settings would, then a
 * skill's host-only tools. A skill's servers are the ones it declares, worded as such.
 */
export function dependencyReasons(dependency: HookDependency, kind: ForeignComponent['kind'] = 'hooks'): PartReason[] {
  const skill = kind === 'skill'
  return [
    ...dependency.missing.map(server => ({ code: skill ? 'skill-server-missing' as const : 'hook-server-missing' as const, detail: server })),
    ...dependency.needsSettings.map(server => ({ code: skill ? 'skill-needs-own-settings' as const : 'needs-own-settings' as const, detail: server, settings: { harness: dependency.harness, file: dependency.file } })),
    ...(dependency.hostOnly ?? []).map(({ tool, harness }) => ({ code: 'host-only-tool' as const, detail: tool, harness })),
  ]
}

function stateOfPart(component: ForeignComponent, gaps: readonly Gap[], outcome: ComponentOutcome | undefined, adapter: string | undefined, off: boolean, dependency: HookDependency | undefined, unset: readonly string[], capability: PartCapability | undefined): OverviewPart {
  const own = gaps.filter(gap => gap.componentId === component.id && gap.kind !== 'license' && gap.kind !== 'runtime-failure')
  const base = { id: component.id, kind: component.kind, name: component.name }
  if (off) return { ...base, state: 'off', checked: false, reasons: [] }
  // Another copy of the same part serves it: DSH's own skill, or the same part of another migrated plugin.
  if (outcome?.status === 'skipped' && outcome.skippedBy === 'same-as' && outcome.sameAs !== undefined) {
    return { ...base, state: 'provided', checked: false, reasons: [], providedBy: { name: outcome.sameAs.name, sameAs: outcome.sameAs } }
  }
  // An installed adapter brings the part; nothing here has seen it run, so it is not `checked`.
  if (adapter !== undefined) return { ...base, state: 'works', checked: false, reasons: [], adapter }
  const need = capability?.need.capability === 'tool-names' ? undefined : capability?.need
  const provider = capability?.provider
  // While a provider is there, even off or only offered, it is reused rather than another adapter written.
  const gapPort = own.find(portable)?.id
  const portGap = provider !== undefined && need !== undefined ? undefined
    : gapPort ?? (need !== undefined && capabilitySpec(need.capability)?.portable === true ? `${component.id}:capability` : undefined)
  const port = portGap !== undefined ? { portGap } : {}
  // Its capability's provider stands in for it, as an adapter would; nothing here has seen it do so.
  if (need !== undefined && provider?.status === 'active') return { ...base, state: 'works', checked: false, reasons: [] }
  // It only works inside its app: what it ran here says nothing, and only a provider of its capability can stand in.
  if (need?.bound !== undefined) {
    const appOnly: PartReason = { code: 'app-only', detail: need.bound.server, harness: APP_HARNESS[need.bound.app] }
    const started = capability?.startedAnyway === true
    const switchable = component.kind === 'mcp' ? { startAnyway: started } : {}
    // Started anyway: it runs, works in part at best, and says why.
    if (started) {
      const runs = stateOfRuns(component, [], outcome, undefined, [], port, true)
      return { ...runs, ...switchable, state: runs.state === 'failed' || runs.state === 'inactive' || runs.state === 'off' ? runs.state : 'partial', reasons: [appOnly, ...runs.reasons] }
    }
    return { ...base, ...switchable, state: portGap !== undefined ? 'needs-port' : 'unsupported', checked: false, reasons: [appOnly], ...port }
  }
  // A Codex app is a connector OpenAI hosts and signs in to; nothing local can stand in for it, but the service's own server can.
  if (component.kind === 'other' && component.originalKind === 'app-connector') {
    return { ...base, state: 'unsupported', checked: false, reasons: [{ code: 'hosted-connector', detail: '' }] }
  }
  const stated = stateOfRuns(component, own, outcome, dependency, unset, port)
  // A skill, command or agent that calls what DSH does not provide here is still read, so it works in part.
  if (need !== undefined && (component.kind === 'skill' || component.kind === 'command' || component.kind === 'agent') && (stated.state === 'works' || stated.state === 'partial')) {
    return { ...stated, ...port, state: 'partial', checked: false, reasons: [...stated.reasons, { code: 'needs-capability', detail: need.capability }] }
  }
  return stated
}

/**
 * The state from its set-up and runs, once nothing it needs from its host stands in its way.
 * @param strict - every failed run counts, a tool's single failed call too (a server bound to its app, started anyway).
 */
function stateOfRuns(component: ForeignComponent, own: readonly Gap[], outcome: ComponentOutcome | undefined, dependency: HookDependency | undefined, unset: readonly string[], port: { readonly portGap?: string }, strict = false): OverviewPart {
  const base = { id: component.id, kind: component.kind, name: component.name }
  const portGap = port.portGap
  // The detail is the row that is off (`skills`, `mcp`, …), for the browser to name.
  if (outcome?.status === 'inactive') return { ...base, state: 'inactive', checked: false, reasons: [{ code: 'row-off', detail: /the (\S+) row is off/u.exec(outcome.message ?? '')?.[1] ?? '' }] }
  // It waits for options nobody gave yet: computed from the values as they are now, so it clears as they are saved.
  if (unset.length > 0) return { ...base, state: 'needs-configuration', checked: false, reasons: [{ code: 'needs-configuration', detail: unset.join(', ') }] }
  // Its hooks call servers that are not there: what is missing says why it does not work, before any run that failed
  // for that reason. A server no one provides is a gap nothing here can fill; one in the person's settings waits for
  // them, and the part works once they are migrated (this is computed afresh each time, never stored). A skill is
  // still read and offered without what it declares or calls, so it works in part.
  if (blocks(dependency)) {
    const reasons = dependencyReasons(dependency, component.kind)
    const lacking = dependency.missing.length > 0 || (dependency.hostOnly ?? []).length > 0
    const state: PartState = !lacking ? 'needs-settings' : component.kind === 'skill' ? 'partial' : 'unsupported'
    return { ...base, state, checked: false, reasons }
  }
  const runs = (outcome?.observations ?? []).filter(item => !item.signal.endsWith(REPEATED_SIGNAL))
  const repeated = (outcome?.observations ?? []).filter(item => item.signal.endsWith(REPEATED_SIGNAL))
  // The ledger failed it for runs none of which counts here: it read them strictly too (`forge/repeated.ts`).
  const strictly = strict || (outcome?.status === 'failed' && repeated.length === 0 && runs.some(item => !item.ok) && !runs.some(item => countsAsFailure(item)))
  const failedRuns = runs.filter(item => countsAsFailure(item, strictly))
  const notes = strictly ? [] : lastCallNotes(runs, repeated)
  const noted = notes.length > 0 ? { notes } : {}
  // Failed when set up (no failed runs recorded).
  if (outcome?.status === 'failed' && failedRuns.length === 0 && repeated.length === 0) return { ...base, state: 'failed', checked: true, reasons: [{ code: 'setup-failed', detail: outcome.message ?? '' }], ...port }
  if (failedRuns.length > 0 || repeated.length > 0) {
    // Failed in its runs: some of them (partly works) or all (error). A tool that fails the same way every time works
    // in part while another tool of its server answers, and fails the part while none does; read strictly, it fails it.
    const details = [...new Set([...repeated, ...failedRuns].map(item => item.detail ?? item.signal))]
    const runReasons = details.map(detail => ({ code: 'run-failed' as const, detail }))
    const allFailed = failedRuns.length > 0 && failedRuns.length === runs.length
    const alone = strictly ? repeated.length > 0 : repeated.some(item => !otherToolAnswered(runs, item.signal.slice(0, -REPEATED_SIGNAL.length)))
    return { ...base, state: allFailed || alone ? 'failed' : 'partial', checked: true, reasons: runReasons, ...noted, ...port }
  }
  const blocking = own.find(gap => gap.kind === 'ui-surface' || gap.kind === 'unsupported-component' || gap.kind === 'unsupported-transport' || gap.kind === 'external-requirement')
  if (blocking !== undefined || outcome?.status === 'skipped') {
    const reasons = blocking !== undefined ? [reasonOf(blocking, component)] : [skippedReason(component, outcome)]
    return { ...base, state: portGap !== undefined ? 'needs-port' : 'unsupported', checked: false, reasons, ...port }
  }
  const verified = outcome?.status === 'verified'
  // A verified code runtime has shown the API it needs is there.
  const reasons = own.filter(gap => !(verified && gap.kind === 'missing-host-api')).map(gap => reasonOf(gap, component))
  if (reasons.length > 0) return { ...base, state: 'partial', checked: verified, reasons, ...noted, ...port }
  return { ...base, state: 'works', checked: verified, reasons: [], ...noted }
}

/** The tools whose last call failed, not twice the same way, as notes: their server answered, so they leave the state. */
function lastCallNotes(runs: readonly Observation[], repeated: readonly Observation[]): PartReason[] {
  const repeating = new Set(repeated.map(item => item.signal.slice(0, -REPEATED_SIGNAL.length)))
  return runs.flatMap((item) => {
    const tool = callOf(item.signal)
    return tool !== undefined && !item.ok && !repeating.has(item.signal) ? [{ code: 'tool-call-failed' as const, detail: item.detail ?? '', tool }] : []
  })
}

/** Whether a tool of the server other than the one this signal records has answered its last call. */
function otherToolAnswered(runs: readonly Observation[], signal: string): boolean {
  return runs.some(item => item.ok && item.signal !== signal && callOf(item.signal) !== undefined)
}

/**
 * What one part needs from its host and who provides it. A hosted connector is replaced service by service, each by
 * its own official server where one is documented: provided once every service's server is in use.
 */
export function partCapability(capabilities: CapabilityResolver, plugin: ForeignPlugin, component: ForeignComponent, settings: ForeignPlugin | undefined): PartCapability | undefined {
  const need = capabilities.need(plugin, component, settings)
  if (need === undefined) return undefined
  if (need.capability !== 'hosted-connector') {
    const provider = capabilities.provider(need.capability)
    return { need, ...(provider !== undefined ? { provider } : {}) }
  }
  const replacements = (need.services ?? []).flatMap((service): ConnectorReplacement[] => {
    const official = officialServer(service)
    if (official === undefined) return []
    const provider = capabilities.connector(service)
    return [{ service, label: official.label, url: official.url, docs: official.docs, ...(provider !== undefined ? { provider } : {}) }]
  })
  // Every service it names replaced and in use, or the first replacement there is to offer.
  const covered = replacements.length > 0 && replacements.length === (need.services ?? []).length && replacements.every(item => item.provider?.status === 'active')
  const provider = covered ? replacements[0]!.provider : replacements.find(item => item.provider !== undefined && item.provider.status !== 'active')?.provider
  return { need, ...(provider !== undefined ? { provider } : {}), replacements }
}

/** One plugin or own-assets root, installed (with outcomes) or only discovered. */
export function itemOf(
  plugin: ForeignPlugin,
  record: { readonly outcomes?: readonly ComponentOutcome[]; readonly compat?: { readonly gaps: readonly Gap[] }; readonly disabled?: readonly string[]; readonly startAnyway?: readonly string[] } | undefined,
  adapters: readonly AdapterCoverage[] = [],
  settings: OwnSettings = { plugin: undefined },
  saved: Readonly<Record<string, UserConfigValue>> = {},
  /** The tools its mounted MCP servers registered, where known (see `McpApi.serverTools`). */
  serverTools?: ServerTools,
  /** What each part needs from its host and who provides it here. */
  capabilities: CapabilityResolver = NO_PROVIDERS,
): OverviewItem {
  const gaps = record?.compat?.gaps ?? assess(plugin).gaps
  const outcomes = new Map((record?.outcomes ?? []).map(outcome => [outcome.componentId, outcome]))
  const coveredBy = (component: ForeignComponent): string | undefined => coveringAdapter(plugin, component, adapters)
  const disabled = new Set(record?.disabled ?? [])
  const declared = userConfigOptions(plugin.manifest)
  const unsetOptions = unsetRequired(declared, saved)
  const unsetOf = (component: ForeignComponent): string[] => component.kind === 'other' && component.originalKind === 'user-config' ? unsetOptions : missingOptions(plugin, component, declared, saved)
  const startedAnyway = (componentId: string): boolean => record?.startAnyway?.includes(componentId) === true || capabilities.startedAnyway?.(componentId) === true
  const capabilityOfPart = (component: ForeignComponent): PartCapability | undefined => {
    const found = partCapability(capabilities, plugin, component, settings.plugin)
    return found?.need.bound !== undefined && startedAnyway(found.need.bound.componentId) ? { ...found, startedAnyway: true } : found
  }
  const parts = plugin.components.map(component => ({ ...partDetails(component), ...partOf(component, gaps, outcomes.get(component.id), coveredBy(component), disabled.has(component.id), dependencyOf(plugin, component, settings, serverTools), unsetOf(component), capabilityOfPart(component)) }))
  const counts = emptyCounts()
  for (const part of parts) counts[part.state]++
  return {
    id: plugin.id,
    name: plugin.displayName ?? plugin.name,
    source: plugin.source,
    root: plugin.root,
    own: plugin.manifest['scope'] === 'user',
    installed: record !== undefined,
    ...(plugin.version !== undefined ? { version: plugin.version } : {}),
    ...itemDetails(plugin),
    parts,
    counts,
    checked: parts.filter(part => part.state === 'works' && part.checked).length,
    ...(declared.length > 0 ? { config: { options: declared.length, unset: unsetOptions } } : {}),
  }
}

/** An installed plugin whose files can no longer be read: every recorded part is an error, with the reason. */
export function unreadableItemOf(record: { readonly id: string; readonly name: string; readonly displayName?: string; readonly source: string; readonly root: string; readonly version?: string; readonly components: ReadonlyArray<{ readonly kind: string; readonly name: string }> }, error: string, code: 'unreadable' | 'folder-gone' = 'unreadable'): OverviewItem {
  const parts: OverviewPart[] = record.components.map((component, index) => ({
    id: `${record.id}:${String(index)}`,
    kind: component.kind as ForeignComponent['kind'],
    name: component.name,
    state: 'failed',
    checked: true,
    reasons: [{ code, detail: error }],
  }))
  const counts = emptyCounts()
  counts.failed = parts.length
  return {
    id: record.id,
    name: record.displayName ?? record.name,
    source: record.source,
    root: record.root,
    own: record.id.endsWith(':user'),
    installed: true,
    ...(record.version !== undefined ? { version: record.version } : {}),
    parts,
    counts,
    checked: 0,
  }
}

/**
 * A migrated item as its harness install has it: a detached one's parts (but those the person switched off, or that
 * could not be withdrawn) do not run, saying so; an updated one says from which version.
 */
export function followedItemOf(item: OverviewItem, record: Pick<InstalledPluginRecord, 'harnessInstall' | 'detached' | 'harnessUpdate' | 'rederived' | 'root'> | undefined, folderGone: boolean): OverviewItem {
  const harness = record?.harnessInstall?.harness ?? item.source
  const updated = {
    ...(record?.harnessUpdate === undefined ? {} : { updated: { harness, ...record.harnessUpdate } }),
    ...(record?.rederived === undefined ? {} : { rederived: record.rederived }),
  }
  if (record?.detached === undefined) return { ...item, ...updated }
  const parts = item.parts.map((part): OverviewPart => part.state === 'off' || part.state === 'failed' ? part : { ...part, state: 'inactive', checked: false, reasons: [{ code: 'not-followed', detail: harness }] })
  const counts = emptyCounts()
  for (const part of parts) counts[part.state]++
  return { ...item, ...updated, parts, counts, checked: 0, detached: { reason: record.detached.reason, harness, folderGone } }
}

/**
 * Installed plugins that genuinely share a name are told apart in plain words, the same way wherever they are listed:
 * `name (where it came from)`, and the folder it is in when that is the same too. A plugin with a name of its own is
 * shown as it is: the suffix the ledger gives its id is never part of what people read.
 */
export function qualifyDuplicateNames<T extends OverviewItem>(items: readonly T[]): T[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    if (!item.installed) continue
    groups.set(item.name.toLowerCase(), [...groups.get(item.name.toLowerCase()) ?? [], item])
  }
  const qualified = new Map<T, string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const origin = (item: T): string => (item.fetched === true ? 'network' : item.source)
    const unique = new Set(group.map(origin)).size === group.length
    for (const item of group) qualified.set(item, `${item.name} (${unique ? origin(item) : `${origin(item)}, ${basename(dirname(item.root))}`})`)
  }
  return items.map(item => (qualified.has(item) ? { ...item, name: qualified.get(item)! } : item))
}

/** Group items by harness, in dialect order: own assets first, then installed plugins, then the rest by name; those fetched from the network apart. */
export function overviewOf(items: readonly OverviewItem[], link?: { readonly settingsId: string; readonly providerId: string; readonly name: string }): Overview {
  const provider = link === undefined ? undefined : items.flatMap(item => item.parts).find(part => part.id === link.providerId)
  if (link !== undefined && provider !== undefined) {
    items = items.map(item => {
      const settings = item.parts.find(part => part.id === link.settingsId)
      if (settings === undefined) return item
      const counts = { ...item.counts, [settings.state]: item.counts[settings.state] - 1 }
      const alias: OverviewPart = {
        id: settings.id, kind: settings.kind, name: settings.name,
        state: 'provided', checked: provider.checked, reasons: [],
        providedBy: { name: link.name, ...(provider.adapter !== undefined ? { adapter: provider.adapter } : {}) },
      }
      return { ...item, parts: item.parts.map(part => part === settings ? alias : part), counts, checked: item.checked - Number(settings.state === 'works' && settings.checked) }
    })
  }
  const capabilities = capabilitiesOf(items)
  const fetched = items.filter(item => item.fetched === true).sort((a, b) => a.name.localeCompare(b.name, 'en'))
  items = items.filter(item => item.fetched !== true)
  const known = dialects().map(dialect => ({ source: dialect.id, label: dialect.label }))
  const unknown = [...new Set(items.map(item => item.source))].filter(source => !known.some(dialect => dialect.source === source)).map(source => ({ source, label: source }))
  return {
    harnesses: [...known, ...unknown].flatMap(({ source, label }) => {
      const own = items.filter(item => item.source === source)
        .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name, 'en'))
      if (own.length === 0 && !ALWAYS_SHOWN.has(source)) return []
      const counts = emptyCounts()
      for (const item of own) for (const state of Object.keys(counts) as PartState[]) counts[state] += item.counts[state]
      const checked = own.reduce((sum, item) => sum + item.checked, 0)
      return [{ source, label, items: own, counts, checked, toMigrate: own.filter(migratable).length }]
    }),
    fetched,
    capabilities,
  }
}

/**
 * The capabilities the items' parts need, in the order first needed, each with the plugins that need it and who
 * provides it (every part of one capability has the same provider, but for hosted connectors, replaced service by
 * service). A part the person switched off needs nothing.
 */
export function capabilitiesOf(items: readonly OverviewItem[]): OverviewCapability[] {
  const byId = new Map<CapabilityId, { provider?: CapabilityProvider; plugins: Array<{ id: string; name: string; installed: boolean; parts: string[] }>; parts: OverviewPart[] }>()
  for (const item of items) {
    for (const part of item.parts) {
      if (part.capability === undefined || part.state === 'off') continue
      const entry = byId.get(part.capability) ?? { plugins: [], parts: [] }
      byId.set(part.capability, entry)
      if (entry.provider === undefined && part.provider !== undefined && part.capability !== 'hosted-connector') entry.provider = part.provider
      entry.parts.push(part)
      const plugin = entry.plugins.find(other => other.id === item.id)
      if (plugin !== undefined) plugin.parts.push(part.id)
      else entry.plugins.push({ id: item.id, name: item.name, installed: item.installed, parts: [part.id] })
    }
  }
  return [...byId].map(([id, entry]): OverviewCapability => {
    const providers = entry.parts.map(part => part.provider)
    const state: OverviewCapability['state'] = providers.every(provider => provider?.status === 'active')
      ? 'provided'
      : providers.some(provider => provider !== undefined && provider.status !== 'active') ? 'offered' : 'missing'
    return {
      id,
      state,
      ...(entry.provider !== undefined ? { provider: entry.provider } : {}),
      plugins: entry.plugins,
      portable: entry.provider === undefined && capabilitySpec(id)?.portable === true,
    }
  })
}
