/**
 * The status line under the composer: what the active Claude Code status line printed for this session, as the
 * status line row publishes it (adapter surface `harness-forge-statusline`). Its runs are text with a style, drawn
 * as text: no markup reaches the page. Colours are mixed with the theme's text colour, so a script written for a dark
 * terminal reads in the light theme and the dark one alike. One line shows by default, the rest on request; nothing
 * shows while no status line is configured or it is switched off. A failure is a short note, once.
 * @module @kirkchinese/harness-forge/client
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { stream } from './typert.js'
import { fill, type TFn } from './shared.js'

/** The surface id the host publishes (`statusline/service.ts`). */
export const STATUS_SURFACE = 'harness-forge-statusline'
const EXPANDED_KEY = 'harness-forge.statusline.expanded'
/** How long to wait before asking again when the host has no status line surface (its row is off or starting). */
const RETRY_MS = 30_000
/** Claude Code's spacing on each side of the line, in columns ("make it at least four columns narrower than the terminal"). */
const SIDE_COLUMNS = 2

type Color = { readonly ansi: number } | { readonly rgb: readonly [number, number, number] }

interface Segment {
  readonly text: string
  readonly style?: {
    readonly fg?: Color
    readonly bg?: Color
    readonly bold?: true
    readonly dim?: true
    readonly italic?: true
    readonly underline?: true
    readonly inverse?: true
    readonly strike?: true
  }
}

interface Snapshot {
  /** `adapter`: an installed adapter draws the line (`adapter`), so this one draws nothing. */
  readonly state: 'none' | 'off' | 'adapter' | 'shown'
  readonly lines: ReadonlyArray<readonly Segment[]>
  readonly padding: number
  readonly source?: { readonly name: string; readonly origin: 'settings' | 'plugin'; readonly command: string }
  readonly adapter?: string
  readonly note?: { readonly code: 'failed' | 'timeout' | 'not-started'; readonly detail: string }
  readonly at: number
}

/** A session's line, fed by the host's stream; reopened at a new width. */
class LineStore {
  private snapshot: Snapshot | undefined
  private readonly listeners = new Set<() => void>()
  private source: { dispose(): void } | undefined
  private size: { columns?: number; rows?: number } = {}
  private opening = false
  private retry: ReturnType<typeof setTimeout> | undefined
  private disposed = false

  constructor(private readonly sessionId: string) {}

  getSnapshot = (): Snapshot | undefined => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The size it is shown at, in columns and rows: a new width opens the stream again, as a resized terminal runs the line again. */
  resize(columns: number, rows: number): void {
    const changed = this.size.columns === undefined || Math.abs(this.size.columns - columns) >= 2
    this.size = { columns, rows }
    if (!changed) return
    this.source?.dispose()
    this.source = undefined
    this.open()
  }

  private set(next: Snapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }

  private open(): void {
    if (this.source !== undefined || this.opening || this.disposed) return
    this.opening = true
    void (async () => {
      let handle: ({ dispose(): void } & AsyncIterable<Snapshot>) | undefined
      try {
        handle = await stream<Snapshot>('adapterSurface', { adapter: STATUS_SURFACE, session: this.sessionId, ...this.size })
        this.source = handle
        this.opening = false
        for await (const snapshot of handle) this.set(snapshot)
      } catch {
        // No surface yet (its row is off or starting): asked again later.
        if (this.retry === undefined && !this.disposed) {
          this.retry = setTimeout(() => {
            this.retry = undefined
            this.open()
          }, RETRY_MS)
        }
      } finally {
        if (this.source === handle) this.source = undefined
        this.opening = false
      }
    })()
  }

  dispose(): void {
    this.disposed = true
    if (this.retry !== undefined) clearTimeout(this.retry)
    this.source?.dispose()
    this.source = undefined
    this.listeners.clear()
  }
}

// -----------------------------------------------------------------------------
// Drawing
// -----------------------------------------------------------------------------

/** The 16 ANSI colours, before they are mixed with the theme's text colour. */
const ANSI: readonly string[] = [
  'var(--dsw-alias-label-primary, #1f2328)', '#cf222e', '#1a7f37', '#9a6700', '#0969da', '#8250df', '#1b7c83', 'var(--dsw-alias-label-secondary, #59636e)',
  'var(--dsw-alias-label-tertiary, #8c959f)', '#e5534b', '#2da44e', '#bf8700', '#218bff', '#a475f9', '#3192aa', 'var(--dsw-alias-label-primary, #1f2328)',
]

/** A colour that reads on this theme: the script's colour, pulled toward the theme's text colour. */
function themed(color: Color, share = 72): string {
  const base = 'ansi' in color ? ANSI[color.ansi] ?? ANSI[7]! : `rgb(${color.rgb.join(' ')})`
  // The neutral ANSI colours are the theme's own text colours already.
  if ('ansi' in color && [0, 7, 8, 15].includes(color.ansi)) return base
  return `color-mix(in srgb, ${base} ${String(share)}%, var(--dsw-alias-label-primary, #1f2328))`
}

/** A run's style as CSS: text colour, a light background, weight and decoration. */
export function segmentStyle(style: Segment['style']): CSSProperties | undefined {
  if (style === undefined) return undefined
  const css: CSSProperties = {}
  const fg = style.inverse === true ? style.bg : style.fg
  const bg = style.inverse === true ? style.fg ?? { ansi: 7 } : style.bg
  if (fg !== undefined) css.color = themed(fg)
  if (bg !== undefined) css.backgroundColor = `color-mix(in srgb, ${themed(bg, 100)} 22%, transparent)`
  if (style.bold === true) css.fontWeight = 600
  if (style.dim === true) css.opacity = 0.65
  if (style.italic === true) css.fontStyle = 'italic'
  const decoration = [style.underline === true ? 'underline' : '', style.strike === true ? 'line-through' : ''].filter(item => item.length > 0).join(' ')
  if (decoration.length > 0) css.textDecoration = decoration
  return css
}

function Line({ segments }: { segments: readonly Segment[] }): ReactNode {
  return (
    <div className="hf-sl-line">
      {segments.length === 0 ? '\u00a0' : segments.map((segment, index) => <span key={index} style={segmentStyle(segment.style)}>{segment.text}</span>)}
    </div>
  )
}

const CSS = `
.hf-sl { position: relative; margin: 4px 0 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #59636e); font-variant-numeric: tabular-nums; }
.hf-sl-empty { height: 0; margin: 0; overflow: hidden; }
.hf-sl-row { display: flex; align-items: flex-start; gap: 4px; }
.hf-sl-lines { flex: 1; min-width: 0; }
.hf-sl-line { white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.hf-sl-toggle { flex: none; border: 0; background: transparent; cursor: pointer; padding: 0 6px; border-radius: 6px; color: inherit; font: inherit; opacity: 0.7; }
.hf-sl-toggle:hover { opacity: 1; background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,0.06)); }
.hf-sl-note { display: flex; align-items: center; gap: 6px; font-family: inherit; font-size: 11px; opacity: 0.85; color: var(--dsw-alias-state-warn-label, #9a6700); }
.hf-sl-measure { position: absolute; visibility: hidden; white-space: pre; pointer-events: none; }
`

let styled = false
function ensureStyles(): void {
  if (styled || typeof document === 'undefined') return
  styled = true
  const style = document.createElement('style')
  style.dataset['hfStatusline'] = ''
  style.textContent = CSS
  document.head.append(style)
}

function readExpanded(): boolean {
  try {
    return globalThis.localStorage?.getItem(EXPANDED_KEY) === '1'
  } catch {
    return false
  }
}

/** The note's text, in the person's language; a session DSH does not run (an archived one) shows none. */
function noteText(t: TFn, note: NonNullable<Snapshot['note']>): string | undefined {
  switch (note.code) {
    case 'failed': return fill(t('statusLineFailed'), { detail: note.detail })
    case 'timeout': return fill(t('statusLineTimeout'), { seconds: note.detail })
    case 'not-started': return fill(t('statusLineNotStarted'), { detail: note.detail })
    default: return undefined
  }
}

interface DockProps {
  readonly sessionId: string
  readonly store: LineStore
  readonly t: TFn
}

function StatusLineDock({ store, t }: DockProps): ReactNode {
  ensureStyles()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [expanded, setExpanded] = useState(readExpanded)
  const [dismissed, setDismissed] = useState<string | undefined>(undefined)
  const box = useRef<HTMLDivElement | null>(null)
  const probe = useRef<HTMLSpanElement | null>(null)
  const padding = snapshot?.padding ?? 0

  // The width in columns the line has, plus the spacing Claude Code adds, is what a script reads as `COLUMNS`.
  useEffect(() => {
    const element = box.current
    if (element === null) return undefined
    const measure = (): void => {
      const char = probe.current?.getBoundingClientRect().width ?? 7.2
      const columns = Math.max(20, Math.floor(element.clientWidth / (char > 0 ? char : 7.2))) + SIDE_COLUMNS * 2 + padding * 2
      const rows = Math.max(10, Math.floor((globalThis.innerHeight ?? 800) / 18))
      store.resize(columns, rows)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(element)
    return () => { observer?.disconnect() }
  }, [store, padding])

  const toggle = useCallback(() => {
    setExpanded((value) => {
      try {
        globalThis.localStorage?.setItem(EXPANDED_KEY, value ? '0' : '1')
      } catch {
        // Not remembered.
      }
      return !value
    })
  }, [])

  const note = snapshot?.note !== undefined ? noteText(t, snapshot.note) : undefined
  const noteKey = snapshot?.note === undefined ? undefined : `${snapshot.note.code}\0${snapshot.note.detail}`
  const lines = snapshot?.state === 'shown' ? snapshot.lines : []
  const showNote = note !== undefined && noteKey !== dismissed
  const shown = expanded ? lines : lines.slice(0, 1)
  const title = snapshot?.source === undefined ? undefined : fill(t('statusLineSource'), { name: snapshot.source.origin === 'settings' ? t('statusLineFromSettings') : snapshot.source.name })
  return (
    <div ref={box} className={lines.length === 0 && !showNote ? 'hf-sl hf-sl-empty' : 'hf-sl'} data-at={snapshot?.at ?? 0} role={lines.length > 0 ? 'status' : undefined} aria-label={title} title={title}>
      <span ref={probe} className="hf-sl-measure" aria-hidden="true">0</span>
      {lines.length === 0 ? null : (
        <div className="hf-sl-row" style={{ paddingInline: `calc(${String(padding)}ch + 12px)` }}>
          <div className="hf-sl-lines">
            {shown.map((line, index) => <Line key={index} segments={line} />)}
          </div>
          {lines.length > 1
            ? <button type="button" className="hf-sl-toggle" aria-expanded={expanded} aria-label={expanded ? t('statusLineLess') : fill(t('statusLineMore'), { count: lines.length })} onClick={toggle}>{expanded ? '−' : `+${String(lines.length - 1)}`}</button>
            : null}
        </div>
      )}
      {showNote
        ? (
            <div className="hf-sl-note" role="status" style={{ paddingInline: '12px' }}>
              <span>{note}</span>
              <button type="button" className="hf-sl-toggle" aria-label={t('statusLineDismiss')} onClick={() => { setDismissed(noteKey) }}>×</button>
            </div>
          )
        : null}
    </div>
  )
}

/** Register the dock entry under the composer that draws a session's status line. */
export function registerStatusLineDock(ctx: ClientContext, t: TFn): void {
  const stores = new Map<string, LineStore>()
  ctx.effect(() => () => {
    for (const store of stores.values()) store.dispose()
    stores.clear()
  }, 'harness-forge: status line')
  const storeOf = (sessionId: string): LineStore => {
    let store = stores.get(sessionId)
    if (store === undefined) {
      store = new LineStore(sessionId)
      stores.set(sessionId, store)
    }
    return store
  }
  const slots = (ctx as unknown as { slots: { inject(name: string, run: () => () => void): void; register(spec: unknown, component: unknown): () => void } }).slots
  // "Ambient entries below the composer card" (DSH's `conversation.composer.dock`): where Claude Code shows its line.
  slots.inject('conversation.composer.dock', () => slots.register({
    name: 'conversation.composer.dock',
    id: 'harness-forge-statusline',
    order: 10,
    inject: (sessionId: string) => ({ sessionId, store: storeOf(sessionId) }),
  }, ((props: Omit<DockProps, 't'>) => <StatusLineDock {...props} t={t} />) as never))
}
