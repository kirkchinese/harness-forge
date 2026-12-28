/**
 * One session's status line, run as Claude Code runs it (https://code.claude.com/docs/en/statusline.md, "When the
 * status line updates" and "Script errors or hangs"):
 *
 * - it runs when the session is shown (Claude Code: "once when a session starts, including when you resume one"),
 *   then on update triggers, debounced at 300 ms so "rapid changes batch together and your script runs once after
 *   the changes stop";
 * - "A change to the `command` itself skips the debounce: Claude Code runs the new command right away";
 * - "If a new update triggers while your script is still running, Claude Code cancels the in-flight script";
 * - `refreshInterval` re-runs it "every N seconds in addition to the event-driven updates";
 * - its output shows "only after the script exits with code 0"; a non-zero exit or no output leaves it blank.
 *
 * Beyond Claude Code: a run is stopped after {@link RUN_TIMEOUT_MS}, keeping the last output, so a hung script costs
 * nothing; and a failure is told once, as a short note, per kind and command. Nothing here is awaited by the session.
 * @module @kirkchinese/harness-forge/statusline
 */
import type { ProcessOutcome } from '../hooks/process.js'
import { parseAnsi, type AnsiLine } from './ansi.js'
import type { StatusFacts } from './payload.js'
import { statusPayload } from './payload.js'
import type { StatusLineSpec } from './spec.js'

/** Claude Code's debounce. */
export const DEBOUNCE_MS = 300
/** How long one run may take before it is stopped. */
export const RUN_TIMEOUT_MS = 15_000
/** The most output read from a run. */
const OUTPUT_BYTES = 64 * 1024

/** Why the line is not what the command would show; the browser words the code. */
export interface LineNote {
  readonly code: 'failed' | 'timeout' | 'not-started'
  readonly detail: string
}

/** What the session's line shows now. */
export interface LineState {
  readonly lines: readonly AnsiLine[]
  readonly note?: LineNote
  /** Increases with each change. */
  readonly at: number
}

/** What a session's line runs on. */
export interface LineHost {
  facts(sessionId: string, signal: AbortSignal): Promise<StatusFacts | undefined>
  /** Run a shell command line with the session's environment layers. */
  run(command: string, options: { readonly sessionId: string; readonly cwd: string; readonly env: Readonly<Record<string, string>>; readonly stdin: string; readonly timeoutMs: number; readonly signal: AbortSignal }): Promise<ProcessOutcome>
  /** The line changed: the browser reads it again. */
  changed(sessionId: string): void
  /** A run finished, changed or not: whoever watches the line may want to know it ran. */
  ran?(sessionId: string): void
  /** Evidence for the part whose line this is: drew, or failed with why. Called when that changes, not on every run. */
  observe(ok: boolean, detail: string): void
}

/** The terminal size the browser reports, as Claude Code gives it to the script in `COLUMNS` and `LINES`. */
export interface LineSize {
  readonly columns?: number
  readonly rows?: number
}

export class SessionLine {
  private spec: StatusLineSpec | undefined
  private state: LineState = { lines: [], at: 0 }
  private inflight: AbortController | undefined
  private debounce: ReturnType<typeof setTimeout> | undefined
  private interval: ReturnType<typeof setInterval> | undefined
  /** Failure kinds already told for the current command. */
  private readonly told = new Set<string>()
  private lastEvidence: string | undefined
  private size: LineSize = {}
  private disposed = false
  /** Nobody watches the line: no timed runs until {@link resume}, and a changed command runs when it is shown again. */
  private paused = false
  /** The latest run, for a caller that waits for it (`wait` reads). */
  private running: Promise<void> | undefined

  constructor(private readonly sessionId: string, private readonly host: LineHost) {}

  current(): LineState {
    return this.state
  }

  /** The run under way, if any. */
  settled(): Promise<void> {
    return this.running ?? Promise.resolve()
  }

  resize(size: LineSize): void {
    this.size = { ...this.size, ...size }
  }

  /**
   * The line to run: a new command runs at once, without the debounce; the same one keeps its output. Undefined
   * stops it and clears what it showed. A paused line stays paused: a settings change (`refreshInterval` included)
   * reaches every session ever shown, and one that ran unseen would run until DSH disposes it.
   */
  configure(spec: StatusLineSpec | undefined): void {
    const before = this.spec
    this.spec = spec
    if (!this.paused && (spec?.refreshInterval !== before?.refreshInterval || spec === undefined)) this.restartInterval()
    if (spec === undefined) {
      this.cancel()
      if (this.state.lines.length > 0 || this.state.note !== undefined) this.publish({ lines: [] })
      return
    }
    if (before?.command !== spec.command) {
      this.told.clear()
      this.lastEvidence = undefined
      // Shown again, a line runs at once (`StatusLineService.read`).
      if (!this.paused) this.now()
    }
  }

  /** An update trigger: run once the triggers stop for {@link DEBOUNCE_MS}. */
  request(): void {
    if (this.disposed || this.spec === undefined) return
    if (this.debounce !== undefined) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => {
      this.debounce = undefined
      this.now()
    }, DEBOUNCE_MS)
  }

  /** Run now, cancelling a run under way. */
  now(): void {
    if (this.disposed || this.spec === undefined) return
    if (this.debounce !== undefined) {
      clearTimeout(this.debounce)
      this.debounce = undefined
    }
    this.running = this.run(this.spec)
  }

  /** Stop the timed runs and any run under way, keeping what the line shows (nobody watches it now). */
  pause(): void {
    this.paused = true
    this.cancel()
    if (this.interval !== undefined) clearInterval(this.interval)
    this.interval = undefined
  }

  /** Watched again: timed runs resume. */
  resume(): void {
    this.paused = false
    this.restartInterval()
  }

  dispose(): void {
    this.disposed = true
    this.pause()
  }

  private cancel(): void {
    if (this.debounce !== undefined) clearTimeout(this.debounce)
    this.debounce = undefined
    this.inflight?.abort()
    this.inflight = undefined
  }

  private restartInterval(): void {
    if (this.interval !== undefined) clearInterval(this.interval)
    this.interval = undefined
    const seconds = this.spec?.refreshInterval
    if (seconds === undefined || this.disposed) return
    this.interval = setInterval(() => { this.request() }, seconds * 1000)
    this.interval.unref?.()
  }

  private publish(next: Omit<LineState, 'at'>): void {
    this.state = { ...next, at: this.state.at + 1 }
    this.host.changed(this.sessionId)
  }

  /** A failure: the line keeps (`keep`) or loses its output, and the note is shown the first time this kind happens. */
  private fail(note: LineNote, keep: boolean): void {
    const first = !this.told.has(note.code)
    this.told.add(note.code)
    this.evidence(false, `${note.code}: ${note.detail}`)
    // Told before: the line only goes blank, if it was not; a note still shown stays until a run succeeds.
    if (!first && (keep || this.state.lines.length === 0)) return
    const shown = first ? note : this.state.note
    this.publish({ lines: keep ? this.state.lines : [], ...(shown !== undefined ? { note: shown } : {}) })
  }

  private evidence(ok: boolean, detail: string): void {
    const key = ok ? 'ok' : detail
    if (this.lastEvidence === key) return
    this.lastEvidence = key
    this.host.observe(ok, detail)
  }

  private async run(spec: StatusLineSpec): Promise<void> {
    this.inflight?.abort()
    const controller = new AbortController()
    this.inflight = controller
    const { signal } = controller
    try {
      const facts = await this.host.facts(this.sessionId, signal)
      if (signal.aborted) return
      // A session DSH has not loaded (opened from the list, not resumed): nothing to run for, and nothing failed. Its
      // next event, once it runs, runs the line.
      if (facts === undefined) return
      const env: Record<string, string> = {}
      // "Claude Code puts the width in the `COLUMNS` environment variable and the height in `LINES`".
      if (this.size.columns !== undefined) env['COLUMNS'] = String(this.size.columns)
      if (this.size.rows !== undefined) env['LINES'] = String(this.size.rows)
      const outcome = await this.host.run(spec.command, { sessionId: this.sessionId, cwd: facts.cwd, env, stdin: `${JSON.stringify(statusPayload(facts))}\n`, timeoutMs: RUN_TIMEOUT_MS, signal })
      if (signal.aborted || outcome.cancelled) return
      if (outcome.startError !== undefined) this.fail({ code: 'not-started', detail: outcome.startError }, false)
      else if (outcome.timedOut) this.fail({ code: 'timeout', detail: String(RUN_TIMEOUT_MS / 1000) }, true)
      else if (outcome.exitCode !== 0) {
        const stderr = outcome.stderr.trim().split(/\r?\n/u)[0]?.slice(0, 200) ?? ''
        this.fail({ code: 'failed', detail: `${String(outcome.exitCode)}${stderr.length > 0 ? `: ${stderr}` : ''}` }, false)
      } else {
        const lines = parseAnsi(outcome.stdout.slice(0, OUTPUT_BYTES))
        this.evidence(true, `drew ${String(lines.length)} line(s)`)
        if (this.state.note !== undefined || JSON.stringify(lines) !== JSON.stringify(this.state.lines)) this.publish({ lines })
      }
      this.host.ran?.(this.sessionId)
    } catch (error: unknown) {
      if (!signal.aborted) {
        this.fail({ code: 'not-started', detail: error instanceof Error ? error.message : String(error) }, false)
        this.host.ran?.(this.sessionId)
      }
    } finally {
      if (this.inflight === controller) this.inflight = undefined
    }
  }
}
