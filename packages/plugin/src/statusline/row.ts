/**
 * The status line row: Claude Code's `statusLine` (https://code.claude.com/docs/en/statusline.md) for DSH
 * sessions. It mounts the migrated parts that give a status line (the person's own setting, a plugin that sets one
 * up), runs the active one for each session a browser shows, with the session's JSON on stdin, and publishes what
 * it printed as the adapter surface `harness-forge-statusline`, which the browser half draws under the composer. It
 * provides the `status-line` capability.
 *
 * One status line at a time: while an enabled adapter brings a status line part that is mounted here
 * (`harnessForge.ports`) or provides the capability to every plugin (`harnessForge.provides`), this row draws none,
 * and the capability's provider is that adapter.
 * @module @kirkchinese/harness-forge/statusline
 */
import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { claudeSettingsStatusLine, HarnessError, type ForeignPlugin } from '@kirkchinese/harness-forge-core'
import { ProvidedCapability, registryOf } from '../capabilities/registry.js'
import { onDsh } from '../dsh/host.js'
import type { Disposer } from '../forge/contract.js'
import { mounted, Parts, rowEffect } from '../forge/row.js'
import { FORGE_SERVICE, type HarnessForge } from '../forge/service.js'
import { coveringAdapter, type AdapterCoverage } from '../workbench/overview.js'
import { readSettings, settingsPathFor, statusLineEnabled } from '../workbench/settings.js'
import { Workbench } from '../workbench/workbench.js'
import { SessionFacts } from './facts.js'
import { STATUS_SURFACE, StatusLineService, type StatusSource } from './service.js'
import { pluginStatusLine, runnable, statusLineSpec } from './spec.js'

export const name = 'harness-forge-statusline'
export const inject = [FORGE_SERVICE]

/** The status line row. */
export function apply(ctx: Context): void {
  rowEffect(ctx, 'statusline', forge => startStatusLine(ctx, forge))
}

/** How often the settings files the active line depends on are looked at for a change. */
const SETTINGS_POLL_MS = 1500
/** How often the installed adapters are read again while a status line part is mounted. */
const ADAPTERS_POLL_MS = 15_000

/** The capability's detail while an adapter draws the line. */
export const YIELDED_DETAIL = 'Harness Forge draws the status line itself once this adapter is removed'

/** The adapter that draws a status line for these parts: one providing the capability, else one bringing a mounted part. */
export function adapterDrawing(sources: readonly StatusSource[], adapters: readonly AdapterCoverage[]): string | undefined {
  const providing = adapters.find(adapter => (adapter.provides ?? []).includes('status-line'))
  if (providing !== undefined) return providing.name
  for (const source of sources) {
    const covering = source.part === undefined ? undefined : coveringAdapter({ name: source.part.plugin }, { name: source.part.component }, adapters)
    if (covering !== undefined) return covering
  }
  return undefined
}

/** The `statusLine` of a settings file as it is now; undefined when the file cannot be read. */
function liveSetting(file: string): { readonly value: unknown } | undefined {
  try {
    const settings = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return { value: typeof settings === 'object' && settings !== null && !Array.isArray(settings) ? (settings as Record<string, unknown>)['statusLine'] : undefined }
  } catch {
    return undefined
  }
}

/**
 * The line a mounted part gives. The person's own setting is read from its file each time, as Claude Code "reloads
 * settings automatically and runs your script as soon as you save the file"; a plugin's line is the person's
 * setting while it runs one of the plugin's files.
 */
function sourceOf(plugin: ForeignPlugin, component: { readonly id: string; readonly name: string }, specPath: string | undefined): StatusSource {
  const own = claudeSettingsStatusLine(plugin)
  const base = { componentId: component.id, name: plugin.displayName ?? plugin.name, part: { plugin: plugin.name, component: component.name } }
  if (own !== undefined) {
    return {
      ...base,
      origin: 'settings',
      spec: () => statusLineSpec((specPath === undefined ? undefined : liveSetting(specPath))?.value ?? own.component.metadata?.['statusLine']),
    }
  }
  return { ...base, origin: 'plugin', spec: () => pluginStatusLine(plugin, homedir()) }
}

/** Start the status line row on the shared service. Returns its teardown. */
export function startStatusLine(ctx: Context, forge: HarnessForge, options: { readonly adaptersPollMs?: number } = {}): Disposer {
  const facts = new SessionFacts(ctx, forge)
  // The enabled adapters as last read (`Workbench.enabledAdapters`, the overview's own decision).
  let adapters: readonly AdapterCoverage[] = []
  const service = new StatusLineService({
    facts: (sessionId, signal) => facts.read(sessionId, signal),
    // "The `command` field runs in a shell": bash, or PowerShell on Windows without Git Bash, as hooks run, with the
    // imported settings' `env`.
    run: (command, { sessionId, cwd, env, stdin, timeoutMs, signal }) => forge.shell.runShell(command, forge.shell.defaultKind, {
      cwd,
      env: { ...forge.settings.env({ id: sessionId }), ...env },
      stdin,
      timeoutMs,
      signal,
    }),
    observe: (componentId, ok, detail) => { forge.observe(componentId, 'statusline', ok, detail) },
    enabled: () => statusLineEnabled(readSettings(forge.statePath)),
    hooksDisabled: sessionId => forge.settings.hooksDisabled({ id: sessionId }),
    yieldsTo: sources => adapterDrawing(sources, adapters),
  })
  let reading: Promise<void> | undefined
  const readAdapters = (): Promise<void> => {
    reading ??= new Workbench(forge).enabledAdapters().then((found) => {
      adapters = found
      service.refresh()
    }, () => undefined).finally(() => { reading = undefined })
    return reading
  }

  const parts = new Parts(ctx, forge, 'statusline')
  parts.add('session events', () => onDsh(ctx, 'session/event', ((session: { readonly header?: { readonly id?: string }; readonly id?: string }, event: { readonly type: string; readonly data?: unknown }) => {
    const id = session.header?.id ?? session.id
    if (id === undefined) return
    facts.event(id, event.type, event.data)
    service.event(id, event.type)
  }) as never, { owner: 'statusline' }))
  parts.add('session end', () => onDsh(ctx, 'agent/disposed', ((payload: { agent?: { session?: { header?: { id?: string } } } }) => {
    const id = payload.agent?.session?.header?.id
    if (id === undefined) return
    service.ended(id)
    facts.forget(id)
  }) as never, { owner: 'statusline' }))
  parts.add('runs', () => () => { service.dispose() })
  // The browser reaches the host only through the workbench row's Remote namespace: the line is published there
  // while that row runs.
  parts.add('surface', () => {
    const fiber = ctx.inject(['harnessCompat'], (remoteCtx) => {
      const remote = remoteCtx.get('harnessCompat') as { registerAdapterSurface?(id: string, source: { read(sessionId: string, request: Readonly<Record<string, unknown>>): unknown }): { changed(sessionId: string): void; dispose(): void } } | undefined
      const surface = remote?.registerAdapterSurface?.(STATUS_SURFACE, { read: (sessionId, request) => service.read(sessionId, request) })
      if (surface === undefined) return
      service.setPublisher(surface)
      remoteCtx.effect(() => () => {
        service.setPublisher(undefined)
        surface.dispose()
      }, 'harness-forge.statusline: surface')
    }) as unknown as { dispose(): unknown }
    return () => { void fiber.dispose() }
  })
  // The Settings switch and the person's Claude Code settings (a plugin's setup writes its line there).
  parts.add('settings', () => {
    const files = [settingsPathFor(forge.statePath), join(homedir(), '.claude', 'settings.json')]
    const changed = (): void => { service.refresh() }
    for (const file of files) watchFile(file, { interval: SETTINGS_POLL_MS, persistent: false }, changed)
    return () => { for (const file of files) unwatchFile(file, changed) }
  })
  parts.add('capability', () => {
    const capability = new ProvidedCapability(registryOf(forge), { capability: 'status-line', by: 'forge', name: 'Harness Forge', status: 'available' })
    const update = (): void => {
      const adapter = service.yieldedTo()
      if (adapter !== undefined) {
        capability.set('active', YIELDED_DETAIL, { by: 'adapter', name: adapter, yields: true })
        return
      }
      const active = service.current()
      capability.set(active !== undefined ? 'active' : service.configured() ? 'off' : 'available', active?.spec.command, { by: 'forge', name: 'Harness Forge' })
    }
    const stop = service.onChange(update)
    update()
    return () => {
      stop()
      capability.dispose()
    }
  })
  // An adapter installed, enabled or removed while a part is mounted: read again now and then.
  parts.add('adapters', () => {
    const timer = setInterval(() => { if (service.hasSources()) void readAdapters() }, options.adaptersPollMs ?? ADAPTERS_POLL_MS)
    timer.unref?.()
    return () => { clearInterval(timer) }
  })
  parts.add('statusline mounter', () => forge.registerMounter('statusline', {
    mount: async ({ component, plugin }) => {
      if (component.kind !== 'ui' || component.surface !== 'statusline') throw new HarnessError('component-failed', `action expects a status line: ${component.id}`)
      const source = sourceOf(plugin, component, component.specPath)
      const spec = source.spec()
      if (source.origin === 'settings' && spec !== undefined && !runnable(spec)) throw new HarnessError('component-failed', spec.invalid)
      await readAdapters()
      const dispose = service.addSource(source)
      const adapter = service.yieldedTo()
      const message = source.origin === 'settings'
        ? `status line: ${runnable(spec) ? spec.command : 'none set'}`
        : runnable(spec) ? `drawn by your Claude Code statusLine: ${spec.command}` : 'waits for its setup to point your Claude Code statusLine at it'
      return { outcome: mounted(component, 'L1b', adapter !== undefined ? `drawn by the adapter ${adapter}, not by Harness Forge` : message), disposer: async () => { dispose() } }
    },
  }))
  return () => parts.dispose()
}
