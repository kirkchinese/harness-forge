/**
 * `harness_verify_port`: whether an installed adapter now covers a plugin
 * part. It reads the adapter packages again, asks DSH's plugin manager whether
 * that package is enabled and its plugins started without a fault, and records
 * the answer for the Gaps screen ("Done — verified", or back to in progress).
 * It also reads the adapter's source for a hard-coded DSH home or a listing of
 * profiles (`adapter-paths.ts`), the brief's data access rules.
 * The creation-mode agent calls it before it reports a port done.
 *
 * A capability (`capabilities/registry.ts`) is verified the same way, for every
 * plugin that needs it: a package declaring it in `harnessForge.provides`, its
 * bundle running, its source's paths, and the capability's contract check
 * against the running DSH. A part that needs a capability, and that no
 * package's `ports` covers, is verified as its capability.
 * @module @kirkchinese/harness-forge/porting
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { adapterPackageName, type ForeignComponent, type ForeignPlugin } from '@kirkchinese/harness-forge-core'
import { coveringAdapter, type AdapterCoverage } from '../workbench/overview.js'
import { adapterReadiness, managerSnapshot, readJson, type ManagerSnapshot, type PluginManagerLike, type ReadinessCheck } from '../workbench/adapter-coverage.js'
import { CAPABILITY_PORT, PortSessions, type PortRecord } from './port-sessions.js'
import { hardCodedPaths, pathsDetail } from './adapter-paths.js'
import { capabilityPackageName, capabilityTitle } from './capability-brief.js'
import { capabilitySpec, registryOf, type CapabilityId, type ContractHost } from '../capabilities/registry.js'
import { capabilityNeed } from '../capabilities/detect.js'
import { dshService, dshToolDefinitions } from '../dsh/host.js'
import type { HarnessForge } from '../forge/service.js'
import type { Workbench } from '../workbench/workbench.js'

export type { PluginManagerLike }

/** What verification reads. */
export interface VerifyDeps {
  findPlugin(id: string): { readonly plugin: ForeignPlugin }
  adapters(): readonly AdapterCoverage[]
  /** Absent when the profile composes no plugin manager. */
  readonly pluginManager: PluginManagerLike | undefined
  readonly sessions: PortSessions
  /** The capability a part is ported as (not the tool-name note, which no adapter provides); none when absent. */
  capabilityOf?(plugin: ForeignPlugin, component: ForeignComponent): CapabilityId | undefined
  /** What a capability's contract check reads; without it the check cannot run and fails. */
  contractHost?(): ContractHost
}

/** One check of the answer: the adapter's readiness, its source's paths, and a capability's contract. */
export interface PortCheck {
  readonly check: ReadinessCheck['check'] | 'paths' | 'contract'
  readonly ok: boolean
  readonly detail: string
}

/** The tool's answer. */
export interface PortVerification {
  /** All checks passed: the Gaps screen now shows the part as done. */
  readonly covered: boolean
  readonly pluginId: string
  readonly componentId: string
  readonly plugin: string
  readonly part: string
  readonly adapter?: string
  /** Verified as this capability, for every plugin that needs it. */
  readonly capability?: CapabilityId
  readonly checks: readonly PortCheck[]
}

const check = (name: PortCheck['check'], ok: boolean, detail: string): PortCheck => ({ check: name, ok, detail })

/**
 * Verify that an adapter covers one part, and record the answer.
 * @param callerSession - the session that asked, linked to the part when no port session was recorded for it.
 */
export async function verifyPort(deps: VerifyDeps, pluginId: string, componentId: string, callerSession?: string): Promise<PortVerification> {
  const { plugin } = deps.findPlugin(pluginId)
  const component = plugin.components.find(item => item.id === componentId)
  if (component === undefined) throw new Error(`${plugin.name} has no part ${componentId}; its parts are ${plugin.components.map(item => item.id).join(', ')}`)
  const base = { pluginId, componentId, plugin: plugin.name, part: component.name }
  const adapters = deps.adapters()
  const name = coveringAdapter(plugin, component, adapters)
  // No package's `ports` names the part, and it needs a capability: one adapter provides that to every plugin.
  const capability = name === undefined ? deps.capabilityOf?.(plugin, component) : undefined
  if (capability !== undefined && capabilitySpec(capability)?.portable !== false) return { ...await verifyCapability(deps, capability, callerSession), ...base, capability }
  const checks: PortCheck[] = []
  if (name === undefined) {
    checks.push(check('declared', false, `no package installed in this DSH profile declares this part: its package.json needs "harnessForge": { "ports": [${JSON.stringify({ plugin: plugin.name, component: component.name })}] } (or the package is named ${adapterPackageName(plugin, component)}), and it must be installed with plugin_manager install_bundle`))
  } else {
    const dir = adapters.find(adapter => adapter.name === name)?.dir
    checks.push(check('declared', true, `${name}${dir !== undefined ? ` (${dir})` : ''} declares it`))
    if (deps.pluginManager === undefined) {
      checks.push(check('enabled', false, 'this DSH profile composes no plugin manager, so whether the adapter is enabled cannot be checked'))
    } else {
      // The decision the workbench overview counts an adapter by.
      checks.push(...adapterReadiness(name, await managerSnapshot(deps.pluginManager)))
    }
    // Only a package whose files are here can be read; an adapter DSH installed always has them.
    if (dir !== undefined && existsSync(dir)) {
      const findings = hardCodedPaths(dir)
      checks.push(check('paths', findings.length === 0, pathsDetail(findings)))
    }
  }
  const covered = checks.every(item => item.ok)
  if (covered && name !== undefined) {
    if (deps.sessions.get(pluginId, componentId) === undefined && callerSession !== undefined) deps.sessions.started(pluginId, componentId, callerSession)
    deps.sessions.verified(pluginId, componentId, name)
  } else {
    deps.sessions.unverified(pluginId, componentId)
  }
  return { covered, ...base, ...(name !== undefined ? { adapter: name } : {}), checks }
}

/**
 * Verify that an adapter provides a capability, and record the answer as that capability's port.
 * @param callerSession - the session that asked, linked to the capability when no port session was recorded for it.
 */
export async function verifyCapability(deps: VerifyDeps, capability: CapabilityId, callerSession?: string): Promise<PortVerification> {
  const base = { pluginId: CAPABILITY_PORT, componentId: capability, plugin: 'every plugin that needs it', part: capabilityTitle(capability), capability }
  const declaring = deps.adapters().filter(adapter => (adapter.provides ?? []).includes(capability))
  const checks: PortCheck[] = []
  let chosen: AdapterCoverage | undefined
  if (declaring.length === 0) {
    checks.push(check('declared', false, `no package installed in this DSH profile declares it: its package.json needs "harnessForge": { "provides": [${JSON.stringify(capability)}] } (the brief names the package ${capabilityPackageName(capability)}), and it must be installed with plugin_manager install_bundle`))
  } else {
    // The first that DSH runs, else the first found: the one whose readiness is reported.
    const snapshot: ManagerSnapshot | undefined = deps.pluginManager === undefined ? undefined : await managerSnapshot(deps.pluginManager)
    chosen = declaring.find(adapter => snapshot !== undefined && adapterReadiness(adapter.name, snapshot).every(item => item.ok)) ?? declaring[0]!
    checks.push(check('declared', true, `${chosen.name}${chosen.dir !== undefined ? ` (${chosen.dir})` : ''} declares it`))
    if (snapshot === undefined) checks.push(check('enabled', false, 'this DSH profile composes no plugin manager, so whether the adapter is enabled cannot be checked'))
    else checks.push(...adapterReadiness(chosen.name, snapshot))
    const spec = capabilitySpec(capability)
    if (spec?.check !== undefined) {
      const host = deps.contractHost?.()
      const manifest = chosen.dir !== undefined ? readJson(join(chosen.dir, 'package.json')) ?? {} : {}
      const result = host === undefined ? { ok: false, detail: 'the running DSH cannot be read here, so the contract cannot be checked' } : spec.check(host, { manifest })
      checks.push(check('contract', result.ok, result.detail))
    }
    if (chosen.dir !== undefined && existsSync(chosen.dir)) {
      const findings = hardCodedPaths(chosen.dir)
      checks.push(check('paths', findings.length === 0, pathsDetail(findings)))
    }
  }
  const covered = checks.every(item => item.ok)
  if (covered && chosen !== undefined) {
    if (deps.sessions.get(CAPABILITY_PORT, capability) === undefined && callerSession !== undefined) deps.sessions.started(CAPABILITY_PORT, capability, callerSession)
    deps.sessions.verified(CAPABILITY_PORT, capability, chosen.name)
  } else {
    deps.sessions.unverified(CAPABILITY_PORT, capability)
  }
  return { covered, ...base, ...(chosen !== undefined ? { adapter: chosen.name } : {}), checks }
}

/** Verification against this Harness Forge and the DSH it runs in. */
export function forgeVerifyDeps(forge: HarnessForge, workbench: Workbench): VerifyDeps {
  return {
    findPlugin: id => workbench.findPlugin(id),
    adapters: () => workbench.adapters(),
    pluginManager: dshService(forge.ctx, 'pluginManager') as PluginManagerLike | undefined,
    sessions: new PortSessions(forge.statePath),
    capabilityOf: (plugin, component) => {
      const need = capabilityNeed(plugin, component, { settings: forge.ownSettings(plugin.source).plugin })
      return need === undefined || need.capability === 'tool-names' ? undefined : need.capability
    },
    contractHost: () => ({
      service: name => dshService(forge.ctx, name),
      tools: (() => {
        try {
          return (dshToolDefinitions(forge.ctx) ?? []).map(definition => definition.name)
        } catch {
          return []
        }
      })(),
      // Harness Forge's own `LSP` tool is registered exactly while its code intelligence is in use.
      own: tool => tool === 'LSP' && registryOf(forge).of('code-intelligence').some(provider => provider.by === 'forge' && provider.status === 'active'),
    }),
  }
}

/**
 * The recorded port sessions, without those whose session was deleted (when
 * the profile composes a session controller that can list them).
 */
export async function livePorts(forge: HarnessForge): Promise<PortRecord[]> {
  const sessions = new PortSessions(forge.statePath)
  const controller = dshService(forge.ctx, 'sessionController') as { list?(request: object, signal: AbortSignal): Promise<{ items: ReadonlyArray<{ sessionId: string }> }> } | undefined
  if (controller?.list === undefined) return sessions.list()
  const existing = new Set((await controller.list({}, AbortSignal.timeout(30_000))).items.map(item => item.sessionId))
  return sessions.prune(id => existing.has(id))
}
