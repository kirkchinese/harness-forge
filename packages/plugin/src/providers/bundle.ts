/**
 * The bundle Harness Forge writes around an installable provider (`table.ts`) for one DSH version, in its data folder,
 * for DSH's plugin manager to install like any local bundle:
 *
 * - `package.json`: the official packages at exactly that version (they peer on DSH's packages at that exact version),
 *   `engines.dsh` at that version, `dsh.bundle` with its patch and the platforms it runs on, and
 *   `harnessForge.provides` (the capability). DSH checks `engines.dsh` before importing a plugin (it alone decides
 *   when declared), and the plugin manager checks it before pnpm runs for a local path, so a DSH of another version
 *   refuses the row with an `incompatible-version` diagnostic instead of loading it (`@deepseek-ai/dsh-app-boot`
 *   README, "Before a profile imports a plugin"; `@deepseek-ai/dsh-plugin-manager` README, "Version compatibility").
 * - `cordis.patch.yml`: one row, the bundle's own (`runtime/providers/row-*.mjs`), which mounts the seam's registry
 *   unless the profile provides it and then the provider.
 * - for computer use, `server.mjs` (`runtime/providers/cua-server.mjs`).
 * @module @kirkchinese/harness-forge
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { InstallableProvider } from './table.js'

/** Bumped when the files Forge writes change, so an installed bundle of an older Forge reads as outdated. */
export const BUNDLE_GENERATION = 1

const RUNTIME = new URL('../../runtime/providers/', import.meta.url)

const runtimeFile = (name: string): string => readFileSync(fileURLToPath(new URL(name, RUNTIME)), 'utf8')

/** How a bundle is set up. */
export interface BundleOptions {
  /** Computer use: list every driver tool instead of the core set. */
  readonly allTools?: boolean
  /** Browser control: the Chrome or Chromium to launch. */
  readonly executablePath?: string
}

/** What `harnessForge` in the bundle's package.json holds. */
export interface BundleMark {
  readonly provides: readonly string[]
  readonly provider: string
  readonly dshVersion: string
  readonly generation: number
}

/** The files of a provider's bundle for one DSH version, by relative path. */
export function providerBundle(provider: InstallableProvider, dshVersion: string, options: BundleOptions = {}): Record<string, string> {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(dshVersion)) throw new Error(`"${dshVersion}" is not a DSH release version`)
  const mark: BundleMark = { provides: [provider.capability], provider: provider.id, dshVersion, generation: BUNDLE_GENERATION }
  const manifest = {
    name: provider.bundle,
    version: dshVersion,
    private: true,
    description: `${provider.title}: DeepSeek's experimental provider for DSH ${dshVersion}, installed by Harness Forge`,
    type: 'module',
    exports: { '.': './row.mjs', './package.json': './package.json' },
    engines: { dsh: dshVersion },
    dependencies: Object.fromEntries(provider.packages.map(name => [name, dshVersion])),
    dsh: {
      manifestVersion: 1,
      bundle: { patch: './cordis.patch.yml', platforms: [...provider.platforms] },
    },
    harnessForge: mark,
    license: 'MIT',
  }
  const config = provider.capability === 'computer-use'
    ? `        tools: ${options.allTools === true ? 'all' : 'core'}\n`
    : `        headless: true\n${options.executablePath !== undefined ? `        executablePath: ${JSON.stringify(options.executablePath)}\n` : ''}`
  const patch = `# Written by Harness Forge for DSH ${dshVersion}; remove it from Plugins or from Harness Forge.\n- insert:\n    - id: ${provider.bundle}\n      name: ${provider.bundle}\n      config:\n${config}`
  return {
    'package.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'cordis.patch.yml': patch,
    'row.mjs': runtimeFile(provider.capability === 'computer-use' ? 'row-computer-use.mjs' : 'row-browser-control.mjs'),
    ...provider.capability === 'computer-use' ? { 'server.mjs': runtimeFile('cua-server.mjs') } : {},
  }
}

/** The `harnessForge` mark of a bundle manifest Forge wrote, or undefined for anything else. */
export function bundleMark(manifest: unknown): BundleMark | undefined {
  const mark = typeof manifest === 'object' && manifest !== null ? (manifest as { harnessForge?: unknown }).harnessForge : undefined
  if (typeof mark !== 'object' || mark === null) return undefined
  const { provides, provider, dshVersion, generation } = mark as Record<string, unknown>
  if (!Array.isArray(provides) || typeof provider !== 'string' || typeof dshVersion !== 'string') return undefined
  return { provides: provides.filter((item): item is string => typeof item === 'string'), provider, dshVersion, generation: typeof generation === 'number' ? generation : 0 }
}

/** Whether an installed bundle fits the running DSH and this Forge: written for this version, by this generation. */
export function bundleCurrent(mark: BundleMark, dshVersion: string): boolean {
  return mark.dshVersion === dshVersion && mark.generation >= BUNDLE_GENERATION
}
