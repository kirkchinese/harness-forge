/**
 * `installBundle` through DSH's plugin manager, with a way out of pnpm's stall: pnpm 11 can print that it is done
 * ("Done in …") and not exit, held by a worker thread it leaves running (a diagnostic report of the stalled process
 * shows only that worker and unreferenced registry sockets alive), until the manager's idle timeout ends it ten
 * minutes later. The installation runs under a request id; when its log has said "Done in" and the run has not ended
 * 20 seconds later, it is cancelled (`cancelInstall`, which restores the profile) and run once more, on the store the
 * first run filled. A second stall is cancelled too and answered with a sentence that says what to do. A manager
 * without `cancelInstall` (plugin manager README, "installBundle") installs as before.
 * @module @kirkchinese/harness-forge
 */
import { randomUUID } from 'node:crypto'

/** The part of a `ChangeResult` read here. */
interface InstallResult {
  readonly application: string
  readonly error?: { readonly code: string; readonly diagnostic?: string }
}

/** The part of `pluginManager` used here. */
export interface WatchedManager<R extends InstallResult> {
  installBundle(spec: string, options?: Record<string, unknown>): Promise<R>
  cancelInstall?(requestId: string): Promise<{ readonly status: string }>
}

/** Subscribes to an event of the running DSH and answers how to unsubscribe (cordis `ctx.on`). */
export type Listen = (name: 'plugin-manager/install-log', listener: (chunk: { readonly requestId?: string; readonly text?: string }) => void) => (() => void) | undefined

/** `ctx.on` of a context, when it has one. */
export function contextListen(ctx: object): Listen | undefined {
  const on = (ctx as { on?: unknown }).on
  return typeof on === 'function' ? (name, listener) => { const off: unknown = on.call(ctx, name, listener); return typeof off === 'function' ? off as () => void : undefined } : undefined
}

/** How long a run may go on after pnpm said it is done. */
export const SETTLE_MS = 20_000

/** The code of the answer after a second stall. */
export const STALLED = 'pnpm-stalled'

const DONE = /(?:^|\n)\s*Done in \d/u

/** The environment variable that sets pnpm's worker threads, and the value used while the manager runs pnpm. */
export const PNPM_WORKERS_VARIABLE = 'PNPM_MAX_WORKERS'
const ONE_WORKER = '1'

/**
 * Run `call` (a call into the plugin manager: install, replace, remove) with `PNPM_MAX_WORKERS=1` on `process.env`,
 * and put back what was there afterwards, its absence too. The manager hands pnpm DSH's own environment, and pnpm
 * 11.21.0 stalls after "Done in" less with a single worker thread: in the computer-use check (computer use, browser
 * control, removal of both, three full runs each) every run passed with 0 or 1 stall, which the retry above rescued;
 * without it 3 runs in 3 stalled, the retry stalled too in 2 of them (2 failures), and one removal took 638 s.
 * A value the person set themselves is left alone. While the call runs, whatever DSH starts from its process sees
 * the variable as well: DSH's own Plugins page may run pnpm meanwhile, and so may commands of a session; the
 * variable only limits pnpm's worker threads (never below one), so they are slower at worst. Harness Forge's own
 * calls into the manager never overlap (`exclusive`), so none restores a value another one set.
 */
export async function withOnePnpmWorker<T>(call: () => Promise<T>): Promise<T> {
  if (process.env[PNPM_WORKERS_VARIABLE] !== undefined) return call()
  process.env[PNPM_WORKERS_VARIABLE] = ONE_WORKER
  try {
    return await call()
  } finally {
    delete process.env[PNPM_WORKERS_VARIABLE]
  }
}

/**
 * Install `spec` as `manager.installBundle(spec, options)` does, cancelling and repeating a run pnpm finished but did
 * not end, with one pnpm worker thread (`withOnePnpmWorker`). Answers the manager's last result, or a failed one with
 * code `pnpm-stalled` after two stalls.
 */
export function installBundleWatched<R extends InstallResult>(
  manager: WatchedManager<R>, listen: Listen | undefined, spec: string, options: Record<string, unknown>, settleMs = SETTLE_MS,
): Promise<R> {
  return withOnePnpmWorker(() => installWatched(manager, listen, spec, options, settleMs))
}

async function installWatched<R extends InstallResult>(
  manager: WatchedManager<R>, listen: Listen | undefined, spec: string, options: Record<string, unknown>, settleMs = SETTLE_MS,
): Promise<R> {
  if (typeof manager.cancelInstall !== 'function' || listen === undefined) return manager.installBundle(spec, options)
  for (let attempt = 1; ; attempt++) {
    const requestId = `harness-forge-${randomUUID()}`
    let stalled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = listen('plugin-manager/install-log', chunk => {
      if (chunk.requestId !== requestId || timer !== undefined || typeof chunk.text !== 'string' || !DONE.test(chunk.text)) return
      timer = setTimeout(() => {
        stalled = true
        void manager.cancelInstall!(requestId).catch(() => undefined)
      }, settleMs)
    })
    try {
      const result = await manager.installBundle(spec, { ...options, requestId })
      if (!stalled || result.application !== 'cancelled') return result
      if (attempt === 2) {
        return {
          ...result,
          application: 'failed',
          error: { code: STALLED, diagnostic: 'pnpm finished but did not exit, twice, so the installation was cancelled and the profile is as it was; try again (the packages are downloaded already).' },
        }
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      off?.()
    }
  }
}
