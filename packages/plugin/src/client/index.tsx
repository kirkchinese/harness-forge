/**
 * Harness Forge's browser half: its page (`page.tsx`) and its entry in DSH's sidebar. Every request goes through the
 * `harnessCompat` Remote namespace.
 * @module @kirkchinese/harness-forge/client
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'

import en from './locale/en.json' with { type: 'json' }
import zh from './locale/zh.json' with { type: 'json' }
import contribution, { setMountedRemote, setMountedRemoteError } from './typert.js'
import { registerModsDock } from './mods.js'
import { registerStatusLineDock } from './statusline.js'
import type { Key, TFn } from './shared.js'
import { HarnessPage } from './page.js'

const NS = 'harnessForge'
const PANEL_ID = 'harness-forge' as never

/** Services the browser half needs before apply runs. */
export const inject = ['slots', 'locale', 'remote']

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    harnessForge: Key
  }
}

/** The client context, for actions outside React (opening a session). */
let clientCtx: ClientContext | undefined

function openSession(id: string): void {
  const workspace = clientCtx?.get('uiWorkspace') as { openSession?(target: string): void } | undefined
  workspace?.openSession?.(id)
}

/** The interface language (`en`, `zh`, …), which a port session's agent is told to talk in. */
function activeLanguage(): string | undefined {
  try {
    return (clientCtx as unknown as { locale?: { getLocale?(): { active?: string } } } | undefined)?.locale?.getLocale?.().active
  } catch {
    return undefined
  }
}

/** Harness Forge's mark in DSH's sidebar: an anvil, as in its logo. */
function HarnessIcon({ size = 18 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      <path d="M5.2 4.2h8.3c0 2-1.5 3.3-3.6 3.5L9.4 9.6l1.7 2.4H5.5l1.7-2.4-.4-1.9C4.4 7.6 2.6 6.4 2.2 4.9h3z" />
    </svg>
  )
}

/** Client plugin body. */
export function apply(ctx: ClientContext): void {
  clientCtx = ctx
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'harness-forge: locale')
  const t = ctx.locale.bind(NS) as TFn
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
  }, ((props: { t: TFn }) => <HarnessPage t={props.t} openSession={openSession} language={activeLanguage()} />) as never))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 30,
    locale: NS,
    label: () => t('panel'),
  }, HarnessIcon as never))
  registerModsDock(ctx, t)
  registerStatusLineDock(ctx, t)

  void mountRemote(ctx as unknown as RemoteHost, contribution).then(setMountedRemote, (error: unknown) => {
    setMountedRemoteError(error)
    ctx.logger?.warn?.('harness-forge: the harnessCompat Remote namespace did not mount', error)
  })
}

/** What {@link mountRemote} reads of the client context. */
export interface RemoteHost {
  readonly remote: { $mount(value: unknown): Promise<() => Promise<void>> }
  get(name: string): unknown
}

/**
 * Mount the Remote contribution and return its namespace.
 *
 * The namespace's service key is `remote:<namespace>` from DSH 0.4 and `remote.<namespace>` before (0.4 upgrade guide
 * "Cordis associated service keys use `:` instead of `.`", whose `.` fallback is temporary); 0.3 answers the `:` key
 * with undefined. Only `ctx.get` reads it without an `inject` of the key: a property (`ctx.remote.harnessCompat`,
 * `ctx.root`) throws "cannot get property … without inject" in this context. On 0.3 the namespace is served a task
 * after `$mount` resolves, and `ctx.get` throws the same before.
 * @throws when the namespace is not served.
 */
export async function mountRemote(ctx: RemoteHost, value: unknown): Promise<unknown> {
  await ctx.remote.$mount(value)
  await new Promise(resolve => setTimeout(resolve, 0))
  const namespace = ctx.get('remote:harnessCompat') ?? ctx.get('remote.harnessCompat')
  if (namespace === undefined) throw new Error('the harnessCompat Remote namespace was not registered')
  return namespace
}
