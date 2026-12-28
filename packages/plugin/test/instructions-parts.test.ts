/**
 * Text other harnesses add to every session, as the overview shows it: what each part adds, and the parts whose text
 * the system prompt has already (DSH's own files, another part's).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanGeminiUser, scanKimiCodeUser, scanRoot, type ForeignPlugin } from '@kirkchinese/harness-forge-core'
import { mountKindOf, ROW_OF_KIND } from '../src/forge/contract.js'
import { markSameText } from '../src/workbench/duplicates.js'
import { itemOf, type OverviewItem } from '../src/workbench/overview.js'

const temporary: string[] = []
afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-instructions-parts-'))
  temporary.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

describe('instructions parts in the overview', () => {
  it('are mounted by the context row and work, with how many characters they add', () => {
    const home = folder({ '.gemini/GEMINI.md': 'Answer briefly.' })
    const plugin = scanGeminiUser(home)!
    const component = plugin.components[0]!
    expect(mountKindOf({ id: 'a', kind: 'report-code', componentId: component.id, name: component.name, risk: 'read', reversible: true, order: 90 } as never, component)).toBe('instructions')
    expect(ROW_OF_KIND.instructions).toBe('context')
    const item = itemOf(plugin, undefined)
    expect(item.parts).toMatchObject([{ state: 'works', reasons: [], detail: 'GEMINI.md · 15 characters' }])
  })

  it('read as provided when the prompt has the text already, or a part of an earlier harness adds it', () => {
    const home = folder({ '.gemini/GEMINI.md': 'Same rules.\n', '.kimi-code/AGENTS.md': 'Kimi only.' })
    const ext = folder({ 'gemini-extension.json': '{"name":"ext"}', 'GEMINI.md': 'Kimi only.' })
    const plugins: ForeignPlugin[] = [scanGeminiUser(home)!, scanKimiCodeUser(home)!, scanRoot(ext)]
    const items = plugins.map(plugin => itemOf(plugin, undefined))
    const byItem = new Map<OverviewItem, ForeignPlugin>(items.map((item, index) => [item, plugins[index]!]))
    const marked = markSameText(items, byItem, new Map([['Same rules.', '/work/AGENTS.md']]))
    expect(marked.map(item => item.parts.map(part => [part.state, part.providedBy?.name]))).toEqual([
      [['provided', '/work/AGENTS.md']],
      // Gemini CLI comes before Kimi Code: the extension, not yet migrated either, keeps the text.
      [['provided', 'ext']],
      [['works', undefined]],
    ])
    expect(marked[0]!.counts.provided).toBe(1)
  })
})
