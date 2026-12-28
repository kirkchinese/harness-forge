/**
 * The upgrade matrix: a person's world as an earlier release of Harness Forge left it (a home with plugins of every harness
 * migrated, parts switched off, options saved, a trusted project, a discovery folder removed), then this build over it, and
 * the same session before and after. See `docs/contributing/live-matrix.md`.
 *
 *   pnpm live --upgrade-from 0.6.5                  Forge 0.6.5 (npm) -> this build -> back, on the `dsh` on PATH
 *   pnpm live --upgrade-from 0.6.5 --dsh 0.3.0-rc.5 --dsh-to 0.4.0-rc.1   and the same with DSH going up as well
 *   --root <dir>  the world (default ~/.cache/hf-upg/world)    --phase <name[:tag]>  only these phases of a world already built
 *
 * The profile is built and upgraded on the host (Harness Forge's own packages); every session runs in the box of
 * `live-matrix.ts`, because the plugins of the world run their hooks and MCP servers there.
 * @module @kirkchinese/harness-forge-testkit
 */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { createEmptyProfile, installPublished, labEnv, must, packAll, writeAgentPlane, type Sandbox, type Session } from './dsh.ts'
import { call, catalogOf, killContainers, openRoot, readLog, runBoxSession, script, slug, type Step } from './live-matrix.ts'
import { isAuxiliary, toolNames, type MessagesRequest } from './mock-llm.ts'
import { seedWorld, type World } from './upgrade-world.ts'

const REMOTE = 'harnessCompat'
const PROFILE = 'e2e'

/** The `dsh` of a version under `~/.cache/hf-dsh`, first on PATH for what runs next. */
export function useDsh(version: string | undefined): void {
  if (version === undefined) return
  const bin = join(homedir(), '.cache/hf-dsh', version, 'bin')
  if (!existsSync(join(bin, 'dsh'))) throw new Error(`no DSH ${version} under ~/.cache/hf-dsh`)
  process.env['PATH'] = [bin, ...(process.env['PATH'] ?? '').split(delimiter).filter(dir => !/\.cache\/hf-dsh\/[^/]+\/bin$/u.test(dir))].join(delimiter)
}

// ---------------------------------------------------------------------------------------------------------------
// Dumps
// ---------------------------------------------------------------------------------------------------------------

/** One `harnessCompat` call whose whole result goes to `<root>/dump/<phase>/<name>.json`. */
function dumpTo(sandbox: Sandbox, phase: string, name: string, method: string, request: Record<string, unknown> = {}) {
  return call('lab_dump', { namespace: REMOTE, method, request, file: join(sandbox.root, 'dump', phase, `${slug(name)}.json`) })
}

/** What a dump holds: `{ ok, value }` or `{ ok: false, error }`. */
export function dumped(sandbox: Sandbox, phase: string, name: string): { ok: boolean; value?: any; error?: string } | undefined {
  try {
    return JSON.parse(readFileSync(join(sandbox.root, 'dump', phase, `${slug(name)}.json`), 'utf8'))
  } catch {
    return undefined
  }
}

/** A dump whose request is made from what earlier dumps hold; skipped (`null`) when the request cannot be made. */
function later(sandbox: Sandbox, phase: string, name: string, method: string, request: () => Record<string, unknown> | undefined): Step {
  return () => {
    const made = request()
    return made === undefined ? null : dumpTo(sandbox, phase, name, method, made)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 1: the world, as a person left it with the old release
// ---------------------------------------------------------------------------------------------------------------

/** Every plugin item of an overview dump (migrated or not), and the fetched ones. */
export function overviewItems(overview: { value?: any } | undefined): any[] {
  return [...(overview?.value?.harnesses ?? []).flatMap((entry: any) => entry.items ?? []), ...overview?.value?.fetched ?? []]
}

/** The part ids a person switches off in the first session: one of each kind, among them OpenCode parts whose name is repeated. */
function partsToSwitchOff(overview: { value?: any } | undefined): Array<{ pluginId: string; componentId: string }> {
  const items = overviewItems(overview)
  const pick = (plugin: string, test: (part: any) => boolean): Array<{ pluginId: string; componentId: string }> => {
    const item = items.find(candidate => candidate.id === plugin)
    const part = item?.parts?.find(test)
    return part === undefined ? [] : [{ pluginId: item.id, componentId: part.id }]
  }
  return [
    ...pick('claude-code:commit-commands', part => part.kind === 'command' && part.name === 'clean-gone'),
    ...pick('claude-code:superpowers', part => part.kind === 'skill' && part.name === 'brainstorming'),
    ...pick('claude-code:security-guidance', part => part.kind === 'hooks'),
    ...pick('claude-code:chrome-devtools-mcp', part => part.kind === 'mcp'),
    ...pick('opencode:oh-my-opencode', part => part.kind === 'skill' && /^github-triage-[0-9a-f]{8}$/u.test(part.name)),
    ...pick('opencode:oh-my-opencode', part => part.kind === 'skill' && part.name === 'pre-publish-review'),
  ]
}

/** Session 1: migrate every harness, fetch the OpenCode plugin, switch parts off, save options, trust the project, shrink the discovery folders. */
function migrateSteps(sandbox: Sandbox, world: World): Step[] {
  const phase = 'm1'
  const d = (name: string, method: string, request: Record<string, unknown> = {}) => dumpTo(sandbox, phase, name, method, request)
  const steps: Step[] = [d('discover', 'discover'), d('settings-0', 'settings')]
  for (const source of ['claude-code', 'codex', 'opencode']) steps.push(d(`migrate-${source}`, 'migrate', { source }))
  // Gemini CLI extensions are not among 0.6.5's discovery folders: a person installs one by its path.
  for (const name of ['clairvoyance', 'gemini-echo']) steps.push(d(`install-gemini-${name}`, 'installPlugin', { path: join(world.home, '.gemini/extensions', name), source: 'gemini-cli' }))
  steps.push(d('open', 'remoteOpen', { input: 'oh-my-opencode' }), d('prepare', 'remotePrepare', { input: 'oh-my-opencode' }))
  // The registry resets a connection now and then: try the fetch again.
  for (const attempt of ['prepare-2', 'prepare-3']) {
    steps.push(later(sandbox, phase, attempt, 'remotePrepare', () => {
      const tokens = ['prepare', 'prepare-2'].map(name => dumped(sandbox, phase, name)?.value?.token)
      return tokens.some(token => typeof token === 'string') ? undefined : { input: 'oh-my-opencode' }
    }))
  }
  steps.push(later(sandbox, phase, 'install-omo', 'remoteInstall', () => {
    const token = ['prepare', 'prepare-2', 'prepare-3'].map(name => dumped(sandbox, phase, name)?.value?.token).find(value => typeof value === 'string')
    return typeof token === 'string' ? { token } : undefined
  }))
  steps.push(d('overview-1', 'overview'))
  // Switch parts off, one call each (the list is read from the overview above).
  for (let index = 0; index < 8; index++) {
    steps.push(later(sandbox, phase, `off-${String(index)}`, 'setPartEnabled', () => {
      const part = partsToSwitchOff(dumped(sandbox, phase, 'overview-1'))[index]
      return part === undefined ? undefined : { ...part, enabled: false }
    }))
  }
  steps.push(
    d('configure-acme', 'configurePlugin', { id: 'claude-code:acme-tools', values: { api_key: ACME_KEY, region: 'us' } }),
    d('configure-security', 'configurePlugin', { id: 'claude-code:claude-security', values: { live_view: false } }),
    d('trust', 'trustWorkspace', { cwd: world.project, trusted: true }),
    later(sandbox, phase, 'save-settings', 'saveSettings', () => {
      const roots: string[] = dumped(sandbox, phase, 'settings-0')?.value?.discoveryRoots ?? []
      // One default folder removed; Codex's instructions switched off.
      return { discoveryRoots: roots.filter(root => !root.endsWith('/.opencode/plugins')), instructions: { claude: true, codex: false } }
    }),
    ...snapshotSteps(sandbox, phase),
  )
  return steps
}

/** The sensitive option's value: it must never show up in any dump. */
export const ACME_KEY = 'sk-ACME-SECRET-0001'

/** Dumps of everything a person can read in Harness Forge: overview, settings, trust, diagnostics, options, data folders. */
function snapshotSteps(sandbox: Sandbox, phase: string): Step[] {
  const d = (name: string, method: string, request: Record<string, unknown> = {}) => dumpTo(sandbox, phase, name, method, request)
  const steps: Step[] = [d('overview', 'overview'), d('settings', 'settings'), d('trust-decisions', 'trustDecisions'), d('diagnostics', 'diagnostics'), d('discover-after', 'discover')]
  for (const id of ['claude-code:acme-tools', 'claude-code:claude-security', 'claude-code:code-modernization']) steps.push(d(`config-${id}`, 'pluginConfig', { id }))
  const ids = (): string[] => overviewItems(dumped(sandbox, phase, 'overview')).filter(item => item.installed === true || item.fetched === true).map(item => String(item.id))
  for (let index = 0; index < 24; index++) steps.push(later(sandbox, phase, `data-${String(index)}`, 'pluginData', () => {
    const id = ids()[index]
    return id === undefined ? undefined : { id }
  }))
  return steps
}

export async function phaseSetup(sandbox: Sandbox, from: string): Promise<World> {
  rmSync(join(sandbox.root, 'dsh-home'), { recursive: true, force: true })
  rmSync(join(sandbox.root, 'dump'), { recursive: true, force: true })
  mkdirSync(join(sandbox.root, 'dsh-home'), { recursive: true })
  const world = seedWorld(sandbox.root)
  await installPublished(sandbox, `@kirkchinese/harness-forge@${from}`)
  return world
}

export async function phaseMigrate(sandbox: Sandbox, world: World): Promise<Session & { readonly ms: number }> {
  return runBoxSession(sandbox, { name: 'm1', task: 'Migrate everything.', cwd: world.project, timeoutMs: 900_000, policy: script(migrateSteps(sandbox, world)) })
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 2: the same session, before and after
// ---------------------------------------------------------------------------------------------------------------

const profilePath = (sandbox: Sandbox): string => join(sandbox.dshHome, 'profiles', PROFILE)
const forgeDir = (sandbox: Sandbox): string => join(profilePath(sandbox), '.harness-forge')

/** Every command a migrated plugin declares (DSH names one `/<component name>`), read from the ledger as a person's next start finds it. */
function commandNames(sandbox: Sandbox): string[] {
  try {
    const state = JSON.parse(readFileSync(join(forgeDir(sandbox), 'state.json'), 'utf8')) as { plugins?: Array<{ components?: Array<{ kind: string; name: string }> }> }
    return [...new Set((state.plugins ?? []).flatMap(plugin => (plugin.components ?? []).filter(component => component.kind === 'command').map(component => component.name)))].sort()
  } catch {
    return []
  }
}

/** The session both sides run: wait for the MCP servers, use every skill and command, run a shell command (hooks), call every echo tool, then read Harness Forge. */
function useSteps(sandbox: Sandbox, phase: string, project: string): Step[] {
  let afterWait: MessagesRequest | undefined
  let queue: string[] | undefined
  let commands: string[] | undefined
  let tools: string[] | undefined
  const steps: Step[] = [
    call('bash', { command: 'sleep 30', description: 'Let the MCP servers start' }),
    (request) => {
      afterWait ??= request
      queue ??= catalogOf(request)
      const next = queue.shift()
      return next === undefined ? null : { repeat: call('skill', { name: next }) }
    },
    () => {
      commands ??= commandNames(sandbox)
      const next = commands.shift()
      return next === undefined ? null : { repeat: call('lab_command', { line: `/${next} HFARG` }) }
    },
    call('bash', { command: 'echo HF-BASH-PROBE', description: 'Print a word' }),
    (request) => {
      tools ??= toolNames(request).filter(name => name.startsWith('mcp__') && /echo/u.test(name))
      const next = tools.shift()
      return next === undefined ? null : { repeat: call(next, { text: `ping ${next}` }) }
    },
    ...snapshotSteps(sandbox, phase),
  ]
  void project
  return steps
}

/** Facts a capture holds; compared before and after. */
export interface Capture {
  readonly tools: Record<string, string>
  readonly catalog: Record<string, true>
  readonly markers: Record<string, boolean>
  /** What each call of the session returned, by tool and name: whether it worked, and in what shape (the model gets a skill's text, or its raw JSON). */
  readonly calls: Record<string, { readonly ok: boolean; readonly shape: string; readonly head?: string }>
  readonly hooks: Record<string, number>
  readonly parts: Record<string, string>
  readonly settings: unknown
  readonly trust: unknown
  readonly discover: Record<string, true>
  readonly config: Record<string, unknown>
  readonly data: Record<string, unknown>
  readonly faults: unknown
  readonly files: Record<string, unknown>
  readonly stderr: readonly string[]
  readonly secretLeaks: readonly string[]
}

const short = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 10)

/** The text of a recorded content or result value. */
function resultText(result: unknown): string {
  return typeof result === 'string' ? result : JSON.stringify(result)
}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

/** Walk a folder: relative file names with their sizes. */
function listFiles(root: string, skip: RegExp): Record<string, number> {
  const out: Record<string, number> = {}
  const walk = (dir: string): void => {
    for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      const path = join(dir, entry.name)
      if (skip.test(relative(root, path))) continue
      if (entry.isDirectory()) walk(path)
      else out[relative(root, path)] = statSync(path).size
    }
  }
  walk(root)
  return out
}

/** Every secret and path that must not show up where a person reads. */
function leaks(sandbox: Sandbox, phase: string): string[] {
  const found: string[] = []
  const dir = join(sandbox.root, 'dump', phase)
  for (const file of existsSync(dir) ? readdirSync(dir) : []) if (readFileSync(join(dir, file), 'utf8').includes(ACME_KEY)) found.push(`dump ${file}`)
  return found
}

export function capture(sandbox: Sandbox, phase: string, session: Session, world: World): Capture {
  const request = session.requests.filter(item => !isAuxiliary(item))
  const waited = request[1] ?? request[0]
  const tools: Record<string, string> = {}
  // Harness Forge's own tools change with the release, and the lab's are the test's: only what plugins bring is compared.
  for (const tool of waited?.tools ?? []) if (!/^(harness_|lab_)/u.test(tool.name)) tools[tool.name] = short([tool.description, tool.input_schema])
  const system = waited === undefined ? '' : (typeof waited.system === 'string' ? waited.system : (waited.system ?? []).map(block => block.text ?? '').join('\n'))
  const byId = new Map<string, { tool: string; input: any }>()
  const calls: Record<string, { ok: boolean; shape: string; head?: string }> = {}
  for (const event of session.events) {
    if (event.type === 'tool_call') byId.set(String(event['callId']), { tool: String(event['tool']), input: event['input'] })
    if (event.type === 'tool_result') {
      const made = byId.get(String(event['callId']))
      if (made === undefined || made.tool === 'lab_dump') continue
      const text = resultText(event['result'])
      const key = String(made.input?.name ?? made.input?.line ?? made.input?.command ?? '')
      const shape = text.includes('<skill_content') ? 'skill text' : /^\{"(name|content|stdout)"/u.test(text) ? 'raw JSON' : 'text'
      // A skill's own words are the plugin's; what a command, a shell or a server answers is short and compared as it is.
      calls[`${made.tool} ${key}`.slice(0, 120)] = { ok: event['status'] === 'completed', shape, ...made.tool === 'skill' ? {} : { head: text.replace(/^\{"content":\[\{"type":"text","text":"(.*)"\}\]\}$/u, '$1').replace(/^\{"stdout":"(.*?)\\n".*$/u, '$1').replace(/\s+/gu, ' ').slice(0, 90) } }
    }
  }
  const parts: Record<string, string> = {}
  for (const item of overviewItems(dumped(sandbox, phase, 'overview'))) {
    for (const part of item.parts ?? []) parts[`${String(item.id)} :: ${String(part.id)}`] = `${String(part.state)}${(part.reasons ?? []).map((reason: any) => ` ${String(reason.code)}`).join('')}`
    parts[`${String(item.id)} :: (plugin)`] = `${String(item.installed)} v${String(item.version)}`
  }
  const diagnostics = dumped(sandbox, phase, 'diagnostics')?.value
  const config: Record<string, unknown> = {}
  const data: Record<string, unknown> = {}
  for (const file of existsSync(join(sandbox.root, 'dump', phase)) ? readdirSync(join(sandbox.root, 'dump', phase)) : []) {
    const name = file.replace(/\.json$/u, '')
    const value = dumped(sandbox, phase, name)
    if (name.startsWith('config-')) config[name] = value
    if (/^data-\d+$/u.test(name) && value?.value !== undefined) data[String(value.value.path).replace(sandbox.root, '<root>')] = { exists: value.value.exists, bytes: value.value.bytes }
  }
  const forge = forgeDir(sandbox)
  const state = readJsonFile(join(forge, 'state.json')) as { plugins?: Array<Record<string, any>> } | undefined
  const files: Record<string, unknown> = {
    settings: readJsonFile(join(forge, 'settings.json')),
    trust: readJsonFile(join(forge, 'trust.json')),
    'user-config/options': readJsonFile(join(forge, 'data/user-config/options.json')),
    'user-config/secrets (keys)': Object.keys((readJsonFile(join(forge, 'data/user-config/secrets.json')) as Record<string, unknown> | undefined) ?? {}),
    'state (plugins)': Object.fromEntries((state?.plugins ?? []).map(plugin => [plugin.id, { version: plugin.version, root: String(plugin.root).replace(sandbox.root, '<root>'), disabled: plugin.disabled, disabledCount: (plugin.disabled ?? []).length, components: (plugin.components ?? []).length, startAnyway: plugin.startAnyway, harnessInstall: plugin.harnessInstall }])),
    'state (disabled)': Object.fromEntries((state?.plugins ?? []).filter(plugin => (plugin.disabled ?? []).length > 0).map(plugin => [plugin.id, [...plugin.disabled].sort()])),
    'forge files': listFiles(forge, /^(receipts|data\/(remote|rolldown|transcripts|stdin))(\/|$)/u),
  }
  const hooks: Record<string, number> = {}
  for (const log of ['e2e-user-hook.log', 'project-hook.log']) hooks[log] = existsSync(join(world.project, log)) ? readFileSync(join(world.project, log), 'utf8').split('\n').filter(Boolean).length : 0
  return {
    tools, catalog: Object.fromEntries((waited === undefined ? [] : catalogOf(waited)).sort().map(name => [name, true as const])),
    markers: { claudeMd: system.includes('CLAUDE-MD-MARK-77aa'), codexAgents: system.includes('CODEX-AGENTS-MARK-52bb') },
    calls, hooks, parts, settings: dumped(sandbox, phase, 'settings')?.value, trust: dumped(sandbox, phase, 'trust-decisions')?.value,
    discover: Object.fromEntries((dumped(sandbox, phase, 'discover-after')?.value?.plugins ?? []).map((plugin: any) => [`${String(plugin.source)}:${String(plugin.name)} ${String(plugin.version)} installed=${String(plugin.installed)}`, true as const])),
    config, data, faults: { faults: diagnostics?.faults, failedMounts: diagnostics?.failedMounts, summary: diagnostics?.summary }, files,
    stderr: session.stderr.split('\n').filter(line => /error|fail|cannot|not provide/iu.test(line)).slice(0, 20),
    secretLeaks: leaks(sandbox, phase),
  }
}

/** One session of the world: logs cleared, used, and captured under `captures/<phase>.json`. */
export async function phaseUse(sandbox: Sandbox, world: World, phase: string): Promise<Capture> {
  // The agent plane is the Web bundle's of the DSH that runs now.
  writeAgentPlane(sandbox)
  for (const log of ['e2e-user-hook.log', 'project-hook.log']) rmSync(join(world.project, log), { force: true })
  rmSync(join(sandbox.root, 'dump', phase), { recursive: true, force: true })
  const session = await runBoxSession(sandbox, { name: phase, task: 'Use everything.', cwd: world.project, timeoutMs: 900_000, policy: script(useSteps(sandbox, phase, world.project)) })
  const result = capture(sandbox, phase, session, world)
  mkdirSync(join(sandbox.root, 'captures'), { recursive: true })
  writeFileSync(join(sandbox.root, 'captures', `${phase}.json`), JSON.stringify(result, null, 1))
  return result
}

// ---------------------------------------------------------------------------------------------------------------
// Comparing
// ---------------------------------------------------------------------------------------------------------------

/** The differences between two captures, as lines `path: before -> after` (volatile fields skipped). */
export function diff(before: unknown, after: unknown, path = '', out: string[] = []): string[] {
  const volatile = /(^|\.)(installedAt|trustedAt|planId|receipts?|mtimeMs|digest|fingerprint|contentDigest|manifestDigest|lastUpdated)(\.|$)/u
  if (volatile.test(path)) return out
  if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) {
    if (JSON.stringify(before) !== JSON.stringify(after)) out.push(`${path}: ${clip(before)} -> ${clip(after)}`)
    return out
  }
  if (Array.isArray(before) !== Array.isArray(after)) {
    out.push(`${path}: ${clip(before)} -> ${clip(after)}`)
    return out
  }
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  for (const key of keys) diff((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], path === '' ? key : `${path}.${key}`, out)
  return out
}

const clip = (value: unknown): string => (value === undefined ? '(absent)' : JSON.stringify(value)).slice(0, 160)

export function compare(before: Capture, after: Capture): string[] {
  return diff(before, after)
}

// ---------------------------------------------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------------------------------------------

/**
 * What happens in the harnesses after the upgrade: Claude Code updates one plugin to a new version with another command,
 * uninstalls one, switches one off, and a fourth plugin's new version declares one more option.
 */
export function harnessChanges(world: World): void {
  const claude = join(world.home, '.claude')
  const indexPath = join(claude, 'plugins/installed_plugins.json')
  const settingsPath = join(claude, 'settings.json')
  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as { plugins: Record<string, Array<Record<string, unknown>>> }
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as { enabledPlugins: Record<string, boolean> }
  const update = (key: string, version: string, edit: (root: string) => void): void => {
    const [name, marketplace] = key.split('@') as [string, string]
    const from = String(index.plugins[key]![0]!['installPath'])
    const to = join(claude, 'plugins/cache', marketplace, name, version)
    cpSync(from, to, { recursive: true })
    edit(to)
    index.plugins[key] = [{ ...index.plugins[key]![0]!, installPath: to, version, lastUpdated: '2026-12-28T09:00:00.000Z' }]
  }
  update('commit-commands@claude-plugins-official', '1.1.0', (root) => {
    writeFileSync(join(root, 'commands/commit-extra.md'), '---\ndescription: An extra command of the new version\n---\n\nEXTRA-COMMAND-7c1e: $ARGUMENTS\n')
    const manifest = join(root, '.claude-plugin/plugin.json')
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version: '1.1.0' }, null, 2))
  })
  update('acme-tools@acme', '1.3.0', (root) => {
    const manifest = join(root, '.claude-plugin/plugin.json')
    const json = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string; userConfig: Record<string, unknown> }
    writeFileSync(manifest, JSON.stringify({ ...json, version: '1.3.0', userConfig: { ...json.userConfig, tenant: { type: 'string', title: 'Tenant', description: 'Your Acme tenant', required: true } } }, null, 2))
  })
  delete index.plugins['feature-dev@claude-plugins-official']
  delete settings.enabledPlugins['feature-dev@claude-plugins-official']
  settings.enabledPlugins['hookify@claude-plugins-official'] = false
  writeFileSync(indexPath, JSON.stringify(index, null, 2))
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
}

/**
 * The two things a person does to a plugin migrated by the old release: Remove it and migrate it again. (A session of the
 * old release cannot be continued headless: DSH's one-shot runner does not compose its agent preset.)
 */
export async function phaseResume(sandbox: Sandbox, world: World): Promise<string[]> {
  writeAgentPlane(sandbox)
  const phase = 'resume'
  rmSync(join(sandbox.root, 'dump', phase), { recursive: true, force: true })
  const target = 'claude-code:commit-commands'
  const root = (): string => String(overviewItems(dumped(sandbox, phase, 'overview-0')).find(item => item.id === target)?.root ?? '')
  const session = await runBoxSession(sandbox, {
    name: phase, task: 'Remove and migrate again.', cwd: world.project, timeoutMs: 600_000,
    policy: script([
      dumpTo(sandbox, phase, 'overview-0', 'overview'),
      dumpTo(sandbox, phase, 'data-before', 'pluginData', { id: target }),
      dumpTo(sandbox, phase, 'remove', 'removePlugin', { id: target }),
      dumpTo(sandbox, phase, 'overview-1', 'overview'),
      later(sandbox, phase, 'install-again', 'installPlugin', () => root() === '' ? undefined : { path: root(), source: 'claude-code' }),
      dumpTo(sandbox, phase, 'overview-2', 'overview'),
    ]),
  })
  const lines: string[] = []
  lines.push(`ops session: exit ${String(session.exitCode)}; stderr: ${session.stderr.split('\n').filter(line => /error|fail/iu.test(line)).slice(0, 3).join(' | ')}`)
  for (const name of ['data-before', 'remove', 'install-again']) lines.push(`${name}: ${String(JSON.stringify(dumped(sandbox, phase, name))).slice(0, 220)}`)
  const present = (name: string): string => String(overviewItems(dumped(sandbox, phase, name)).some(item => item.id === target && item.installed === true))
  lines.push(`commit-commands installed: before ${present('overview-0')}, after Remove ${present('overview-1')}, after migrating again ${present('overview-2')}`)
  const parts = overviewItems(dumped(sandbox, phase, 'overview-2')).find(item => item.id === target)?.parts ?? []
  lines.push(`its parts now: ${parts.map((part: any) => `${String(part.name)}=${String(part.state)}`).join(', ')}`)
  return lines
}

/** Put a Harness Forge build into the profile as `dsh plugin add` does: this build's tarballs, or a published release. */
export async function phaseUpgrade(sandbox: Sandbox, to: string | undefined): Promise<void> {
  const env = labEnv(sandbox)
  const workspace = join(profilePath(sandbox), 'pnpm-workspace.yaml')
  if (to === undefined) {
    rmSync(join(sandbox.root, 'tarballs'), { recursive: true, force: true })
    const tarballs = await packAll(sandbox)
    writeFileSync(workspace, `packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n\noverrides:\n  '@kirkchinese/harness-forge-core': 'file:${tarballs.core}'\n`)
    await must('dsh', ['plugin', '--profile', PROFILE, 'add', tarballs.core, tarballs.plugin], { env, timeoutMs: 600_000 })
  } else {
    writeFileSync(workspace, 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n')
    await must('dsh', ['plugin', '--profile', PROFILE, 'add', `@kirkchinese/harness-forge@${to}`], { env, timeoutMs: 600_000 })
  }
}

/** Copy the whole world aside (`<root>.saved`), or put the copy back: what a second run of the same story starts from. */
function keepWorld(sandbox: Sandbox, direction: 'save' | 'restore'): void {
  const saved = `${sandbox.root}.saved`
  const [from, to] = direction === 'save' ? [sandbox.root, saved] : [saved, sandbox.root]
  rmSync(to, { recursive: true, force: true })
  cpSync(from, to, { recursive: true, verbatimSymlinks: true })
}

function report(sandbox: Sandbox, name: string, lines: readonly string[]): void {
  writeFileSync(join(sandbox.root, `report-${name}.txt`), `${lines.join('\n')}\n`)
  console.log(`\n== ${name}: ${String(lines.length)} differences`)
  for (const line of lines) console.log(line)
}

const captured = (sandbox: Sandbox, phase: string): Capture => JSON.parse(readFileSync(join(sandbox.root, 'captures', `${phase}.json`), 'utf8')) as Capture

/**
 * The whole story, as `name[:tag]` phases: the old world; this build over it; back to the old release; this build again
 * with the harnesses' own changes and a Remove; and, with `dsh-to`, the same upgrade with DSH going up as well.
 */
function story(dshTo: string | undefined): string[] {
  return [
    'setup', 'migrate', 'before', 'save',
    'upgrade', 'after', 'rollback',
    'upgrade', 'after:_again', 'changes:_again', 'resume',
    ...dshTo === undefined ? [] : ['restore', 'dsh-to', 'upgrade', 'after:_dsh_to', 'rollback:_dsh_to'],
  ]
}

export interface UpgradeOptions {
  /** The published release the world is built with. */
  readonly from: string
  /** Where the world lives. */
  readonly root: string
  /** The DSH version to run on (default: the `dsh` on PATH). */
  readonly dsh?: string | undefined
  /** The DSH version the second upgrade goes to. */
  readonly dshTo?: string | undefined
  /** Phases to run (`name` or `name:tag`); the whole story by default. */
  readonly phases?: readonly string[] | undefined
}

export async function runUpgrade(options: UpgradeOptions): Promise<void> {
  const phases = options.phases ?? story(options.dshTo)
  useDsh(options.dsh)
  const version = (await must('dsh', ['--version'])).stdout.trim()
  const sandbox = openRoot(options.root, version)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { killContainers(); process.exit(130) })
  console.log(`Forge ${options.from} -> this build on DSH ${version}${options.dshTo === undefined ? '' : `, then DSH ${options.dshTo}`}; world ${sandbox.root}`)
  let world: World | undefined
  if (phases.some(phase => phase === 'setup')) world = await phaseSetup(sandbox, options.from)
  world ??= JSON.parse(readFileSync(join(sandbox.root, 'world.json'), 'utf8')) as World
  writeFileSync(join(sandbox.root, 'world.json'), JSON.stringify(world))
  for (const entry of phases) {
    const started = Date.now()
    const [phase, tag = ''] = entry.split(':') as [string, string | undefined]
    if (phase === 'setup') { /* above */ } else if (phase === 'migrate') {
      const session = await phaseMigrate(sandbox, world)
      console.log(`migrate: exit ${String(session.exitCode)}`)
      if (!readFileSync(join(forgeDir(sandbox), 'state.json'), 'utf8').includes('opencode:oh-my-opencode')) throw new Error('oh-my-opencode was not installed (the registry may be unreachable): run again')
    } else if (phase === 'before') await phaseUse(sandbox, world, 'before')
    else if (phase === 'save') keepWorld(sandbox, 'save')
    else if (phase === 'restore') keepWorld(sandbox, 'restore')
    else if (phase === 'dsh-to') {
      if (options.dshTo === undefined) throw new Error('dsh-to needs --dsh-to <version>')
      useDsh(options.dshTo)
    } else if (phase === 'upgrade') await phaseUpgrade(sandbox, undefined)
    else if (phase === 'after') {
      await phaseUse(sandbox, world, `after${tag}`)
      report(sandbox, `before-after${tag}`, compare(captured(sandbox, 'before'), captured(sandbox, `after${tag}`)))
    } else if (phase === 'resume') report(sandbox, 'remove-and-migrate-again', await phaseResume(sandbox, world))
    else if (phase === 'changes') {
      harnessChanges(world)
      await phaseUse(sandbox, world, `changes${tag}`)
      report(sandbox, `after-changes${tag}`, compare(captured(sandbox, `after${tag}`), captured(sandbox, `changes${tag}`)))
    } else if (phase === 'rollback') {
      await phaseUpgrade(sandbox, options.from)
      await phaseUse(sandbox, world, `rollback${tag}`)
      report(sandbox, `before-rollback${tag}`, compare(captured(sandbox, 'before'), captured(sandbox, `rollback${tag}`)))
    } else throw new Error(`unknown phase ${phase}`)
    console.log(`(${entry}: ${String(Math.round((Date.now() - started) / 1000))} s)`)
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      from: { type: 'string', default: '0.6.5' },
      root: { type: 'string', default: join(homedir(), '.cache/hf-upg/world') },
      dsh: { type: 'string' },
      'dsh-to': { type: 'string' },
      phase: { type: 'string', multiple: true },
    },
  })
  await runUpgrade({ from: values.from!, root: values.root!, dsh: values.dsh, dshTo: values['dsh-to'], phases: values.phase })
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('upgrade-matrix.ts')) {
  await main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  }).finally(() => { killContainers() })
}
