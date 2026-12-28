import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ForeignComponent } from '@kirkchinese/harness-forge-core'
import { HarnessRemoteService } from '../src/workbench/remote.js'
import { partOf } from '../src/workbench/overview.js'
import { HomeContext } from '../src/client/paths.js'
import { categoriesOf, ConfirmInstall, matchingEntries, migratedEntry, sourceFacts, type SourceView } from '../src/client/market.js'
import { AdapterParts, gapNeed, gapsByNeed, gapsByPlugin, TaskPanel } from '../src/client/gaps.js'
import { HarnessPage } from '../src/client/page.js'
import { HomeView } from '../src/client/home.js'
import { PluginView } from '../src/client/plugin.js'
import { diagnosticsReport, issueUrl, publicText, type Diagnostics } from '../src/client/diagnostics.js'
import { folderFindings, InstructionRows, isInside, StatusLineRow, type ContextStatus, type StatusLineState } from '../src/client/settings.js'
import { SessionRow, sessionGroups, sessionRowState, searchSessions, type SessionView } from '../src/client/sessions.js'
import { relativeTime } from '../src/client/time.js'
import type { Store } from '../src/client/store.js'
import { harnessName, newlyMigrated, Reasons, sessionStartNote, type Item, type Key, type Part, type TFn } from '../src/client/shared.js'
import english from '../src/client/locale/en.json' with { type: 'json' }
import chinese from '../src/client/locale/zh.json' with { type: 'json' }

const HOME = '/home/user'
/** What DSH's own chrome calls its buttons, which a Harness Forge button must not be named the same as. */
const DSH_CHROME_NAMES = ['More', '更多', 'Back', '返回', 'Close', '关闭', 'Open sidebar', '打开侧边栏']
const ROW_NOTE = "superpowers' SessionStart hook runs only when a new session starts; its other parts already work."
const ROW_NOTE_ZH = 'superpowers 的 SessionStart 钩子只在新会话开始时运行；其余部分已经生效。'

const tIn = (strings: Record<string, string>): TFn => (key: Key) => strings[key] ?? key
const t = tIn(english)

function part(overrides: Partial<Part> & Pick<Part, 'kind' | 'name'>): Part {
  return { id: `demo:${overrides.kind}:${overrides.name}`, state: 'works', checked: false, reasons: [], ...overrides }
}

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'claude-code:demo', name: 'demo', source: 'claude-code', root: `${HOME}/.claude/plugins/demo`, own: false, installed: false, parts: [part({ kind: 'skill', name: 'review' })], ...overrides }
}

/** A store holding `items`, whose actions do nothing. */
function storeOf(items: Item[], extra: Partial<Store> = {}): Store {
  const none = async (): Promise<void> => undefined
  return {
    harnesses: [{ source: 'claude-code', label: 'Claude Code', items, toMigrate: 0 }], items, workspaces: [], signIns: [], home: HOME, applying: undefined, error: undefined, loading: false, off: false, migrating: undefined, busy: undefined, updates: new Map(), checking: false,
    capabilities: [], merges: [], dataLeft: [], closeDataLeft: () => undefined,
    reload: none, checkUpdates: none, updated: () => undefined, migrate: none, stopMigrating: () => undefined, toggle: none, retry: none, remove: async () => true, keep: none, decideTrust: none, signIn: none, configured: none,
    chooseOrigin: async () => undefined, merge: async () => true, postponeMerge: () => undefined,
    ...extra,
  }
}

/** `home` null: the Host told no home folder. */
function render(node: ReactNode, home: string | null = HOME): string {
  return renderToStaticMarkup(createElement(HomeContext.Provider, { value: home ?? undefined }, node))
}

/** A plugin's page, its apostrophes as the text has them. */
function pluginPage(value: Item, strings: Record<string, string> = english, home: string | null = HOME): string {
  return render(createElement(PluginView, { t: tIn(strings), store: storeOf([value]), item: value, go: () => undefined }), home).replaceAll('&#x27;', "'")
}

/** Every accessible name the markup gives a control. */
function labels(markup: string): string[] {
  return [...markup.matchAll(/aria-label="([^"]*)"/gu)].map(match => match[1]!)
}

describe('Gemini CLI extension gaps', () => {
  it('names the harness and explains why Gemini components need a port in both languages', () => {
    expect(harnessName('gemini-cli')).toBe('Gemini CLI')
    const remote = part({ kind: 'other', name: 'demo', state: 'needs-port', reasons: [{ code: 'not-mapped', detail: 'gemini-remote-agent' }] })
    expect(render(createElement(Reasons, { part: remote, t }))).toContain('speaks the Agent2Agent protocol')
    expect(render(createElement(Reasons, { part: remote, t: tIn(chinese) }))).toContain('Agent2Agent 协议')
  })
})

describe('paths on the page', () => {
  it('shows a plugin\'s folder as ~/…, and the full path where there is no home to fold', () => {
    const markup = pluginPage(item())
    expect(markup).toContain('~/.claude/plugins/demo')
    expect(markup).not.toContain(HOME)
    expect(pluginPage(item(), english, null)).toContain(`${HOME}/.claude/plugins/demo`)
  })

  it('shows a path inside a part\'s reason as ~/…', () => {
    const failed = part({ kind: 'mcp', name: 'db', state: 'failed', reasons: [{ code: 'setup-failed', detail: `spawn ENOENT: ${HOME}/bin/db` }] })
    const markup = pluginPage(item({ installed: true, parts: [failed] }))
    expect(markup).toContain('~/bin/db')
    expect(markup).not.toContain(HOME)
  })

  it('shows a folder waiting for trust as ~/…', () => {
    const workspace = { workspace: `${HOME}/work/app`, trusted: false, sources: [], dismissed: false, waiting: [{ componentId: 'x', kind: 'hooks', name: 'h', does: '', message: '' }] }
    const markup = render(createElement(HomeView, { t, store: storeOf([item()], { workspaces: [workspace] }), go: () => undefined }))
    expect(markup).toContain('~/work/app')
    expect(markup).not.toContain(HOME)
  })

  it('shows a Windows folder as ~\\…', () => {
    const markup = pluginPage(item({ root: 'C:\\Users\\Me\\.claude\\plugins\\demo' }), english, 'C:\\Users\\Me')
    expect(markup).toContain('~\\.claude\\plugins\\demo')
    expect(markup).not.toContain('Users')
  })
})

describe('button names that are DSH\'s own', () => {
  it('names no control of the page as DSH\'s chrome names its own, in either language', () => {
    for (const strings of [english, chinese]) {
      const page = render(createElement(HarnessPage, { t: tIn(strings), openSession: () => undefined, language: undefined }))
      const plugin = pluginPage(item({ installed: true }), strings)
      const task = render(createElement(TaskPanel, { gap: { item: item(), part: part({ kind: 'ui', name: 'statusline' }) }, t: tIn(strings), language: undefined, onClose: () => undefined }))
      for (const label of [...labels(page), ...labels(plugin), ...labels(task)]) expect(DSH_CHROME_NAMES).not.toContain(label)
      expect(labels(page)).toContain(strings.backToList)
      expect(labels(plugin)).toContain(strings.itemMore.replace('{name}', 'demo'))
      expect(labels(task)).toContain(strings.closeTaskLabel)
    }
  })

  it('opens the task as a dialog that names itself', () => {
    const task = render(createElement(TaskPanel, { gap: { item: item(), part: part({ kind: 'ui', name: 'statusline' }) }, t, language: undefined, onClose: () => undefined }))
    expect(task).toContain('role="dialog"')
    expect(task).toContain('aria-modal="true"')
    expect(task).toContain('The task the AI is given for statusline')
  })
})

describe('what acts at the start of a session', () => {
  const startHook = part({ kind: 'hooks', name: 'hooks', atStart: true })
  const skill = part({ kind: 'skill', name: 'brainstorming' })
  const superpowers = item({ id: 'claude-code:superpowers', name: 'superpowers', installed: true, parts: [startHook, skill] })

  it('says it on the page of the plugin whose SessionStart hook is active, naming the plugin', () => {
    expect(pluginPage(superpowers)).toContain(ROW_NOTE)
    expect(pluginPage(superpowers, chinese)).toContain(ROW_NOTE_ZH)
    expect(pluginPage(item({ id: 'claude-code:other', name: 'other', installed: true, parts: [startHook, skill] }))).toContain("other's SessionStart hook runs only when a new session starts")
  })

  it('has no line at the top of the page any more', () => {
    expect(english).not.toHaveProperty('startsInNewSessions')
    expect(chinese).not.toHaveProperty('startsInNewSessions')
    expect(pluginPage(superpowers)).not.toContain('Takes effect in new sessions')
  })

  it('stays silent when the hook part, or its row, is off, or it cannot run', () => {
    for (const state of ['off', 'inactive', 'unsupported', 'failed'] as const) {
      const hook = part({ kind: 'hooks', name: 'hooks', atStart: true, state, ...(state === 'inactive' ? { reasons: [{ code: 'row-off' as const, detail: 'hooks' }] } : {}) })
      expect(pluginPage(item({ name: 'superpowers', installed: true, parts: [hook, skill] })), state).not.toContain('SessionStart hook')
    }
  })

  it('stays silent for parts that take effect at once', () => {
    const live = [part({ kind: 'skill', name: 's' }), part({ kind: 'command', name: 'c' }), part({ kind: 'mcp', name: 'm' }), part({ kind: 'agent', name: 'a' }), part({ kind: 'hooks', name: 'h' })]
    expect(pluginPage(item({ installed: true, parts: live }))).not.toContain('SessionStart hook')
  })

  it('does not say the other parts work when the hook is all there is that works', () => {
    const alone = item({ name: 'starter', installed: true, parts: [startHook, part({ kind: 'ui', name: 'statusline', state: 'needs-port' })] })
    expect(sessionStartNote([alone], t)).toBe("starter's SessionStart hook runs only when a new session starts.")
    expect(sessionStartNote([alone], tIn(chinese))).toBe('starter 的 SessionStart 钩子只在新会话开始时运行。')
  })

  it('names the plugins a migration added: the row sentence for one, one line listing several', () => {
    expect(sessionStartNote([superpowers], t)).toBe(ROW_NOTE)
    const other = item({ id: 'claude-code:other', name: 'other', installed: true, parts: [startHook, skill] })
    const plain = item({ id: 'claude-code:plain', name: 'plain', installed: true })
    expect(sessionStartNote([superpowers, plain, other], t)).toBe('The SessionStart hooks of superpowers, other run only when a new session starts; their other parts already work.')
    expect(sessionStartNote([superpowers, other], tIn(chinese))).toBe('superpowers、other 的 SessionStart 钩子只在新会话开始时运行；其余部分已经生效。')
    expect(sessionStartNote([plain], t)).toBeUndefined()
    expect(sessionStartNote([item({ name: 'x', installed: true, parts: [part({ kind: 'hooks', name: 'hooks', atStart: true, state: 'off' })] })], t)).toBeUndefined()
  })

  it('finds the plugins a migration added, by what was migrated before', () => {
    const before = new Set(['claude-code:old'])
    const old = item({ id: 'claude-code:old', installed: true, parts: [startHook] })
    const added = item({ id: 'claude-code:new', installed: true, parts: [startHook] })
    const plain = item({ id: 'claude-code:plain', installed: true })
    const notYet = item({ id: 'claude-code:later', installed: false, parts: [startHook] })
    expect(newlyMigrated(before, [old, added, plain, notYet]).map(value => value.id)).toEqual(['claude-code:new', 'claude-code:plain'])
  })

  it('does not show the note on Capabilities', () => {
    expect(render(createElement(AdapterParts, { t, items: [superpowers], openSession: () => undefined, porting: 'unknown', ports: new Map(), onStarted: () => undefined }))).not.toContain('SessionStart hook')
  })
})

describe('a plugin\'s page keeps what the old lists said', () => {
  it('says why Migrate all leaves out a plugin whose harness may not run it', () => {
    expect(pluginPage(item({ enabledUnknown: 'dynamic' }))).toContain('is computed, not a plain string')
  })

  it('offers to migrate the person\'s own settings when the plugin\'s hooks need them', () => {
    const plugin = item({ installed: true, parts: [part({ kind: 'hooks', name: 'hooks', state: 'needs-settings' })] })
    const own = item({ id: 'claude-code:own', name: 'own', own: true, installed: false })
    const markup = render(createElement(PluginView, { t, store: storeOf([plugin, own]), item: plugin, go: () => undefined }))
    expect(markup).toContain('Migrate your Claude Code settings')
    expect(render(createElement(PluginView, { t, store: storeOf([plugin, { ...own, installed: true }]), item: plugin, go: () => undefined }))).not.toContain('Migrate your Claude Code settings')
  })

  it('shows the update a check found on the page of a plugin from the internet', () => {
    const fetched = item({ installed: true, fetched: true })
    const store = storeOf([fetched], { updates: new Map([[fetched.id, { pluginId: fetched.id, update: true, latest: 'v2.0.0', token: 'x' }]]) })
    expect(render(createElement(PluginView, { t, store, item: fetched, go: () => undefined }))).toContain('Version v2.0.0 is available')
    expect(render(createElement(PluginView, { t, store: storeOf([fetched]), item: fetched, go: () => undefined }))).not.toContain('is available')
  })
})

describe('the install confirmation', () => {
  const plan = {
    token: 'x',
    name: 'claude-hud',
    harness: 'claude-code',
    source: `${HOME}/.claude/plugins/marketplaces/local/plugins/claude-hud`,
    revision: 'local',
    parts: [
      { kind: 'skill', name: 'hud' },
      { kind: 'ui', name: 'statusline', gap: `status line at ${HOME}/hud/install.mjs`, reasons: [{ code: 'no-equivalent-ui' as const, detail: '' }] },
    ],
    codeParts: [
      { kind: 'skill', name: 'hud', what: 'shell' as const, detail: `node ${HOME}/hud/bin.js`, runs: true },
      { kind: 'ui', name: 'statusline', what: 'script' as const, detail: 'install.mjs', runs: false, reasons: [{ code: 'no-equivalent-ui' as const, detail: '' }] },
    ],
    adaptable: true,
    works: 1,
    total: 2,
    pluginId: 'claude-code:claude-hud',
    alreadyInstalled: false,
  }
  const confirm = (value: typeof plan = plan): string => render(createElement(ConfirmInstall, { t, plan: value, busy: false, onConfirm: () => undefined, onCancel: () => undefined }))

  it('is a dialog, so it shows wherever the person clicked Install', () => {
    expect(confirm()).toContain('role="dialog"')
    expect(confirm()).toContain('Install claude-hud?')
  })

  it('shows a source on this computer, and any path in the warning, as ~/…', () => {
    const markup = confirm()
    expect(markup).toContain('~/.claude/plugins/marketplaces/local/plugins/claude-hud')
    expect(markup).toContain('node ~/hud/bin.js')
    expect(markup).not.toContain(HOME)
  })

  it('marks only what runs code', () => {
    const markup = confirm()
    const warned = [...markup.matchAll(/<div class="[^"]*hf-runs[^"]*">([^<]*)<\/div>/gu)].map(match => match[1])
    expect(warned).toEqual(['These parts run code with your permissions once installed: hud.', 'hud (Skill) — shell lines node ~/hud/bin.js: runs in DSH once installed.'])
    expect(markup).toContain('data-tone="warn"')
    expect(markup).toContain(`<div>${english.confirmTrust}</div>`)
    expect(markup).toContain('<div>statusline (Interface) — script install.mjs: runs nothing in DSH yet.</div>')
  })

  it('is not a warning when nothing runs code', () => {
    expect(confirm({ ...plan, codeParts: [] })).not.toContain('data-tone="warn"')
  })
})

describe('an opened marketplace', () => {
  const entries = [
    { name: 'commit-commands', description: 'Commit faster', category: 'productivity', from: 'plugins/commit-commands' },
    { name: 'db-tools', description: 'Query a database', category: 'database', from: 'plugins/db-tools' },
    { name: 'notes', description: 'Take notes in the commit log', category: 'productivity', from: 'plugins/notes' },
    { name: 'plain', from: 'plugins/plain' },
  ]

  it('finds entries by name, description or category, within the chosen category', () => {
    expect(matchingEntries(entries, 'commit', undefined).map(entry => entry.name)).toEqual(['commit-commands', 'notes'])
    expect(matchingEntries(entries, '', 'database').map(entry => entry.name)).toEqual(['db-tools'])
    expect(matchingEntries(entries, 'COMMIT', 'productivity').map(entry => entry.name)).toEqual(['commit-commands', 'notes'])
  })

  it('lists its categories, the most used first', () => {
    expect(categoriesOf(entries)).toEqual([['productivity', 2], ['database', 1]])
  })

  it('marks an entry migrated from the harness that added the marketplace, by name', () => {
    const view: SourceView = { kind: 'marketplace', input: '/m', name: 'm', harness: 'claude-code', source: '/m', entries, warnings: [] }
    const migrated = item({ id: 'claude-code:commit-commands', name: 'commit-commands', installed: true })
    expect(migratedEntry(entries[0]!, view, [migrated])?.id).toBe('claude-code:commit-commands')
    expect(migratedEntry(entries[0]!, view, [{ ...migrated, installed: false }])).toBeUndefined()
    expect(migratedEntry(entries[0]!, { ...view, harness: 'codex' }, [migrated])).toBeUndefined()
    // In a marketplace with several harnesses' files, an entry is its own file's harness's.
    expect(migratedEntry({ ...entries[0]!, harness: 'claude-code' }, { ...view, harness: 'cursor' }, [migrated])?.id).toBe('claude-code:commit-commands')
    expect(migratedEntry({ ...entries[0]!, harness: 'cursor' }, view, [migrated])).toBeUndefined()
  })

  it('names a marketplace\'s owner beside its harness, once when the owner is the harness', () => {
    const view: SourceView = { kind: 'marketplace', input: 'cursor/plugins', name: 'cursor-plugins', harness: 'cursor', owner: 'Cursor', source: 'github.com/cursor/plugins', entries, warnings: [] }
    expect(sourceFacts(t, view)).toEqual(['Cursor'])
    expect(sourceFacts(t, { ...view, harness: 'claude-code', owner: 'Anthropic' })).toEqual(['Claude Code', 'Anthropic'])
  })

  it('searches a list of five hundred entries quickly', () => {
    const many = Array.from({ length: 507 }, (_, index) => ({ name: `plugin-${String(index)}`, description: index % 2 === 0 ? 'Rules for React' : 'An MCP server', from: `third_party/p${String(index)}`, harness: 'cursor' }))
    const started = performance.now()
    for (let round = 0; round < 50; round++) matchingEntries(many, 'react', undefined)
    expect(matchingEntries(many, 'react', undefined)).toHaveLength(254)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('Gaps', () => {
  const ui = part({ kind: 'ui', name: 'statusline', state: 'needs-port', reasons: [{ code: 'no-equivalent-ui', detail: '' }], portGap: 'demo:ui:statusline:ui-surface' })
  const ui2 = part({ kind: 'ui', name: 'panel', state: 'needs-port', reasons: [{ code: 'no-equivalent-ui', detail: '' }] })
  const hook = part({ kind: 'hooks', name: 'hooks', state: 'partial', reasons: [{ code: 'cannot-block', detail: 'Notification' }, { code: 'events-never-raised', detail: 'Stop' }] })
  const hud = item({ id: 'claude-code:hud', name: 'hud', installed: true, parts: [ui, hook] })
  const other = item({ id: 'claude-code:other', name: 'other', installed: true, parts: [ui2] })
  const gaps = [{ item: hud, part: ui }, { item: hud, part: hook }, { item: other, part: ui2 }]

  it('groups by what a part needs, its first reason for now, with the plugins that need it', () => {
    expect(gapNeed(hook)).toBe('cannot-block')
    expect(gapNeed(part({ kind: 'mcp', name: 'x', state: 'failed' }))).toBe('failed')
    const groups = gapsByNeed(gaps, t)
    expect(groups.map(group => [group.title, group.gaps.length, group.items.map(value => value.name)])).toEqual([
      ["A place in DSH's interface", 2, ['hud', 'other']],
      ['Hooks that stop an action', 1, ['hud']],
    ])
  })

  it('groups by plugin, the one with the most gaps first', () => {
    expect(gapsByPlugin(gaps).map(group => [group.item.name, group.gaps.length])).toEqual([['hud', 2], ['other', 1]])
  })

  it('shows the grouping by need first, with Fill with AI only once porting is known to work', () => {
    const parts = (porting: 'unknown' | 'available'): string => render(createElement(AdapterParts, { t, items: [hud, other], openSession: () => undefined, porting, ports: new Map(), onStarted: () => undefined }))
    expect(parts('unknown')).toContain('Needed by hud, other')
    expect(parts('unknown')).not.toContain('Fill with AI')
    expect(parts('available')).toContain('Fill with AI')
  })

  it('leaves out a part whose capability DSH could provide: the capability\'s row offers that', () => {
    const browser = part({ kind: 'mcp', name: 'browser', state: 'unsupported', capability: 'browser-control', reasons: [{ code: 'app-only', detail: 'node_repl', harness: 'codex' }] })
    const markup = render(createElement(AdapterParts, { t, items: [item({ parts: [browser, ui] })], openSession: () => undefined, porting: 'unknown', ports: new Map(), onStarted: () => undefined }))
    expect(markup).toContain('statusline')
    expect(markup).not.toContain('data-part="demo:mcp:browser"')
  })
})

describe('Import sessions', () => {
  const session = (overrides: Partial<SessionView>): SessionView => ({ source: 'claude-code', path: `${HOME}/.claude/projects/app/1.jsonl`, sourceId: '1', title: 'Fix it', ...overrides })

  it('shows a session that has no folder by its file, as ~/…', () => {
    const value = session({})
    const row = (home: string | null): string => render(createElement(SessionRow, { t, session: value, state: sessionRowState(t, value, {}, undefined), busy: false, language: 'en', now: Date.now(), chosen: false, onChoose: () => undefined, onOpen: () => undefined, onImport: () => undefined }), home)
    expect(row(HOME)).toContain('~/.claude/projects/app/1.jsonl')
    expect(row(HOME)).not.toContain(HOME)
    expect(row(null)).toContain(`${HOME}/.claude/projects/app/1.jsonl`)
  })

  it('marks an imported session and offers no checkbox for it', () => {
    const value = session({ importedId: 'claude-1', updatedAt: Date.parse('2026-12-24T10:00:00Z') })
    const markup = render(createElement(SessionRow, { t, session: value, state: sessionRowState(t, value, {}, undefined), busy: false, language: 'en', now: Date.parse('2026-12-27T10:00:00Z'), chosen: false, onChoose: () => undefined, onOpen: () => undefined, onImport: () => undefined }))
    expect(markup).toContain(english.sessionImported)
    expect(markup).not.toContain('type="checkbox"')
    expect(markup).toContain('3 days ago')
  })

  it('groups sessions by folder, the folder used last first, an unknown folder last', () => {
    const sessions = [
      session({ sourceId: 'a', cwd: '/w/shop', updatedAt: 1 }),
      session({ sourceId: 'b', cwd: '/w/design', updatedAt: 5 }),
      session({ sourceId: 'c', updatedAt: 9 }),
      session({ sourceId: 'd', cwd: '/w/shop', updatedAt: 3 }),
    ]
    expect(sessionGroups(sessions).map(group => [group.folder, group.sessions.map(value => value.sourceId)])).toEqual([['/w/design', ['b']], ['/w/shop', ['d', 'a']], ['', ['c']]])
    expect(searchSessions(sessions, 'SHOP').map(value => value.sourceId)).toEqual(['a', 'd'])
  })

  it('says times relative to now, in the interface language', () => {
    const now = Date.parse('2026-12-27T10:00:00Z')
    expect(relativeTime(now - 3 * 24 * 3600_000, now, 'en')).toBe('3 days ago')
    expect(relativeTime(now - 24 * 3600_000, now, 'en')).toBe('yesterday')
    expect(relativeTime(now - 10_000, now, 'en')).toBe('this minute')
    expect(relativeTime(now - 2 * 3600_000, now, 'zh')).toBe('2小时前')
  })
})

describe('Settings: plugin folders', () => {
  it('says what each folder holds, or that it is not on this computer', () => {
    const discovery = { plugins: [{ root: '/h/.claude/plugins/cache/a' }, { root: '/h/.claude/plugins/cache/b' }, { root: '/h/.codex/plugins/c' }], marketplaces: [{ root: '/h/.claude/plugins/marketplaces/m' }], missingRoots: ['/h/.gemini/skills'] }
    expect(folderFindings(t, '/h/.claude/plugins', discovery)).toEqual({ text: '2 plugins and settings found · 1 marketplace', missing: false })
    expect(folderFindings(t, '/h/.codex/plugins/', discovery).text).toBe('1 plugin or settings found')
    expect(folderFindings(t, '/h/.config/opencode', discovery).text).toBe(english.folderNothing)
    expect(folderFindings(t, '/h/.gemini/skills', discovery)).toEqual({ text: english.folderMissing, missing: true })
  })

  it('counts only what is inside a folder, with either separator', () => {
    expect(isInside('/h/.claude-other/x', '/h/.claude')).toBe(false)
    expect(isInside('C:\\Users\\Me\\.claude\\x', 'C:\\Users\\Me\\.claude')).toBe(true)
  })
})

describe('Diagnostics', () => {
  const value: Diagnostics = {
    faults: [{ row: 'hooks', at: '', message: `failed to read ${HOME}/.claude/settings.json` }],
    hookShell: { bash: '/bin/bash', powershell: 'pwsh' },
    versions: { forge: '0.7.0', dsh: '0.4.0', node: '22.0.0' },
    platform: 'linux',
    failedMounts: [{ pluginId: 'p', plugin: 'db', kind: 'mcp', name: 'db', error: 'spawn failed: /home/other/bin/db --token=abc123 api_key: "s3cret"' }],
  }

  it('copies a report without home folders or secrets', () => {
    const report = diagnosticsReport(value, HOME)
    expect(report).toContain('- Harness Forge: 0.7.0')
    expect(report).toContain('`hooks`: failed to read ~/.claude/settings.json')
    expect(report).toContain('spawn failed: ~/bin/db --token=…')
    expect(report).not.toContain(HOME)
    expect(report).not.toContain('/home/other')
    expect(report).not.toContain('abc123')
    expect(report).not.toContain('s3cret')
  })

  it('hides home folders and secrets in any text for the report', () => {
    expect(publicText('C:\\Users\\Me\\x password=hunter2', undefined)).toBe('~\\x password=…')
  })

  it('opens an issue with the report, or asks to paste one that does not fit', () => {
    const report = diagnosticsReport(value, HOME)
    expect(decodeURIComponent(issueUrl(report, t).replaceAll('+', ' '))).toContain('### Harness Forge diagnostics')
    expect(issueUrl('x'.repeat(7000), t)).not.toContain('xxxx')
  })
})

describe('the Host marks what acts at the start of a session', () => {
  const base = { id: 'p:x:y', name: 'y', path: '' }
  const mark = (component: unknown): unknown => partOf(component as ForeignComponent, [], undefined, undefined).atStart

  it('marks SessionStart hooks', () => {
    expect(mark({ ...base, kind: 'hooks', events: ['PreToolUse', 'SessionStart'], handlerTypes: ['command'], modules: [], configPath: '' })).toBe(true)
  })

  it('leaves out what takes effect at once: other hooks, system-prompt sections read at every step, skills, commands, agents, MCP servers, status lines', () => {
    expect(mark({ ...base, kind: 'ui', surface: 'output-style' })).toBeUndefined()
    expect(mark({ ...base, kind: 'other', originalKind: 'codex-instructions' })).toBeUndefined()
    expect(mark({ ...base, kind: 'hooks', events: ['PreToolUse', 'Stop'], handlerTypes: ['command'], modules: [], configPath: '' })).toBeUndefined()
    expect(mark({ ...base, kind: 'skill' })).toBeUndefined()
    expect(mark({ ...base, kind: 'command' })).toBeUndefined()
    expect(mark({ ...base, kind: 'agent' })).toBeUndefined()
    expect(mark({ ...base, kind: 'mcp', transport: 'stdio' })).toBeUndefined()
    expect(mark({ ...base, kind: 'ui', surface: 'statusline' })).toBeUndefined()
    expect(mark({ ...base, kind: 'other', originalKind: 'codex-notify' })).toBeUndefined()
  })
})

describe('the overview tells the page the home folder', () => {
  it('sends the Host\'s home folder with the overview', async () => {
    vi.stubEnv('HOME', '/home/someone')
    vi.stubEnv('USERPROFILE', 'C:\\Users\\Someone')
    try {
      const remote = Object.create(HarnessRemoteService.prototype) as HarnessRemoteService
      Object.defineProperty(remote, 'forge', { value: { follow: async () => undefined, applying: () => undefined, projects: { workspaces: async () => [] } } })
      Object.defineProperty(remote, 'workbench', { value: { overview: async () => ({ harnesses: [], fetched: [] }) } })
      const overview = await remote.overview() as { home?: string; harnesses: unknown[] }
      expect(overview.harnesses).toEqual([])
      expect(overview.home).toBe(process.platform === 'win32' ? 'C:\\Users\\Someone' : '/home/someone')
    } finally { vi.unstubAllEnvs() }
  })
})

describe('separated CLAUDE.md and AGENTS.md instruction switches', () => {
  it('renders separate switches and shows imported Codex AGENTS.md without duplication in both languages', () => {
    const status: ContextStatus = {
      active: true,
      files: [],
      claude: { enabled: false, files: [] },
      codex: { enabled: true, mountedByImport: true, file: { path: `${HOME}/.codex/AGENTS.md`, bytes: 120 }, files: [] },
    }
    for (const strings of [english, chinese]) {
      const markup = render(createElement(InstructionRows, { t: tIn(strings), status, onToggle: () => undefined }))
      expect(markup).toContain(strings.contextClaudeSwitch)
      expect(markup).toContain(strings.contextClaudeOff)
      expect(markup).toContain(strings.contextCodexSwitch)
      expect(markup).toContain(strings.contextCodexImported)
      expect(markup).toContain('~/.codex/AGENTS.md')
      expect(markup).not.toContain(HOME)
      expect(markup.match(/role="switch"/gu)).toHaveLength(2)
    }
  })

  it('explains when Codex AGENTS.md is switched off despite a migrated Codex import', () => {
    const status: ContextStatus = {
      active: true,
      files: [{ path: `${HOME}/.claude/CLAUDE.md`, bytes: 42 }],
      claude: { enabled: true, files: [{ path: `${HOME}/.claude/CLAUDE.md`, bytes: 42 }] },
      codex: { enabled: false, mountedByImport: true, file: { path: `${HOME}/.codex/AGENTS.md`, bytes: 120 }, files: [] },
    }
    const zhMarkup = render(createElement(InstructionRows, { t: tIn(chinese), status, onToggle: () => undefined }))
    expect(zhMarkup).toContain('~/.claude/CLAUDE.md')
    expect(zhMarkup).toContain(chinese.contextCodexOffImported)
  })
})

describe('the status line in Settings', () => {
  const row = (line: StatusLineState | undefined, strings: Record<string, string> = english): string => render(createElement(StatusLineRow, { t: tIn(strings), enabled: line?.state !== 'off', line, onToggle: () => undefined }))

  it('says what draws it, with its switch, in both languages', () => {
    const own = row({ state: 'shown', source: { name: 'you', origin: 'settings', command: 'node ~/.claude/line.mjs' } })
    expect(own).toContain('Status line from your Claude Code settings:')
    expect(own).toContain('node ~/.claude/line.mjs')
    expect(own).toContain('aria-checked="true"')
    expect(row({ state: 'shown', source: { name: 'claude-hud', origin: 'plugin', command: 'bun hud.ts' } })).toContain('Status line from claude-hud:')
    expect(row({ state: 'off' }, chinese)).toContain(chinese.statusLineOff)
    expect(row({ state: 'off' })).toContain('aria-checked="false"')
    expect(row({ state: 'none' }, chinese)).toContain(chinese.statusLineNone)
  })

  it('has no switch while an adapter draws it, or while its row is off', () => {
    const adapter = row({ state: 'adapter', adapter: 'dsh-adapter-claude-hud' })
    expect(adapter).toContain('The adapter dsh-adapter-claude-hud draws the status line')
    expect(adapter).not.toContain('role="switch"')
    const off = row(undefined)
    expect(off).toContain(english.statusLineRowOff.replace(/&/gu, '&amp;'))
    expect(off).not.toContain('role="switch"')
  })
})

describe('the page\'s words', () => {
  it('has every text in both languages, with the same placeholders', () => {
    expect(Object.keys(chinese).sort()).toEqual(Object.keys(english).sort())
    const holes = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/gu)].map(match => match[1]!).sort()
    for (const [key, text] of Object.entries(english)) expect(holes(chinese[key as Key]), key).toEqual(holes(text))
  })

  it('no longer names the tabs the page had before', () => {
    for (const text of [...Object.values(english), ...Object.values(chinese)]) expect(text).not.toMatch(/Discover & migrate|“已迁移”|"Migrated"|in Migrated/u)
  })
})
