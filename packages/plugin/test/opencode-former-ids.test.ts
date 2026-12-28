/**
 * A ledger written by Harness Forge 0.6 names an OpenCode part whose name another part has by a hash of its absolute
 * path; 0.7 hashes the path inside the plugin. Loaded again, the record's switches and outcomes follow the part to its
 * new id: what the person switched off stays off, and what was verified is not forgotten.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { childId, fingerprintPlugin, scanRoot, uniqueName } from '@kirkchinese/harness-forge-core'
import { TestHarness } from './harness.js'

const temporary: string[] = []
afterAll(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'hf-former-ids-'))
  temporary.push(home)
  vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home)
  vi.stubEnv('CODEX_HOME', join(home, '.codex'))
})
afterEach(() => {
  vi.unstubAllEnvs()
})

const PLUGIN = 'opencode:triage'

/** An OpenCode project whose two skills are both named `review`: the first keeps the name, the second gets a hash. */
function project(root: string): { readonly first: string; readonly second: string } {
  const skill = (folder: string): string => {
    const path = join(root, folder, 'review', 'SKILL.md')
    write(path, '---\nname: review\ndescription: Review\n---\n\nReview.\n')
    return path
  }
  write(join(root, 'package.json'), JSON.stringify({ name: 'triage' }))
  write(join(root, 'opencode.json'), '{}')
  return { first: skill('.opencode/skills'), second: skill('.claude/skills') }
}

function harness(): TestHarness {
  const service = new TestHarness({ get: () => undefined } as never, join(home, 'state.json'), join(home, 'data'))
  vi.spyOn(service.workbench, 'enabledAdapters').mockResolvedValue([])
  return service
}

describe('an OpenCode ledger from 0.6, loaded again', () => {
  for (const fingerprint of ['changed', 'unchanged'] as const) {
    it(`moves the switches and outcomes of a repeated name to its new id, the folder's content ${fingerprint}`, async () => {
      const root = join(home, 'projects', 'triage')
      const { second } = project(root)
      const plugin = scanRoot(root, 'opencode')
      expect(plugin.id).toBe(PLUGIN)
      const old = childId(PLUGIN, 'skill', uniqueName('review', new Set(['review']), `${PLUGIN}:${second}`))
      const current = plugin.components.filter(component => component.kind === 'skill')[1]?.id ?? ''
      expect(current).not.toBe(old)
      const outcome = (componentId: string): Record<string, unknown> => ({ componentId, status: 'verified', level: 'L1a', evidence: 'source' })
      write(join(home, 'state.json'), JSON.stringify({
        schemaVersion: 2,
        plugins: [{
          id: PLUGIN, source: 'opencode', name: 'triage', root, installedAt: '2026-11-29T00:00:00.000Z',
          fingerprint: fingerprint === 'unchanged'
            ? fingerprintPlugin(plugin)
            : { root, manifestPath: join(root, 'opencode.json'), manifestDigest: 'old', contentDigest: 'old', digest: 'old' },
          components: [{ kind: 'skill', name: 'review' }, { kind: 'skill', name: 'review-old' }],
          outcomes: [outcome(`${PLUGIN}:skill:review`), outcome(old)],
          // The person switched the second one off.
          disabled: [old],
        }],
      }))

      const service = harness()
      await service.start()
      const record = service.list().find(entry => entry.id === PLUGIN)
      expect(record?.disabled).toEqual([current])
      const outcomes = new Map((record?.outcomes ?? []).map(entry => [entry.componentId, entry]))
      expect([...outcomes.keys()].sort()).toEqual([`${PLUGIN}:skill:review`, current].sort())
      expect(outcomes.get(current)?.message).toBe('switched off')
      expect(outcomes.get(old)).toBeUndefined()
      expect(record?.rederived).toBeUndefined()
      await service.dispose()

      // Written back: the next start finds the new id and nothing to move.
      const again = harness()
      await again.start()
      expect(again.list().find(entry => entry.id === PLUGIN)?.disabled).toEqual([current])
      await again.dispose()
    })
  }
})
