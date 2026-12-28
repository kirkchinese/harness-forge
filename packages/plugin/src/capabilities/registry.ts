/**
 * Capabilities: what plugins expect their host to provide, beyond their own files. Each has one id, one contract and
 * at most one provider in use; one provider covers every plugin that needs it.
 *
 * | id | Plugins that need it | Provider in DSH, in order |
 * | --- | --- | --- |
 * | `status-line` | Claude Code `statusLine` | Harness Forge's status line (it registers itself) |
 * | `code-intelligence` | Claude Code `lspServers` | Harness Forge's language servers (they register themselves) |
 * | `tool-names` | skills, commands and agents naming Claude Code or Codex tools | Harness Forge: a note with DSH's names (`tool-names.ts`) |
 * | `computer-use` | Codex's computer-use runtime with native surfaces; skills calling `mcp__computer-use__*` | DSH Computer Use (macOS, Windows) |
 * | `browser-control` | Codex `browser`, `chrome`, a browser-only `unified-computer-use`; Claude in Chrome | DSH's browser use, else a browser MCP plugin (chrome-devtools-mcp from Get plugins) |
 * | `hosted-connector` | Codex `.app.json` connectors | the service's official remote MCP server, added in DSH's Connectors (`connectors.ts`) |
 * | others | — | an installed adapter declaring `harnessForge.provides` |
 *
 * A provider is DSH itself, Harness Forge, an installed adapter (`harnessForge.provides: ["<capability>"]` in its
 * package.json) or a plugin that can be installed from Get plugins, which is offered and never installed by itself
 * (`providers.ts`). Which part needs which capability is read from data (`detect.ts`).
 * @module @kirkchinese/harness-forge
 */
import type { Context } from '@deepseek-ai/cordis'
import { FORGE_SERVICE, type HarnessForge } from '../forge/service.js'

export { capabilityOf } from './detect.js'

/** The capabilities Harness Forge knows the contract of. */
export type BuiltInCapability = 'status-line' | 'code-intelligence' | 'tool-names' | 'computer-use' | 'browser-control' | 'hosted-connector'

/** A capability's id: a built-in one, or one an installed adapter declares. */
export type CapabilityId = BuiltInCapability | (string & {})

/** Who provides a capability here, and whether it is in use. */
export interface CapabilityProvider {
  readonly capability: CapabilityId
  readonly by: 'dsh' | 'forge' | 'adapter' | 'plugin'
  /** The provider's name as the person reads it: a product (`DSH Computer Use`), a package or a plugin. */
  readonly name: string
  /** `active`: in use now; `available`: can be installed or added (the person decides); `off`: there, switched off. */
  readonly status: 'active' | 'available' | 'off'
  /** What the person does or should know: the Get plugins input, the server URL, why it is off. */
  readonly detail?: string
  /** An adapter in use that Harness Forge steps back for: it provides the capability itself once the adapter is removed. */
  readonly yields?: true
  /** Its row in the table of what can be offered (`offers.ts`), when it has one. */
  readonly offer?: string
  /** How the person gets it, for one that can be offered and does not run. */
  readonly install?: import('./offers.js').ProviderInstall
}

/** What a contract check reads: the running DSH and the adapter's package. */
export interface ContractHost {
  /** A DSH service, or undefined when the profile does not compose it. */
  service(name: 'computerUse' | 'browserUse'): unknown
  /** The model-facing tools registered now. */
  readonly tools: readonly string[]
  /** Whether Harness Forge registered this tool itself (its `LSP` tool), which no adapter's check may count. */
  own?(tool: string): boolean
}

/** The result of a contract check, as `harness_verify_port` reports it. */
export interface ContractResult {
  readonly ok: boolean
  readonly detail: string
}

/** A built-in capability's contract: what a provider does, and the check an adapter that declares it must pass. */
export interface CapabilitySpec {
  readonly id: BuiltInCapability
  /** Its name in English, for briefs, tools and logs; the workbench words the id itself. */
  readonly title: string
  /** What a provider must do, for the brief. */
  readonly contract: string
  /** Whether Fill with AI may write an adapter for it while no provider exists. */
  readonly portable: boolean
  /** The check an adapter declaring it must pass (`harness_verify_port`); absent where no adapter may provide it. */
  check?(host: ContractHost, adapter: { readonly manifest: Readonly<Record<string, unknown>> }): ContractResult
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A named provider registration of DSH's (`ctx.computerUse`, `ctx.browserUse`): `providerName` while one is registered. */
export function registeredName(service: unknown): string | undefined {
  const name = typeof service === 'object' && service !== null ? (service as { providerName?: unknown }).providerName : undefined
  return typeof name === 'string' && name.length > 0 ? name : undefined
}

/**
 * The contracts. A check reads DSH's own seams where DSH has one: a computer-use provider registers with
 * `ctx.computerUse` (`@deepseek-ai/dsh-computer-use`: "Provider plugins inject `computerUse` and call
 * `ctx.computerUse.register(...)`"), a browser-use provider with `ctx.browserUse` (`@deepseek-ai/dsh-browser-use`,
 * docs/capability-seams.md: "One provider-owned name per service instance"), and a status line is drawn by a Client
 * plugin (`cordis.client` in the package.json, as DSH's own Client packages declare it). Code intelligence has no seam
 * a default DSH composes: Harness Forge answers through its own `LSP` tool (Claude Code's name), and an adapter through
 * a tool it registers, named `LSP` or `lsp`.
 */
export const CAPABILITIES: Readonly<Record<BuiltInCapability, CapabilitySpec>> = {
  'status-line': {
    id: 'status-line',
    title: 'status line',
    contract: 'Shows the plugin\'s status line (the text its `statusLine` command prints from the session\'s JSON on stdin) in the DSH Web UI, refreshed as the session changes.',
    portable: true,
    check: (_host, adapter) => {
      const client = isRecord(adapter.manifest['cordis']) ? adapter.manifest['cordis']['client'] : undefined
      return isRecord(client)
        ? { ok: true, detail: 'its package.json declares a Client plugin (`cordis.client`), which draws the status line' }
        : { ok: false, detail: 'its package.json declares no Client plugin (`cordis.client`): a status line is drawn in the Web UI by a Client plugin (dsh-doc references/ui-plugin.md)' }
    },
  },
  'code-intelligence': {
    id: 'code-intelligence',
    title: 'code intelligence',
    contract: 'Runs the plugin\'s language servers (`lspServers`) and answers the model\'s definition, reference and diagnostics requests through a tool named `LSP` (as Harness Forge\'s own and Claude Code\'s are) or `lsp`.',
    portable: true,
    check: (host) => {
      const tool = host.tools.find(name => (name === 'LSP' || name === 'lsp') && host.own?.(name) !== true)
      return tool !== undefined
        ? { ok: true, detail: `the tool \`${tool}\` is registered for the language servers to answer through` }
        : { ok: false, detail: 'no tool named `LSP` or `lsp` is registered besides Harness Forge\'s own: the language servers answer the model through one' }
    },
  },
  'tool-names': {
    id: 'tool-names',
    title: 'tool names',
    contract: 'Tells the model DSH\'s name for each tool of Claude Code or Codex a skill, command or agent names, and which have none.',
    // Harness Forge adds the note itself whenever its skills, commands or agents rows run.
    portable: false,
  },
  'computer-use': {
    id: 'computer-use',
    title: 'computer use',
    contract: 'Lets the model see and operate desktop applications (screenshots, pointer and keyboard input, accessibility trees), with the person\'s consent per application, as DSH Computer Use does.',
    portable: true,
    check: (host) => {
      const name = registeredName(host.service('computerUse'))
      return name !== undefined
        ? { ok: true, detail: `"${name}" is registered as DSH's computer-use provider` }
        : { ok: false, detail: host.service('computerUse') === undefined
            ? 'DSH composes no computer-use service (@deepseek-ai/dsh-computer-use), so no provider can register'
            : 'no computer-use provider is registered: a provider calls ctx.computerUse.register(name) (@deepseek-ai/dsh-computer-use)' }
    },
  },
  'browser-control': {
    id: 'browser-control',
    title: 'browser control',
    contract: 'Lets the model open, read and operate web pages in a browser: navigate, read the page, click and type, take screenshots.',
    portable: true,
    check: (host) => {
      const name = registeredName(host.service('browserUse'))
      if (name !== undefined) return { ok: true, detail: `"${name}" is registered as DSH's browser-use provider` }
      const navigate = host.tools.find(tool => /navigate/iu.test(tool))
      const screenshot = host.tools.find(tool => /screenshot/iu.test(tool))
      return navigate !== undefined && screenshot !== undefined
        ? { ok: true, detail: `the tools ${navigate} and ${screenshot} are registered` }
        : { ok: false, detail: 'no browser-use provider is registered (ctx.browserUse, @deepseek-ai/dsh-browser-use) and no tools to navigate and to take a screenshot are' }
    },
  },
  'hosted-connector': {
    id: 'hosted-connector',
    title: 'hosted connector',
    contract: 'Reaches the service the connector signs in to, through that service\'s own MCP server.',
    // A connector is hosted by its harness's vendor: a local adapter cannot stand in for it; the service's own server can.
    portable: false,
  },
}

/** The contract of a built-in capability, or undefined for one only adapters know. */
export function capabilitySpec(id: CapabilityId): CapabilitySpec | undefined {
  return Object.hasOwn(CAPABILITIES, id) ? CAPABILITIES[id as BuiltInCapability] : undefined
}

/** The providers rows registered, per Harness Forge service: one registry for every row of this Harness Forge. */
export class CapabilityRegistry {
  private readonly providers: CapabilityProvider[] = []

  /** Register a provider; returns its withdrawal. */
  provide(provider: CapabilityProvider): () => void {
    this.providers.push(provider)
    return () => {
      const at = this.providers.indexOf(provider)
      if (at >= 0) this.providers.splice(at, 1)
    }
  }

  /** The registered providers of one capability, first registered first. */
  of(capability: CapabilityId): CapabilityProvider[] {
    return this.providers.filter(provider => provider.capability === capability)
  }

  /** Every registered provider. */
  all(): readonly CapabilityProvider[] {
    return [...this.providers]
  }
}

const registries = new WeakMap<object, CapabilityRegistry>()

/** The registry of one Harness Forge service. */
export function registryOf(forge: object): CapabilityRegistry {
  let registry = registries.get(forge)
  if (registry === undefined) {
    registry = new CapabilityRegistry()
    registries.set(forge, registry)
  }
  return registry
}

/**
 * Register a provider of a capability with the Harness Forge service of `ctx` (a row's context): the workbench then
 * shows every part that needs the capability as provided by it. Returns its withdrawal; without the service it does
 * nothing.
 */
export function provideCapability(ctx: Context, provider: CapabilityProvider): () => void {
  return registryIn(ctx)?.provide(provider) ?? (() => {})
}

/** The registry of the Harness Forge service of `ctx`; undefined without the service. */
export function registryIn(ctx: object | undefined): CapabilityRegistry | undefined {
  const get = (ctx as { get?: (name: string) => unknown } | undefined)?.get
  const forge = typeof get === 'function' ? get.call(ctx, FORGE_SERVICE) as HarnessForge | undefined : undefined
  return forge === undefined ? undefined : registryOf(forge)
}

/** A provider whose status changes, as a row that runs one registers it: each `set` replaces the registration. */
export class ProvidedCapability {
  private release: (() => void) | undefined
  private current: CapabilityProvider

  constructor(private readonly registry: CapabilityRegistry, provider: CapabilityProvider) {
    this.current = provider
    this.release = registry.provide(provider)
  }

  get provider(): CapabilityProvider {
    return this.current
  }

  /** Its status and detail now; a provider that names another (`by`, `name`) is that one's. */
  set(status: CapabilityProvider['status'], detail?: string, by?: Pick<CapabilityProvider, 'by' | 'name' | 'yields'>): void {
    const next = { by: by?.by ?? this.current.by, name: by?.name ?? this.current.name }
    if (this.release === undefined || (status === this.current.status && detail === this.current.detail && next.by === this.current.by && next.name === this.current.name)) return
    const { detail: _detail, yields: _yields, ...rest } = this.current
    this.current = { ...rest, ...next, status, ...(detail !== undefined ? { detail } : {}), ...(by?.yields === true ? { yields: true } : {}) }
    this.release()
    this.release = this.registry.provide(this.current)
  }

  dispose(): void {
    this.release?.()
    this.release = undefined
  }
}
