/**
 * Installing, removing and reading an installable provider (`table.ts`) in the running profile, through DSH's plugin
 * manager (`@deepseek-ai/dsh-plugin-manager`), as the Plugins page installs a local bundle: Forge writes the bundle
 * for the running DSH version into its data folder (`<dataRoot>/providers/<bundle>`, `bundle.ts`) and installs it
 * as `file:<dir>`, which pnpm copies into the profile with its dependencies (a bare path is saved as `link:`, whose
 * dependencies pnpm does not install). The packages come from the registries the plugin manager asks (its `registry`
 * and `fallbackRegistries`, else pnpm's own), and a failed or cancelled installation restores the profile's
 * `package.json` and lockfile (plugin manager README, "installBundle"). Removing the bundle, here or from Plugins,
 * removes what it brought.
 *
 * After a DSH upgrade the installed bundle names another version: DSH refuses to import its row (`engines.dsh`), the
 * rest of the profile starts, and `providerStatus` reads `outdated`, which `installProvider` replaces (remove, then
 * install for the running version). One installation or removal runs at a time.
 * @module @kirkchinese/harness-forge
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { contextListen, installBundleWatched, withOnePnpmWorker, type Listen } from '../dsh/bundle-install.js'
import { dshService } from '../dsh/host.js'
import { bundleCurrent, bundleMark, providerBundle, type BundleMark } from './bundle.js'
import { browserProblem, chromeExecutable, desktopProblem, readDriverHealth, realHost, type HostFacts } from './host-check.js'
import { INSTALLABLE_PROVIDERS, installable, type InstallableId, type InstallableProvider, type Words } from './table.js'

/** What the plugin manager answers for a change (`ChangeResult`, `@deepseek-ai/dsh-plugin-manager` types.ts). */
interface ChangeResult {
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  readonly error?: { readonly code: string; readonly diagnostic?: string }
  readonly pendingBuilds?: readonly string[]
  readonly bundle?: string
  readonly packageResult?: { readonly kind?: string }
}

/** The part of `pluginManager` used here. */
export interface ProviderManager {
  listBundles(): Promise<ReadonlyArray<{ readonly name: string; readonly enabled: boolean; readonly installed?: boolean; readonly version?: string; readonly error?: { readonly code: string; readonly diagnostic?: string } }>>
  installBundle(spec: string, options?: { enabled?: boolean; expected?: { name: string; version: string }; requestId?: string }): Promise<ChangeResult>
  cancelInstall?(requestId: string): Promise<{ readonly status: string }>
  removeBundle(name: string): Promise<ChangeResult>
  setBundleEnabled?(name: string, enabled: boolean): Promise<ChangeResult>
}

/** What the module reads from the running DSH; `providerHost` reads it from a context. */
export interface ProviderHost {
  readonly manager: ProviderManager | undefined
  /** The running DSH release, or undefined when it cannot be told. */
  readonly dshVersion: string | undefined
  /** The profile directory (its `node_modules` holds installed bundles). */
  readonly profileDir: string | undefined
  /** Harness Forge's data folder. */
  readonly dataRoot: string
  /** The name registered with a seam (`providerName`), or undefined; `null` when the profile has no such service. */
  registered(seam: InstallableProvider['seam']): string | undefined | null
  readonly machine: HostFacts
  /** DSH's events, to follow an installation's log (`bundle-install.ts`). */
  readonly listen?: Listen
}

/** The running DSH release: the launcher's `profileContext.runtimeVersion`, else the `@deepseek-ai/dsh` package that runs. */
export function runningDshVersion(ctx: object): string | undefined {
  const profile = dshService(ctx, 'profileContext') as { runtimeVersion?: unknown } | undefined
  if (typeof profile?.runtimeVersion === 'string' && profile.runtimeVersion !== '') return profile.runtimeVersion
  const bin = process.argv[1]
  if (bin === undefined || !existsSync(bin)) return undefined
  for (let dir = dirname(realpathSync(bin)); dir !== dirname(dir); dir = dirname(dir)) {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown }
      if (manifest.name === '@deepseek-ai/dsh' && typeof manifest.version === 'string') return manifest.version
    } catch {
      // not here
    }
  }
  return undefined
}

export function providerHost(ctx: object, dataRoot: string): ProviderHost {
  const profile = dshService(ctx, 'profileContext') as { dir?: unknown } | undefined
  const manager = dshService(ctx, 'pluginManager') as Partial<ProviderManager> | undefined
  return {
    manager: typeof manager?.installBundle === 'function' && typeof manager.removeBundle === 'function' && typeof manager.listBundles === 'function' ? manager as ProviderManager : undefined,
    dshVersion: runningDshVersion(ctx),
    profileDir: typeof profile?.dir === 'string' ? profile.dir : undefined,
    dataRoot,
    registered(seam) {
      const service = (ctx as { get?(name: string): unknown }).get?.(seam)
      if (service === undefined || service === null) return null
      const name = (service as { providerName?: unknown }).providerName
      return typeof name === 'string' ? name : undefined
    },
    machine: realHost(),
    ...contextListen(ctx) !== undefined ? { listen: contextListen(ctx)! } : {},
  }
}

/** Where a provider stands in this profile. */
export interface ProviderStatus {
  readonly id: InstallableId
  readonly capability: InstallableProvider['capability']
  readonly can: Words
  readonly agrees: Words
  /**
   * `unsupported`: not for this platform; `absent`: not installed; `installed`: installed for this DSH and enabled;
   * `outdated`: installed for another DSH version (or by an older Forge), which DSH does not load; `off`: switched off
   * in Plugins; `broken`: enabled but DSH cannot load it; `taken`: another provider already registered the seam.
   */
  readonly state: 'unsupported' | 'absent' | 'installed' | 'outdated' | 'off' | 'broken' | 'taken'
  /** Whether its provider is registered with the seam now. */
  readonly running: boolean
  /** The running DSH release. */
  readonly dshVersion?: string
  /** The DSH release the installed bundle was written for. */
  readonly installedFor?: string
  /** The provider registered with the seam, when it is another. */
  readonly takenBy?: string
  /** What this computer lacks for it, in one English sentence (the driver's own words once installed). */
  readonly missing?: string
  /** The plugin manager's diagnostic, for `broken`. */
  readonly problem?: string
  /** Whether Forge can install or update it here (a plugin manager and a known DSH version). */
  readonly canInstall: boolean
}

/** The installed bundle's mark, read from the profile's `node_modules`. */
function installedMark(host: ProviderHost, provider: InstallableProvider): BundleMark | undefined {
  if (host.profileDir === undefined) return undefined
  try {
    return bundleMark(JSON.parse(readFileSync(join(host.profileDir, 'node_modules', provider.bundle, 'package.json'), 'utf8')))
  } catch {
    return undefined
  }
}

const healthCache = new Map<string, { readonly at: number; readonly problem: string | undefined }>()
const HEALTH_TTL_MS = 60_000

async function driverHealth(host: ProviderHost, provider: InstallableProvider): Promise<string | undefined> {
  if (host.profileDir === undefined) return undefined
  const server = join(host.profileDir, 'node_modules', provider.bundle, 'server.mjs')
  if (!existsSync(server)) return undefined
  const cached = healthCache.get(server)
  if (cached !== undefined && Date.now() - cached.at < HEALTH_TTL_MS) return cached.problem
  const problem = await readDriverHealth(server)
  healthCache.set(server, { at: Date.now(), problem })
  return problem
}

/** What the machine lacks for a provider before it is installed. */
function machineProblem(host: ProviderHost, provider: InstallableProvider): string | undefined {
  return provider.capability === 'computer-use' ? desktopProblem(host.machine) : browserProblem(host.machine)
}

/**
 * Where a provider stands. With `health`, an installed computer-use provider's driver is asked for its
 * `health_report` in a child process (cached for a minute).
 */
export async function providerStatus(host: ProviderHost, id: InstallableId, options: { readonly health?: boolean } = {}): Promise<ProviderStatus> {
  const provider = required(id)
  const base = {
    id, capability: provider.capability, can: provider.can, agrees: provider.agrees,
    ...host.dshVersion !== undefined ? { dshVersion: host.dshVersion } : {},
    canInstall: host.manager !== undefined && host.dshVersion !== undefined,
  }
  if (!provider.platforms.includes(host.machine.platform)) return { ...base, state: 'unsupported', running: false, canInstall: false }
  const registered = host.registered(provider.seam)
  const running = registered === provider.registers
  const mark = installedMark(host, provider)
  const listed = host.manager === undefined ? undefined : (await host.manager.listBundles()).find(bundle => bundle.name === provider.bundle)
  const installedFor = mark?.dshVersion !== undefined ? { installedFor: mark.dshVersion } : {}
  const before = machineProblem(host, provider)
  const missing = (problem: string | undefined): { missing?: string } => problem !== undefined ? { missing: problem } : {}
  if (typeof registered === 'string' && !running && listed === undefined) return { ...base, state: 'taken', running: false, takenBy: registered, ...missing(before) }
  if (listed === undefined || listed.installed === false) return { ...base, state: 'absent', running, ...missing(before) }
  if (mark === undefined || host.dshVersion === undefined || !bundleCurrent(mark, host.dshVersion)) return { ...base, state: 'outdated', running, ...installedFor, ...missing(before) }
  if (!listed.enabled) return { ...base, state: 'off', running, ...installedFor, ...missing(before) }
  if (listed.error !== undefined) return { ...base, state: 'broken', running, ...installedFor, problem: listed.error.diagnostic ?? listed.error.code, ...missing(before) }
  const after = before ?? (options.health === true && provider.capability === 'computer-use' ? await driverHealth(host, provider) : undefined)
  return { ...base, state: 'installed', running, ...installedFor, ...missing(after) }
}

/** Every installable provider's status, for the table of what can be offered. */
export function providerStatuses(host: ProviderHost, options: { readonly health?: boolean } = {}): Promise<ProviderStatus[]> {
  return Promise.all(INSTALLABLE_PROVIDERS.map(provider => providerStatus(host, provider.id, options)))
}

function required(id: string): InstallableProvider {
  const provider = installable(id)
  if (provider === undefined) throw new Error(`no installable provider "${id}"; known: ${INSTALLABLE_PROVIDERS.map(item => item.id).join(', ')}`)
  return provider
}

let busy: string | undefined

/** Run one installation or removal at a time; a second is refused while the first runs. */
async function exclusive<T>(what: string, run: () => Promise<T>): Promise<T> {
  if (busy !== undefined) throw new Error(`Harness Forge is already ${busy}; try again when it has finished`)
  busy = what
  try {
    return await run()
  } finally {
    busy = undefined
  }
}

/** How a change ended. */
export interface ProviderChange {
  /** `applied`: in effect now; `restart-required`: after DSH restarts. */
  readonly application: ChangeResult['application']
  readonly status: ProviderStatus
}

function failure(provider: InstallableProvider, verb: string, result: ChangeResult): Error {
  const builds = result.pendingBuilds !== undefined && result.pendingBuilds.length > 0 ? ` (install scripts wait for approval: ${result.pendingBuilds.join(', ')})` : ''
  // A pnpm diagnostic is its whole output; its last lines say what ended it (the full log stays in the profile's
  // .plugin-manager/logs).
  const diagnostic = result.error?.diagnostic?.trim().split('\n').filter(line => !/^Progress: /u.test(line)).slice(-2).join(' ')
  const reason = diagnostic || (result.error?.code ?? result.packageResult?.kind ?? result.application)
  return new Error(`${provider.title} was not ${verb}: ${reason}${builds}`)
}

const failed = (result: ChangeResult): boolean => result.application === 'failed' || result.application === 'cancelled'

export interface InstallOptions {
  /** The person confirmed what `agrees` says; nothing is installed without it. */
  readonly agreed: boolean
  /** Computer use: list all of the driver's tools instead of the core set. */
  readonly allTools?: boolean
}

/**
 * Install a provider for the running DSH version, or replace an outdated, broken or switched-off copy. Refuses
 * without the person's agreement, on another platform, while another provider holds the seam, without a plugin
 * manager or a known DSH version, without the browser it needs, and while another installation runs. A failed
 * installation leaves the profile as it was and throws the plugin manager's reason; one that replaces a copy DSH did
 * not run (outdated, broken, off) leaves it without that copy, which the next attempt installs anew.
 */
export function installProvider(host: ProviderHost, id: InstallableId, options: InstallOptions): Promise<ProviderChange> {
  const provider = required(id)
  return exclusive(`installing ${provider.title}`, async () => {
    if (!options.agreed) throw new Error(`${provider.title} is installed only after you agree to what it can do`)
    if (!provider.platforms.includes(host.machine.platform)) throw new Error(`${provider.title} runs on ${provider.platforms.join(', ')}, not ${host.machine.platform}`)
    if (host.manager === undefined) throw new Error('DSH\'s plugin manager is not available in this profile')
    if (host.dshVersion === undefined) throw new Error('the running DSH version cannot be told, so the matching packages cannot be chosen')
    const before = await providerStatus(host, id)
    if (before.state === 'taken') throw new Error(`${provider.capability} is already provided by ${before.takenBy ?? 'another provider'} in this profile`)
    if (before.state === 'installed' && options.allTools === undefined) return { application: 'applied', status: before }
    // Before anything is removed: what cannot run here is not installed.
    const blocked = provider.capability === 'browser-control' ? browserProblem(host.machine) : undefined
    if (blocked !== undefined) throw new Error(blocked)
    if (before.state !== 'absent') {
      // A profile without live reload cannot remove a bundle it started with (`stop-profile`); pnpm then replaces the
      // `file:` copy in place, and the new one runs after the restart the manager reports.
      const removal = await withOnePnpmWorker(() => host.manager!.removeBundle(provider.bundle))
      // A removal whose pnpm run ended badly after it had changed the profile (seen: pnpm stalled after "Done" until
      // the manager's idle timeout) leaves nothing to replace; the installation goes on.
      const gone = failed(removal) && !(await host.manager.listBundles()).some(bundle => bundle.name === provider.bundle && bundle.installed !== false)
      if (failed(removal) && removal.error?.code !== 'stop-profile' && !gone) throw failure(provider, 'replaced', removal)
    }
    const executablePath = provider.capability === 'browser-control' ? chromeExecutable(host.machine) : undefined
    const dir = join(host.dataRoot, 'providers', provider.bundle)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    for (const [name, text] of Object.entries(providerBundle(provider, host.dshVersion, { ...options.allTools !== undefined ? { allTools: options.allTools } : {}, ...executablePath !== undefined ? { executablePath } : {} }))) {
      writeFileSync(join(dir, name), text)
    }
    const result = await installBundleWatched(host.manager, host.listen, `file:${dir}`, { enabled: true, expected: { name: provider.bundle, version: host.dshVersion } })
    // A profile whose other entries fail to activate reports that as this change's error too; the bundle itself was
    // added when the manager names it.
    if (failed(result) || (result.error !== undefined && result.bundle !== provider.bundle)) {
      rmSync(dir, { recursive: true, force: true })
      throw failure(provider, 'installed', result)
    }
    healthCache.clear()
    return { application: result.application, status: await providerStatus(host, id) }
  })
}

/**
 * Remove a provider's bundle from the profile, and Forge's copy of it. Nothing to remove is not an error. A profile
 * without live reload cannot remove a bundle it started with (`stop-profile`, plugin manager README, "Startup-only
 * profiles cannot remove packages used to start the current process"): the bundle is switched off instead, which
 * takes effect at the next start (`restart-required`), and the next removal, after that start, removes it.
 */
export function removeProvider(host: ProviderHost, id: InstallableId): Promise<ProviderChange> {
  const provider = required(id)
  return exclusive(`removing ${provider.title}`, async () => {
    if (host.manager === undefined) throw new Error('DSH\'s plugin manager is not available in this profile')
    const listed = (await host.manager.listBundles()).find(bundle => bundle.name === provider.bundle)
    let application: ChangeResult['application'] = 'applied'
    if (listed !== undefined && listed.installed !== false) {
      const result = await withOnePnpmWorker(() => host.manager!.removeBundle(provider.bundle))
      if (result.error?.code === 'stop-profile' && host.manager.setBundleEnabled !== undefined) {
        const off = listed.enabled ? await host.manager.setBundleEnabled(provider.bundle, false) : { application: 'restart-required' as const }
        if (failed(off)) throw failure(provider, 'switched off', off)
        return { application: 'restart-required', status: await providerStatus(host, id) }
      }
      if (failed(result)) throw failure(provider, 'removed', result)
      application = result.application
    }
    rmSync(join(host.dataRoot, 'providers', provider.bundle), { recursive: true, force: true })
    healthCache.clear()
    return { application, status: await providerStatus(host, id) }
  })
}
