import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { HarnessForge } from '../src/forge/service.js'
import { remoteErrorText } from '../src/client/market.js'
import { CallError } from '../src/client/typert.js'
import en from '../src/client/locale/en.json' with { type: 'json' }
import zh from '../src/client/locale/zh.json' with { type: 'json' }

const temporary: string[] = []
const forges: HarnessForge[] = []
afterEach(async () => {
  for (const forge of forges.splice(0)) await forge.dispose()
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-skill-repos-'))
  temporary.push(root)
  return root
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}

function repo(files: Record<string, string>): string {
  const dir = tempRoot()
  const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=T', ...args], { cwd: dir }) }
  git('init', '-q', '-b', 'main')
  write(dir, files)
  git('add', '.')
  git('commit', '-qm', 'initial')
  return pathToFileURL(dir).href
}

async function forge(): Promise<HarnessForge> {
  const root = tempRoot()
  const instance = new HarnessForge({ get: () => undefined } as never, join(root, 'state.json'), join(root, 'data'))
  forges.push(instance)
  await instance.start()
  return instance
}

/** The shape of github.com/op7418/Humanizer-zh: one skill at the repository root. */
const SINGLE_SKILL = {
  'SKILL.md': '---\nname: tone-editor\ndescription: Edits prose so it reads naturally.\n---\n\n# Tone editor\n\nEdit the text you are given.\n',
  'README.md': '# Tone editor\n',
}

const t = (table: Record<string, string>) => (key: string): string => table[key] ?? key

describe('Get plugins with a repository that is one skill', () => {
  it('shows the skill and installs it', async () => {
    const instance = await forge()
    const plan = await instance.remote.prepare(repo(SINGLE_SKILL))
    expect(plan).toMatchObject({ name: 'tone-editor', harness: 'agent-skills', total: 1, works: 1 })
    expect(plan.parts.map(part => [part.kind, part.name])).toEqual([['skill', 'tone-editor']])
    await instance.remote.install(plan.token)
    expect(instance.list().map(record => [record.name, record.components.length])).toEqual([['tone-editor', 1]])
  })

  it('refuses a source with no plugin parts, in the person\'s language', async () => {
    const instance = await forge()
    const url = repo({ 'README.md': '# Notes\n', 'notes/today.md': 'Nothing to install.\n' })
    const refused = await instance.remote.prepare(url).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'no-parts', at: url, message: `No plugin parts found at ${url}. Expected a plugin manifest, a skills folder or a SKILL.md.` })
    const cause = new CallError((refused as Error).message, 'harness-forge/no-parts', { operation: 'remotePrepare', source: url })
    expect(remoteErrorText(t(en) as never, cause)).toBe(`No plugin parts found at ${url}. Expected a plugin manifest, a skills folder or a SKILL.md.`)
    expect(remoteErrorText(t(zh) as never, cause)).toContain(url)
    expect(remoteErrorText(t(zh) as never, cause)).toContain('SKILL.md')
  })

  it('says a plugin that is only a manifest is empty, not that the source is wrong', async () => {
    const instance = await forge()
    // Cursor's Workday plugin: a manifest, a logo and a README.
    const url = repo({ '.cursor-plugin/plugin.json': '{"name":"workday","displayName":"Workday","logo":"assets/logo.png"}', 'assets/logo.png': 'png', 'README.md': '# Workday\n' })
    const refused = await instance.remote.prepare(url).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'no-parts', at: url, plugin: 'workday', message: 'workday is empty: it has a manifest, but no skills, commands, agents, MCP servers, hooks or other parts. There is nothing to install.' })
    const cause = new CallError((refused as Error).message, 'harness-forge/no-parts', { operation: 'remotePrepare', source: url, plugin: 'workday' })
    expect(remoteErrorText(t(en) as never, cause)).toBe('workday is empty: it has a manifest, but no skills, commands, agents, MCP servers, hooks or other parts. There is nothing to install.')
    expect(remoteErrorText(t(zh) as never, cause)).toBe('插件 workday 是空的：它有清单，但没有技能、命令、智能体、MCP 服务、钩子或其他部分，没有可以安装的内容。')
  })

  it('shows a Copilot plugin of only Copilot CLI extensions as parts that do not run in DSH, one per extension', async () => {
    const instance = await forge()
    // As GitHub's awesome-copilot marketplace publishes it.
    const url = repo({
      '.github/plugin/marketplace.json': JSON.stringify({ name: 'awesome', plugins: [{ name: 'accessibility-kanban', source: 'plugins/accessibility-kanban' }] }),
      'plugins/accessibility-kanban/plugin.json': JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'accessibility-kanban', version: '1.0.3' }),
      'plugins/accessibility-kanban/com.github.copilot/extensions/accessibility-kanban/extension.json': '{}',
      'plugins/accessibility-kanban/com.github.copilot/extensions/accessibility-kanban/extension.mjs': 'export {}\n',
    })
    const plan = await instance.remote.prepare(url, 'accessibility-kanban')
    expect(plan).toMatchObject({ name: 'accessibility-kanban', harness: 'copilot-cli', total: 1, works: 0 })
    expect(plan.parts.map(part => [part.kind, part.name])).toEqual([['other', 'copilot-extensions-accessibility-kanban']])
    instance.remote.cancel(plan.token)
  })

  it('refuses to install a folder with no plugin parts', async () => {
    const instance = await forge()
    const empty = join(tempRoot(), 'empty')
    write(empty, { '.claude-plugin/plugin.json': '{"name":"empty"}' })
    await expect(instance.install(empty, 'claude-code')).rejects.toThrow(/No plugin parts found at .*empty\. Expected a plugin manifest, a skills folder or a SKILL\.md\./u)
    expect(instance.list()).toEqual([])
  })
})
