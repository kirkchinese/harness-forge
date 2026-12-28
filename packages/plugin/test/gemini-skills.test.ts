import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TestHarness } from './harness.js'

const temporary: string[] = []
const host = { get: () => undefined } as never

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A home whose `~/.gemini` holds one user skill and one MCP server in its settings. */
function geminiHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'harness-forge-gemini-skills-'))
  temporary.push(home)
  vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home)
  vi.stubEnv('GEMINI_CLI_HOME', undefined)
  mkdirSync(join(home, '.gemini', 'skills', 'gs-review'), { recursive: true })
  writeFileSync(join(home, '.gemini', 'skills', 'gs-review', 'SKILL.md'), '---\nname: gs-review\ndescription: Review code\n---\n\nReview.\n')
  writeFileSync(join(home, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { echo: { command: 'node', args: ['echo.js'] } } }))
  return home
}

async function listed(service: TestHarness, cwd: string): Promise<string[]> {
  return ((await service.skillProvider?.list({ cwd } as never)) ?? []).map(candidate => candidate.name).sort()
}

describe('~/.gemini/skills, a common-format root and part of the person\'s own Gemini CLI settings', () => {
  it('is listed once, as the person\'s own Gemini CLI settings', async () => {
    const home = geminiHome()
    const service = new TestHarness(host, join(home, 'hf', 'state.json'), join(home, 'hf', 'data'))
    await service.start()
    const found = service.workbench.discover().plugins.filter(plugin => plugin.components.skill > 0)
    expect(found.map(plugin => `${plugin.source}:${plugin.name}`)).toEqual(['gemini-cli:user'])
    expect((await service.workbench.migrate('agent-skills')).installed).toEqual([])
    await service.dispose()
  })

  it('a record 0.6.x migrated from it keeps working, and migrating the Gemini settings beside it serves the skill once', async () => {
    const home = geminiHome()
    const statePath = join(home, 'hf', 'state.json')
    const before = new TestHarness(host, statePath, join(home, 'hf', 'data'))
    await before.start()
    // What 0.6.x migrated: the folder read as the common skills format.
    expect((await before.install(join(home, '.gemini', 'skills'), 'agent-skills')).plugin.id).toBe('agent-skills:gemini-skills')
    await before.dispose()

    const after = new TestHarness(host, statePath, join(home, 'hf', 'data'))
    await after.start()
    expect(await listed(after, home)).toEqual(['gs-review'])
    const items = (await after.workbench.overview()).harnesses.flatMap(harness => harness.items)
    expect(items.find(item => item.id === 'agent-skills:gemini-skills')?.installed).toBe(true)
    expect(items.find(item => item.id === 'gemini-cli:user')?.installed).toBe(false)

    await after.install(join(home, '.gemini'), 'gemini-cli')
    expect(await listed(after, home)).toEqual(['gs-review'])
    // The old record can go; the skill stays, now from the person's Gemini settings.
    await after.uninstall('agent-skills:gemini-skills')
    expect(await listed(after, home)).toEqual(['gs-review'])
    await after.dispose()
  })
})
