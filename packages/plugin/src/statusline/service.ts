/**
 * The status line row's state: the status lines migrated parts give, the one that is active, and each shown
 * session's run of it. One line is active at a time: the person's own Claude Code setting first (the
 * `statusline-settings` part of `claude-code:user`), else the first plugin whose setup pointed the person's Claude
 * Code `statusLine` at it. It runs only for sessions a browser shows: a session is shown from the first read of its
 * line until a change of it is not read again (the browser stopped watching), and its timed runs stop then.
 * @module @kirkchinese/harness-forge/statusline
 */
import type { ProcessOutcome } from '../hooks/process.js'
import type { AnsiLine } from './ansi.js'
import type { StatusFacts } from './payload.js'
import { SessionLine, RUN_TIMEOUT_MS, type LineNote } from './runner.js'
import { runnable, type InvalidStatusLine, type StatusLineSpec } from './spec.js'

/** The adapter surface id the browser half reads (`adapterSurface` / `adapterRead`). */
export const STATUS_SURFACE = 'harness-forge-statusline'

/** How long after a change the browser has to read it before the session counts as not shown. */
const WATCH_GRACE_MS = 5_000

/** Session events after which Claude Code runs the line again: "A new assistant message arrives", "`/compact` finishes". */
const TRIGGERS: ReadonlySet<string> = new Set(['assistant/message', 'compaction/end', 'turn/end'])

/** A migrated part that gives a status line. */
export interface StatusSource {
  readonly componentId: string
  /** Whose line it is, as the browser names it: the plugin's name, or the person's own settings. */
  readonly name: string
  readonly origin: 'settings' | 'plugin'
  /** The original's plugin and part names, as an adapter's `harnessForge.ports` names them. */
  readonly part?: { readonly plugin: string; readonly component: string }
  /** The line it gives now; undefined while it gives none (a plugin not set up yet). */
  spec(): StatusLineSpec | InvalidStatusLine | undefined
}

/** What the browser draws for a session. */
export interface StatusSnapshot {
  /**
   * `none`: no line is configured; `off`: the person switched the status line off; `adapter`: an installed adapter
   * draws it (`adapter`), so this one does not; `shown`: the active line.
   */
  readonly state: 'none' | 'off' | 'adapter' | 'shown'
  readonly lines: readonly AnsiLine[]
  /** The setting's `padding`, in characters on each side. */
  readonly padding: number
  readonly source?: { readonly name: string; readonly origin: 'settings' | 'plugin'; readonly command: string }
  readonly adapter?: string
  readonly note?: LineNote
  readonly at: number
}

/** What the service runs on. */
export interface StatusHost {
  facts(sessionId: string, signal: AbortSignal): Promise<StatusFacts | undefined>
  run(command: string, options: { readonly sessionId: string; readonly cwd: string; readonly env: Readonly<Record<string, string>>; readonly stdin: string; readonly timeoutMs: number; readonly signal: AbortSignal }): Promise<ProcessOutcome>
  observe(componentId: string, ok: boolean, detail: string): void
  /** The Settings switch. */
  enabled(): boolean
  /** Imported settings' `disableAllHooks` for the session: Claude Code then runs no status line but a managed one, which DSH has none of. */
  hooksDisabled(sessionId: string): boolean
  /** The installed adapter that draws a status line for these parts, so this service draws none; undefined when none does. */
  yieldsTo?(sources: readonly StatusSource[]): string | undefined
}

interface Shown {
  readonly line: SessionLine
  watched: boolean
  lastRead: number
  check?: ReturnType<typeof setTimeout>
}

export class StatusLineService {
  private readonly sources: StatusSource[] = []
  private readonly sessions = new Map<string, Shown>()
  private active: { readonly source: StatusSource; readonly spec: StatusLineSpec } | undefined
  private yielded: string | undefined
  private publisher: { changed(sessionId: string): void } | undefined
  private listeners = new Set<() => void>()

  constructor(private readonly host: StatusHost) {}

  /** Add a part's line; returns its removal. The active line is chosen again either way. */
  addSource(source: StatusSource): () => void {
    this.sources.push(source)
    this.refresh()
    return () => {
      const at = this.sources.indexOf(source)
      if (at >= 0) this.sources.splice(at, 1)
      this.refresh()
    }
  }

  /** The line that runs now, if any. */
  current(): { readonly source: StatusSource; readonly spec: StatusLineSpec } | undefined {
    return this.active
  }

  /** The adapter that draws the status line instead, if one does. */
  yieldedTo(): string | undefined {
    return this.yielded
  }

  /** Whether any part gives a line, whatever the switch says. */
  configured(): boolean {
    return this.sources.some(source => runnable(source.spec()))
  }

  /** Whether any part that can give a line is mounted. */
  hasSources(): boolean {
    return this.sources.length > 0
  }

  /** Told when the active line or the switch changes (the capability's status). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Choose the active line again: the switch, the sources or a setting they read changed. */
  refresh(): void {
    const before = this.active
    const yieldedBefore = this.yielded
    this.active = undefined
    // One status line at a time: an adapter that draws one for these parts (or for every plugin) keeps it.
    this.yielded = this.sources.length > 0 ? this.host.yieldsTo?.(this.sources) : undefined
    if (this.yielded === undefined && this.host.enabled()) {
      const ordered = [...this.sources.filter(source => source.origin === 'settings'), ...this.sources.filter(source => source.origin === 'plugin')]
      for (const source of ordered) {
        const spec = source.spec()
        if (runnable(spec)) {
          this.active = { source, spec }
          break
        }
      }
    }
    const same = before?.source === this.active?.source && JSON.stringify(before?.spec) === JSON.stringify(this.active?.spec) && yieldedBefore === this.yielded
    for (const [sessionId, shown] of this.sessions) shown.line.configure(this.specFor(sessionId))
    if (!same) {
      for (const sessionId of this.sessions.keys()) this.publisher?.changed(sessionId)
      for (const listener of [...this.listeners]) listener()
    }
  }

  private specFor(sessionId: string): StatusLineSpec | undefined {
    return this.active === undefined || this.host.hooksDisabled(sessionId) ? undefined : this.active.spec
  }

  /** Where changes go: the published surface (undefined while the workbench row is off). */
  setPublisher(publisher: { changed(sessionId: string): void } | undefined): void {
    this.publisher = publisher
  }

  /**
   * What a session's line shows now: a read means a browser shows it. The first read starts its runs; `wait` waits
   * for the run under way (a caller that reads once, at its own pace); `columns` and `rows` are the size it is
   * shown at.
   */
  async read(sessionId: string, request: Readonly<Record<string, unknown>> = {}): Promise<StatusSnapshot> {
    if (sessionId.length > 0) {
      const shown = this.shown(sessionId)
      const size = { ...(typeof request['columns'] === 'number' && request['columns'] > 0 ? { columns: Math.floor(request['columns']) } : {}), ...(typeof request['rows'] === 'number' && request['rows'] > 0 ? { rows: Math.floor(request['rows']) } : {}) }
      shown.line.resize(size)
      shown.lastRead = Date.now()
      if (!shown.watched) {
        shown.watched = true
        shown.line.resume()
        shown.line.now()
      }
      if (request['wait'] === true) await Promise.race([shown.line.settled(), new Promise(resolve => setTimeout(resolve, RUN_TIMEOUT_MS + 2000).unref?.())])
    }
    return this.snapshot(sessionId)
  }

  private snapshot(sessionId: string): StatusSnapshot {
    const active = this.active
    if (this.yielded !== undefined) return { state: 'adapter', adapter: this.yielded, lines: [], padding: 0, at: 0 }
    const state = active !== undefined ? 'shown' : this.configured() ? 'off' : 'none'
    const line = this.sessions.get(sessionId)?.line.current()
    if (active === undefined) return { state, lines: [], padding: 0, at: line?.at ?? 0 }
    return {
      state,
      lines: line?.lines ?? [],
      padding: active.spec.padding,
      source: { name: active.source.name, origin: active.source.origin, command: active.spec.command },
      ...(line?.note !== undefined ? { note: line.note } : {}),
      at: line?.at ?? 0,
    }
  }

  private shown(sessionId: string): Shown {
    let shown = this.sessions.get(sessionId)
    if (shown === undefined) {
      const line = new SessionLine(sessionId, {
        facts: (id, signal) => this.host.facts(id, signal),
        run: (command, options) => this.host.run(command, options),
        changed: id => { this.changed(id) },
        ran: id => { this.ran(id) },
        observe: (ok, detail) => { this.observe(ok, detail) },
      })
      // Shown from its first read: configuring the line runs it at once.
      shown = { line, watched: true, lastRead: Date.now() }
      this.sessions.set(sessionId, shown)
      line.configure(this.specFor(sessionId))
    }
    return shown
  }

  /** The line changed: tell the browser. */
  private changed(sessionId: string): void {
    this.publisher?.changed(sessionId)
  }

  /**
   * A run finished: the browser is told even when nothing changed, and a browser that watches reads it again; when
   * none does within {@link WATCH_GRACE_MS}, the session is not shown any more and its runs stop.
   */
  private ran(sessionId: string): void {
    const shown = this.sessions.get(sessionId)
    if (shown === undefined) return
    this.publisher?.changed(sessionId)
    const at = Date.now()
    if (shown.check !== undefined) clearTimeout(shown.check)
    shown.check = setTimeout(() => {
      shown.check = undefined
      if (shown.lastRead >= at || !shown.watched) return
      shown.watched = false
      shown.line.pause()
    }, WATCH_GRACE_MS)
    shown.check.unref?.()
  }

  /** A run's evidence, for the active part. */
  private observe(ok: boolean, detail: string): void {
    const active = this.active
    if (active === undefined) return
    this.host.observe(active.source.componentId, ok, detail)
    // A plugin whose file the person's setting runs: the run is its line too.
    for (const source of this.sources) {
      if (source === active.source || source.origin !== 'plugin') continue
      const spec = source.spec()
      if (runnable(spec) && spec.command === active.spec.command) this.host.observe(source.componentId, ok, detail)
    }
  }

  /** A session event: an update trigger for a shown session. */
  event(sessionId: string, type: string): void {
    const shown = this.sessions.get(sessionId)
    if (shown !== undefined && shown.watched && TRIGGERS.has(type)) shown.line.request()
  }

  /** The session went away. */
  ended(sessionId: string): void {
    const shown = this.sessions.get(sessionId)
    if (shown === undefined) return
    if (shown.check !== undefined) clearTimeout(shown.check)
    shown.line.dispose()
    this.sessions.delete(sessionId)
  }

  dispose(): void {
    for (const sessionId of [...this.sessions.keys()]) this.ended(sessionId)
    this.listeners.clear()
  }
}
