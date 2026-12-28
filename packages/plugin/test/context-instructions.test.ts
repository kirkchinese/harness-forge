import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { ContextInstructions } from '../src/context/instructions.js'
import { mountCodexInstructions } from '../src/hooks/codex-user.js'
import type { HarnessForge } from '../src/forge/service.js'
import type { InstructionSettings } from '../src/workbench/settings.js'
import type { ForeignPlugin, InstructionsComponent } from '@kirkchinese/harness-forge-core'

let root: string
const saved = { HOME: process.env['HOME'], USERPROFILE: process.env['USERPROFILE'], CODEX_HOME: process.env['CODEX_HOME'], DSH_HOME: process.env['DSH_HOME'], DSH_AGENTS_HOME: process.env['DSH_AGENTS_HOME'] }

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-forge-context-')))
  process.env['HOME'] = join(root, 'home')
  process.env['USERPROFILE'] = join(root, 'home')
  delete process.env['CODEX_HOME']
  // DSH's own global files are the test's, not the person's running DSH.
  delete process.env['DSH_HOME']
  delete process.env['DSH_AGENTS_HOME']
})

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(root, { recursive: true, force: true })
})

function write(path: string, text: string): string {
  const full = join(root, path)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, text)
  return full
}

/** A Cordis stand-in with the system prompt and working-directory services, and the shared service's `list` and `fault`. */
function host(options: {
  recollect?: boolean
  cwdOf?: (session: unknown) => string | undefined
  codexMounted?: boolean | 'mounted' | 'verified'
  toggles?: InstructionSettings
} = {}) {
  let provider: ((context: unknown) => string) | undefined
  const faults: string[] = []
  const services: Record<string, unknown> = {
    systemPrompt: { getSectionOrder: () => 10200, section: (section: { text: (context: unknown) => string }) => { provider = section.text; return () => { provider = undefined } } },
    workingDirectory: { defaultDirectory: join(root, 'default'), get: options.cwdOf ?? (() => undefined) },
    ...options.recollect === true ? { recollect: {} } : {},
  }
  const ctx = { get: (name: string) => services[name] } as unknown as Context
  const codexStatus = options.codexMounted === true ? 'mounted' : options.codexMounted === false || options.codexMounted === undefined ? undefined : options.codexMounted
  const forge = {
    list: () => codexStatus !== undefined ? [{ source: 'codex', outcomes: [{ componentId: 'codex:user:other:agents-md', status: codexStatus }] }] : [],
    fault: (_row: string, error: Error) => { faults.push(error.message) },
  } as unknown as HarnessForge
  const instructions = new ContextInstructions(ctx, forge, options.toggles !== undefined ? () => options.toggles! : undefined)
  const dispose = instructions.install()
  return { ctx, instructions, faults, dispose, prompt: (session: unknown = { id: 's' }) => provider?.({ agent: { session } }) ?? '<no section>' }
}

describe('context instructions', () => {
  it('adds the user\'s CLAUDE.md, .claude/CLAUDE.md and imports of the session\'s workspace, but not the files DSH reads itself', () => {
    write('home/.claude/CLAUDE.md', 'USER-RULE')
    write('work/.git/HEAD', '')
    write('work/CLAUDE.md', 'DSH-READS-THIS @notes.md')
    write('work/.claude/CLAUDE.md', 'DOT-RULE')
    write('work/notes.md', 'IMPORTED-NOTE')
    const { prompt, instructions } = host({ cwdOf: () => join(root, 'work') })
    const text = prompt()
    expect(text).toContain('USER-RULE')
    expect(text).toContain('DOT-RULE')
    expect(text).toContain('IMPORTED-NOTE')
    expect(text).not.toContain('DSH-READS-THIS')
    const status = instructions.status(join(root, 'work'))
    expect(status.active).toBe(true)
    expect(status.files.map(file => file.path)).toEqual([join(root, 'home/.claude/CLAUDE.md'), join(root, 'work/notes.md'), join(root, 'work/.claude/CLAUDE.md')])
    expect(status.hostFiles?.map(file => file.path)).toEqual([join(root, 'work/CLAUDE.md')])
  })

  it('follows each session\'s own directory', () => {
    write('a/.git/HEAD', '')
    write('a/.claude/CLAUDE.md', 'ONLY-A')
    write('b/.git/HEAD', '')
    write('b/.claude/CLAUDE.md', 'ONLY-B')
    const { prompt } = host({ cwdOf: session => join(root, (session as { id: string }).id) })
    expect(prompt({ id: 'a' })).toContain('ONLY-A')
    expect(prompt({ id: 'a' })).not.toContain('ONLY-B')
    expect(prompt({ id: 'b' })).toContain('ONLY-B')
  })

  it('adds Codex\'s global instructions unless a Codex import already mounts or verified them', () => {
    write('home/.codex/AGENTS.md', 'CODEX-GLOBAL')
    expect(host().prompt()).toContain('CODEX-GLOBAL')
    expect(host({ codexMounted: 'mounted' }).prompt()).toBe('')
    // Runtime observation upgrades mounted -> verified; dedup must still hold.
    const verified = host({ codexMounted: 'verified' })
    expect(verified.prompt()).toBe('')
    expect(verified.instructions.status(undefined).codex).toEqual({
      enabled: true,
      mountedByImport: true,
      file: { path: join(root, 'home/.codex/AGENTS.md'), bytes: 12 },
      files: [],
    })
  })

  it('controls CLAUDE.md and Codex AGENTS.md independently', () => {
    write('home/.claude/CLAUDE.md', 'CLAUDE-USER')
    write('home/.codex/AGENTS.md', 'CODEX-GLOBAL')

    const codexOnly = host({ toggles: { claude: false, codex: true } })
    expect(codexOnly.prompt()).not.toContain('CLAUDE-USER')
    expect(codexOnly.prompt()).toContain('CODEX-GLOBAL')
    expect(codexOnly.instructions.status(undefined).claude).toEqual({ enabled: false, files: [] })
    expect(codexOnly.instructions.status(undefined).codex).toMatchObject({ enabled: true, mountedByImport: false, files: [{ path: join(root, 'home/.codex/AGENTS.md') }] })

    const claudeOnly = host({ toggles: { claude: true, codex: false } })
    expect(claudeOnly.prompt()).toContain('CLAUDE-USER')
    expect(claudeOnly.prompt()).not.toContain('CODEX-GLOBAL')
    expect(claudeOnly.instructions.status(undefined).claude?.enabled).toBe(true)
    expect(claudeOnly.instructions.status(undefined).codex).toMatchObject({ enabled: false, mountedByImport: false, files: [] })

    const neither = host({ toggles: { claude: false, codex: false } })
    expect(neither.prompt()).toBe('')
  })

  it('suppresses mounted codex:user AGENTS.md when the Codex toggle is off', () => {
    write('home/.codex/AGENTS.md', 'CODEX-GLOBAL')
    let provider: ((context: { scope?: unknown }) => string) | undefined
    const observed: string[] = []
    let enabled = false
    const ctx = {
      get: (name: string) => name === 'systemPrompt'
        ? { getSectionOrder: () => 10200, section: (section: { text: (context: { scope?: unknown }) => string }) => { provider = section.text; return () => { provider = undefined } } }
        : undefined,
    } as unknown as Context
    const dispose = mountCodexInstructions(ctx, join(root, 'home/.codex'), 'AGENTS.md', (_ok, detail) => { observed.push(detail) }, () => enabled)
    expect(provider?.({})).toBe('')
    expect(observed).toEqual([])
    enabled = true
    expect(provider?.({})).toContain('CODEX-GLOBAL')
    expect(observed).toEqual(['AGENTS.md is in the system prompt'])
    dispose()
  })

  it('yields entirely while Recollect runs, and says so', () => {
    write('home/.claude/CLAUDE.md', 'USER-RULE')
    const { prompt, instructions } = host({ recollect: true })
    expect(prompt()).toBe('')
    expect(instructions.status(undefined)).toEqual({ active: false, yieldingTo: 'recollect', files: [] })
  })

  it('reports the default workspace without a directory', () => {
    write('default/.claude/CLAUDE.md', 'DEFAULT-RULE')
    const status = host().instructions.status(undefined)
    expect(status.files).toEqual([{ path: join(root, 'default/.claude/CLAUDE.md'), bytes: 12 }])
  })

  it('adds nothing, and nothing fails, when there are no files', () => {
    const { prompt, faults } = host()
    expect(prompt()).toBe('')
    expect(faults).toEqual([])
  })

  it('is gone with the disposer', () => {
    write('home/.claude/CLAUDE.md', 'USER-RULE')
    const { prompt, dispose } = host()
    expect(prompt()).toContain('USER-RULE')
    dispose()
    expect(prompt()).toBe('<no section>')
  })
})

describe('instructions parts of other harnesses', () => {
  const part = (id: string, file: string, extra: Partial<InstructionsComponent> = {}): InstructionsComponent => ({ id, kind: 'other', originalKind: 'instructions', name: id, file, label: 'Gemini CLI context', imports: true, chars: 1, ...extra })
  const extension = (name: string, pluginRoot: string): ForeignPlugin => ({ id: `gemini-cli:${name}`, source: 'gemini-cli', name, root: pluginRoot, ref: { kind: 'gemini-cli', root: pluginRoot, manifestPath: join(pluginRoot, 'gemini-extension.json'), manifestKind: 'gemini-cli' }, components: [], warnings: [], manifest: { name } })

  it('adds a mounted part to every prompt, says whose it is, tells it once, and takes it out when removed', () => {
    write('ext/GEMINI.md', 'EXTENSION-CONTEXT\n@./more.md')
    write('ext/more.md', 'MORE-CONTEXT')
    write('work/.git/HEAD', '')
    const { prompt, instructions } = host({ cwdOf: () => join(root, 'work') })
    expect(prompt()).toBe('')
    const observed: string[] = []
    const remove = instructions.addPart(part('gemini-cli:conductor:other:instructions-gemini', join(root, 'ext/GEMINI.md'), { chars: 30 }), extension('conductor', join(root, 'ext')), detail => { observed.push(detail) })
    const text = prompt()
    expect(text).toContain(`Contents of ${join(root, 'ext/GEMINI.md')} (Gemini CLI context of the plugin conductor):`)
    expect(text).toContain('MORE-CONTEXT')
    prompt()
    expect(observed).toEqual(['adds 30 characters to the system prompt'])
    expect(instructions.status(join(root, 'work')).added?.map(item => item.partId)).toEqual(['gemini-cli:conductor:other:instructions-gemini', 'gemini-cli:conductor:other:instructions-gemini'])
    remove()
    expect(prompt()).toBe('')
  })

  it('adds the same text once: not again when DSH loads it, nor when another part added it', () => {
    write('work/.git/HEAD', '')
    write('work/AGENTS.md', 'Shared rules.')
    write('home/.gemini/GEMINI.md', 'Shared rules.\n')
    write('home/.kimi-code/AGENTS.md', 'Kimi rules.')
    write('ext/GEMINI.md', 'Kimi rules.')
    const { prompt, instructions } = host({ cwdOf: () => join(root, 'work') })
    const own: ForeignPlugin = { ...extension('user', join(root, 'home/.gemini')), manifest: { name: 'user', scope: 'user' } }
    instructions.addPart(part('gemini-cli:user:other:instructions-gemini', join(root, 'home/.gemini/GEMINI.md')), own)
    instructions.addPart(part('kimi-code:user:other:instructions-agents', join(root, 'home/.kimi-code/AGENTS.md'), { label: 'Kimi Code global instructions' }), { ...own, id: 'kimi-code:user', source: 'kimi-code', root: join(root, 'home/.kimi-code') })
    instructions.addPart(part('gemini-cli:ext:other:instructions-gemini', join(root, 'ext/GEMINI.md')), extension('ext', join(root, 'ext')))
    const text = prompt()
    expect(text).toContain(`(Kimi Code global instructions, from the user's own settings)`)
    expect(text.match(/Kimi rules\./gu)).toHaveLength(1)
    expect(text).not.toContain('Shared rules.')
    expect(instructions.status(join(root, 'work')).duplicates).toEqual([
      { path: join(root, 'home/.gemini/GEMINI.md'), partId: 'gemini-cli:user:other:instructions-gemini', sameAs: join(root, 'work/AGENTS.md') },
      { path: join(root, 'ext/GEMINI.md'), partId: 'gemini-cli:ext:other:instructions-gemini', sameAs: join(root, 'home/.kimi-code/AGENTS.md') },
    ])
    expect(instructions.promptTexts(join(root, 'work')).get('Shared rules.')).toBe(join(root, 'work/AGENTS.md'))
  })

  it('keeps adding the parts while Recollect owns Claude Code\'s files', () => {
    write('home/.claude/CLAUDE.md', 'CLAUDE-USER')
    write('ext/GEMINI.md', 'EXTENSION-CONTEXT')
    const { prompt, instructions } = host({ recollect: true })
    instructions.addPart(part('gemini-cli:ext:other:instructions-gemini', join(root, 'ext/GEMINI.md')), extension('ext', join(root, 'ext')))
    expect(prompt()).toContain('EXTENSION-CONTEXT')
    expect(prompt()).not.toContain('CLAUDE-USER')
  })
})
