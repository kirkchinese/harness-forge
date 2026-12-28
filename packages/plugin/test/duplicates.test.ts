/**
 * The same plugin, skill or MCP server in several harnesses is imported once (see core `identity.ts` and
 * `workbench/duplicates.ts`): discovery lists it once with its copies, migrating takes one copy, a part another copy
 * already serves is not mounted again, what an older version migrated twice is offered to be merged, and following
 * goes on from another harness's copy when one harness uninstalls its own.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HarnessForge } from '../src/forge/service.js'
import type { MountKind } from '../src/forge/contract.js'
import { ForeignSkillProvider } from '../src/skills/provider.js'
import { Workbench } from '../src/workbench/workbench.js'

const temporary: string[] = []
afterAll(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function skill(dir: string, name: string, body = `${name} does one thing.`): void {
  write(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n\n${body}\n`)
}

/** One repository's plugin for Claude Code and Codex (as chrome-devtools-mcp ships it): a skill folder, a server, hooks. */
const OPTIONS = { userConfig: { region: { type: 'string', title: 'Region', description: 'Where to run' } } }

function devtools(root: string, version = '1.17.0'): string {
  write(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'devtools', version, repository: 'https://github.com/example/devtools', ...OPTIONS, mcpServers: { devtools: { command: 'devtools-mcp', args: ['--prefix', '${CLAUDE_PLUGIN_DATA}'] } } }))
  write(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'devtools', version, repository: 'https://github.com/example/devtools', ...OPTIONS, skills: './skills/', mcpServers: { devtools: { command: 'devtools-mcp', args: ['--prefix', '${PLUGIN_DATA}'] } } }))
  skill(join(root, 'skills'), 'a11y')
  skill(join(root, 'skills'), 'lcp')
  return root
}

let home: string
let codex: string
let claude: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'hf-dupes-'))
  temporary.push(home)
  codex = join(home, '.codex')
  claude = join(home, '.claude')
  vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home)
  vi.stubEnv('CODEX_HOME', codex)
  // DSH's own skill roots, which the shell this runs in may point elsewhere.
  vi.stubEnv('DSH_HOME', join(home, '.dsh'))
  vi.stubEnv('DSH_AGENTS_HOME', join(home, '.agents'))
})
afterEach(() => {
  vi.unstubAllEnvs()
})

function claudeInstalls(entries: Readonly<Record<string, string>>): void {
  write(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: Object.fromEntries(Object.entries(entries).map(([key, installPath]) => [key, [{ scope: 'user', installPath }]])) }))
}

function codexInstalls(entries: Readonly<Record<string, boolean>>, extra = ''): void {
  write(join(codex, 'config.toml'), `${extra}\n${Object.entries(entries).map(([key, enabled]) => `[plugins."${key}"]\nenabled = ${String(enabled)}\n`).join('\n')}`)
}

/** The two harnesses' copies of devtools, each in its harness's cache and record. */
function bothHarnesses(): { claudeCopy: string; codexCopy: string } {
  const claudeCopy = devtools(join(claude, 'plugins', 'cache', 'market', 'devtools', '1.17.0'))
  const codexCopy = join(codex, 'plugins', 'cache', 'market', 'devtools', '1.17.0')
  cpSync(claudeCopy, codexCopy, { recursive: true })
  claudeInstalls({ 'devtools@market': claudeCopy })
  codexInstalls({ 'devtools@market': true })
  return { claudeCopy, codexCopy }
}

/**
 * One plugin for Claude Code and Cursor, both of which have commands (`/greet-hello`): a command, and a server bound
 * to the Codex app (`BROWSER_USE_ACCESS_*`) that keeps a profile in the plugin's data folder.
 */
function greetBoth(): { claudeCopy: string; cursorCopy: string } {
  const manifest = { name: 'greet', version: '1.0.0', repository: 'https://github.com/example/greet', mcpServers: { browser: { command: 'browser-mcp', args: ['--profile', '${CLAUDE_PLUGIN_DATA}'], env: { BROWSER_USE_ACCESS_TOKEN: '${BROWSER_USE_ACCESS_TOKEN}' } } } }
  const claudeCopy = join(claude, 'plugins', 'cache', 'm', 'greet', '1.0.0')
  write(join(claudeCopy, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest))
  write(join(claudeCopy, '.cursor-plugin', 'plugin.json'), JSON.stringify(manifest))
  write(join(claudeCopy, 'commands', 'hello.md'), '---\ndescription: Say hello\n---\nSay hello.\n')
  const cursorCopy = join(home, '.cursor', 'plugins', 'local', 'greet')
  cpSync(claudeCopy, cursorCopy, { recursive: true })
  claudeInstalls({ 'greet@m': claudeCopy })
  return { claudeCopy, cursorCopy }
}

/** A Harness Forge whose skill, MCP and hooks mounters only record what is live; skills are also served by a real skills row's provider. */
class Lab {
  readonly forge: HarnessForge
  readonly workbench: Workbench
  readonly live = new Map<string, MountKind>()
  readonly skills = new ForeignSkillProvider()
  /** The commands registered, by name: DSH's registry refuses a name twice. */
  readonly commands = new Map<string, string>()

  constructor(roots: readonly string[] = []) {
    const ctx = { get: () => undefined, on: () => () => {}, effect: <T>(run: () => T): T => run(), inject: () => ({ dispose() {} }) } as unknown as Context
    this.forge = new HarnessForge(ctx, join(home, 'state.json'), join(home, 'data'))
    this.workbench = new Workbench(this.forge)
    for (const kind of ['skill', 'mcp', 'hooks'] as const) {
      this.forge.registerMounter(kind, {
        mount: async ({ component }) => {
          this.live.set(component.id, kind)
          const served = component.kind === 'skill' ? this.skills.addSkill(component.bodyPath, { pluginName: 'user' }) : undefined
          return { outcome: { componentId: component.id, status: 'mounted', level: 'L2', evidence: 'source', message: component.name }, disposer: async () => { this.live.delete(component.id); served?.() } }
        },
      })
    }
    // Named as the commands row names them: the name kept, else the plugin's, made unique among those taken.
    this.forge.registerMounter('command', {
      mount: async ({ component, plugin, commandNames, takenNames }) => {
        const base = `${plugin.name}-${component.name}`
        const name = commandNames.get(component.id) ?? (takenNames().has(base) ? `${base}-${component.id.length.toString(16)}` : base)
        if (this.commands.has(name)) throw new Error(`command "${name}" is already registered`)
        commandNames.set(component.id, name)
        this.commands.set(name, component.id)
        this.live.set(component.id, 'command')
        return { outcome: { componentId: component.id, status: 'mounted', level: 'L1b', evidence: 'source', message: name }, disposer: async () => { this.commands.delete(name); this.live.delete(component.id) } }
      },
    })
    this.workbench.saveSettings({ discoveryRoots: [join(claude, 'plugins'), join(codex, 'plugins'), claude, codex, ...roots] })
    vi.spyOn(this.workbench, 'enabledAdapters').mockResolvedValue([])
  }

  liveOf(pluginId: string): string[] {
    return [...this.live.keys()].filter(id => id.startsWith(`${pluginId}:`)).map(id => id.slice(pluginId.length + 1)).sort()
  }

  async items() {
    return (await this.workbench.overview()).harnesses.flatMap(group => group.items)
  }

  async listedSkills(): Promise<string[]> {
    return (await this.skills.list({ cwd: home } as never)).map(candidate => candidate.name).sort()
  }
}

describe('the same plugin in two harnesses', () => {
  it('is discovered once, with both copies, and "Migrate all" of either harness migrates it once', async () => {
    const { claudeCopy, codexCopy } = bothHarnesses()
    const lab = new Lab()
    try {
      await lab.forge.start()
      const listed = lab.workbench.discover().plugins.filter(item => item.name === 'devtools')
      expect(listed).toHaveLength(1)
      expect(listed[0]).toMatchObject({ source: 'claude-code', root: claudeCopy, installed: false })
      expect(listed[0]!.origins).toEqual([
        { source: 'claude-code', root: claudeCopy, version: '1.17.0', chosen: true, works: 3, parts: 4, basis: 'content' },
        { source: 'codex', root: codexCopy, version: '1.17.0', chosen: false, works: 3, parts: 4 },
      ])
      expect((listed[0] as { identity?: unknown }).identity).toBeUndefined()

      // Codex's "Migrate all" leaves it to Claude Code's, where it is listed; Claude Code's takes it once.
      expect((await lab.workbench.migrate('codex')).installed).not.toContain('devtools')
      expect((await lab.workbench.migrate('claude-code')).installed).toContain('devtools')
      expect((await lab.workbench.migrate('codex')).installed).not.toContain('devtools')
      expect(lab.forge.list().filter(record => record.name === 'devtools').map(record => record.id)).toEqual(['claude-code:devtools'])
      const item = (await lab.items()).find(found => found.id === 'claude-code:devtools')!
      expect(item.origins?.map(origin => [origin.source, origin.chosen])).toEqual([['claude-code', true], ['codex', false]])
      expect((await lab.items()).filter(found => found.name === 'devtools')).toHaveLength(1)
    } finally {
      await lab.forge.dispose()
    }
  })

  it('moves to the copy the person chooses, keeping the parts switched off and the options', async () => {
    const { codexCopy } = bothHarnesses()
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.forge.install(join(claude, 'plugins', 'cache', 'market', 'devtools', '1.17.0'), 'claude-code')
      await lab.forge.setPartEnabled('claude-code:devtools', 'claude-code:devtools:skill:lcp', false)
      await lab.forge.configure('claude-code:devtools', { region: 'eu' })
      expect(await lab.workbench.chooseOrigin(codexCopy, 'codex')).toEqual({ switched: true })
      expect((await lab.forge.pluginConfig('codex:devtools')).options).toEqual([expect.objectContaining({ key: 'region', set: true, value: 'eu' })])
      expect(lab.forge.list().map(record => record.id)).toEqual(['codex:devtools'])
      expect(lab.forge.list()[0]).toMatchObject({ root: codexCopy, disabled: ['codex:devtools:skill:lcp'], harnessInstall: { harness: 'codex', key: 'devtools@market' } })
      expect(lab.liveOf('codex:devtools')).toEqual(['mcp:devtools', 'skill:a11y'])
      expect(lab.liveOf('claude-code:devtools')).toEqual([])
      // The choice stays: Discover lists the Codex copy as the one migrated.
      expect(lab.workbench.settings().origins).toEqual({ devtools: 'codex' })
      expect(lab.workbench.discover().plugins.find(found => found.name === 'devtools')).toMatchObject({ source: 'codex', installed: true, installedAs: 'codex:devtools' })
    } finally {
      await lab.forge.dispose()
    }
  })

  it('goes on from the other harness\'s copy when its own harness uninstalls it', async () => {
    const { claudeCopy, codexCopy } = bothHarnesses()
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.forge.install(claudeCopy, 'claude-code')
      await lab.forge.setPartEnabled('claude-code:devtools', 'claude-code:devtools:skill:a11y', false)
      claudeInstalls({})
      rmSync(claudeCopy, { recursive: true })
      await lab.forge.follow()
      expect(lab.forge.list().map(record => [record.id, record.root, record.detached])).toEqual([['codex:devtools', codexCopy, undefined]])
      expect(lab.forge.list()[0]?.disabled).toEqual(['codex:devtools:skill:a11y'])
      expect(lab.liveOf('codex:devtools')).toEqual(['mcp:devtools', 'skill:lcp'])
    } finally {
      await lab.forge.dispose()
    }
  })

  it('is taken from the other harness\'s copy at the next start when its harness uninstalled it while DSH was closed', async () => {
    const { claudeCopy, codexCopy } = bothHarnesses()
    const first = new Lab()
    await first.forge.start()
    await first.forge.install(claudeCopy, 'claude-code')
    await first.forge.dispose()
    claudeInstalls({})
    rmSync(claudeCopy, { recursive: true })
    const lab = new Lab()
    try {
      await lab.forge.start()
      expect(lab.forge.list().map(record => [record.id, record.root, record.detached])).toEqual([['codex:devtools', codexCopy, undefined]])
      expect(lab.liveOf('codex:devtools')).toEqual(['mcp:devtools', 'skill:a11y', 'skill:lcp'])
    } finally {
      await lab.forge.dispose()
    }
  })

  it('is detached as before when no other harness has it', async () => {
    const { claudeCopy } = bothHarnesses()
    codexInstalls({})
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.forge.install(claudeCopy, 'claude-code')
      claudeInstalls({})
      await lab.forge.follow()
      expect(lab.forge.list().map(record => [record.id, record.detached?.reason])).toEqual([['claude-code:devtools', 'uninstalled']])
    } finally {
      await lab.forge.dispose()
    }
  })

  it('moves to another copy with its command names, its data folder and the servers started anyway, and says which servers DSH renames', async () => {
    const { claudeCopy, cursorCopy } = greetBoth()
    const data = join(home, 'data')
    const lab = new Lab([join(home, '.cursor', 'plugins', 'local')])
    try {
      await lab.forge.start()
      await lab.forge.install(claudeCopy, 'claude-code')
      expect([...lab.commands.keys()]).toEqual(['greet-hello'])
      // Bound to the Codex app: left out until the person starts it anyway.
      expect(lab.liveOf('claude-code:greet')).toEqual(['command:hello'])
      await lab.forge.setPartEnabled('claude-code:greet', 'claude-code:greet:mcp:browser', true)
      expect(lab.liveOf('claude-code:greet')).toEqual(['command:hello', 'mcp:browser'])
      write(join(data, 'claude-code-greet', 'profile', 'cookies'), 'signed in')
      // Choosing Cursor's copy renames the server in DSH: Claude Code's plugin servers are `plugin_<plugin>_<server>`.
      const greet = lab.workbench.discover().plugins.find(found => found.name === 'greet')!
      expect(greet.origins?.find(origin => origin.source === 'cursor')?.renamedServers).toEqual([{ from: 'plugin_greet_browser', to: 'browser' }])
      expect(greet.origins?.find(origin => origin.source === 'claude-code')?.renamedServers).toBeUndefined()

      expect(await lab.workbench.chooseOrigin(cursorCopy, 'cursor')).toEqual({ switched: true })
      expect(lab.forge.list().map(record => record.id)).toEqual(['cursor:greet'])
      expect([...lab.commands.keys()]).toEqual(['greet-hello'])
      expect(lab.forge.list()[0]).toMatchObject({ startAnyway: ['cursor:greet:mcp:browser'] })
      expect(lab.liveOf('cursor:greet')).toEqual(['command:hello', 'mcp:browser'])
      expect(readFileSync(join(data, 'cursor-greet', 'profile', 'cookies'), 'utf8')).toBe('signed in')
      expect(existsSync(join(data, 'claude-code-greet'))).toBe(false)

      // Back again while both copies have a folder: each keeps its own, and the one left unused is named.
      write(join(data, 'claude-code-greet', 'profile', 'cookies'), 'older')
      expect(await lab.workbench.chooseOrigin(claudeCopy, 'claude-code')).toEqual({ switched: true, dataLeft: [{ pluginId: 'cursor:greet', source: 'cursor', path: join(data, 'cursor-greet') }] })
      expect([...lab.commands.keys()]).toEqual(['greet-hello'])
      expect(lab.forge.list()[0]).toMatchObject({ id: 'claude-code:greet', startAnyway: ['claude-code:greet:mcp:browser'] })
    } finally {
      await lab.forge.dispose()
    }
    // The names stay at the next start.
    const again = new Lab()
    try {
      await again.forge.start()
      expect([...again.commands.keys()]).toEqual(['greet-hello'])
    } finally {
      await again.forge.dispose()
    }
  })

  it('goes on from another harness\'s copy under the same command names when its own harness uninstalls it', async () => {
    const { claudeCopy } = greetBoth()
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.forge.install(claudeCopy, 'claude-code')
      claudeInstalls({})
      rmSync(claudeCopy, { recursive: true })
      await lab.forge.follow()
      expect(lab.forge.list().map(record => [record.id, record.detached])).toEqual([['cursor:greet', undefined]])
      expect([...lab.commands.keys()]).toEqual(['greet-hello'])
      expect(lab.forge.list()[0]?.components.find(component => component.kind === 'command')?.name).toBe('greet-hello')
    } finally {
      await lab.forge.dispose()
    }
  })

  it('migrated twice by an older version, is offered to be merged at startup and in the overview, and merges keeping what ran', async () => {
    const { claudeCopy, codexCopy } = bothHarnesses()
    // The Codex copy has a part of its own.
    skill(join(codexCopy, 'skills'), 'trace')
    const first = new Lab()
    await first.forge.start()
    await first.forge.install(claudeCopy, 'claude-code')
    await first.forge.install(codexCopy, 'codex')
    await first.forge.setPartEnabled('claude-code:devtools', 'claude-code:devtools:skill:lcp', false)
    await first.forge.setPartEnabled('codex:devtools', 'codex:devtools:skill:lcp', false)
    await first.forge.setPartEnabled('codex:devtools', 'codex:devtools:skill:a11y', false)
    await first.forge.dispose()
    // Only Claude Code's copy kept data.
    write(join(home, 'data', 'claude-code-devtools', 'cache', 'trace.json'), '{}')

    const info = vi.fn()
    const lab = new Lab()
    Object.defineProperty(lab.forge.ctx, 'logger', { value: { info } })
    try {
      await lab.forge.start()
      expect(info).toHaveBeenCalledWith(expect.stringMatching(/devtools is migrated 2 times \(codex:devtools, claude-code:devtools\)/u))
      const merges = (await lab.workbench.overview()).merges
      expect(merges).toEqual([{
        name: 'devtools',
        basis: 'repository',
        keep: { id: 'codex:devtools', source: 'codex', version: '1.17.0' },
        // Claude Code's plugin servers are `plugin_<plugin>_<server>` in DSH, Codex's keep their name.
        remove: [{ id: 'claude-code:devtools', source: 'claude-code', version: '1.17.0', shared: 4, lost: [], renamedServers: [{ from: 'plugin_devtools_devtools', to: 'devtools' }] }],
      }])
      // Nothing merged until the person asks.
      expect(lab.forge.list().map(record => record.id).sort()).toEqual(['claude-code:devtools', 'codex:devtools'])
      await expect(lab.workbench.merge('codex:devtools', ['claude-code:other'])).rejects.toThrow(/not a copy/u)

      // The Codex copy has no data folder: it takes over Claude Code's.
      expect(await lab.workbench.merge('codex:devtools', ['claude-code:devtools'])).toEqual([])
      expect(readFileSync(join(home, 'data', 'codex-devtools', 'cache', 'trace.json'), 'utf8')).toBe('{}')
      expect(existsSync(join(home, 'data', 'claude-code-devtools'))).toBe(false)
      expect(lab.forge.list().map(record => record.id)).toEqual(['codex:devtools'])
      // a11y ran from Claude Code's copy, so it runs now; lcp was off in both, so it stays off.
      expect(lab.forge.list()[0]?.disabled).toEqual(['codex:devtools:skill:lcp'])
      expect(lab.liveOf('codex:devtools')).toEqual(['mcp:devtools', 'skill:a11y', 'skill:trace'])
      expect((await lab.workbench.overview()).merges).toBeUndefined()
    } finally {
      await lab.forge.dispose()
    }
  })

  it('merged, keeps the servers started anyway in any copy, and takes the data folder used last when the kept copy has none', async () => {
    const { claudeCopy, cursorCopy } = greetBoth()
    const codexCopy = join(codex, 'plugins', 'cache', 'm', 'greet', '1.0.0')
    cpSync(claudeCopy, codexCopy, { recursive: true })
    write(join(codexCopy, '.codex-plugin', 'plugin.json'), readFileSync(join(claudeCopy, '.claude-plugin', 'plugin.json'), 'utf8'))
    const data = join(home, 'data')
    const lab = new Lab()
    try {
      await lab.forge.start()
      for (const [root, source] of [[claudeCopy, 'claude-code'], [cursorCopy, 'cursor'], [codexCopy, 'codex']] as const) await lab.forge.install(root, source)
      await lab.forge.setPartEnabled('claude-code:greet', 'claude-code:greet:mcp:browser', true)
      expect(lab.liveOf('cursor:greet')).not.toContain('mcp:browser')
      write(join(data, 'claude-code-greet', 'profile'), 'older')
      utimesSync(join(data, 'claude-code-greet', 'profile'), new Date('2026-01-01'), new Date('2026-01-01'))
      utimesSync(join(data, 'claude-code-greet'), new Date('2026-01-01'), new Date('2026-01-01'))
      write(join(data, 'codex-greet', 'profile'), 'newer')
      expect(await lab.forge.merge('cursor:greet', ['claude-code:greet', 'codex:greet'])).toEqual([{ pluginId: 'claude-code:greet', source: 'claude-code', path: join(data, 'claude-code-greet') }])
      expect(readFileSync(join(data, 'cursor-greet', 'profile'), 'utf8')).toBe('newer')
      expect(existsSync(join(data, 'codex-greet'))).toBe(false)
      expect(lab.forge.list().map(record => [record.id, record.startAnyway])).toEqual([['cursor:greet', ['cursor:greet:mcp:browser']]])
      expect(lab.liveOf('cursor:greet')).toContain('mcp:browser')
    } finally {
      await lab.forge.dispose()
    }
  })
})

describe('the same skill or MCP server in several places', () => {
  it('mounts a skill of both harnesses\' own settings once, keeps one DSH loads itself mounted, and says where each comes from', async () => {
    skill(join(claude, 'skills'), 'review')
    skill(join(claude, 'skills'), 'notes')
    skill(join(codex, 'skills'), 'review')
    skill(join(codex, 'skills'), 'plans', 'Codex only.')
    skill(join(home, '.agents', 'skills'), 'notes')
    write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-server', args: ['--stdio'] } } }))
    codexInstalls({}, '[mcp_servers.docs]\ncommand = "docs-server"\nargs = ["--stdio"]\n')
    const lab = new Lab()
    try {
      await lab.forge.start()
      // Before migrating, the overview predicts it: Codex's review and docs come from Claude Code's own settings.
      const before = await lab.items()
      const codexOwn = before.find(found => found.id === 'codex:user')!
      expect(codexOwn.parts.filter(part => part.state === 'provided').map(part => [part.name, part.providedBy?.sameAs?.source])).toEqual(expect.arrayContaining([['review', 'claude-code'], ['docs', 'claude-code']]))
      expect(before.find(found => found.id === 'claude-code:user')!.parts.find(part => part.name === 'notes')).toMatchObject({ state: 'provided', providedBy: { sameAs: { by: 'dsh', path: join(home, '.agents', 'skills', 'notes', 'SKILL.md') } } })

      await lab.workbench.migrate('claude-code')
      await lab.workbench.migrate('codex')
      // notes stays mounted: the skills row hides it while DSH's copy exists, and only the overview reads it as DSH's.
      expect(lab.liveOf('claude-code:user')).toEqual(['mcp:docs', 'skill:notes', 'skill:review'])
      expect(lab.liveOf('codex:user')).toEqual(['skill:plans'])
      const after = await lab.items()
      const codexItem = after.find(found => found.id === 'codex:user')!
      expect(codexItem.parts.find(part => part.name === 'review')).toMatchObject({ state: 'provided', providedBy: { name: expect.any(String), sameAs: { by: 'forge', pluginId: 'claude-code:user', source: 'claude-code' } } })
      expect(after.find(found => found.id === 'claude-code:user')!.parts.find(part => part.name === 'notes')).toMatchObject({ state: 'provided', providedBy: { sameAs: { by: 'dsh' } } })

      // When the copy that served them goes, the other copy takes over.
      await lab.forge.uninstall('claude-code:user')
      expect(lab.liveOf('codex:user')).toEqual(['mcp:docs', 'skill:plans', 'skill:review'])
    } finally {
      await lab.forge.dispose()
    }
  })

  it('lists a skill DSH loaded itself again the moment DSH\'s copy is deleted, without an apply', async () => {
    skill(join(claude, 'skills'), 'notes')
    skill(join(home, '.agents', 'skills'), 'notes')
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.workbench.migrate('claude-code')
      expect(await lab.listedSkills()).toEqual([])
      const now = Date.now()
      rmSync(join(home, '.agents', 'skills', 'notes'), { recursive: true })
      expect(await lab.listedSkills()).toEqual(['notes'])
      // The overview reads it as working again once its reading of DSH's skills is renewed (every 2 s).
      vi.spyOn(Date, 'now').mockReturnValue(now + 5_000)
      expect((await lab.items()).find(found => found.id === 'claude-code:user')!.parts.find(part => part.name === 'notes')?.state).not.toBe('provided')
    } finally {
      vi.restoreAllMocks()
      await lab.forge.dispose()
    }
  })

  it('keeps a plugin\'s server and the person\'s own server of one launch: DSH names them apart, and tools are called by those names', async () => {
    const root = join(claude, 'plugins', 'cache', 'market', 'context7', '1.0.0')
    write(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'context7', version: '1.0.0', mcpServers: { context7: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] } } }))
    claudeInstalls({ 'context7@market': root })
    codexInstalls({}, '[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]\n')
    const lab = new Lab()
    try {
      await lab.forge.start()
      expect((await lab.items()).find(found => found.id === 'codex:user')!.parts.find(part => part.name === 'context7')?.state).not.toBe('provided')
      await lab.workbench.migrate('claude-code')
      await lab.workbench.migrate('codex')
      // `mcp__plugin_context7_context7__…` and `mcp__context7__…` both stay.
      expect(lab.liveOf('claude-code:context7')).toEqual(['mcp:context7'])
      expect(lab.liveOf('codex:user')).toEqual(['mcp:context7'])
    } finally {
      await lab.forge.dispose()
    }
  })

  it('mounts once a server both harnesses\' own settings declare under one name, and twice when one limits its tools', async () => {
    mkdirSync(claude, { recursive: true })
    write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { context7: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] } } }))
    codexInstalls({}, '[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]\n')
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.workbench.migrate('claude-code')
      await lab.workbench.migrate('codex')
      expect(lab.liveOf('claude-code:user')).toEqual(['mcp:context7'])
      expect(lab.liveOf('codex:user')).toEqual([])
    } finally {
      await lab.forge.dispose()
    }
    codexInstalls({}, '[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]\nenabled_tools = ["resolve-library-id"]\n')
    rmSync(join(home, 'state.json'), { force: true })
    const again = new Lab()
    try {
      await again.forge.start()
      await again.workbench.migrate('claude-code')
      await again.workbench.migrate('codex')
      expect(again.liveOf('codex:user')).toEqual(['mcp:context7'])
    } finally {
      await again.forge.dispose()
    }
  })

  it('keeps two skills of one name but different content, and two servers of one name launched differently', async () => {
    skill(join(claude, 'skills'), 'review', 'Claude Code\'s way.')
    skill(join(codex, 'skills'), 'review', 'Codex\'s way.')
    write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-server', args: ['--stdio'] } } }))
    codexInstalls({}, '[mcp_servers.docs]\ncommand = "docs-server"\nargs = ["--port", "1"]\n')
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.workbench.migrate('claude-code')
      await lab.workbench.migrate('codex')
      expect(lab.liveOf('codex:user')).toEqual(['mcp:docs', 'skill:review'])
    } finally {
      await lab.forge.dispose()
    }
  })

  it('switching the serving copy off mounts the other', async () => {
    skill(join(claude, 'skills'), 'review')
    skill(join(codex, 'skills'), 'review')
    const lab = new Lab()
    try {
      await lab.forge.start()
      await lab.workbench.migrate('claude-code')
      await lab.workbench.migrate('codex')
      expect(lab.liveOf('codex:user')).toEqual([])
      await lab.forge.setPartEnabled('claude-code:user', 'claude-code:user:skill:review', false)
      expect(lab.liveOf('codex:user')).toEqual(['skill:review'])
    } finally {
      await lab.forge.dispose()
    }
  })
})
