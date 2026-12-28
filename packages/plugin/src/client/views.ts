/**
 * The pages the list on the left opens, and going from one to another.
 * @module @kirkchinese/harness-forge/client
 */

export type View =
  | { readonly kind: 'home' | 'sessions' | 'capabilities' | 'settings' | 'diagnostics' }
  /** Get plugins, its field filled in with `input` when a page sends the person there for one plugin. */
  | { readonly kind: 'get'; readonly input?: string }
  /** One plugin, or the person's own settings of a harness. */
  | { readonly kind: 'item'; readonly id: string }

export type Go = (view: View) => void

const KEY = 'harness-forge.view'

/** The page left last in this browser tab, so opening Harness Forge again returns to it. */
export function rememberedView(): View | undefined {
  try {
    const value = JSON.parse(globalThis.sessionStorage?.getItem(KEY) ?? 'null') as { kind?: unknown; id?: unknown } | null
    if (value?.kind === 'item' && typeof value.id === 'string') return { kind: 'item', id: value.id }
    if (value?.kind === 'get' || value?.kind === 'sessions' || value?.kind === 'capabilities' || value?.kind === 'settings' || value?.kind === 'diagnostics') return { kind: value.kind }
    // The page was called Gaps before 0.7.
    if (value?.kind === 'gaps') return { kind: 'capabilities' }
  } catch {
    // Storage that cannot be read: the page starts at the overview.
  }
  return undefined
}

export function rememberView(view: View): void {
  try {
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify(view))
  } catch {
    // Not remembered: the page starts at the overview next time.
  }
}
