import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installBundleWatched, PNPM_WORKERS_VARIABLE, STALLED, withOnePnpmWorker, type Listen } from '../src/dsh/bundle-install.js'

type Chunk = { requestId?: string; text?: string }

/** A plugin manager whose runs print "Done in" and then, per `stalls`, end or hang until cancelled. */
function manager(stalls: boolean[], options: { cancel?: boolean } = {}) {
  const listeners = new Set<(chunk: Chunk) => void>()
  const listen: Listen = (_name, listener) => { listeners.add(listener); return () => listeners.delete(listener) }
  const running = new Map<string, (result: { application: string }) => void>()
  const calls: Array<Record<string, unknown>> = []
  const cancelled: string[] = []
  const m = {
    installBundle(_spec: string, opts: Record<string, unknown> = {}) {
      calls.push(opts)
      const requestId = opts['requestId'] as string | undefined
      const hang = stalls[calls.length - 1] ?? false
      return new Promise<{ application: string }>(resolve => {
        if (requestId !== undefined) running.set(requestId, resolve)
        setTimeout(() => {
          for (const listener of listeners) listener({ requestId, text: 'Progress: resolved 60\nDone in 14.1s using pnpm v11.21.0\n' })
          if (!hang) resolve({ application: 'restart-required' })
        }, 5)
      })
    },
    ...options.cancel === false ? {} : {
      async cancelInstall(requestId: string) {
        cancelled.push(requestId)
        running.get(requestId)?.({ application: 'cancelled' })
        return { status: 'cancelled' }
      },
    },
  }
  return { m, listen, calls, cancelled, listeners }
}

describe('installing a bundle when pnpm stalls after "Done"', () => {
  it('installs once when the run ends, and stops listening', async () => {
    const { m, listen, calls, cancelled, listeners } = manager([false])
    expect(await installBundleWatched(m, listen, 'file:/x', { enabled: true }, 30)).toEqual({ application: 'restart-required' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ enabled: true, requestId: expect.stringMatching(/^harness-forge-/u) })
    expect(cancelled).toEqual([])
    expect(listeners.size).toBe(0)
  })

  it('cancels a run that does not end after "Done" and installs once more', async () => {
    const { m, listen, calls, cancelled } = manager([true, false])
    expect(await installBundleWatched(m, listen, 'file:/x', { enabled: true }, 30)).toEqual({ application: 'restart-required' })
    expect(calls).toHaveLength(2)
    expect(cancelled).toEqual([calls[0]!['requestId']])
    expect(calls[1]!['requestId']).not.toBe(calls[0]!['requestId'])
  })

  it('answers what happened and what to do after a second stall', async () => {
    const { m, listen, calls } = manager([true, true, false])
    const result = await installBundleWatched(m, listen, 'file:/x', {}, 30)
    expect(calls).toHaveLength(2)
    expect(result).toMatchObject({ application: 'failed', error: { code: STALLED, diagnostic: expect.stringMatching(/try again \(the packages are downloaded already\)/u) } })
  })

  it('leaves a cancellation it did not make as it is', async () => {
    const { m, listen } = manager([false])
    const own = { ...m, installBundle: async () => ({ application: 'cancelled' }) }
    expect(await installBundleWatched(own, listen, 'file:/x', {}, 30)).toEqual({ application: 'cancelled' })
  })

  it('installs as before with a manager that cannot cancel', async () => {
    const { m, listen, calls } = manager([false], { cancel: false })
    await installBundleWatched(m, listen, 'file:/x', { enabled: true }, 30)
    expect(calls).toEqual([{ enabled: true }])
  })
})

describe('one pnpm worker thread while the manager runs', () => {
  const outside = process.env[PNPM_WORKERS_VARIABLE]
  beforeEach(() => { delete process.env[PNPM_WORKERS_VARIABLE] })
  afterEach(() => {
    if (outside === undefined) delete process.env[PNPM_WORKERS_VARIABLE]
    else process.env[PNPM_WORKERS_VARIABLE] = outside
  })

  it('is set during an installation and gone after it', async () => {
    const { m, listen } = manager([true, false])
    const seen: Array<string | undefined> = []
    const watched = { ...m, installBundle: (spec: string, opts?: Record<string, unknown>) => { seen.push(process.env[PNPM_WORKERS_VARIABLE]); return m.installBundle(spec, opts) } }
    await installBundleWatched(watched, listen, 'file:/x', {}, 30)
    expect(seen).toEqual(['1', '1'])
    expect(PNPM_WORKERS_VARIABLE in process.env).toBe(false)
  })

  it('is gone after a call that throws', async () => {
    await expect(withOnePnpmWorker(async () => {
      expect(process.env[PNPM_WORKERS_VARIABLE]).toBe('1')
      throw new Error('pnpm failed')
    })).rejects.toThrow('pnpm failed')
    expect(PNPM_WORKERS_VARIABLE in process.env).toBe(false)
  })

  it('leaves a value the person set alone', async () => {
    process.env[PNPM_WORKERS_VARIABLE] = '4'
    expect(await withOnePnpmWorker(async () => process.env[PNPM_WORKERS_VARIABLE])).toBe('4')
    expect(process.env[PNPM_WORKERS_VARIABLE]).toBe('4')
    await expect(withOnePnpmWorker(async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(process.env[PNPM_WORKERS_VARIABLE]).toBe('4')
  })
})
