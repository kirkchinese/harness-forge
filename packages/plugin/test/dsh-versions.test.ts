import { describe, expect, it } from 'vitest'
import { dump } from 'js-yaml'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { parseEntryRows } from '../src/agents/presets.js'
import { dshToolDefinitions } from '../src/dsh/host.js'

const READ = { name: 'read', description: 'Read a file', parameters: { type: 'object' } }
const BASH = { name: 'bash', description: 'Run a command', parameters: { type: 'object' } }

function host(tools: unknown): object {
  return { get: (name: string) => (name === 'tools' ? tools : undefined) }
}

describe('dshToolDefinitions', () => {
  it('lists with definitions() on DSH 0.2.2, passing the scope', () => {
    const seen: unknown[] = []
    const tools = { definitions: (scope?: unknown) => { seen.push(scope); return [READ, BASH] } }
    expect(dshToolDefinitions(host(tools), 'agent')?.map(tool => tool.name)).toEqual(['read', 'bash'])
    expect(seen).toEqual(['agent'])
  })

  it('lists with getAll() on DSH 0.3, where definitions() is gone', () => {
    const tools = { getAll: () => [BASH] }
    expect(dshToolDefinitions(host(tools))?.map(tool => tool.name)).toEqual(['bash'])
  })

  it('reads an empty list while no root registry is selected', () => {
    const tools = { getAll: () => { throw Object.assign(new Error('no root'), { code: 'TOOL_REGISTRY_UNAVAILABLE' }) } }
    expect(dshToolDefinitions(host(tools))).toEqual([])
  })

  it('is undefined without a tool service or a listing method', () => {
    expect(dshToolDefinitions(host(undefined))).toBeUndefined()
    expect(dshToolDefinitions(host({ register: () => () => {} }))).toBeUndefined()
    expect(dshToolDefinitions(undefined)).toBeUndefined()
  })
})

describe('parseEntryRows', () => {
  const rows = [{ id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prompt: 'You are DSH.' } }]

  it('reads with the loader parser when cordis-plugin-include provides one (DSH 0.3)', () => {
    const seen: string[] = []
    const parsed = parseEntryRows('rows', { parseEntryYaml: content => { seen.push(content); return rows } })
    expect(parsed).toBe(rows)
    expect(seen).toEqual(['rows'])
  })

  it('reads with js-yaml and the entry-list schema before it (DSH 0.2.2)', () => {
    expect(parseEntryRows(dump(rows), { entryListSchema })).toEqual(rows)
  })
})
