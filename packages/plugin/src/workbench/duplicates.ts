/**
 * The same plugin, skill or MCP server found more than once, as the workbench shows it (the rules are core's
 * `identity.ts`):
 *
 * - **Discovery** lists a plugin found in several harnesses once, with every copy in `origins`: the copy migrated, else
 *   the one the person chose (`HarnessSettings.origins`), else the one that runs best. "Migrate all" of a harness takes
 *   the items listed under it, so a plugin is migrated once, from that copy. Plugins that only look alike stay apart,
 *   each naming the other in `alike`.
 * - **Parts** a copy of which elsewhere already serves (the same skill or MCP server of another migrated plugin or own
 *   settings, a server under the same DSH name) are not mounted (the ledger's `twinOf`) and read as `provided`. A
 *   plugin not migrated yet shows the same prediction, the harnesses taken in their order. A skill DSH loads itself
 *   stays mounted (the skills row hides it while DSH's copy exists) and only reads as `provided`, here.
 * - **Plugins migrated twice** by an older Harness Forge are offered to be merged ({@link mergeOffers}), never merged
 *   without the person.
 * - **Server names** in DSH follow the harness (`plugin_<plugin>_<server>` for a Claude Code plugin's server, the
 *   server's own name for another's), so a switch or a merge can rename a server and its tools: `renamedServers` says
 *   so where it happens.
 * @module @kirkchinese/harness-forge
 */
import { resolve } from 'node:path'
import { dialects, groupSame, instructionsText, isInstructions, normalizedText, type DiscoveredPlugin, type ForeignComponent, type ForeignPlugin, type SameAs } from '@kirkchinese/harness-forge-core'
import { dshServerNames, twinKey, type DuplicateSet } from '../forge/ledger.js'
import type { ItemOrigin, MergeOffer, OverviewItem, OverviewPart, PartState, ServerRename } from './overview.js'

/** A discovered plugin with whether it is migrated, and as which record. */
export type Found = DiscoveredPlugin & { readonly installed: boolean; readonly installedAs?: string }

/** What discovery lists: one item per plugin, its copies in other harnesses in `origins`. */
export type Listed = Omit<Found, 'identity'> & {
  readonly origins?: readonly ItemOrigin[]
  readonly alike?: ReadonlyArray<Pick<ItemOrigin, 'source' | 'root' | 'version'> & { readonly name: string }>
}

/**
 * Group what discovery found into one item per plugin. The item listed is the copy migrated (the first, when an older
 * Harness Forge migrated several: see {@link mergeOffers}), else the one `chosen` names by harness, else the one that
 * runs best. The person's own assets are never grouped: their parts are compared one by one.
 */
export function groupDiscovered(found: readonly Found[], chosen: Readonly<Record<string, string>> = {}): Listed[] {
  const strip = ({ identity: _identity, ...rest }: Found): Omit<Found, 'identity'> => rest
  const grouped = found.filter(item => item.identity !== undefined && item.origin !== 'user')
  const groupedSet = new Set(grouped)
  // Of copies that run alike, the harness listed first (Claude Code, then Codex, …) is taken.
  const order = dialects().map(dialect => dialect.id as string)
  const rank = (source: string): number => (order.includes(source) ? order.indexOf(source) : order.length)
  const groups = groupSame([...grouped].sort((a, b) => rank(a.source) - rank(b.source)), item => item.identity!, item => item.source)
  const shown = new Map<Found, Listed>()
  for (const group of groups) {
    const name = group.members[0]!.identity!.name
    const pick = group.members.find(item => item.installed)
      ?? group.members.find(item => chosen[name] === item.source)
      ?? group.members[0]!
    const origins: ItemOrigin[] | undefined = group.members.length < 2 ? undefined : group.members.map((item) => {
      // Choosing this copy switches the plugin migrated already to it.
      const renamed = pick.installed && item !== pick ? renamedServers(dshServerNames(pick, pick.identity!), dshServerNames(item, item.identity!)) : []
      return {
        source: item.source,
        root: item.root,
        ...(item.version !== undefined ? { version: item.version } : {}),
        chosen: item === pick,
        works: item.identity!.works,
        parts: item.identity!.parts.length,
        ...(item === pick && group.basis !== undefined ? { basis: group.basis } : {}),
        ...(renamed.length > 0 ? { renamedServers: renamed } : {}),
      }
    })
    const alike = group.alike.map(item => ({ source: item.source, root: item.root, name: item.name, ...(item.version !== undefined ? { version: item.version } : {}) }))
    shown.set(pick, { ...strip(pick), ...(origins !== undefined ? { origins } : {}), ...(alike.length > 0 ? { alike } : {}) })
  }
  return found.flatMap((item) => {
    if (!groupedSet.has(item)) return [strip(item)]
    const listed = shown.get(item)
    return listed === undefined ? [] : [listed]
  })
}

/** The listed item a plugin root belongs to: its own, or the one whose copies include it. */
export function listedFor(listed: readonly Listed[], root: string): Listed | undefined {
  const at = resolve(root)
  return listed.find(item => resolve(item.root) === at || item.origins?.some(origin => resolve(origin.root) === at) === true)
}

/**
 * Mark the skills and MCP servers of plugins not migrated yet that another copy would serve: one migrated or loaded by
 * DSH (`served`, the ledger's rule), else the same part of an earlier item, the harnesses in their order and own assets
 * first, as "Migrate all" from the top takes them. A part the person cannot use anyway (off, failed) claims nothing. Of
 * a migrated plugin, only the skills DSH loads itself are marked: the rest the ledger's outcomes say.
 */
export function markTwins(items: readonly OverviewItem[], plugins: ReadonlyMap<OverviewItem, ForeignPlugin>, served: (plugin: ForeignPlugin, component: ForeignComponent) => SameAs | undefined): OverviewItem[] {
  const order = dialects().map(dialect => dialect.id as string)
  const rank = (item: OverviewItem): number => (order.includes(item.source) ? order.indexOf(item.source) : order.length)
  const pending = items.filter(item => plugins.has(item)).sort((a, b) => rank(a) - rank(b) || Number(b.own) - Number(a.own))
  const claimed = new Map<string, SameAs>()
  const marked = new Map<OverviewItem, OverviewItem>()
  for (const item of pending) {
    const plugin = plugins.get(item)!
    const components = new Map(plugin.components.map(component => [component.id, component]))
    let changed = false
    const parts = item.parts.map((part): OverviewPart => {
      const component = components.get(part.id)
      if (component === undefined || (component.kind !== 'skill' && component.kind !== 'mcp')) return part
      if (item.installed) {
        const dsh = served(plugin, component)
        if (dsh?.by !== 'dsh' || part.state === 'off' || part.state === 'failed' || part.state === 'unsupported' || part.state === 'provided') return part
        changed = true
        return { id: part.id, kind: part.kind, name: part.name, state: 'provided', checked: false, reasons: [], providedBy: { name: dsh.name, sameAs: dsh } }
      }
      const key = twinKey(plugin, component)
      const twin = served(plugin, component) ?? claimed.get(key)
      if (twin === undefined) {
        if (part.state !== 'off' && part.state !== 'failed' && part.state !== 'unsupported') claimed.set(key, { by: 'forge', name: item.name, source: item.source })
        return part
      }
      if (part.state === 'off') return part
      changed = true
      return { id: part.id, kind: part.kind, name: part.name, state: 'provided', checked: false, reasons: [], providedBy: { name: twin.name, sameAs: twin } }
    })
    if (!changed) continue
    const counts = Object.fromEntries(Object.keys(item.counts).map(state => [state, 0])) as Record<PartState, number>
    for (const part of parts) counts[part.state]++
    marked.set(item, { ...item, parts, counts, checked: parts.filter(part => part.state === 'works' && part.checked).length })
  }
  return items.map(item => marked.get(item) ?? item)
}

/**
 * Mark the instructions parts whose text the system prompt has already, as the context row adds them once: a text DSH
 * loads itself or the row adds of Claude Code's and Codex's files (`prompt`, by normalized text), else the same text of
 * an earlier part, migrated plugins first (the row adds them in the order they mount), then the rest in the harnesses'
 * order, own settings first. A part that is off, failed or provided already claims nothing.
 */
export function markSameText(items: readonly OverviewItem[], plugins: ReadonlyMap<OverviewItem, ForeignPlugin>, prompt: ReadonlyMap<string, string>): OverviewItem[] {
  const order = dialects().map(dialect => dialect.id as string)
  const rank = (item: OverviewItem): number => (order.includes(item.source) ? order.indexOf(item.source) : order.length)
  const pending = items.filter(item => plugins.has(item)).sort((a, b) => Number(b.installed) - Number(a.installed) || (a.installed ? 0 : rank(a) - rank(b) || Number(b.own) - Number(a.own)))
  const claimed = new Map<string, SameAs>()
  const marked = new Map<OverviewItem, OverviewItem>()
  for (const item of pending) {
    const components = new Map(plugins.get(item)!.components.map(component => [component.id, component]))
    let changed = false
    const parts = item.parts.map((part): OverviewPart => {
      const component = components.get(part.id)
      if (component === undefined || !isInstructions(component) || part.state === 'off' || part.state === 'failed' || part.state === 'provided') return part
      const text = normalizedText(instructionsText(component))
      if (text.length === 0) return part
      const dsh = prompt.get(text)
      const twin: SameAs | undefined = dsh !== undefined ? { by: 'dsh', name: dsh, path: dsh } : claimed.get(text)
      if (twin === undefined) {
        claimed.set(text, { by: 'forge', name: item.name, source: item.source })
        return part
      }
      changed = true
      return { ...part, state: 'provided', checked: false, reasons: [], providedBy: { name: twin.name, sameAs: twin } }
    })
    if (!changed) continue
    const counts = Object.fromEntries(Object.keys(item.counts).map(state => [state, 0])) as Record<PartState, number>
    for (const part of parts) counts[part.state]++
    marked.set(item, { ...item, parts, counts, checked: parts.filter(part => part.state === 'works' && part.checked).length })
  }
  return items.map(item => marked.get(item) ?? item)
}

/**
 * The plugins an older Harness Forge migrated more than once, as offers to merge them: into the copy the person chose
 * (`chosen`, by harness), else the one that runs best. Each copy merging removes says how many of its parts the kept one
 * has too, and which only it has (those go with it).
 */
export function mergeOffers(sets: readonly DuplicateSet[], chosen: Readonly<Record<string, string>> = {}): MergeOffer[] {
  return sets.map((set) => {
    const keep = set.members.find(member => chosen[set.name] === member.source) ?? set.members[0]!
    const kept = new Set(keep.parts)
    return {
      name: set.name,
      basis: set.basis,
      keep: { id: keep.id, source: keep.source, ...(keep.version !== undefined ? { version: keep.version } : {}) },
      remove: set.members.filter(member => member !== keep).map((member) => {
        const renamed = renamedServers(member.servers, keep.servers)
        return {
          id: member.id,
          source: member.source,
          ...(member.version !== undefined ? { version: member.version } : {}),
          shared: member.parts.filter(part => kept.has(part)).length,
          lost: member.parts.filter(part => !kept.has(part)),
          ...(renamed.length > 0 ? { renamedServers: renamed } : {}),
        }
      }),
    }
  })
}

/** The servers both copies have (by part key) whose DSH name differs, `from` the copy that goes `to` the one that stays. */
function renamedServers(from: Readonly<Record<string, string>>, to: Readonly<Record<string, string>>): ServerRename[] {
  return Object.entries(from).flatMap(([key, name]) => (to[key] !== undefined && to[key] !== name ? [{ from: name, to: to[key] }] : []))
}
