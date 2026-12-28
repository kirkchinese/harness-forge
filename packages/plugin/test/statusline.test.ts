import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { lineText, parseAnsi } from '../src/statusline/ansi.js'
import { gitFacts, parseRemote, statusPayload, type StatusFacts } from '../src/statusline/payload.js'
import { DEBOUNCE_MS, SessionLine, type LineHost } from '../src/statusline/runner.js'
import { StatusLineService, type StatusHost, type StatusSource } from '../src/statusline/service.js'
import { statusLineSpec } from '../src/statusline/spec.js'
import type { ProcessOutcome } from '../src/hooks/process.js'
import { HarnessForge } from '../src/forge/service.js'
import { adapterDrawing, startStatusLine, YIELDED_DETAIL } from '../src/statusline/row.js'
import { registryOf } from '../src/capabilities/registry.js'
import { segmentStyle } from '../src/client/statusline.js'
import { Workbench } from '../src/workbench/workbench.js'
import { TestHarness } from './harness.js'
import { existsSync } from 'node:fs'
import { readSettings, statusLineEnabled } from '../src/workbench/settings.js'

const temporary: string[] = []
afterAll(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function tempDir(prefix = 'hf-statusline-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temporary.push(dir)
  return dir
}

describe('status line output', () => {
  it('reads SGR colours and weights as styled runs, and nothing else as anything but text', () => {
    const [line] = parseAnsi('\x1b[1;36m[Opus]\x1b[0m dir \x1b[38;5;196mred\x1b[39m \x1b[38;2;10;20;30mrgb\x1b[0m \x1b[38:2::1:2:3mcolon\x1b[0m')
    expect(line).toEqual([
      { text: '[Opus]', style: { bold: true, fg: { ansi: 6 } } },
      { text: ' dir ' },
      { text: 'red', style: { fg: { rgb: [255, 0, 0] } } },
      { text: ' ' },
      { text: 'rgb', style: { fg: { rgb: [10, 20, 30] } } },
      { text: ' ' },
      { text: 'colon', style: { fg: { rgb: [1, 2, 3] } } },
    ])
  })

  it('keeps an OSC 8 link\'s text, drops the link, cursor movement, controls and bidirectional overrides', () => {
    const [line] = parseAnsi('\x1b]8;;https://example.com\x07repo\x1b]8;;\x07 \x1b[2Kx\x07\u202ey\x1b]0;title\x1b\\z')
    expect(lineText(line!)).toBe('repo xyz')
  })

  it('gives each row its own line, carries a style over, drops the trailing break and cuts long rows', () => {
    const lines = parseAnsi('\x1b[31mone\ntwo\x1b[0m\r\n\nfour\n')
    expect(lines.map(lineText)).toEqual(['one', 'two', '', 'four'])
    expect(lines[1]).toEqual([{ text: 'two', style: { fg: { ansi: 1 } } }])
    expect(lineText(parseAnsi('x'.repeat(50), { maxLines: 20, maxColumns: 10 })[0]!)).toBe(`${'x'.repeat(9)}…`)
    expect(parseAnsi(Array.from({ length: 30 }, (_, index) => String(index)).join('\n'))).toHaveLength(20)
  })

  it('draws a style with theme-aware colours and no markup', () => {
    expect(segmentStyle({ fg: { ansi: 2 }, bold: true })).toEqual({ color: 'color-mix(in srgb, #1a7f37 72%, var(--dsw-alias-label-primary, #1f2328))', fontWeight: 600 })
    expect(segmentStyle({ fg: { ansi: 7 } })).toEqual({ color: 'var(--dsw-alias-label-secondary, #59636e)' })
    expect(segmentStyle({ inverse: true, fg: { ansi: 1 } })?.backgroundColor).toContain('#cf222e')
  })
})

describe('the statusLine setting', () => {
  it('reads command, padding and refreshInterval as documented', () => {
    expect(statusLineSpec({ type: 'command', command: '~/.claude/statusline.sh', padding: 2 })).toEqual({ command: '~/.claude/statusline.sh', padding: 2 })
    expect(statusLineSpec({ type: 'command', command: 'x', refreshInterval: 0.2 })).toEqual({ command: 'x', padding: 0, refreshInterval: 1 })
    expect(statusLineSpec({ type: 'static', command: 'x' })).toEqual({ invalid: 'statusLine type "static" is not "command"' })
    expect(statusLineSpec({ type: 'command' })).toEqual({ invalid: 'statusLine has no command' })
    expect(statusLineSpec(undefined)).toBeUndefined()
  })
})

describe('the stdin of a status line command', () => {
  const facts: StatusFacts = {
    sessionId: 's1',
    cwd: '/work/app/src',
    projectDir: '/work/app',
    model: { id: 'deepseek-v4', displayName: 'DeepSeek V4' },
    contextWindowSize: 100_000,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 8000, cacheWriteTokens: 1000 },
    effort: 'high',
    version: '0.4.0',
    git: { worktree: 'feature', repo: { host: 'github.com', owner: 'acme', name: 'app' } },
  }

  it('fills the documented fields DSH has, and computes the context window as documented', () => {
    expect(statusPayload(facts)).toEqual({
      cwd: '/work/app/src',
      session_id: 's1',
      model: { id: 'deepseek-v4', display_name: 'DeepSeek V4' },
      workspace: { current_dir: '/work/app/src', project_dir: '/work/app', added_dirs: [], git_worktree: 'feature', repo: { host: 'github.com', owner: 'acme', name: 'app' } },
      version: '0.4.0',
      context_window: {
        total_input_tokens: 10_000,
        total_output_tokens: 200,
        context_window_size: 100_000,
        used_percentage: 10,
        remaining_percentage: 90,
        current_usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 1000, cache_read_input_tokens: 8000 },
      },
      exceeds_200k_tokens: false,
      effort: { level: 'high' },
    })
  })

  it('leaves out what DSH does not know, never inventing it', () => {
    const payload = statusPayload({ sessionId: 's2', cwd: '/a', projectDir: '/a', effort: 'turbo' })
    expect(payload).not.toHaveProperty('model')
    expect(payload).not.toHaveProperty('cost')
    expect(payload).not.toHaveProperty('rate_limits')
    expect(payload).not.toHaveProperty('effort')
    expect(payload).not.toHaveProperty('session_name')
    // Before the first response: `current_usage` null, totals 0, percentages null.
    expect(payload['context_window']).toEqual({ total_input_tokens: 0, total_output_tokens: 0, used_percentage: null, remaining_percentage: null, current_usage: null })
    expect(statusPayload({ ...facts, usage: { inputTokens: 150_000, outputTokens: 60_000 } })['exceeds_200k_tokens']).toBe(true)
  })

  it('parses the origin remote as Claude Code reports it', () => {
    expect(parseRemote('git@github.com:anthropics/claude-code.git')).toEqual({ host: 'github.com', owner: 'anthropics', name: 'claude-code' })
    expect(parseRemote('https://gitlab.com/group/subgroup/project.git')).toEqual({ host: 'gitlab.com', owner: 'group/subgroup', name: 'project' })
    expect(parseRemote('ssh://git@example.org:22/team/repo')).toEqual({ host: 'example.org', owner: 'team', name: 'repo' })
    expect(parseRemote('/local/path')).toBeUndefined()
  })

  it('reads a linked worktree and its origin from the repository files', () => {
    const root = tempDir()
    const main = join(root, 'main')
    mkdirSync(join(main, '.git', 'worktrees', 'feature-x'), { recursive: true })
    writeFileSync(join(main, '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:acme/app.git\n')
    writeFileSync(join(main, '.git', 'worktrees', 'feature-x', 'commondir'), '../..\n')
    const linked = join(root, 'linked')
    mkdirSync(join(linked, 'src'), { recursive: true })
    writeFileSync(join(linked, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'feature-x')}\n`)
    expect(gitFacts(join(linked, 'src'))).toEqual({ worktree: 'feature-x', repo: { host: 'github.com', owner: 'acme', name: 'app' } })
    expect(gitFacts(main)).toEqual({ repo: { host: 'github.com', owner: 'acme', name: 'app' } })
  })
})

/** A scripted shell: each run waits for the test to finish it. */
function scriptedHost() {
  const runs: Array<{ command: string; env: Readonly<Record<string, string>>; stdin: string; signal: AbortSignal; finish(outcome: Partial<ProcessOutcome>): void }> = []
  const changed: string[] = []
  const evidence: Array<[boolean, string]> = []
  const host: LineHost = {
    facts: async sessionId => ({ sessionId, cwd: '/w', projectDir: '/w' }),
    run: (command, options) => new Promise<ProcessOutcome>((resolve) => {
      runs.push({ command, env: options.env, stdin: options.stdin, signal: options.signal, finish: outcome => { resolve({ timedOut: false, cancelled: options.signal.aborted, stdout: '', stderr: '', suspectCapture: false, durationMs: 1, exitCode: 0, ...outcome }) } })
    }),
    changed: (sessionId) => { changed.push(sessionId) },
    observe: (ok, detail) => { evidence.push([ok, detail]) },
  }
  return { host, runs, changed, evidence }
}

describe('a session\'s status line runs', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('runs at once when shown, then debounced at 300 ms, cancelling a run under way', async () => {
    const { host, runs } = scriptedHost()
    const line = new SessionLine('s1', host)
    line.resize({ columns: 84, rows: 40 })
    line.configure({ command: 'status', padding: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.env).toEqual({ COLUMNS: '84', LINES: '40' })
    expect(JSON.parse(runs[0]!.stdin)).toMatchObject({ session_id: 's1', cwd: '/w' })
    line.request()
    line.request()
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1)
    expect(runs).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(runs).toHaveLength(2)
    // A new trigger while the script runs cancels it.
    expect(runs[0]!.signal.aborted).toBe(true)
    line.dispose()
  })

  it('runs a changed command right away, skipping the debounce, and again on its refreshInterval', async () => {
    const { host, runs } = scriptedHost()
    const line = new SessionLine('s1', host)
    line.configure({ command: 'one', padding: 0 })
    await vi.advanceTimersByTimeAsync(0)
    line.configure({ command: 'two', padding: 0, refreshInterval: 2 })
    await vi.advanceTimersByTimeAsync(0)
    expect(runs.map(run => run.command)).toEqual(['one', 'two'])
    await vi.advanceTimersByTimeAsync(2000 + DEBOUNCE_MS)
    expect(runs.map(run => run.command)).toEqual(['one', 'two', 'two'])
    line.dispose()
  })

  it('runs nothing for a session DSH has not loaded, and counts that as no failure', async () => {
    const { host, runs, changed, evidence } = scriptedHost()
    const line = new SessionLine('s1', { ...host, facts: async () => undefined })
    line.configure({ command: 'status', padding: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(runs).toEqual([])
    expect(evidence).toEqual([])
    expect(changed).toEqual([])
    expect(line.current().note).toBeUndefined()
    line.dispose()
  })

  it('shows output only after exit 0, blanks on a failure, and tells a failure once', async () => {
    const { host, runs, changed, evidence } = scriptedHost()
    const line = new SessionLine('s1', host)
    line.configure({ command: 'status', padding: 0 })
    await vi.advanceTimersByTimeAsync(0)
    runs[0]!.finish({ stdout: 'hello\n' })
    await vi.advanceTimersByTimeAsync(0)
    expect(line.current().lines.map(lineText)).toEqual(['hello'])
    line.now()
    await vi.advanceTimersByTimeAsync(0)
    runs[1]!.finish({ exitCode: 2, stderr: 'jq: not found\nmore' })
    await vi.advanceTimersByTimeAsync(0)
    expect(line.current()).toMatchObject({ lines: [], note: { code: 'failed', detail: '2: jq: not found' } })
    const published = changed.length
    line.now()
    await vi.advanceTimersByTimeAsync(0)
    runs[2]!.finish({ exitCode: 2, stderr: 'jq: not found' })
    await vi.advanceTimersByTimeAsync(0)
    // The same failure again: nothing new to show or tell.
    expect(changed.length).toBe(published)
    line.now()
    await vi.advanceTimersByTimeAsync(0)
    runs[3]!.finish({ stdout: 'back' })
    await vi.advanceTimersByTimeAsync(0)
    expect(line.current()).toEqual({ lines: [[{ text: 'back' }]], at: expect.any(Number) as number })
    // Evidence only when it changes.
    expect(evidence).toEqual([[true, 'drew 1 line(s)'], [false, 'failed: 2: jq: not found'], [true, 'drew 1 line(s)']])
    line.dispose()
  })

  it('keeps the last output when a run times out, with a note', async () => {
    const { host, runs } = scriptedHost()
    const line = new SessionLine('s1', host)
    line.configure({ command: 'status', padding: 0 })
    await vi.advanceTimersByTimeAsync(0)
    runs[0]!.finish({ stdout: 'old' })
    await vi.advanceTimersByTimeAsync(0)
    line.now()
    await vi.advanceTimersByTimeAsync(0)
    runs[1]!.finish({ timedOut: true, exitCode: undefined })
    await vi.advanceTimersByTimeAsync(0)
    expect(line.current()).toMatchObject({ lines: [[{ text: 'old' }]], note: { code: 'timeout', detail: '15' } })
    line.dispose()
  })
})

describe('the active status line', () => {
  function serviceHost(overrides: Partial<StatusHost> = {}): StatusHost & { commands: string[]; observed: Array<[string, boolean]> } {
    const commands: string[] = []
    const observed: Array<[string, boolean]> = []
    return {
      commands,
      observed,
      facts: async sessionId => ({ sessionId, cwd: '/w', projectDir: '/w' }),
      run: async (command) => {
        commands.push(command)
        return { exitCode: 0, timedOut: false, cancelled: false, stdout: `ran ${command}`, stderr: '', suspectCapture: false, durationMs: 1 }
      },
      observe: (componentId, ok) => { observed.push([componentId, ok]) },
      enabled: () => true,
      hooksDisabled: () => false,
      ...overrides,
    }
  }
  const source = (componentId: string, origin: 'settings' | 'plugin', command: string | undefined): StatusSource => ({ componentId, name: componentId, origin, spec: () => command === undefined ? undefined : { command, padding: 1 } })

  it('prefers the person\'s own setting to a plugin, and draws nothing while none is configured', async () => {
    const host = serviceHost()
    const service = new StatusLineService(host)
    expect(await service.read('s1')).toMatchObject({ state: 'none', lines: [] })
    const plugin = service.addSource(source('hud', 'plugin', 'hud-line'))
    service.addSource(source('user', 'settings', 'my-line'))
    expect((await service.read('s1', { wait: true }))).toMatchObject({ state: 'shown', padding: 1, source: { name: 'user', origin: 'settings', command: 'my-line' } })
    expect((await service.read('s1', { wait: true })).lines.map(lineText)).toEqual(['ran my-line'])
    expect(host.commands).toEqual(['my-line'])
    plugin()
    service.dispose()
  })

  it('counts a run for a plugin whose file the setting runs', async () => {
    const host = serviceHost()
    const service = new StatusLineService(host)
    service.addSource(source('user', 'settings', 'node hud.mjs'))
    service.addSource(source('hud', 'plugin', 'node hud.mjs'))
    await service.read('s1', { wait: true })
    expect(host.observed).toEqual([['user', true], ['hud', true]])
    service.dispose()
  })

  it('stays off while switched off or while the settings disable all hooks', async () => {
    let enabled = false
    const host = serviceHost({ enabled: () => enabled, hooksDisabled: sessionId => sessionId === 'quiet' })
    const service = new StatusLineService(host)
    service.addSource(source('user', 'settings', 'line'))
    expect(await service.read('s1', { wait: true })).toMatchObject({ state: 'off', lines: [] })
    expect(host.commands).toEqual([])
    enabled = true
    service.refresh()
    expect((await service.read('s1', { wait: true })).lines.map(lineText)).toEqual(['ran line'])
    expect((await service.read('quiet', { wait: true })).lines).toEqual([])
    expect(host.commands).toEqual(['line'])
    service.dispose()
  })

  it('runs again on a new response only while a browser reads the line', async () => {
    vi.useFakeTimers()
    try {
      const host = serviceHost()
      const service = new StatusLineService(host)
      const publisher = { changed: vi.fn() }
      service.setPublisher(publisher)
      service.addSource(source('user', 'settings', 'line'))
      await service.read('s1')
      await vi.advanceTimersByTimeAsync(0)
      expect(host.commands).toHaveLength(1)
      service.event('s1', 'assistant/message')
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
      expect(host.commands).toHaveLength(2)
      // Nobody read the change: the session is not shown any more, and its triggers are let go.
      await vi.advanceTimersByTimeAsync(6000)
      service.event('s1', 'assistant/message')
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
      expect(host.commands).toHaveLength(2)
      // Shown again: it runs at once.
      await service.read('s1')
      await vi.advanceTimersByTimeAsync(0)
      expect(host.commands).toHaveLength(3)
      service.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the sessions nobody watches paused when the settings change, refreshInterval and command included', async () => {
    vi.useFakeTimers()
    try {
      let refreshInterval = 5
      let command = 'line'
      const host = serviceHost()
      const service = new StatusLineService(host)
      service.setPublisher({ changed: vi.fn() })
      service.addSource({ componentId: 'user', name: 'user', origin: 'settings', spec: () => ({ command, padding: 0, refreshInterval }) })
      await service.read('a')
      await service.read('b')
      await vi.advanceTimersByTimeAsync(30_000)
      // Left: nobody read them since, so both are paused.
      const paused = host.commands.length
      await vi.advanceTimersByTimeAsync(30_000)
      expect(host.commands).toHaveLength(paused)
      // claude-hud's setup changes refreshInterval; the settings watcher refreshes every session ever shown. A new
      // command waits for its session to be shown too.
      refreshInterval = 2
      command = 'hud'
      service.refresh()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(host.commands).toHaveLength(paused)
      // Shown again: it runs at once, then on its new interval.
      await service.read('a')
      await vi.advanceTimersByTimeAsync(0)
      expect(host.commands).toHaveLength(paused + 1)
      await vi.advanceTimersByTimeAsync(2000 + DEBOUNCE_MS)
      expect(host.commands).toHaveLength(paused + 2)
      expect(host.commands.slice(paused)).toEqual(['hud', 'hud'])
      service.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('what the other rows give the line', () => {
  it('the hooks row\'s transcript of a live root session, and the commands row\'s output style', async () => {
    const root = tempDir()
    const session = { header: { id: 'S1', cwd: root }, seq: 1, snapshotEvents: () => [{ type: 'user/message', time: 0, data: { content: [{ type: 'text', text: 'hi' }] } }] }
    const harness = new TestHarness({ get: (name: string) => (name === 'agents' ? { get: (id: string) => (id === 'S1' ? { session } : undefined) } : undefined) }, join(root, 'state.json'), join(root, 'data'))
    try {
      const path = harness.forge.lookup('hooks')?.transcriptPath?.('S1')
      expect(path).toBe(join(root, 'data', 'transcripts', 'S1.jsonl'))
      expect(existsSync(path!)).toBe(true)
      expect(harness.forge.lookup('hooks')?.transcriptPath?.('S2')).toBeUndefined()
      expect(harness.forge.lookup('commands')?.outputStyle?.()).toBe('default')
    } finally {
      await harness.dispose()
    }
  })
})

describe('the Settings switch', () => {
  it('saves the status line off and on, and keeps it when other settings are saved', () => {
    const statePath = join(tempDir(), 'state.json')
    const workbench = new Workbench({ ledger: { statePath, live: new Map(), list: () => [] } } as never)
    expect(statusLineEnabled(readSettings(statePath))).toBe(true)
    workbench.saveSettings({ statusLine: false })
    expect(readSettings(statePath).statusLine).toBe(false)
    workbench.saveSettings({ autoDiscover: false })
    expect(statusLineEnabled(readSettings(statePath))).toBe(false)
    workbench.saveSettings({ statusLine: true })
    expect(statusLineEnabled(readSettings(statePath))).toBe(true)
  })
})

describe('the status line row', () => {
  let home: string
  beforeEach(() => {
    home = tempDir('hf-statusline-row-')
    vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home)
  })
  afterEach(() => { vi.unstubAllEnvs() })

  it('mounts the person\'s statusLine, runs it with the session\'s JSON and publishes what it printed', async () => {
    const work = join(home, 'project')
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(work, { recursive: true })
    const script = join(home, 'line.mjs')
    writeFileSync(script, [
      "let input = ''",
      "process.stdin.on('data', chunk => { input += chunk })",
      "process.stdin.on('end', () => {",
      '  const data = JSON.parse(input)',
      "  console.log(`\\x1b[36m[${data.model.display_name}]\\x1b[0m ${data.workspace.current_dir.split(/[\\\\/]/).pop()} ${data.context_window.used_percentage}% ${process.env.COLUMNS} ${data.effort?.level}`)",
      "  console.log('second')",
      '})',
    ].join('\n'))
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `node "${script}"`, padding: 1 } }))
    const agent = {
      session: { header: { id: 'S1', cwd: work }, snapshotEvents: () => [{ type: 'assistant/message', data: { usage: { inputTokens: 500, outputTokens: 10, cacheReadTokens: 4500 } } }] },
      options: { provider: 'deepseek', model: 'deepseek-v4' },
    }
    const services: Record<string, unknown> = {
      agents: { get: (id: string) => (id === 'S1' ? agent : undefined) },
      llm: { resolveModelInfo: async () => ({ id: 'deepseek-v4', name: 'DeepSeek V4', context: { contextWindow: 50_000 }, reasoning: { efforts: [], defaultEffort: 'high' } }) },
      workingDirectory: { ensure: async () => work, get: () => work },
    }
    let surface: { read(sessionId: string, request: Record<string, unknown>): Promise<unknown> } | undefined
    services['harnessCompat'] = { registerAdapterSurface: (_id: string, source: typeof surface) => { surface = source; return { changed: () => undefined, dispose: () => undefined } } }
    const ctx = {
      get: (name: string) => services[name],
      on: () => () => {},
      effect: <T>(run: () => T): T => run(),
      inject: (_deps: string[], run: (inner: unknown) => void) => { run(ctx); return { dispose() {} } },
    } as unknown as Context
    const forge = new HarnessForge(ctx, join(home, 'state', 'state.json'), join(home, 'data'))
    const stop = startStatusLine(ctx, forge)
    try {
      await forge.start()
      await forge.install(join(home, '.claude'), 'claude-code')
      const snapshot = await surface!.read('S1', { wait: true, columns: 90 }) as { state: string; lines: Array<Array<{ text: string }>>; padding: number; source: { origin: string } }
      expect(snapshot).toMatchObject({ state: 'shown', padding: 1, source: { origin: 'settings' } })
      expect(snapshot.lines.map(line => line.map(segment => segment.text).join(''))).toEqual(['[DeepSeek V4] project 10% 90 high', 'second'])
      expect(snapshot.lines[0]![0]).toEqual({ text: '[DeepSeek V4]', style: { fg: { ansi: 6 } } })
      // A run that drew is the part's evidence.
      const outcome = forge.list()[0]!.outcomes.find(item => item.componentId.endsWith('statusline-settings'))
      expect(outcome).toMatchObject({ status: 'verified' })
      expect(registryOf(forge).of('status-line')).toMatchObject([{ by: 'forge', status: 'active', detail: `node "${script}"` }])
    } finally {
      await stop()
      await forge.dispose()
    }
    expect(registryOf(forge).of('status-line')).toEqual([])
  })

  it('draws no line while an enabled adapter brings the part or provides the capability, and draws it once the adapter is gone', async () => {
    const work = join(home, 'project')
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(work, { recursive: true })
    const script = join(home, 'line.cjs')
    const ran = join(home, 'ran')
    writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(ran)}, 'x'); console.log('forge line')`)
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `node "${script}"` } }))
    const profile = join(home, 'profile')
    let enabled = true
    const agent = { session: { header: { id: 'S1', cwd: work }, snapshotEvents: () => [] }, options: { provider: 'deepseek', model: 'deepseek-v4' } }
    const services: Record<string, unknown> = {
      agents: { get: (id: string) => (id === 'S1' ? agent : undefined) },
      workingDirectory: { ensure: async () => work, get: () => work },
      profileContext: { dir: profile },
      pluginManager: { listBundles: async () => [{ name: 'dsh-adapter-old-line', enabled, rows: [] }], listPlugins: async () => [] },
    }
    let surface: { read(sessionId: string, request: Record<string, unknown>): Promise<unknown> } | undefined
    services['harnessCompat'] = { registerAdapterSurface: (_id: string, source: typeof surface) => { surface = source; return { changed: () => undefined, dispose: () => undefined } } }
    const ctx = {
      get: (name: string) => services[name],
      on: () => () => {},
      effect: <T>(run: () => T): T => run(),
      inject: (_deps: string[], run: (inner: unknown) => void) => { run(ctx); return { dispose() {} } },
    } as unknown as Context
    const forge = new HarnessForge(ctx, join(home, 'state', 'state.json'), join(home, 'data'))
    const stop = startStatusLine(ctx, forge, { adaptersPollMs: 50 })
    try {
      await forge.start()
      const settings = forge.ledger.scan(join(home, '.claude'), 'claude-code')
      const part = settings.components.find(item => item.id.endsWith('statusline-settings'))!
      // An adapter written before Harness Forge drew status lines, for this very part.
      mkdirSync(join(profile, 'node_modules', 'dsh-adapter-old-line'), { recursive: true })
      writeFileSync(join(profile, 'node_modules', 'dsh-adapter-old-line', 'package.json'), JSON.stringify({ name: 'dsh-adapter-old-line', harnessForge: { ports: [{ plugin: settings.name, component: part.name }] } }))
      await forge.install(join(home, '.claude'), 'claude-code')
      expect(await surface!.read('S1', { wait: true })).toMatchObject({ state: 'adapter', adapter: 'dsh-adapter-old-line', lines: [] })
      expect(existsSync(ran)).toBe(false)
      expect(forge.list()[0]!.outcomes.find(item => item.componentId === part.id)).toMatchObject({ message: 'drawn by the adapter dsh-adapter-old-line, not by Harness Forge' })
      // The adapter is the provider, once.
      const workbench = new Workbench(forge)
      expect(await workbench.providers('status-line')).toEqual([{ capability: 'status-line', by: 'adapter', name: 'dsh-adapter-old-line', status: 'active', detail: YIELDED_DETAIL, yields: true }])
      const shown = (await workbench.overview()).harnesses.flatMap(harness => harness.items).flatMap(item => item.parts).find(item => item.id === part.id)
      expect(shown).toMatchObject({ state: 'works', adapter: 'dsh-adapter-old-line' })

      // Switched off in DSH: Harness Forge draws the line itself.
      enabled = false
      await vi.waitFor(async () => { expect(await surface!.read('S1', { wait: true })).toMatchObject({ state: 'shown' }) }, { timeout: 5000, interval: 50 })
      expect(existsSync(ran)).toBe(true)
      expect(registryOf(forge).of('status-line')).toMatchObject([{ by: 'forge', name: 'Harness Forge', status: 'active' }])
    } finally {
      await stop()
      await forge.dispose()
    }
  })
})

describe('an adapter that draws the status line', () => {
  const source = (plugin: string, component: string): StatusSource => ({ componentId: `${plugin}:${component}`, name: plugin, origin: 'plugin', part: { plugin, component }, spec: () => undefined })
  it('is one providing the capability, else one bringing a mounted part', () => {
    expect(adapterDrawing([source('claude-hud', 'statusline')], [{ name: 'other', ports: [{ plugin: 'claude-hud', component: 'hooks' }] }])).toBeUndefined()
    expect(adapterDrawing([source('claude-hud', 'statusline')], [{ name: 'ported', ports: [{ plugin: 'claude-hud', component: 'statusline' }] }])).toBe('ported')
    expect(adapterDrawing([source('claude-hud', 'statusline')], [{ name: 'ported', ports: [{ plugin: 'claude-hud', component: 'statusline' }] }, { name: 'every', ports: [], provides: ['status-line'] }])).toBe('every')
    expect(adapterDrawing([], [{ name: 'every', ports: [], provides: ['status-line'] }])).toBe('every')
  })

  it('stops the service drawing, which says who draws instead', async () => {
    let adapter: string | undefined = 'dsh-adapter-x'
    const host: StatusHost = { facts: async () => undefined, run: async () => ({ kind: 'exit', code: 0, stdout: 'x', stderr: '' }) as unknown as ProcessOutcome, observe: () => undefined, enabled: () => true, hooksDisabled: () => false, yieldsTo: () => adapter }
    const service = new StatusLineService(host)
    const changes: string[] = []
    service.onChange(() => { changes.push(service.yieldedTo() ?? 'forge') })
    service.addSource({ componentId: 'c', name: 'me', origin: 'settings', spec: () => statusLineSpec({ type: 'command', command: 'echo hi' }) })
    expect(service.current()).toBeUndefined()
    expect(service.yieldedTo()).toBe('dsh-adapter-x')
    expect(await service.read('')).toMatchObject({ state: 'adapter', adapter: 'dsh-adapter-x' })
    adapter = undefined
    service.refresh()
    expect(service.current()?.spec.command).toBe('echo hi')
    expect(changes).toEqual(['dsh-adapter-x', 'forge'])
    service.dispose()
  })
})
