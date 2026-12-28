/**
 * Who provides each capability here, found at run time, in the order the design gives: DSH itself, Harness Forge, an
 * installed adapter declaring the capability (`harnessForge.provides`), then a plugin migrated here; and, while none of
 * them runs, what can be offered for this platform (`offers.ts`: DSH's switch or its experimental providers on npm,
 * a plugin from Get plugins), never installed by itself. The provider in use is the first that is active; while none
 * is, the first one there is offered.
 *
 * | Capability | DSH | Harness Forge | Plugin |
 * | --- | --- | --- | --- |
 * | `computer-use` | whatever is registered with `ctx.computerUse` (`providerName`, `@deepseek-ai/dsh-computer-use`), named by its row in `offers.ts` or as it registered | — | — |
 * | `browser-control` | whatever is registered with `ctx.browserUse` (`@deepseek-ai/dsh-browser-use`), likewise | — | a migrated MCP server running chrome-devtools-mcp or Playwright MCP |
 * | `tool-names` | — | the note the skills, commands and agents rows add | — |
 * | `status-line`, `code-intelligence` | — | registered by the rows that run them (`provideCapability`) | — |
 * | `hosted-connector` | the service's official server, added in DSH (`connectorProvider`) | — | — |
 * @module @kirkchinese/harness-forge
 */
import type { ForeignPlugin, McpComponent } from '@kirkchinese/harness-forge-core'
import type { AdapterCoverage } from '../workbench/overview.js'
import { registeredName, type CapabilityId, type CapabilityProvider } from './registry.js'
import { officialServer, sameServer } from './connectors.js'
import { offerRegisteredAs, offersFor } from './offers.js'

/** What providers are found in. */
export interface ProviderSources {
  /** The providers rows registered (`provideCapability`). */
  readonly registered: readonly CapabilityProvider[]
  /** A DSH service, or undefined when the profile does not compose it. */
  service(name: 'computerUse' | 'browserUse' | 'connectors'): unknown
  /** The adapter packages on disk, with what each declares. */
  readonly adapters: readonly AdapterCoverage[]
  /** The names of the adapters DSH runs (`adapterReadiness`). */
  readonly ready: ReadonlySet<string>
  /** The migrated plugins, and whether each part of one runs now. */
  readonly plugins: ReadonlyArray<{ readonly plugin: ForeignPlugin; readonly running: (componentId: string) => boolean }>
  /** Whether a row that loads skills, commands or agents runs, so the tool-name note is added. */
  readonly toolNotes: boolean
  readonly platform: NodeJS.Platform
}

/**
 * Browser MCP servers that provide browser control, by the package they run: Chrome DevTools MCP
 * (https://github.com/ChromeDevTools/chrome-devtools-mcp) and Playwright MCP (https://github.com/microsoft/playwright-mcp).
 */
const BROWSER_SERVERS: ReadonlyArray<{ readonly name: string; readonly runs: RegExp }> = [
  { name: 'chrome-devtools-mcp', runs: /(?:^|[\s/@])chrome-devtools-mcp(?:@|\s|$)/u },
  { name: 'Playwright MCP', runs: /(?:^|\s)@playwright\/mcp(?:@|\s|$)/u },
]

const commandLine = (server: McpComponent): string => [server.command ?? '', ...server.args ?? []].join(' ')

/** DSH's seam of a capability, where a provider registers its name. */
const SEAMS: Readonly<Partial<Record<CapabilityId, 'computerUse' | 'browserUse'>>> = { 'computer-use': 'computerUse', 'browser-control': 'browserUse' }

/** The provider registered with DSH's seam of a capability: named by its row in `offers.ts`, else as it registered. */
function dshProvider(capability: CapabilityId, sources: ProviderSources): CapabilityProvider | undefined {
  const seam = SEAMS[capability]
  const name = seam === undefined ? undefined : registeredName(sources.service(seam))
  if (name === undefined) return undefined
  const offer = offerRegisteredAs(capability, name)
  return { capability, by: 'dsh', name: offer?.name ?? name, status: 'active', detail: name, ...(offer !== undefined ? { offer: offer.id } : {}) }
}

/**
 * What can be offered for a capability on this platform, as providers that do not run: available to install or add,
 * or off (DSH's own switch, while its seam has nothing registered).
 */
function offeredProviders(capability: CapabilityId, sources: ProviderSources): CapabilityProvider[] {
  return offersFor(capability, sources.platform).map((offer): CapabilityProvider => ({
    capability,
    by: offer.by,
    name: offer.name,
    status: offer.install.kind === 'setting' ? 'off' : 'available',
    detail: offer.install.kind === 'setting' ? offer.install.where : offer.install.kind === 'npm' ? offer.install.spec : offer.install.kind === 'forge' ? offer.install.provider : offer.install.input,
    offer: offer.id,
    install: offer.install,
  }))
}

/** A migrated plugin whose MCP server provides the capability. */
function pluginProviders(capability: CapabilityId, sources: ProviderSources): CapabilityProvider[] {
  if (capability !== 'browser-control') return []
  const out: CapabilityProvider[] = []
  for (const { plugin, running } of sources.plugins) {
    for (const server of plugin.components.filter((part): part is McpComponent => part.kind === 'mcp')) {
      const known = BROWSER_SERVERS.find(item => item.runs.test(commandLine(server)))
      if (known === undefined) continue
      out.push({ capability, by: 'plugin', name: plugin.displayName ?? plugin.name, status: running(server.id) ? 'active' : 'off', detail: known.name })
    }
  }
  return out
}

/** Every provider of a capability here, in order: DSH, Harness Forge, adapters, plugins. */
export function providersOf(capability: CapabilityId, sources: ProviderSources): CapabilityProvider[] {
  const dsh = dshProvider(capability, sources)
  const forge = [
    ...sources.registered.filter(provider => provider.capability === capability),
    ...(capability === 'tool-names' ? [{ capability, by: 'forge' as const, name: 'Harness Forge', status: sources.toolNotes ? 'active' as const : 'off' as const }] : []),
  ]
  // A row that yields to an adapter registers it itself (the status line row), with what the person should know.
  const yielded = (name: string): boolean => forge.some(provider => provider.by === 'adapter' && provider.name === name)
  const adapters = sources.adapters.filter(adapter => (adapter.provides ?? []).includes(capability) && !yielded(adapter.name)).map((adapter): CapabilityProvider => ({
    capability, by: 'adapter', name: adapter.name, status: sources.ready.has(adapter.name) ? 'active' : 'off',
    ...(sources.ready.has(adapter.name) ? {} : { detail: 'installed, but DSH does not run it' }),
  }))
  const order = { dsh: 0, forge: 1, adapter: 2, plugin: 3 } as const
  const found = [...(dsh !== undefined ? [dsh] : []), ...forge, ...adapters, ...pluginProviders(capability, sources)].sort((a, b) => order[a.by] - order[b.by])
  // What runs comes first; what can be offered follows, unless it is what runs.
  return [...found, ...offeredProviders(capability, sources).filter(offer => !found.some(provider => provider.offer === offer.offer || (provider.status === 'active' && provider.name === offer.name && provider.by === offer.by)))]
}

/**
 * Why no adapter is written for a capability that has a provider, and what to do instead, in English (Remote errors
 * and model tools are English; the page words the provider from the overview).
 */
export function providerRefusal(provider: CapabilityProvider): string {
  const what = `${provider.capability} is provided by ${provider.name}`
  switch (provider.status) {
    case 'active': return `${what} already; no adapter is needed`
    case 'off': return `${what}, which is switched off${provider.detail !== undefined ? ` (${provider.detail})` : ''}: switch it on instead of writing another`
    case 'available': {
      const how = provider.install?.kind === 'forge' ? ', which Harness Forge installs in one step (its Capabilities, or the installCapability Remote method)'
        : provider.install?.kind === 'npm' ? `, a DSH plugin published on npm as ${provider.install.spec}`
        : provider.install?.kind === 'get-plugins' || (provider.install === undefined && provider.by === 'plugin' && provider.detail !== undefined) ? `, which Get plugins installs from ${provider.install?.kind === 'get-plugins' ? provider.install.input : provider.detail ?? ''}`
          : provider.detail !== undefined ? ` (${provider.detail})` : ''
      return `${what}${how}: use it instead of writing another`
    }
  }
}

/** The provider in use (the first active one), else the first one there is to offer; undefined when there is none. */
export function chosenProvider(providers: readonly CapabilityProvider[]): CapabilityProvider | undefined {
  return providers.find(provider => provider.status === 'active') ?? providers[0]
}

/**
 * Who replaces a hosted connector's service: a migrated MCP server with its official URL, one that runs first (two
 * copies of one server mount once, so the other copy is not running and is no reason to switch anything on), else that
 * server to add in DSH, where the service documents one (offered). Undefined when it documents none.
 */
export function connectorProvider(service: string, sources: ProviderSources): CapabilityProvider | undefined {
  const official = officialServer(service)
  if (official === undefined) return undefined
  let off: CapabilityProvider | undefined
  for (const { plugin, running } of sources.plugins) {
    const servers = plugin.components.filter((part): part is McpComponent => part.kind === 'mcp' && part.url !== undefined && sameServer(part.url, official.url))
    if (servers.length === 0) continue
    const provider = { capability: 'hosted-connector', by: 'plugin', name: plugin.displayName ?? plugin.name, detail: official.url } as const
    if (servers.some(server => running(server.id))) return { ...provider, status: 'active' }
    off ??= { ...provider, status: 'off' }
  }
  if (off !== undefined) return off
  return {
    capability: 'hosted-connector',
    by: 'dsh',
    name: `${official.label} MCP server`,
    status: 'available',
    // Where to add it: DSH's Connectors section while that bundle is on, else any MCP configuration.
    detail: official.url,
  }
}
