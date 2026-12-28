/**
 * What can be offered for a capability while nothing provides it: one table, a row per provider, each with the
 * platforms it runs on, the name it registers with DSH's seam, how the person gets it and the model tools it brings.
 * The first row for the platform is offered first; one that runs here already is found by the name it registers.
 * Harness Forge offers; it never installs by itself. Its own rows (`providers/table.ts`, install kind `forge`) it
 * installs in one step when the person asks and agrees.
 *
 * DSH publishes its experimental providers on npm, one version per DSH release, which its page does not list (read
 * from the 0.4.0-rc.1 packages, `src/index.ts`): `@deepseek-ai/dsh-experimental-computer-use-cua-driver-native`
 * registers `ctx.computerUse` as `cua-driver-native` and its tools as `cua_driver_native__<tool>`; `-cua-driver-mcp`
 * as `cua-driver-mcp`, through an installed Cua Driver executable; `-browser-use-chrome-devtools-mcp` and
 * `-playwright-mcp` register `ctx.browserUse` as `chrome-devtools-mcp` and `playwright-mcp` with the tools
 * `mcp__<name>__<tool>` (`@deepseek-ai/dsh-experimental-browser-use-runtime`, `mountSessionMcp`);
 * `-stagehand-native` as `stagehand-native` with `stagehand_<method>`. DSH's own Computer Use registers `dsh-cua`
 * (`@deepseek-ai/dsh-cua`) and runs programs through `cua_run_code`; it is on macOS and Windows, switched under Plugins
 * → Built-in plugin settings (DSH docs/subsystems/computer-use.md).
 * @module @kirkchinese/harness-forge
 */
import type { CapabilityId } from './registry.js'
import { providerOffers } from '../providers/table.js'

/** How the person gets a provider. */
export type ProviderInstall =
  /** A switch of DSH's own. */
  | { readonly kind: 'setting'; readonly where: string }
  /** A DSH plugin published on npm, in the version of the running DSH. */
  | { readonly kind: 'npm'; readonly spec: string }
  /** A plugin Harness Forge installs from Get plugins, with this input. */
  | { readonly kind: 'get-plugins'; readonly input: string }
  /** DeepSeek's experimental provider in a bundle Harness Forge writes for the running DSH and installs in one step (`providers/`). */
  | { readonly kind: 'forge'; readonly provider: string }

/** One provider that can be offered for a capability. */
export interface ProviderOffer {
  readonly capability: CapabilityId
  /** A stable id, for an installer to act on. */
  readonly id: string
  /** Its name as the person reads it. */
  readonly name: string
  readonly by: 'dsh' | 'plugin' | 'forge'
  /** The provider name it registers with DSH's seam (`ctx.computerUse`, `ctx.browserUse`), when it does. */
  readonly registers?: string
  readonly install: ProviderInstall
  /** The platforms it runs on (`process.platform`); every one when absent. */
  readonly platforms?: readonly NodeJS.Platform[]
  /** The prefix of the model tools it registers, for the tool-name note. */
  readonly toolPrefix?: string
}

const NPM_EXPERIMENTAL = '@deepseek-ai/dsh-experimental-'

/**
 * The table, in the order offered. Harness Forge's one-step rows (`providers/table.ts`) come right after DSH's own
 * Computer Use, ahead of the npm packages they are made of, and register the same names (`cua-driver-mcp`,
 * `chrome-devtools-mcp`), so a running one is found by its row.
 */
export const PROVIDER_OFFERS: readonly ProviderOffer[] = [
  { capability: 'computer-use', id: 'dsh-computer-use', name: 'DSH Computer Use', by: 'dsh', registers: 'dsh-cua', install: { kind: 'setting', where: 'Plugins → Built-in plugin settings → Computer use' }, platforms: ['darwin', 'win32'], toolPrefix: 'cua_' },
  ...providerOffers(),
  { capability: 'computer-use', id: 'dsh-experimental-computer-use-cua-driver-native', name: 'Cua Driver', by: 'dsh', registers: 'cua-driver-native', install: { kind: 'npm', spec: `${NPM_EXPERIMENTAL}computer-use-cua-driver-native` }, platforms: ['linux'], toolPrefix: 'cua_driver_native__' },
  { capability: 'computer-use', id: 'dsh-experimental-computer-use-cua-driver-mcp', name: 'Cua Driver (MCP)', by: 'dsh', registers: 'cua-driver-mcp', install: { kind: 'npm', spec: `${NPM_EXPERIMENTAL}computer-use-cua-driver-mcp` }, platforms: ['linux'] },
  { capability: 'browser-control', id: 'dsh-experimental-browser-use-chrome-devtools-mcp', name: 'Chrome DevTools', by: 'dsh', registers: 'chrome-devtools-mcp', install: { kind: 'npm', spec: `${NPM_EXPERIMENTAL}browser-use-chrome-devtools-mcp` }, toolPrefix: 'mcp__chrome-devtools-mcp__' },
  { capability: 'browser-control', id: 'dsh-experimental-browser-use-playwright-mcp', name: 'Playwright', by: 'dsh', registers: 'playwright-mcp', install: { kind: 'npm', spec: `${NPM_EXPERIMENTAL}browser-use-playwright-mcp` }, toolPrefix: 'mcp__playwright-mcp__' },
  { capability: 'browser-control', id: 'dsh-experimental-browser-use-stagehand-native', name: 'Stagehand', by: 'dsh', registers: 'stagehand-native', install: { kind: 'npm', spec: `${NPM_EXPERIMENTAL}browser-use-stagehand-native` }, toolPrefix: 'stagehand_' },
  { capability: 'browser-control', id: 'chrome-devtools-mcp', name: 'chrome-devtools-mcp', by: 'plugin', install: { kind: 'get-plugins', input: 'ChromeDevTools/chrome-devtools-mcp' } },
]

/** The rows of a capability that run on a platform, in the order offered. */
export function offersFor(capability: CapabilityId, platform: NodeJS.Platform, offers: readonly ProviderOffer[] = PROVIDER_OFFERS): ProviderOffer[] {
  return offers.filter(offer => offer.capability === capability && (offer.platforms === undefined || offer.platforms.includes(platform)))
}

/** The row of a provider registered under `name` with DSH's seam, on any platform. */
export function offerRegisteredAs(capability: CapabilityId, name: string, offers: readonly ProviderOffer[] = PROVIDER_OFFERS): ProviderOffer | undefined {
  return offers.find(offer => offer.capability === capability && offer.registers === name)
}

/**
 * The prefixes of the model tools a provider registered under `name` brings: its row's, else what DSH's providers
 * derive from their name (`cua_driver_native__…`, `mcp__chrome-devtools-mcp__…`).
 */
export function toolPrefixesOf(capability: CapabilityId, name: string): string[] {
  const known = offerRegisteredAs(capability, name)?.toolPrefix
  return known !== undefined ? [known] : [`${name.replace(/[^A-Za-z0-9]/gu, '_')}__`, `mcp__${name}__`]
}
