import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { loadState, readState, retryFile } from '../src/forge/state.js'
import { TestHarness } from './harness.js'

/** Temporary folders made by these tests, removed once all of them have run. */
const temporary: string[] = []
afterAll(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temporary.push(dir)
  return dir
}

describe('the ledger', () => {
  it('is empty when missing, and a ledger that is not JSON is kept aside before a new one starts', () => {
    const dir = tempDir('hf-ledger-')
    expect(readState(join(dir, 'state.json')).plugins).toEqual([])
    writeFileSync(join(dir, 'state.json'), '{ "schemaVersion": 2, "plugins": [')
    expect(readState(join(dir, 'state.json')).plugins).toEqual([])
    expect(readdirSync(dir).some(name => name.startsWith('state.json.corrupt-'))).toBe(true)
  })

  it('refuses to answer "empty" when it cannot be read', () => {
    const dir = tempDir('hf-ledger-')
    // A directory where the ledger should be: EISDIR, not transient, not missing.
    const path = join(dir, 'state.json')
    mkdirSync(path)
    expect(() => readState(path)).toThrow()
  })

  it('outlives a moment without file handles, waiting without blocking', async () => {
    let calls = 0
    let ticked = false
    setTimeout(() => { ticked = true }, 0)
    const value = await retryFile(() => {
      calls++
      if (calls < 3) throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' })
      return 'written'
    })
    expect(value).toBe('written')
    expect(calls).toBe(3)
    // Other callbacks ran meanwhile: the handles DSH holds are released by its own.
    expect(ticked).toBe(true)
    await expect(retryFile(() => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) })).rejects.toThrow('ENOENT')
  })

  it('is written by two processes on one profile at once without either failing', async () => {
    // Two DSH processes share a profile's ledger: each must write through its own temporary file, else one renames
    // the other's away and fails with ENOENT (seen once in 181 parallel headless runs).
    const dir = tempDir('hf-ledger-')
    const path = join(dir, 'state.json')
    // What `writeState` writes through: the one module here Node can load as TypeScript (it imports no other of ours).
    const file = new URL('../src/shared/write-file.ts', import.meta.url).href
    // Both write without pause through the same second, whenever each started.
    const from = Date.now() + 2_000
    const writer = `const { replaceFile } = await import(${JSON.stringify(file)}); while (Date.now() < ${String(from)}); while (Date.now() < ${String(from + 1_000)}) replaceFile(${JSON.stringify(path)}, JSON.stringify({ schemaVersion: 2, plugins: [] }))`
    const run = (): Promise<{ code: number | null; stderr: string }> => new Promise(resolve => {
      const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', writer], { stdio: ['ignore', 'ignore', 'pipe'] })
      let stderr = ''
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
      child.on('close', code => resolve({ code, stderr }))
    })
    const results = await Promise.all([run(), run()])
    for (const result of results) expect(result, result.stderr).toMatchObject({ code: 0 })
    expect(readState(path).plugins).toEqual([])
    expect(readdirSync(dir)).toEqual(['state.json'])
  })

  it('reports a delayed write that fails as a fault instead of ending DSH', async () => {
    const dir = tempDir('hf-ledger-')
    const path = join(dir, 'state.json')
    const service = new TestHarness({ get: () => undefined } as never, path, join(dir, 'data'))
    try {
      await service.start()
      await service.install(plugin(dir, 'observed'), 'claude-code')
      const part = service.list()[0]!.outcomes![0]!.componentId
      // A directory where the ledger belongs: the rename fails with EISDIR at once, or on Windows with EPERM, which is
      // tried again and said once it keeps failing.
      rmSync(path)
      mkdirSync(path)
      const uncaught: unknown[] = []
      const onUncaught = (error: unknown): void => { uncaught.push(error) }
      process.on('uncaughtException', onUncaught)
      try {
        service.forge.ledger.observe(part, { signal: 'probe', ok: true, at: new Date().toISOString() })
        await vi.waitFor(() => expect(service.forge.faults().some(item => /ledger could not be written/u.test(item.message))).toBe(true), { timeout: 15_000 })
      } finally {
        process.off('uncaughtException', onUncaught)
      }
      expect(uncaught).toEqual([])
    } finally {
      rmSync(path, { recursive: true, force: true })
      await service.dispose()
    }
  })

  describe('as it stops', () => {
    /** Two migrated plugins, what stops the ledger being written, and the ledger as it is on disk. */
    async function stopping(): Promise<{ service: TestHarness; parts: string[]; hold: (value: boolean) => void; onDisk: () => string[]; observe: (part: string) => void; ledger: { teardown(id: string): Promise<boolean> } }> {
      const dir = tempDir('hf-ledger-')
      const path = join(dir, 'state.json')
      const service = new TestHarness({ get: () => undefined } as never, path, join(dir, 'data'))
      await service.start()
      for (const name of ['first', 'second']) await service.install(plugin(dir, name), 'claude-code')
      const ledger = service.forge.ledger as unknown as { writeLedger(): void; teardown(id: string): Promise<boolean> }
      const write = ledger.writeLedger.bind(ledger)
      let held = false
      ledger.writeLedger = () => {
        if (held) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
        write()
      }
      return {
        service, ledger,
        parts: service.list().map(record => record.outcomes![0]!.componentId),
        hold: (value) => { held = value },
        onDisk: () => readState(path).plugins.map(record => `${record.name}${(record.outcomes ?? []).some(outcome => (outcome.observations ?? []).length > 0) ? ' observed' : ''}`),
        observe: (part) => { service.forge.ledger.observe(part, { signal: 'probe', ok: true, at: new Date().toISOString() }) },
      }
    }
    /** Longer than any write armed while it stopped would wait. */
    const later = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 1_500))

    it('writes what is pending once the file is free again, with every plugin', async () => {
      const { service, parts, hold, observe, onDisk } = await stopping()
      observe(parts[0]!)
      hold(true)
      setTimeout(() => { hold(false) }, 300)
      await service.dispose()
      expect(onDisk()).toEqual(['first observed', 'second'])
      await later()
      expect(onDisk()).toEqual(['first observed', 'second'])
    })

    it('never writes a ledger emptied by stopping: not when the last write fails, nor for what is observed meanwhile', async () => {
      const failing = await stopping()
      failing.observe(failing.parts[0]!)
      failing.hold(true)
      await failing.service.dispose()
      failing.hold(false)
      expect(failing.service.forge.faults().map(fault => fault.message)).toEqual([expect.stringMatching(/ledger could not be written as Harness Forge stopped .*it stays as it was last written/u)])

      const observed = await stopping()
      const teardown = observed.ledger.teardown.bind(observed.ledger)
      observed.ledger.teardown = async (id) => {
        const done = await teardown(id)
        // A run that ends while the other plugin is still there.
        observed.observe(observed.parts[1]!)
        return done
      }
      await observed.service.dispose()
      await later()
      expect(failing.onDisk()).toEqual(['first', 'second'])
      expect(observed.onDisk()).toEqual(['first', 'second'])
    })
  })

  it('tries a write that keeps failing transiently again, with growing pauses, and says so once', async () => {
    const dir = tempDir('hf-ledger-')
    const path = join(dir, 'state.json')
    const service = new TestHarness({ get: () => undefined } as never, path, join(dir, 'data'))
    try {
      await service.start()
      await service.install(plugin(dir, 'held'), 'claude-code')
      const part = service.list()[0]!.outcomes![0]!.componentId
      const ledger = service.forge.ledger as unknown as { writeLedger(): void }
      const write = ledger.writeLedger.bind(ledger)
      let tries = 0
      let held = true
      ledger.writeLedger = () => {
        tries += 1
        if (held) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
        write()
      }
      const said = (): number => service.forge.faults().filter(item => /ledger could not be written .*tried again until it can be/u.test(item.message)).length
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      service.forge.ledger.observe(part, { signal: 'probe', ok: true, at: new Date().toISOString() })
      for (const [pause, count, faults] of [[500, 1, 0], [1_000, 2, 0], [2_000, 3, 1], [4_000, 4, 1]] as const) {
        vi.advanceTimersByTime(pause - 1)
        expect(tries).toBe(count - 1)
        vi.advanceTimersByTime(1)
        expect([tries, said()]).toEqual([count, faults])
      }
      held = false
      vi.advanceTimersByTime(8_000)
      expect(readState(path).plugins[0]?.outcomes?.find(outcome => outcome.componentId === part)?.observations?.some(item => item.signal === 'probe')).toBe(true)
    } finally {
      vi.useRealTimers()
      await service.dispose()
    }
  })

  /** A plugin folder with one skill, to restore. */
  function plugin(dir: string, name: string): string {
    const root = join(dir, name)
    mkdirSync(join(root, '.claude-plugin'), { recursive: true })
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '0.1.0', license: 'MIT' }))
    mkdirSync(join(root, 'skills', name), { recursive: true })
    writeFileSync(join(root, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n\n${name}.\n`)
    return root
  }
  const copies = (dir: string): string[] => readdirSync(dir).filter(name => name.startsWith('state.json.unreadable-'))

  it('repairs a record missing its install time, keeps the valid peers of one it cannot read, and keeps the file first', async () => {
    const dir = tempDir('hf-ledger-')
    const path = join(dir, 'state.json')
    const original = JSON.stringify({
      schemaVersion: 2,
      plugins: [
        { id: 'claude-code:kept', source: 'claude-code', name: 'kept', root: plugin(dir, 'kept'), installedAt: '2026-01-01T00:00:00.000Z', components: [] },
        { id: 'claude-code:no-time', source: 'claude-code', name: 'no-time', root: plugin(dir, 'no-time'), components: [{ kind: 'skill', name: 'no-time' }] },
        { id: 'claude-code:no-root', source: 'claude-code', name: 'no-root', installedAt: '2026-01-01T00:00:00.000Z', components: [] },
      ],
    })
    writeFileSync(path, original)
    const loaded = loadState(path)
    expect(loaded.state.plugins.map(record => record.name)).toEqual(['kept', 'no-time'])
    expect(typeof loaded.state.plugins[1]?.installedAt).toBe('string')
    expect(loaded.repaired).toEqual(['claude-code:no-time'])
    expect(loaded.rejected).toEqual(['record 2: it has no root folder'])
    expect(readFileSync(loaded.backup!, 'utf8')).toBe(original)

    // Restored: the rejected record is a visible fault naming the copy; the next write keeps the copy as it was.
    const service = new TestHarness({ get: () => undefined } as never, path, join(dir, 'data'))
    try {
      await service.start()
      expect(service.list().map(record => record.name).sort()).toEqual(['kept', 'no-time'])
      const fault = service.forge.faults().find(item => item.row === 'ledger')
      expect(fault?.message).toContain('record 2: it has no root folder')
      const backups = copies(dir)
      expect(backups.length).toBeGreaterThanOrEqual(2)
      for (const copy of backups) expect(readFileSync(join(dir, copy), 'utf8')).toBe(original)
      expect(backups.some(copy => fault?.message.includes(copy) === true)).toBe(true)
      expect(readState(path).plugins.map(record => record.name).sort()).toEqual(['kept', 'no-time'])
    } finally {
      await service.dispose()
    }
  })

  it('keeps a copy before starting over from a ledger whose shape it cannot read', () => {
    for (const [why, text] of [
      ['not an object', '[1, 2]'],
      ['plugins not a list', JSON.stringify({ schemaVersion: 2, plugins: { a: 1 } })],
      ['unknown schema', JSON.stringify({ schemaVersion: 'two', plugins: [] })],
    ] as const) {
      const dir = tempDir('hf-ledger-')
      const path = join(dir, 'state.json')
      writeFileSync(path, text)
      const loaded = loadState(path)
      expect(loaded.state.plugins, why).toEqual([])
      expect(loaded.rejected, why).toHaveLength(1)
      expect(readFileSync(loaded.backup!, 'utf8'), why).toBe(text)
      // A second read keeps another copy; none is overwritten.
      const again = loadState(path)
      expect(again.backup).not.toBe(loaded.backup)
      expect(copies(dir), why).toHaveLength(2)
    }
  })

  it('never writes over a ledger of a newer Harness Forge: read-only, with a fault saying to upgrade', async () => {
    const dir = tempDir('hf-ledger-')
    const path = join(dir, 'state.json')
    const newer = JSON.stringify({ schemaVersion: 3, plugins: [{ id: 'claude-code:future', anything: true }] })
    writeFileSync(path, newer)
    expect(loadState(path).readOnly).toMatch(/newer Harness Forge.*upgrade Harness Forge/u)
    const service = new TestHarness({ get: () => undefined } as never, path, join(dir, 'data'))
    try {
      await service.start()
      expect(service.list()).toEqual([])
      expect(service.forge.faults().find(item => item.row === 'ledger')?.message).toMatch(/upgrade Harness Forge/u)
      await expect(service.install(plugin(dir, 'fresh'), 'claude-code')).rejects.toThrow(/newer Harness Forge/u)
      expect(readFileSync(path, 'utf8')).toBe(newer)
      expect(copies(dir)).toEqual([])
    } finally {
      await service.dispose()
    }
  })
})
