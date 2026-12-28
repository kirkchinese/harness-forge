import { describe, expect, it } from 'vitest'
import { diff, overviewItems } from '../src/upgrade-matrix.ts'

describe('diff', () => {
  it('names each changed leaf by its path, with both values', () => {
    expect(diff({ a: { b: 1, c: 'x' }, d: [1, 2] }, { a: { b: 2, c: 'x' }, d: [1, 3] })).toEqual(['a.b: 1 -> 2', 'd.1: 2 -> 3'])
  })

  it('reports what appeared and what vanished', () => {
    expect(diff({ tools: { read: 'h1' } }, { tools: { read: 'h1', LSP: 'h2' } })).toEqual(['tools.LSP: (absent) -> "h2"'])
    expect(diff({ catalog: { brainstorming: true } }, { catalog: {} })).toEqual(['catalog.brainstorming: true -> (absent)'])
  })

  it('leaves out what changes on every run', () => {
    expect(diff({ installedAt: 'a', planId: 'p', root: '/x', fingerprint: { digest: 'd' } }, { installedAt: 'b', planId: 'q', root: '/x', fingerprint: { digest: 'e' } })).toEqual([])
  })
})

describe('overviewItems', () => {
  it('lists the items of every harness and the fetched ones', () => {
    const overview = { value: { harnesses: [{ items: [{ id: 'claude-code:a' }] }, { items: [{ id: 'codex:b' }] }], fetched: [{ id: 'opencode:c' }] } }
    expect(overviewItems(overview).map(item => item.id)).toEqual(['claude-code:a', 'codex:b', 'opencode:c'])
    expect(overviewItems(undefined)).toEqual([])
  })
})
