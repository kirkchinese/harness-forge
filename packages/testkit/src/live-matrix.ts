/**
 * The live matrix: real plugins of every harness, installed one after another into one sandboxed DSH profile and
 * exercised part by part through the scripted model. See `docs/contributing/live-matrix.md`.
 *
 *   pnpm live                        every plugin, on the `dsh` on PATH
 *   pnpm live --only superpowers     the plugins whose name contains the text (repeatable, comma separated)
 *   pnpm live --harness codex        one harness
 *   pnpm live --out results.md       where the tables go (default: stdout only)
 *   pnpm live --upgrade-from 0.6.5   not the plugins: a world built with that release, upgraded (`upgrade-matrix.ts`)
 *
 * Third-party code runs only inside a container (see {@link containerArgs}): the real home is not mounted, only the
 * run's root is writable, and the environment is built from nothing. Hook scripts and other plugin code run only
 * for plugins marked `code`; MCP servers only for plugins marked `mcp`: for the others the matching Harness Forge
 * row is switched off in that run's loader patch, so the parts wait as `inactive`.
 * @module @kirkchinese/harness-forge-testkit
 */
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, relative, resolve as resolvePath } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createProfile, packAll, profileDir, type Sandbox, type Session } from './dsh.ts'
import { parseEvents } from './helpers.ts'
import { isAuxiliary, requestText, startScriptedLlm, systemText, toolNames, type MessagesRequest, type Policy, type Reply } from './mock-llm.ts'

const HOME = homedir()
const DOCKER_IMAGE = 'python:3.12-slim'
/** The address of the Docker bridge on the host: where a container reaches the scripted model. */
const BRIDGE = '172.17.0.1'
const PROFILE = 'e2e'

/** Checkouts the matrix reads (read-only inside the container). */
/** Language servers installed from npm on the host (`npm install typescript-language-server typescript pyright` there), read-only in the container and on its PATH. */
const TOOLS = join(HOME, '.cache/hf-live/tools/node_modules/.bin')

export const SOURCES = [join(HOME, '.cache/hf-uilab/src'), join(HOME, '.cache/hf-live-src'), join(HOME, '.cache/hf-live/local')]

// ---------------------------------------------------------------------------------------------------------------
// Container
// ---------------------------------------------------------------------------------------------------------------

/** The sandbox of a matrix run: a root that survives between runs, so the profile is built once. */
export function openRoot(root: string, dshVersion: string): Sandbox {
  mkdirSync(join(root, 'dsh-home'), { recursive: true })
  mkdirSync(join(root, 'home'), { recursive: true })
  return {
    root,
    dshHome: join(root, 'dsh-home'),
    home: join(root, 'home'),
    dshVersion,
    directory(name) {
      const path = join(root, 'work', name)
      rmSync(path, { recursive: true, force: true })
      mkdirSync(path, { recursive: true })
      return path
    },
    dispose() {},
  }
}

/** Where `dsh` on PATH lives: its installation, to mount read-only. */
function dshInstallation(): string[] {
  const bin = (process.env['PATH'] ?? '').split(delimiter).map(dir => join(dir, 'dsh')).find(candidate => existsSync(candidate))
  if (bin === undefined) throw new Error('`dsh` is not on PATH')
  return [dirname(bin), dirname(dirname(realpathSync(bin)))]
}

/** What a container sees of the host, read-only: the system, the toolchain and the plugin checkouts. */
function readOnlyMounts(): string[] {
  const paths = [
    '/usr', '/etc/ssl', '/etc/alternatives', '/etc/ca-certificates', '/etc/ca-certificates.conf', '/etc/passwd', '/etc/group',
    join(HOME, '.local/bin'), join(HOME, '.local/lib'), join(HOME, '.local/opt'), join(HOME, '.cache/hf-dsh'), join(HOME, '.cache/hf-live/tools'),
    ...SOURCES, ...dshInstallation(),
  ]
  return [...new Set(paths)].filter(path => existsSync(path))
}

/** The environment of a container: built from nothing, never from the host's. */
export function containerEnv(sandbox: Sandbox, extra: Record<string, string>): Record<string, string> {
  const dshBin = (process.env['PATH'] ?? '').split(delimiter).find(dir => existsSync(join(dir, 'dsh'))) ?? ''
  return {
    PATH: [dshBin, TOOLS, join(HOME, '.local/bin'), '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(delimiter),
    HOME: sandbox.home,
    USERPROFILE: sandbox.home,
    LANG: 'C.UTF-8',
    TERM: 'dumb',
    DSH_HOME: sandbox.dshHome,
    DSH_AGENTS_HOME: join(sandbox.root, 'agents-home'),
    DSH_PERMISSION_MODE: 'danger-full-access',
    ...extra,
  }
}

/** `docker run` arguments for one command in the box. */
export function containerArgs(sandbox: Sandbox, name: string, cwd: string, env: Record<string, string>, command: readonly string[]): string[] {
  return [
    'run', '--rm', '--name', name, '--user', `${String(process.getuid?.() ?? 1000)}:${String(process.getgid?.() ?? 1000)}`,
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=4096', '--memory=8g',
    '--entrypoint', '/usr/bin/env',
    ...readOnlyMounts().flatMap(path => ['-v', `${path}:${path}:ro`]),
    '-v', `${sandbox.root}:${sandbox.root}`,
    '-w', cwd,
    ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    DOCKER_IMAGE, ...command,
  ]
}

interface Finished {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

let counter = 0
const live = new Set<string>()

/** Kill every container this run started. */
export function killContainers(): void {
  for (const name of live) {
    try { execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' }) } catch { /* gone already */ }
  }
  live.clear()
}

/** Run a command in the box; the container is removed when it outlives `timeoutMs`. */
export function runInBox(sandbox: Sandbox, command: readonly string[], options: { cwd: string; env?: Record<string, string>; timeoutMs: number }): Promise<Finished> {
  const name = `hfm-${String(process.pid)}-${String(counter++)}`
  live.add(name)
  return new Promise((resolvePromise, reject) => {
    const child = spawn('docker', containerArgs(sandbox, name, options.cwd, containerEnv(sandbox, options.env ?? {}), command), { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    const timer = setTimeout(() => {
      timedOut = true
      try { execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' }) } catch { /* gone already */ }
    }, options.timeoutMs)
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      live.delete(name)
      resolvePromise({ code: timedOut ? null : code, stdout, stderr: timedOut ? `${stderr}\n[timed out after ${String(options.timeoutMs)} ms]` : stderr })
    })
  })
}

/** One headless session of the profile against a scripted model, in the box. */
export interface BoxSpec {
  readonly name: string
  readonly task: string
  readonly policy: Policy
  readonly preload?: readonly string[]
  readonly cwd?: string
  /** Loader rows for this session (`{ id, disabled }`, `{ id, config }`). */
  readonly rows?: ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly timeoutMs?: number
  /** Extra headless arguments before the task, such as `--session-id`. */
  readonly args?: readonly string[]
}

export async function runBoxSession(sandbox: Sandbox, spec: BoxSpec): Promise<Session & { readonly ms: number }> {
  const cwd = spec.cwd ?? sandbox.directory(spec.name)
  const overlay = join(sandbox.root, `${spec.name}.overlay.json`)
  writeFileSync(overlay, JSON.stringify([{ id: 'harness-forge', config: { preload: spec.preload ?? [] } }, ...spec.rows ?? []]))
  const planes = JSON.parse(readFileSync(join(sandbox.root, 'agent-plane.json'), 'utf8')) as string[]
  const llm = await startScriptedLlm(spec.policy, BRIDGE)
  const started = Date.now()
  try {
    const result = await runInBox(sandbox, ['dsh', '--profile', PROFILE, ...[...planes, overlay].flatMap(patch => ['--patch', patch]), '--json', ...spec.args ?? [], spec.task], {
      cwd,
      timeoutMs: spec.timeoutMs ?? 300_000,
      env: { DEEPSEEK_BASE_URL: llm.baseURL, DEEPSEEK_API_KEY: 'e2e', GIT_CEILING_DIRECTORIES: dirname(cwd) },
    })
    const session = { exitCode: result.code, events: parseEvents(result.stdout), stderr: result.stderr, requests: [...llm.requests], cwd, ms: Date.now() - started }
    mkdirSync(join(sandbox.root, 'logs'), { recursive: true })
    writeFileSync(join(sandbox.root, 'logs', `${spec.name}.json`), JSON.stringify(session, null, 1))
    return session
  } finally {
    await llm.close()
  }
}

/** Build, pack and install Harness Forge into the box's profile (once per root). */
export async function ensureProfile(sandbox: Sandbox, fresh: boolean): Promise<void> {
  const ready = join(sandbox.root, 'profile-ready')
  if (existsSync(ready) && !fresh) return
  rmSync(join(sandbox.dshHome, 'profiles'), { recursive: true, force: true })
  rmSync(join(sandbox.root, 'tarballs'), { recursive: true, force: true })
  const tarballs = await packAll(sandbox)
  await createProfile(sandbox, tarballs)
  writeFileSync(ready, `${new Date().toISOString()}\n`)
}

// ---------------------------------------------------------------------------------------------------------------
// The plugins
// ---------------------------------------------------------------------------------------------------------------

export type Harness = 'claude-code' | 'codex' | 'opencode' | 'gemini-cli' | 'cursor' | 'copilot-cli' | 'kimi-code'

/** One plugin of the matrix. */
export interface Subject {
  readonly name: string
  readonly harness: Harness
  /** A checkout to install from, as the UI's Migrate does. */
  readonly local?: string
  /** What the UI's Get plugins takes (an npm package or `owner/repo`), fetched by Harness Forge itself. */
  readonly input?: string
  /** Its hook scripts and other code may run (only the repositories allowed here). */
  readonly code: boolean
  /** Its MCP servers may start (only the servers allowed here). */
  readonly mcp: boolean
  /** Where it comes from, for the table. */
  readonly origin: string
  /** How its status line is set up for the check: its own setup (the default), or the `bash -c` setting that claude-hud before 0.14 wrote. */
  readonly statusSetting?: 'bash-c'
}

const OFFICIAL = join(HOME, '.cache/hf-uilab/src/claude-plugins-official')
const OPENAI = join(HOME, '.cache/hf-live-src/openai-plugins')
const UILAB = join(HOME, '.cache/hf-uilab/src')
const LIVE = join(HOME, '.cache/hf-live-src')

/** Every plugin of the run, in a fixed order. */
export function subjects(): Subject[] {
  const list: Subject[] = []
  for (const name of existsSync(join(OFFICIAL, 'plugins')) ? readdirSync(join(OFFICIAL, 'plugins')).sort() : []) {
    list.push({ name, harness: 'claude-code', local: join(OFFICIAL, 'plugins', name), code: true, mcp: false, origin: 'anthropics/claude-plugins-official' })
  }
  list.push(
    { name: 'superpowers', harness: 'claude-code', local: join(UILAB, 'superpowers'), code: true, mcp: false, origin: 'obra/superpowers' },
    { name: 'claude-hud', harness: 'claude-code', local: join(UILAB, 'claude-hud'), code: true, mcp: false, origin: 'jarrodwatts/claude-hud' },
    { name: 'claude-hud-bash-c', harness: 'claude-code', local: join(UILAB, 'claude-hud'), code: true, mcp: false, origin: 'jarrodwatts/claude-hud', statusSetting: 'bash-c' },
    { name: 'arxiv-mcp-server', harness: 'claude-code', local: join(UILAB, 'arxiv-mcp-server'), code: false, mcp: true, origin: 'blazickjp/arxiv-mcp-server' },
    { name: 'drawio', harness: 'claude-code', local: join(UILAB, 'drawio-mcp/plugins/claude-code'), code: false, mcp: true, origin: 'jgraph/drawio-mcp' },
    { name: 'chrome-devtools-mcp', harness: 'claude-code', local: join(UILAB, 'chrome-devtools-mcp'), code: false, mcp: true, origin: 'ChromeDevTools/chrome-devtools-mcp' },
  )
  for (const name of ['zotero', 'superpowers', 'figma', 'vercel', 'zoom', 'build-macos-apps', 'expo', 'notion', 'life-science-research', 'cloudflare', 'defense-factory', 'build-ios-apps', 'github', 'game-studio', 'product-design']) {
    list.push({ name: `codex:${name}`, harness: 'codex', local: join(OPENAI, 'plugins', name), code: false, mcp: name === 'zotero', origin: 'openai/plugins' })
  }
  for (const name of ['oh-my-opencode', '@tarquinen/opencode-dcp', 'opencode-wakatime', '@mohak34/opencode-notifier', 'opencode-pty', '@ramtinj95/opencode-tokenscope', '@franlol/opencode-md-table-formatter']) {
    list.push({ name: `opencode:${name}`, harness: 'opencode', input: name, code: true, mcp: false, origin: `npm ${name}` })
  }
  list.push(
    { name: 'gemini:superpowers', harness: 'gemini-cli', local: join(UILAB, 'superpowers'), code: true, mcp: false, origin: 'obra/superpowers' },
    { name: 'gemini:chrome-devtools-mcp', harness: 'gemini-cli', local: join(UILAB, 'chrome-devtools-mcp'), code: false, mcp: true, origin: 'ChromeDevTools/chrome-devtools-mcp' },
    { name: 'gemini:drawio-mcp', harness: 'gemini-cli', local: join(UILAB, 'drawio-mcp'), code: false, mcp: true, origin: 'jgraph/drawio-mcp' },
    { name: 'gemini:clairvoyance', harness: 'gemini-cli', local: join(LIVE, 'clairvoyance'), code: false, mcp: false, origin: 'codybrom/clairvoyance' },
    { name: 'gemini:gemini-skills', harness: 'gemini-cli', local: join(LIVE, 'gemini-skills'), code: false, mcp: false, origin: 'buildatscale-tv/gemini-skills' },
  )
  // Cursor, Copilot CLI and Kimi Code: real plugins of public repositories. No hook or server of them runs (`code` and `mcp` off).
  const cursor = (name: string): Subject => ({ name: `cursor:${name}`, harness: 'cursor', local: join(LIVE, 'cursor-plugins', name), code: false, mcp: false, origin: 'cursor/plugins' })
  list.push(...['teaching', 'continual-learning', 'cursor-team-kit', 'create-plugin', 'ralph-loop'].map(cursor))
  list.push(
    { name: 'copilot:build-perf-cpp', harness: 'copilot-cli', local: join(LIVE, 'copilot-plugins/plugins/build-perf-cpp'), code: false, mcp: false, origin: 'github/copilot-plugins' },
    { name: 'copilot:copilot-cli-quickstart', harness: 'copilot-cli', local: join(LIVE, 'skills-hub/plugins/copilot-cli-quickstart'), code: false, mcp: false, origin: 'samueltauil/skills-hub' },
    { name: 'copilot:open-code-review', harness: 'copilot-cli', local: join(LIVE, 'open-code-review/plugins/open-code-review'), code: false, mcp: false, origin: 'alibaba/open-code-review' },
    { name: 'copilot:modern-web-guidance', harness: 'copilot-cli', local: join(LIVE, 'modern-web-guidance'), code: false, mcp: false, origin: 'GoogleChrome/modern-web-guidance' },
    { name: 'copilot:neon-postgres', harness: 'copilot-cli', local: join(LIVE, 'agent-skills'), code: false, mcp: false, origin: 'neondatabase/agent-skills' },
    { name: 'kimi:modern-web-guidance', harness: 'kimi-code', local: join(LIVE, 'modern-web-guidance'), code: false, mcp: false, origin: 'GoogleChrome/modern-web-guidance' },
    { name: 'kimi:neon-postgres', harness: 'kimi-code', local: join(LIVE, 'agent-skills'), code: false, mcp: false, origin: 'neondatabase/agent-skills' },
    { name: 'kimi:kimi-computer-use', harness: 'kimi-code', local: join(LIVE, 'kimi-computer-use'), code: false, mcp: false, origin: 'songkeys/kimi-computer-use' },
    { name: 'kimi:kimi-mcp-hub', harness: 'kimi-code', local: join(LIVE, 'kimi-mcp-hub'), code: false, mcp: false, origin: 'KalimeroMK/kimi-mcp-hub' },
    { name: 'kimi:org-standards', harness: 'kimi-code', local: join(LIVE, 'kimi-code/examples/managed-policy/plugins/org-standards'), code: false, mcp: false, origin: 'MoonshotAI/kimi-code' },
  )
  return list
}

/** The loader rows a run switches off for this plugin: the ones that would run code that is not allowed here. */
function rowsFor(subject: Subject): Array<{ id: string; disabled: true }> {
  return [
    ...subject.code ? [] : ['harness-forge-hooks', 'harness-forge-mods', 'harness-forge-opencode'],
    ...subject.mcp ? [] : ['harness-forge-mcp'],
  ].map(id => ({ id, disabled: true as const }))
}

// ---------------------------------------------------------------------------------------------------------------
// Reading what a session left
// ---------------------------------------------------------------------------------------------------------------

/** One record of a session log. */
interface Record_ {
  readonly type: string
  readonly data?: Record<string, any>
  readonly [key: string]: any
}

/** The records of a session, from its compressed log (the host's `zstd` reads frames Node's zlib stops after). */
export function readLog(sandbox: Sandbox, sessionId: string): Record_[] {
  const sessions = join(sandbox.dshHome, 'sessions')
  for (const dir of existsSync(sessions) ? readdirSync(sessions) : []) {
    const file = join(sessions, dir, sessionId, 'session.v4.jsonl.zstd')
    if (existsSync(file)) {
      return execFileSync('zstd', ['-dc', file], { maxBuffer: 1 << 30 }).toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Record_)
    }
  }
  return []
}

function sessionIdOf(session: Session): string | undefined {
  return session.events.find(event => event.type === 'session')?.['sessionId'] as string | undefined
}

/** The text of a message's content blocks. */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((block: any) => typeof block?.text === 'string' ? block.text : '').join('\n')
}

function readJson<T = any>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

/** A `lab_dump` file: `{ ok, value }` or `{ ok: false, error }`. */
function dumped(sandbox: Sandbox, subject: string, name: string): { ok: boolean; value?: any; error?: string } | undefined {
  return readJson(join(sandbox.root, 'dump', slug(subject), `${name}.json`))
}

export function slug(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/gu, '_')
}

/** The skill lines of the catalog the model sees at the start of a session. */
export function catalogOf(request: MessagesRequest): string[] {
  const text = requestText(request)
  const start = text.indexOf('<available_skills>')
  if (start < 0) return []
  const end = text.indexOf('</available_skills>', start)
  return [...text.slice(start, end).matchAll(/^- `([^`]+)`:/gmu)].map(match => match[1]!)
}

// ---------------------------------------------------------------------------------------------------------------
// Scripts for the scripted model
// ---------------------------------------------------------------------------------------------------------------

/** What the model sends the delegated agent, and what the agent answers. */
const AGENT_PROBE = 'HF-AGENT-PROBE'
const AGENT_DONE = 'HF-AGENT-DONE'
const REMOTE = 'harnessCompat'

/** A step: the reply to the next request; `null` to skip it; `{ repeat }` to answer and stay on it. */
export type Step = Reply | ((request: MessagesRequest) => Reply | null | { readonly repeat: Reply })

/** The delegated agent's own requests: no assistant turn yet, and the probe in its task. */
function isChild(request: MessagesRequest): boolean {
  return !(request.messages ?? []).some(message => message.role === 'assistant') && requestText(request).includes(AGENT_PROBE) && !isAuxiliary(request)
}

/** Answer the main agent's requests with the steps in order, the delegated agent with its closing word, then "Done.". */
export function script(steps: readonly Step[]): Policy {
  let index = 0
  return (request) => {
    if (isAuxiliary(request)) return undefined
    if (isChild(request)) return { text: AGENT_DONE }
    while (index < steps.length) {
      const step = steps[index]!
      const out = typeof step === 'function' ? step(request) : step
      if (out === null) { index++; continue }
      if ('repeat' in out) return out.repeat
      index++
      return out
    }
    return undefined
  }
}

export const call = (name: string, input: Record<string, unknown>): Reply => ({ tools: [{ name, input }] })

/** One `harnessCompat` call whose whole result goes to `<root>/dump/<subject>/<name>.json`. */
function dump(sandbox: Sandbox, subject: string, name: string, method: string, request: Record<string, unknown> = {}): Reply {
  return call('lab_dump', { namespace: REMOTE, method, request, file: join(sandbox.root, 'dump', slug(subject), `${name}.json`) })
}

/** The text of the request's last message. */
export function lastText(request: MessagesRequest): string {
  const last = request.messages?.at(-1)
  return last === undefined ? '' : requestText({ messages: [last] })
}

/** Session 1: install the way the UI does, then read the overview and diagnostics. */
function installSteps(sandbox: Sandbox, subject: Subject): Step[] {
  const where = (name: string, method: string, request: Record<string, unknown> = {}): Reply => dump(sandbox, subject.name, name, method, request)
  const install: Step[] = subject.local !== undefined
    ? [where('s1-install', 'installPlugin', { path: subject.local, source: subject.harness })]
    : [
        where('s1-open', 'remoteOpen', { input: subject.input }),
        where('s1-prepare', 'remotePrepare', { input: subject.input }),
        (request) => {
          // The token sits in the head of the dump's answer, which is a JSON string itself: its quotes are escaped.
          const token = /token\\*"\s*:\s*\\*"([0-9a-f]+)/u.exec(lastText(request))?.[1]
          return token === undefined ? null : where('s1-install', 'remoteInstall', { token })
        },
      ]
  return [...install, where('s1-overview', 'overview'), where('s1-diagnostics', 'diagnostics')]
}

/** What session 2 is going to try, and what it needs to judge it. */
interface UsePlan {
  readonly skills: readonly string[]
  /** How many of them only the user can invoke (`disable-model-invocation: true`): the model's catalog leaves them out. */
  readonly userOnlySkills: number
  readonly commands: ReadonlyArray<{ readonly name: string; readonly marker: string; readonly skipped?: string }>
  readonly agent?: { readonly presetId: string; readonly excerpt?: string }
  readonly battery: boolean
  readonly workdir: string
  readonly mcpExpected: boolean
  /** A file for the language server of the plugin to read, by extension. */
  readonly lsp?: { readonly file: string; readonly content: string }
  /** The plugin brings a status line. */
  readonly statusLine: boolean
  /** Where the plugin is installed, for the setup its status line asks the person to run. */
  readonly root: string
  /** An OpenCode plugin: the tools it registers are tried, and the diagnostics of its host read. */
  readonly opencode: boolean
  /** The tools a session offers before the plugin is installed. */
  readonly baselineTools: readonly string[]
}

/** Components of the plugin as the ledger recorded them. */
interface RecordedComponent {
  readonly kind: string
  readonly name: string
  readonly path?: string
}

/**
 * Placeholders a command takes its arguments by: `$ARGUMENTS`, `$ARGUMENTS[n]`, `$n` (counted from 0, anywhere in the text, code
 * included) and Gemini's `{{args}}` (https://code.claude.com/docs/en/skills#pass-arguments-to-skills). With no argument at its
 * position an unnamed `$n` stays as written, so only the first two kinds can be left over in an expansion.
 */
function argumentPlaceholders(text: string): string[] {
  return [...new Set(text.match(/\$ARGUMENTS(?:\[\d+\])?|\$\d+\b|\{\{\s*args\s*\}\}/gu) ?? [])]
}

const SHELL_INJECTION = /(^|\s)!`[^`\n]+`|^```!/mu

/** The first words of an agent's instructions (Markdown after the front matter), to find them in its system prompt. */
function excerptOf(file: string): string | undefined {
  if (!existsSync(file)) return undefined
  const body = readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()
  const line = body.split(/\r?\n/u).map(item => item.trim()).find(item => item.length >= 24)
  return line?.slice(0, 48)
}

/** The first extension a plugin's language server handles (`.lsp.json` or `plugin.json`), with a file of it to open. */
function lspProbe(root: string, components: readonly RecordedComponent[], workdir: string): { lsp?: { file: string; content: string } } {
  if (!components.some(component => component.name.startsWith('lsp-server'))) return {}
  const samples: Record<string, string> = { '.ts': 'export function alpha(): number { return 1 }\n', '.py': 'def alpha():\n    return 1\n' }
  for (const file of ['.lsp.json', '.claude-plugin/plugin.json']) {
    const json = readJson<any>(join(root, file))
    const servers = file === '.lsp.json' ? json : json?.lspServers
    const extension = Object.values<any>(servers ?? {}).flatMap(server => Object.keys(server?.extensionToLanguage ?? {}))[0]
    if (typeof extension === 'string') return { lsp: { file: join(workdir, `hf-lsp${extension}`), content: samples[extension] ?? 'alpha\n' } }
  }
  return {}
}

function planUse(subject: Subject, install: any, record: any, workdir: string, baselineTools: readonly string[]): UsePlan {
  const components: RecordedComponent[] = record?.components ?? []
  const root: string = record?.root ?? subject.local ?? ''
  const commands = ((install?.commands ?? []) as string[]).map((name, index) => {
    const source = components.find(component => component.kind === 'command' && component.name === name)
    const file = source?.path === undefined ? undefined : join(root, source.path)
    const injects = file !== undefined && existsSync(file) && SHELL_INJECTION.test(readFileSync(file, 'utf8'))
    return { name, marker: `HFARG${String(index)}K`, ...!subject.code && injects ? { skipped: 'its body runs shell commands (plugin code is not allowed here)' } : {} }
  })
  const agent = (install?.agents as Array<{ presetId: string; name: string }> | undefined)?.[0]
  const agentFile = agent === undefined ? undefined : components.find(component => component.kind === 'agent' && (component.name === agent.name || `${String(record?.name)}-${component.name}` === agent.presetId || component.name === agent.presetId))
  const hookEvents = ((record?.mounts ?? []) as Array<{ kind: string; events?: string[] }>).filter(mount => mount.kind === 'hooks').flatMap(mount => mount.events ?? [])
  return {
    skills: components.filter(component => component.kind === 'skill').map(component => component.name),
    userOnlySkills: components.filter(component => component.kind === 'skill' && component.path !== undefined && existsSync(join(root, component.path)) && /^disable-model-invocation:\s*true\s*$/mu.test(readFileSync(join(root, component.path), 'utf8').split(/^---\s*$/mu)[1] ?? '')).length,
    commands,
    ...agent !== undefined ? { agent: { presetId: agent.presetId, ...agentFile?.path !== undefined && excerptOf(join(root, agentFile.path)) !== undefined ? { excerpt: excerptOf(join(root, agentFile.path))! } : {} } } : {},
    battery: subject.code && hookEvents.length > 0,
    workdir,
    mcpExpected: subject.mcp && components.some(component => component.kind === 'mcp'),
    ...lspProbe(root, components, workdir),
    statusLine: components.some(component => component.kind === 'ui' && component.name === 'statusline'),
    root,
    opencode: subject.harness === 'opencode' && subject.code,
    baselineTools,
  }
}

/** Session 2: every part of the plugin once, then the overview and diagnostics. */
function useSteps(sandbox: Sandbox, subject: Subject, plan: UsePlan, baselineSkills: ReadonlySet<string>): Step[] {
  const steps: Step[] = []
  if (plan.mcpExpected) {
    let waited = 0
    steps.push((request) => {
      if (toolNames(request).some(name => name.startsWith('mcp__')) || waited >= 60) return null
      waited++
      return { repeat: call('bash', { command: 'sleep 5', description: 'Wait for the MCP servers' }) }
    })
  }
  // Every skill the catalog lists beyond a fresh profile's, by the name the model sees (a duplicate carries a suffix of DSH's own).
  let queue: string[] | undefined
  steps.push((request) => {
    queue ??= catalogOf(request).filter(name => !baselineSkills.has(name))
    const next = queue.shift()
    return next === undefined ? null : { repeat: call('skill', { name: next }) }
  })
  for (const command of plan.commands) if (command.skipped === undefined) steps.push(call('lab_command', { line: `/${command.name} ${command.marker} ${command.marker}B` }))
  if (plan.agent !== undefined) {
    steps.push(call('agent', { description: 'Probe the agent', prompt: `${AGENT_PROBE}: answer with one word.`, agent_preset: plan.agent.presetId }))
    // The completion notice is delivered to the parent by itself; waiting is only for one that has not come yet.
    steps.push(request => toolNames(request).includes('wait_agent') && !requestText(request).includes(AGENT_DONE) ? call('wait_agent', { timeout_ms: 60_000 }) : null)
  }
  if (plan.battery) {
    const file = join(plan.workdir, 'hf-probe.txt')
    steps.push(
      call('bash', { command: 'echo HF-BASH-PROBE', description: 'Print a word' }),
      call('write', { file_path: file, content: 'hf probe\n' }),
      call('edit', { file_path: file, old_string: 'probe', new_string: 'PROBE' }),
      call('read', { file_path: file }),
      call('read', { file_path: join(plan.workdir, 'hf-missing.txt') }),
      call('glob', { pattern: '*.txt', path: plan.workdir }),
      call('grep', { pattern: 'PROBE', path: plan.workdir }),
    )
  }
  if (plan.mcpExpected) {
    steps.push((request) => {
      const tools = (request.tools ?? []).filter(tool => tool.name.startsWith('mcp__'))
      const readOnly = tools.find(tool => /__(list|get|search)_[a-z_]*$/u.test(tool.name) && ((tool.input_schema as { required?: string[] } | undefined)?.required ?? []).length === 0)
      return readOnly === undefined ? null : call(readOnly.name, {})
    })
  }
  if (plan.opencode) steps.push(...opencodeSteps(plan))
  if (plan.statusLine) {
    // "Plugins can't set statusLine themselves": the person runs the plugin's own setup (claude-hud's `hud install`), which writes
    // ~/.claude/settings.json; the run's home is shared, so that is undone after the line was read.
    steps.push(
      // Its launcher runs the newest copy in Claude Code's plugin cache, where the plugin lives when a person installs it there.
      call('bash', { command: `mkdir -p "$HOME/.claude/plugins/cache/claude-hud/claude-hud" && ln -sfn ${plan.root} "$HOME/.claude/plugins/cache/claude-hud/claude-hud/0.0.0"`, description: 'Put the plugin where Claude Code keeps it' }),
      subject.statusSetting === 'bash-c'
        ? call('write', { file_path: join(sandbox.home, '.claude', 'settings.json'), content: JSON.stringify({ statusLine: { type: 'command', command: `bash -c 'plugin_dir=$(ls -d "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/claude-hud/claude-hud/*/ 2>/dev/null | tail -1); exec "/usr/bin/node" "\${plugin_dir}dist/index.js"'` } }) })
        : call('bash', { command: `node ${plan.root}/hud.mjs install`, description: 'Run the status line setup of the plugin' }),
      // Nothing of the person's Claude Code settings is migrated: the plugin alone has to be enough once its setup has run.
      call('bash', { command: 'sleep 3', description: 'Let the status line settle' }),
    )
  }
  if (plan.statusLine) steps.push(call('lab_remote', { namespace: REMOTE, method: 'adapterRead', request: { adapter: 'harness-forge-statusline', session: '$SESSION', wait: true, columns: 80 } }))
  if (plan.statusLine) steps.push(call('bash', { command: 'rm -rf "$HOME/.claude/settings.json"* "$HOME/.claude/plugins/claude-hud" "$HOME/.claude/plugins/cache/claude-hud"', description: 'Undo the status line setup' }))
  if (plan.lsp !== undefined) {
    // A language server runs the folder's code, so the folder is trusted first, as a person does in Harness Forge → Overview.
    steps.push(
      call('lab_remote', { namespace: REMOTE, method: 'trustWorkspace', request: { cwd: plan.workdir, trusted: true } }),
      call('write', { file_path: plan.lsp.file, content: plan.lsp.content }),
      call('LSP', { operation: 'documentSymbol', filePath: plan.lsp.file }),
    )
  }
  steps.push(dump(sandbox, subject.name, 's2-overview', 'overview'), dump(sandbox, subject.name, 's2-diagnostics', 'diagnostics'))
  return steps
}

/** The tools an OpenCode plugin registered, as the model sees them: the request's tools beyond a fresh session's. */
function addedTools(request: MessagesRequest, plan: UsePlan): string[] {
  return toolNames(request).filter(name => !plan.baselineTools.includes(name))
}

/**
 * What a person would ask of an OpenCode plugin's tools: every tool it registered is called once with no arguments (a tool must answer,
 * even to refuse); opencode-pty's are driven for real: a shell in a terminal is started, read, written to, read again, listed, killed.
 */
function opencodeSteps(plan: UsePlan): Step[] {
  let queue: string[] | undefined
  let id: string | undefined
  const pty = (tool: string, input: (id: string) => Record<string, unknown>): Step => (request) => {
    if (!toolNames(request).includes(tool)) return null
    if (id === undefined) return null
    return call(tool, input(id))
  }
  const sleep: Step = (request) => {
    if (id === undefined) id = /pty_[0-9a-f]+/u.exec(lastText(request))?.[0]
    return id === undefined ? null : call('bash', { command: 'sleep 2', description: 'Let the terminal answer' })
  }
  return [
    (request) => {
      queue ??= addedTools(request, plan).filter(name => !name.startsWith('pty_'))
      const next = queue.shift()
      return next === undefined ? null : { repeat: call(next, {}) }
    },
    (request) => toolNames(request).includes('pty_spawn')
      ? call('pty_spawn', { command: 'bash', args: ['-c', 'echo HF-PTY-READY; read line; echo HF-PTY-GOT:$line; sleep 300'], title: 'HF probe', description: 'HF probe' })
      : null,
    sleep,
    pty('pty_read', terminal => ({ id: terminal })),
    pty('pty_write', terminal => ({ id: terminal, data: 'hello\n' })),
    sleep,
    pty('pty_read', terminal => ({ id: terminal })),
    (request) => toolNames(request).includes('pty_list') ? call('pty_list', {}) : null,
    pty('pty_kill', terminal => ({ id: terminal, cleanup: true })),
    (request) => toolNames(request).includes('pty_list') ? call('pty_list', {}) : null,
  ]
}

/** Session 3: remove the plugin and read what is left. */
function removeSteps(sandbox: Sandbox, subject: Subject, pluginId: string): Step[] {
  const where = (name: string, method: string, request: Record<string, unknown> = {}): Reply => dump(sandbox, subject.name, name, method, request)
  return [
    where('s3-data-before', 'pluginData', { id: pluginId }),
    where('s3-remove', 'removePlugin', { id: pluginId }),
    where('s3-overview', 'overview'),
    where('s3-diagnostics', 'diagnostics'),
    where('s3-data-after', 'pluginData', { id: pluginId }),
  ]
}

// ---------------------------------------------------------------------------------------------------------------
// Judging
// ---------------------------------------------------------------------------------------------------------------

export type Status = 'ok' | 'fail' | 'skip' | 'none'

/** One area's verdict: `none` when the plugin has no such part, `skip` when the run did not exercise it on purpose. */
export interface Check {
  status: Status
  detail: string
}

/** A defect found, with a code that groups the same cause across plugins. */
export interface Problem {
  readonly code: string
  readonly detail: string
}

export interface Result {
  name: string
  harness: Harness
  origin: string
  version?: string
  pluginId?: string
  parts: Record<string, number>
  states: Record<string, number>
  install: Check
  skills: Check
  commands: Check
  agents: Check
  hooks: Check
  mcp: Check
  /** The language server and the status line, when the plugin brings them. */
  other: Check
  remove: Check
  verdict: 'works' | 'installs only' | 'partial' | 'fails' | 'not run'
  notes: string[]
  problems: Problem[]
  seconds: number
  dsh: string
}

const none = (): Check => ({ status: 'none', detail: '' })

function emptyResult(subject: Subject, dsh: string): Result {
  return { name: subject.name, harness: subject.harness, origin: subject.origin, parts: {}, states: {}, install: none(), skills: none(), commands: none(), agents: none(), hooks: none(), mcp: none(), other: none(), remove: none(), verdict: 'not run', notes: [], problems: [], seconds: 0, dsh }
}

/** Harness variables a harness resolves in a plugin's text, which must not reach the model as written. */
const HARNESS_VARIABLES = /\$\{(?:CLAUDE_[A-Z_]+|PLUGIN_ROOT|PLUGIN_DATA|CODEX_[A-Z_]+|user_config\.[A-Za-z0-9_]+|extensionPath|workspacePath|pathSeparator|\/)\}|\{\{\s*(?:args|plugin_root|extension_path)\s*\}\}/gu

/** Relative paths a skill names for its own files. */
const FILE_REFERENCE = /(?:^|[\s`("'])((?:\.{1,2}\/)?(?:scripts|references|reference|assets|templates|resources|examples|prompts|docs|agents|bin|lib)\/[A-Za-z0-9_.@/+-]+\.[A-Za-z0-9]+)(?=$|[\s`)"',.;:])/gu

/** The skill text the model got, from the log. */
function toolOutput(records: readonly Record_[]): Map<string, { text: string; error: boolean }> {
  const out = new Map<string, { text: string; error: boolean }>()
  for (const record of records) {
    if (record.type !== 'tool/result') continue
    const message = record.data?.['message']
    out.set(String(message?.toolCallId), { text: contentText(message?.content), error: message?.isError === true })
  }
  return out
}

/** The `tool/call` records of a tool, in order. */
function toolCalls(records: readonly Record_[], name: string): Array<{ callId: string; input: any }> {
  return records.filter(record => record.type === 'tool/call' && record.data?.['name'] === name)
    .map(record => ({ callId: String(record.data?.['callId']), input: JSON.parse(String(record.data?.['arguments'] ?? '{}')) as unknown }))
}

/** The relative paths of every file under a plugin (bounded), to tell a reference to another skill's file from a dangling one. */
function fileIndex(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 6 || found.length > 20_000) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path, depth + 1)
      else found.push(relative(root, path))
    }
  }
  try { walk(root, 0) } catch { /* unreadable: nothing indexed */ }
  return found
}

/** A skill's text as the model got it: the host's `<skill_content>` block, or the raw envelope (`{ name, provider, resourceBase, content }`) some skills come back as. */
function skillText(output: string): { text: string; base?: string; envelope: boolean } | undefined {
  if (output.includes('<skill_content')) return { text: output, ...(/Base directory for this skill: (\S+)/u.exec(output)?.[1] !== undefined ? { base: /Base directory for this skill: (\S+)/u.exec(output)![1]! } : {}), envelope: false }
  try {
    const value = JSON.parse(output) as { content?: unknown; resourceBase?: { path?: string } }
    if (typeof value.content === 'string') return { text: value.content, ...(value.resourceBase?.path !== undefined ? { base: value.resourceBase.path } : {}), envelope: true }
  } catch { /* not an envelope */ }
  return undefined
}

function judgeSkills(plan: UsePlan, records: readonly Record_[], root: string, declaresOptions: boolean, result: Result): Check {
  if (plan.skills.length === 0) return none()
  const outputs = toolOutput(records)
  const calls = toolCalls(records, 'skill')
  const failures: string[] = []
  const index = fileIndex(root)
  let loaded = 0
  let userOnly = 0
  let envelopes = 0
  const dangling: string[] = []
  for (const call_ of calls) {
    const name = String((call_.input as { name?: string }).name)
    const output = outputs.get(call_.callId)
    if (output?.error === true && output.text.includes('not available for model invocation')) { userOnly++; continue }
    const skill = output === undefined || output.error ? undefined : skillText(output.text)
    if (skill === undefined) {
      failures.push(`${name}: did not load (${(output?.text ?? 'no result').replace(/\s+/gu, ' ').slice(0, 100)})`)
      result.problems.push({ code: 'skill-not-loaded', detail: `${name}: ${(output?.text ?? 'no result').replace(/\s+/gu, ' ').slice(0, 160)}` })
      continue
    }
    loaded++
    if (skill.envelope) envelopes++
    const { text, base } = skill
    const unresolved = [...new Set((text.match(HARNESS_VARIABLES) ?? []).filter(variable => declaresOptions || !variable.startsWith('${user_config.')))]
    if (unresolved.length > 0) {
      failures.push(`${name}: unresolved ${unresolved.slice(0, 3).join(' ')}`)
      result.problems.push({ code: 'skill-unresolved-variable', detail: `${name}: ${unresolved.join(' ')}` })
    }
    const missing = new Set<string>()
    for (const match of text.matchAll(FILE_REFERENCE)) {
      const reference = match[1]!
      const tail = reference.replace(/^(?:\.{1,2}\/)+/u, '')
      // A folder of the skill's own with a file it lacks, which no other part of the plugin has either: a reference to another skill's file, or to the user's project, is not dangling.
      const hasFolder = base !== undefined && existsSync(join(base, tail.split('/')[0]!))
      const exists = (base !== undefined && existsSync(join(base, reference))) || existsSync(join(root, reference)) || index.some(path => path === tail || path.endsWith(`/${tail}`))
      if (hasFolder && !exists) missing.add(reference)
    }
    for (const match of text.matchAll(new RegExp(`${root.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}/[A-Za-z0-9_.@/+-]+`, 'gu'))) {
      const path = match[0].replace(/[.,;:]+$/u, '')
      // A file missing from a folder the plugin has; a folder it never had is an example in the text.
      if (!existsSync(path) && existsSync(dirname(path))) missing.add(path)
    }
    // The plugin's own text names a file it does not ship (often an example in its documentation): the plugin's, not Forge's, so it does not fail the check.
    if (missing.size > 0) {
      dangling.push(`${name}: ${[...missing].slice(0, 2).join(', ')}`)
      result.problems.push({ code: 'skill-missing-path', detail: `${name}: ${[...missing].join(', ')}` })
    }
  }
  const expected = plan.skills.length - plan.userOnlySkills
  if (calls.length < expected) {
    failures.push(`only ${String(calls.length)} of the ${String(expected)} skills reached the model's catalog`)
    result.problems.push({ code: 'skill-not-listed', detail: `${String(calls.length)} of ${String(expected)} skills in the catalog` })
  }
  if (envelopes > 0) {
    result.notes.push(`${String(envelopes)} skill${envelopes === 1 ? '' : 's'} came back as the raw envelope ({"name","provider","resourceBase","content"}) instead of a <skill_content> block`)
    result.problems.push({ code: 'skill-result-envelope', detail: `${String(envelopes)} skill(s) returned the raw envelope` })
  }
  userOnly += plan.userOnlySkills
  const detail = `${String(loaded)}/${String(calls.length - (userOnly - plan.userOnlySkills))} loaded${userOnly > 0 ? `, ${String(userOnly)} only for the user (disable-model-invocation)` : ''}${dangling.length > 0 ? `; names files the plugin lacks (its own text): ${dangling.slice(0, 2).join('; ')}` : ''}`
  return failures.length === 0 ? { status: loaded > 0 ? 'ok' : 'skip', detail } : { status: 'fail', detail: `${detail}; ${failures.slice(0, 4).join('; ')}` }
}

/** What the model was shown as user text, in order (a command's expansion is one of these). */
function userTexts(records: readonly Record_[]): string[] {
  return records.filter(record => record.type === 'user/message').map(record => contentText(record.data?.['content']))
}

function judgeCommands(plan: UsePlan, records: readonly Record_[], root: string, components: readonly RecordedComponent[], result: Result): Check {
  if (plan.commands.length === 0) return none()
  const outputs = toolOutput(records)
  const calls = toolCalls(records, 'lab_command')
  const users = userTexts(records)
  const failures: string[] = []
  let good = 0
  let skipped = 0
  const droppedArgument: string[] = []
  for (const command of plan.commands) {
    if (command.skipped !== undefined) { skipped++; continue }
    const call_ = calls.find(item => String((item.input as { line?: string }).line).startsWith(`/${command.name} `))
    const output = call_ === undefined ? undefined : outputs.get(call_.callId)
    if (output === undefined || output.error || output.text.includes('unknown-command')) {
      failures.push(`${command.name}: not dispatched (${(output?.text ?? 'no call').slice(0, 80)})`)
      result.problems.push({ code: 'command-not-dispatched', detail: `${command.name}: ${(output?.text ?? 'no call').slice(0, 160)}` })
      continue
    }
    const expansion = users.find(text => text.includes(command.marker) || text.includes(`${command.marker}B`))
    const source = components.find(component => component.kind === 'command' && component.name === command.name)
    const body = source?.path !== undefined && existsSync(join(root, source.path)) ? readFileSync(join(root, source.path), 'utf8') : ''
    // `$2` and up have no argument to take: the run gave two.
    const takesArguments = argumentPlaceholders(body).some(placeholder => !/^\$(?:[2-9]|\d{2,})$/u.test(placeholder) && !/^\$ARGUMENTS\[(?:[2-9]|\d{2,})\]$/u.test(placeholder))
    if (expansion === undefined) {
      if (takesArguments) {
        failures.push(`${command.name}: argument not expanded`)
        result.problems.push({ code: 'command-argument-not-expanded', detail: `${command.name} takes arguments but the model never saw the one given` })
      } else if (/"kind":"(?:error|failed)"/u.test(output.text)) {
        failures.push(`${command.name}: ${output.text.slice(0, 80)}`)
      } else {
        good++
        droppedArgument.push(command.name)
      }
      continue
    }
    const leftover = argumentPlaceholders(expansion).filter(placeholder => placeholder.startsWith('$ARGUMENTS') || placeholder.startsWith('{{'))
    const variables = [...new Set(expansion.match(HARNESS_VARIABLES) ?? [])]
    if (leftover.length + variables.length > 0) {
      failures.push(`${command.name}: unresolved ${[...leftover, ...variables].slice(0, 3).join(' ')}`)
      result.problems.push({ code: 'command-unresolved-variable', detail: `${command.name}: ${[...leftover, ...variables].join(' ')}` })
    } else {
      good++
    }
  }
  if (droppedArgument.length > 0) {
    result.notes.push(`${String(droppedArgument.length)} command${droppedArgument.length === 1 ? '' : 's'} without a placeholder: the argument given is not appended`)
    result.problems.push({ code: 'command-argument-dropped', detail: `${droppedArgument.slice(0, 3).join(', ')}: no $ARGUMENTS in the body, and the model never saw the argument (Claude Code appends "ARGUMENTS: …")` })
  }
  const detail = `${String(good)}/${String(plan.commands.length - skipped)} expanded${skipped > 0 ? `, ${String(skipped)} not run (shell in body)` : ''}`
  return failures.length === 0 ? { status: good === 0 && skipped > 0 ? 'skip' : 'ok', detail } : { status: 'fail', detail: `${detail}; ${failures.slice(0, 4).join('; ')}` }
}

function judgeAgent(plan: UsePlan, session: Session, records: readonly Record_[], result: Result): Check {
  if (plan.agent === undefined) return none()
  const outputs = toolOutput(records)
  const delegated = toolCalls(records, 'agent')[0]
  const answer = delegated === undefined ? undefined : outputs.get(delegated.callId)
  if (answer === undefined || answer.error) {
    const detail = `the delegation failed: ${(answer?.text ?? 'no agent call').replace(/\s+/gu, ' ').slice(0, 200)}`
    result.problems.push({ code: 'agent-not-delegated', detail: `${plan.agent.presetId}: ${detail}` })
    return { status: 'fail', detail }
  }
  const child = session.requests.find(isChild)
  if (child === undefined) {
    result.problems.push({ code: 'agent-never-ran', detail: plan.agent.presetId })
    return { status: 'fail', detail: 'the delegated agent never made a request' }
  }
  const underPrompt = plan.agent.excerpt === undefined || systemText(child).includes(plan.agent.excerpt)
  const reported = session.requests.some(request => !isAuxiliary(request) && !isChild(request) && requestText(request).includes(AGENT_DONE))
  if (!underPrompt) result.problems.push({ code: 'agent-prompt-missing', detail: `${plan.agent.presetId}: its instructions are not in the system prompt` })
  if (!reported) result.problems.push({ code: 'agent-answer-lost', detail: `${plan.agent.presetId}: the parent never saw ${AGENT_DONE}` })
  return underPrompt && reported ? { status: 'ok', detail: `${plan.agent.presetId} ran under its prompt and answered` } : { status: 'fail', detail: `${plan.agent.presetId}: ${underPrompt ? '' : 'prompt not applied; '}${reported ? '' : 'answer not seen by the parent'}` }
}

/** Events a headless session raises without help, and the ones the battery of tool calls reaches. */
const ALWAYS_RAISED = new Set(['SessionStart', 'UserPromptSubmit', 'Stop'])
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure'])

/** The hook events whose handlers run in the background (`async`, `asyncRewake`): they answer after the turn, or never before the session ends. */
function backgroundEvents(root: string, components: readonly RecordedComponent[]): Set<string> {
  const events = new Set<string>()
  for (const component of components) {
    if (component.kind !== 'hooks' || component.path === undefined) continue
    const file = readJson<{ hooks?: Record<string, unknown> }>(join(root, component.path))
    for (const [event, handlers] of Object.entries(file?.hooks ?? {})) if (/"async(?:Rewake)?":\s*true/u.test(JSON.stringify(handlers))) events.add(event)
  }
  return events
}

function judgeHooks(subject: Subject, plan: UsePlan, record: any, records: readonly Record_[], result: Result, background: ReadonlySet<string>): Check {
  const events = [...new Set(((record?.mounts ?? []) as Array<{ kind: string; events?: string[] }>).filter(mount => mount.kind === 'hooks').flatMap(mount => mount.events ?? []))]
  if (events.length === 0) return { status: 'none', detail: '' }
  if (!subject.code) return { status: 'skip', detail: `${events.join(', ')}: not run (its code is not allowed here)` }
  const invoked = records.filter(item => item.type === 'hook/invoked').map(item => item.data!)
  const results = records.filter(item => item.type === 'hook/result').map(item => item.data!)
  const lines: string[] = []
  const failures: string[] = []
  for (const event of events) {
    const ran = invoked.filter(item => item['point'] === event)
    const outcomes = results.filter(item => item['point'] === event)
    if (ran.length === 0) {
      if (ALWAYS_RAISED.has(event)) {
        failures.push(`${event}: never ran`)
        result.problems.push({ code: 'hook-never-ran', detail: event })
      } else {
        lines.push(`${event}: not raised${TOOL_EVENTS.has(event) ? ' (no probe call matched)' : ''}`)
      }
      continue
    }
    const bad = outcomes.filter(item => (item['exitCode'] ?? 0) !== 0 || ['error', 'timeout', 'failed'].includes(String(item['decision'])))
    const decisions = [...new Set(outcomes.map(item => String(item['decision'])))].join('/')
    if (bad.length > 0) {
      failures.push(`${event}: ${String(bad.length)} of ${String(outcomes.length)} failed (${String(bad[0]!['decision'])}, exit ${String(bad[0]!['exitCode'])})`)
      result.problems.push({ code: 'hook-failed', detail: `${event}: ${JSON.stringify(bad[0]).slice(0, 200)}` })
    } else if (outcomes.length < ran.length && background.has(event)) {
      lines.push(`${event}: ${String(ran.length)} started in the background (asyncRewake or async), no answer before the session ended`)
    } else if (outcomes.length < ran.length) {
      failures.push(`${event}: ${String(ran.length)} invoked, ${String(outcomes.length)} answered`)
      result.problems.push({ code: 'hook-unanswered', detail: event })
    } else {
      lines.push(`${event}: ${String(outcomes.length)}× ${decisions}`)
    }
  }
  const detail = [...failures, ...lines].join('; ')
  return failures.length === 0 ? { status: 'ok', detail } : { status: 'fail', detail }
}

function judgeMcp(subject: Subject, plan: UsePlan, session: Session, records: readonly Record_[], diagnostics: any, result: Result): Check {
  const declared = result.parts['mcp'] ?? 0
  if (declared === 0) return none()
  if (!subject.mcp) return { status: 'skip', detail: `${String(declared)} server${declared === 1 ? '' : 's'} not started (not on the allow list)` }
  const tools = (session.requests.at(-1)?.tools ?? []).map(tool => tool.name).filter(name => name.startsWith('mcp__'))
  if (tools.length === 0) {
    result.problems.push({ code: 'mcp-no-tools', detail: `${subject.name}: no mcp__ tool reached the model` })
    return { status: 'fail', detail: 'no tool of its servers reached the model' }
  }
  const called = records.filter(item => item.type === 'tool/call' && String(item.data?.['name']).startsWith('mcp__'))
  const outputs = toolOutput(records)
  const answers = called.map(item => ({ name: String(item.data?.['name']), ...outputs.get(String(item.data?.['callId'])) }))
  // An error the server wrote itself (its own tool failing, such as a browser it cannot find) is an answer; a host-side failure is not.
  const hostSide = (text: string | undefined): boolean => /not connected|is not available|unknown tool|timed out|failed to start|Connection closed/iu.test(text ?? '')
  const answered = answers.filter(item => item.text !== undefined && !hostSide(item.error === true ? item.text : undefined))
  const detail = `${String(tools.length)} tools listed${answers.length > 0 ? `; ${answers.map(item => `${item.name.replace(/^mcp__/u, '')} ${item.error === true ? 'answered with an error' : 'answered'}`).join(', ')}` : ''}${diagnostics?.tools?.count !== undefined ? ` (diagnostics: ${String(diagnostics.tools.count)} tools in all)` : ''}`
  if (answers.length > 0 && answered.length === 0) {
    result.problems.push({ code: 'mcp-call-failed', detail: `${answers[0]!.name}: ${(answers[0]!.text ?? '').replace(/\s+/gu, ' ').slice(0, 200)}` })
    return { status: 'fail', detail: `${detail}: ${(answers[0]!.text ?? '').replace(/\s+/gu, ' ').slice(0, 120)}` }
  }
  if (answers.some(item => item.error === true)) result.notes.push(`${answers.find(item => item.error === true)!.name.replace(/^mcp__/u, '')} answered with the server's own error: ${(answers.find(item => item.error === true)!.text ?? '').replace(/\s+/gu, ' ').slice(0, 100)}`)
  return { status: 'ok', detail }
}

/** The language server answers (or says how to install it) and the status line draws. */
function judgeOther(plan: UsePlan, records: readonly Record_[], result: Result, session?: Session, diagnostics?: any): Check {
  const outputs = toolOutput(records)
  const answerOf = (tool: string, match?: (input: any) => boolean): { text: string; error: boolean } | undefined => {
    const made = toolCalls(records, tool).find(item => match === undefined || match(item.input))
    return made === undefined ? undefined : outputs.get(made.callId)
  }
  const details: string[] = []
  let failed = false
  if (plan.lsp !== undefined) {
    const answer = answerOf('LSP')
    const text = answer?.text.replace(/\s+/gu, ' ') ?? ''
    if (answer === undefined) { failed = true; details.push('the LSP tool was not offered') }
    else if (!answer.error && /alpha/u.test(text)) details.push(`language server answered documentSymbol (${text.slice(0, 60)})`)
    else if (/is not installed: it was not found on PATH/u.test(text)) details.push(`program not installed here: ${text.slice(0, 150)}`)
    else { failed = true; details.push(`LSP: ${text.slice(0, 160)}`); result.problems.push({ code: 'lsp-failed', detail: text.slice(0, 200) }) }
  }
  if (plan.statusLine) {
    const answer = answerOf('lab_remote', input => input?.method === 'adapterRead')
    let snapshot: any
    try { snapshot = JSON.parse(answer?.text ?? '') } catch { /* not JSON */ }
    const line = ((snapshot?.lines?.[0] ?? []) as Array<{ text: string }>).map(segment => segment.text).join('').trim()
    if (answer === undefined || answer.error) { failed = true; details.push(`status line: ${(answer?.text ?? 'no answer').slice(0, 120)}`) }
    else if (snapshot?.state === 'shown') details.push(`status line drew "${line.slice(0, 80)}"`)
    else { failed = true; details.push(`status line: ${String(snapshot?.state)} ${(answer.text).slice(0, 120)}`); result.problems.push({ code: 'statusline-not-shown', detail: String(answer.text).slice(0, 200) }) }
  }
  if (plan.opencode) {
    const main = [...session?.requests ?? []].reverse().find(request => !isAuxiliary(request))
    const added = main === undefined ? [] : addedTools(main, plan)
    details.push(added.length === 0 ? 'registers no tools' : `tools: ${added.join(', ')}`)
    for (const tool of added.filter(name => !name.startsWith('pty_'))) {
      const answer = answerOf(tool)
      if (answer === undefined) { failed = true; details.push(`${tool}: not called`) }
      else details.push(`${tool} ${answer.error ? 'refused' : 'answered'}: ${answer.text.replace(/\s+/gu, ' ').slice(0, 90)}`)
    }
    if (added.includes('pty_spawn')) {
      const reads = toolCalls(records, 'pty_read').map(item => outputs.get(item.callId)?.text ?? '')
      const listings = toolCalls(records, 'pty_list').map(item => outputs.get(item.callId)?.text ?? '')
      const spawned = outputs.get(toolCalls(records, 'pty_spawn')[0]?.callId ?? '')
      const checks: Array<[string, boolean]> = [
        ['spawn', spawned !== undefined && !spawned.error && /pty_[0-9a-f]+/u.test(spawned.text)],
        ['read the first output', /HF-PTY-READY/u.test(reads[0] ?? '')],
        ['wrote and read the answer', /HF-PTY-GOT:hello/u.test(reads[1] ?? '')],
        ['listed it', /pty_[0-9a-f]+/u.test(listings[0] ?? '')],
        ['killed and removed it', /pty_[0-9a-f]+/u.test(listings[0] ?? '') && !/pty_[0-9a-f]+/u.test(listings[1] ?? 'pty_x')],
      ]
      for (const [label, ok] of checks) if (!ok) { failed = true; details.push(`pty: did not ${label}`); result.problems.push({ code: 'opencode-pty-step', detail: label }) }
      if (checks.every(([, ok]) => ok)) details.push('pty: spawned a shell, read it, wrote to it, read the answer, listed, killed and removed it')
    }
    const faults: unknown[] = Array.isArray(diagnostics?.faults) ? diagnostics.faults : []
    const failedMounts: unknown[] = Array.isArray(diagnostics?.failedMounts) ? diagnostics.failedMounts : []
    if (faults.length > 0 || failedMounts.length > 0) { failed = true; details.push(`faults: ${JSON.stringify([...faults, ...failedMounts]).slice(0, 200)}`); result.problems.push({ code: 'opencode-fault', detail: JSON.stringify([...faults, ...failedMounts]).slice(0, 200) }) }
  }
  if (details.length === 0) return none()
  return { status: failed ? 'fail' : 'ok', detail: details.join('; ') }
}

/** What a plugin's parts look like in the overview: counts by kind and by state. */
function summarise(item: any, result: Result): void {
  for (const part of item?.parts ?? []) {
    result.parts[part.kind] = (result.parts[part.kind] ?? 0) + 1
    result.states[part.state] = (result.states[part.state] ?? 0) + 1
  }
}

function findItem(overview: any, pluginId: string): any {
  for (const harness of overview?.harnesses ?? []) for (const item of harness.items) if (item.id === pluginId) return item
  return (overview?.fetched ?? []).find((item: any) => item.id === pluginId)
}

/** The ledger record of a plugin, from the profile's state file. */
function stateRecord(sandbox: Sandbox, pluginId: string): any {
  const state = readJson<{ plugins?: any }>(join(profileDir(sandbox), '.harness-forge', 'state.json'))
  const plugins = Array.isArray(state?.plugins) ? state.plugins : Object.values(state?.plugins ?? {})
  return (plugins as any[]).find(plugin => plugin.id === pluginId)
}

function judgeInstall(sandbox: Sandbox, subject: Subject, s1: Session, result: Result): { pluginId?: string; install?: any; item?: any } {
  const install = dumped(sandbox, subject.name, 's1-install')
  if (s1.exitCode !== 0 || install === undefined || !install.ok) {
    const detail = s1.exitCode !== 0 ? `session exit ${String(s1.exitCode)}: ${s1.stderr.slice(-200)}` : (install?.error ?? 'the install call never ran')
    result.install = { status: 'fail', detail }
    result.problems.push({ code: 'install-failed', detail: `${subject.name}: ${detail.slice(0, 300)}` })
    return {}
  }
  const value = install.value
  const pluginId: string = value.plugin.id
  result.pluginId = pluginId
  if (value.plugin.version !== undefined) result.version = String(value.plugin.version)
  const overview = dumped(sandbox, subject.name, 's1-overview')?.value
  const diagnostics = dumped(sandbox, subject.name, 's1-diagnostics')?.value
  const item = findItem(overview, pluginId)
  summarise(item, result)
  const failures: string[] = []
  // A language server whose program is not installed is declared all the same and starts once it is: a note, not a failure.
  const notInstalled = (text: unknown): boolean => /is not installed: it was not found on PATH/u.test(String(text))
  const failed = (value.outcomes ?? []).filter((outcome: any) => outcome.status === 'failed' && !notInstalled(outcome.message))
  if (failed.length > 0) failures.push(`${String(failed.length)} part${failed.length === 1 ? '' : 's'} failed to mount (${failed[0].message ?? failed[0].componentId})`)
  const pending = (value.outcomes ?? []).filter((outcome: any) => outcome.status === 'declared')
  if (pending.length > 0) failures.push(`${String(pending.length)} part${pending.length === 1 ? '' : 's'} still declared`)
  if (item === undefined) failures.push('the overview does not list the plugin')
  for (const part of item?.parts ?? []) if (part.state === 'failed') failures.push(`${part.kind} ${part.name} failed: ${part.reasons?.[0]?.code ?? ''} ${part.reasons?.[0]?.detail ?? ''}`.trim())
  if ((diagnostics?.summary?.faults ?? 0) > 0) failures.push(`${String(diagnostics.summary.faults)} fault(s): ${JSON.stringify(diagnostics.faults?.[0]).slice(0, 200)}`)
  const brokenMounts = ((diagnostics?.failedMounts ?? []) as unknown[]).filter(mount => !notInstalled(JSON.stringify(mount)))
  if (brokenMounts.length > 0) failures.push(`${String(brokenMounts.length)} failed mount(s): ${JSON.stringify(brokenMounts[0]).slice(0, 200)}`)
  const states = Object.entries(result.states).map(([state, count]) => `${String(count)} ${state}`).join(', ')
  if (failures.length > 0) {
    result.install = { status: 'fail', detail: `${failures.slice(0, 3).join('; ')}` }
    for (const failure of failures) result.problems.push({ code: 'install-state', detail: `${subject.name}: ${failure.slice(0, 300)}` })
  } else {
    result.install = { status: 'ok', detail: states }
  }
  return { pluginId, install: value, item }
}

/** The files that name the plugin outside the ledger's undo history and the session files. */
function leftovers(sandbox: Sandbox, subject: Subject, pluginId: string, record: any): string[] {
  const found: string[] = []
  const forge = join(profileDir(sandbox), '.harness-forge')
  const state = stateRecord(sandbox, pluginId)
  if (state !== undefined) found.push('state.json still lists it')
  const dataDir = join(forge, 'data', pluginId.replace(/:/gu, '-'))
  if (existsSync(dataDir)) found.push(`data folder ${relative(forge, dataDir)}`)
  for (const entry of existsSync(join(forge, 'data')) ? readdirSync(join(forge, 'data')) : []) {
    if (['env', 'stdin', 'transcripts', 'remote'].includes(entry)) continue
    if (entry.toLowerCase().includes(slug(String(record?.name ?? subject.name)).toLowerCase()) && existsSync(join(forge, 'data', entry))) found.push(`data/${entry}`)
  }
  const remote = join(forge, 'data', 'remote', 'plugins')
  for (const entry of existsSync(remote) ? readdirSync(remote) : []) found.push(`data/remote/plugins/${entry}`)
  const config = readFileSync(join(profileDir(sandbox), 'cordis.yml'), 'utf8')
  if (config.includes(pluginId)) found.push('cordis.yml names it')
  return found
}

// ---------------------------------------------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------------------------------------------

/** What a fresh session shows the model before anything is installed, to find what a removal left behind. */
function fingerprint(session: Session): string {
  const request = session.requests.find(item => !isAuxiliary(item))
  if (request === undefined) return 'no request'
  return JSON.stringify({ skills: catalogOf(request), tools: toolNames(request), agent: request.tools?.find(tool => tool.name === 'agent') })
}

/** A workspace with a repository and an uncommitted change, so the commands of plugins that read git have something to read. */
function workspace(sandbox: Sandbox, subject: Subject): string {
  const cwd = sandbox.directory(slug(subject.name))
  const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.email=matrix@example.invalid', '-c', 'user.name=Matrix', ...args], { cwd, stdio: 'ignore' }) }
  writeFileSync(join(cwd, 'README.md'), '# matrix workspace\n')
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'initial')
  writeFileSync(join(cwd, 'README.md'), '# matrix workspace\n\nchanged\n')
  return cwd
}

const ALL_CODE_ROWS = ['harness-forge-hooks', 'harness-forge-mods', 'harness-forge-opencode', 'harness-forge-mcp'].map(id => ({ id, disabled: true as const }))

/** Remove whatever an earlier, interrupted run left installed; no plugin code or server runs while doing it. */
async function cleanProfile(sandbox: Sandbox): Promise<string[]> {
  const state = readJson<{ plugins?: any }>(join(profileDir(sandbox), '.harness-forge', 'state.json'))
  const plugins = Array.isArray(state?.plugins) ? state.plugins : Object.values(state?.plugins ?? {})
  const ids = (plugins as any[]).map(plugin => String(plugin.id))
  if (ids.length === 0) return []
  await runBoxSession(sandbox, {
    name: 'clean', task: 'HF clean up', rows: ALL_CODE_ROWS,
    policy: script(ids.map(id => call('lab_remote', { namespace: REMOTE, method: 'removePlugin', request: { id } }))),
  })
  return ids
}

export async function runSubject(sandbox: Sandbox, subject: Subject, baseline: string, baselineSkills: ReadonlySet<string>, previous: Result | undefined): Promise<Result> {
  const started = Date.now()
  const result = emptyResult(subject, sandbox.dshVersion)
  const rows = rowsFor(subject)
  rmSync(join(sandbox.root, 'dump', slug(subject.name)), { recursive: true, force: true })
  const cwd = workspace(sandbox, subject)
  const slugged = slug(subject.name)

  const s1 = await runBoxSession(sandbox, { name: `${slugged}-s1`, task: 'HF-TASK install the plugin', cwd, rows, timeoutMs: 600_000, policy: script(installSteps(sandbox, subject)) })
  if (previous !== undefined && fingerprint(s1) !== baseline) {
    previous.remove = { status: 'fail', detail: `${previous.remove.detail}; the next session still shows its skills, tools or agents` }
    previous.problems.push({ code: 'remove-leftover-session', detail: 'a session after the removal differs from a fresh profile (skill catalog, tool list or agent tool)' })
    previous.verdict = previous.verdict === 'works' ? 'partial' : previous.verdict
  }
  const { pluginId, install, item } = judgeInstall(sandbox, subject, s1, result)
  if (pluginId === undefined) {
    result.verdict = 'fails'
    result.seconds = Math.round((Date.now() - started) / 1000)
    await cleanProfile(sandbox)
    return result
  }
  const record = stateRecord(sandbox, pluginId)
  const components: RecordedComponent[] = record?.components ?? []
  for (const part of item?.parts ?? []) {
    if (part.state === 'inactive' && !(rows.some(row => row.id === 'harness-forge-hooks') && part.kind === 'hooks') && !(rows.some(row => row.id === 'harness-forge-mcp') && part.kind === 'mcp') && !(rows.length > 0 && part.kind === 'code')) {
      result.problems.push({ code: 'part-inactive', detail: `${subject.name}: ${part.kind} ${part.name} is inactive although its row is on` })
    }
  }

  const baselineTools = toolNames(s1.requests.find(request => !isAuxiliary(request)) ?? {} as MessagesRequest)
  const plan = planUse(subject, install, record, cwd, baselineTools)
  const s2 = await runBoxSession(sandbox, { name: `${slugged}-s2`, task: 'HF-TASK use every part', cwd, rows, timeoutMs: plan.mcpExpected ? 900_000 : 600_000, policy: script(useSteps(sandbox, subject, plan, baselineSkills)) })
  const sessionId = sessionIdOf(s2)
  const records = sessionId === undefined ? [] : readLog(sandbox, sessionId)
  if (s2.exitCode !== 0) result.notes.push(`the use session exited ${String(s2.exitCode)}: ${s2.stderr.slice(-160).replace(/\s+/gu, ' ')}`)
  const record2 = stateRecord(sandbox, pluginId) ?? record
  const root: string = record?.root ?? subject.local ?? ''
  result.skills = judgeSkills(plan, records, root, (install?.plugin?.userConfig ?? 0) > 0, result)
  result.commands = judgeCommands(plan, records, root, components, result)
  result.agents = judgeAgent(plan, s2, records, result)
  result.hooks = judgeHooks(subject, plan, record2, records, result, backgroundEvents(root, components))
  result.mcp = judgeMcp(subject, plan, s2, records, dumped(sandbox, subject.name, 's2-diagnostics')?.value, result)
  result.other = judgeOther(plan, records, result, s2, dumped(sandbox, subject.name, 's2-diagnostics')?.value)
  const after = findItem(dumped(sandbox, subject.name, 's2-overview')?.value, pluginId)
  if (after !== undefined) {
    result.states = {}
    result.parts = {}
    summarise(after, result)
    for (const part of after.parts) if (part.state === 'failed') result.problems.push({ code: part.kind === 'mcp' && part.reasons?.[0]?.code === 'run-failed' ? 'mcp-tool-error-fails-server' : 'part-failed-after-use', detail: `${subject.name}: ${part.kind} ${part.name}: ${part.reasons?.[0]?.code ?? ''} ${part.reasons?.[0]?.detail ?? ''}` })
    for (const part of after.parts) for (const note of part.notes ?? []) result.notes.push(`${part.kind} ${part.name}: ${note.code} ${note.detail}`.trim())
    for (const part of after.parts) if (!['works', 'inactive', 'off', 'provided'].includes(part.state)) result.notes.push(`${part.kind} ${part.name}: ${part.state}${part.reasons?.[0] !== undefined ? ` (${part.reasons[0].code}${part.reasons[0].detail ? ` ${part.reasons[0].detail}` : ''})` : ''}`)
  }
  if (!existsSync(join(sandbox.root, 'dump', slugged, 's2-overview.json'))) result.notes.push('the use session never reached its final overview')

  const s3 = await runBoxSession(sandbox, { name: `${slugged}-s3`, task: 'HF-TASK remove the plugin', cwd, rows, policy: script(removeSteps(sandbox, subject, pluginId)) })
  const removed = dumped(sandbox, subject.name, 's3-remove')
  const dataBefore = dumped(sandbox, subject.name, 's3-data-before')?.value
  const left = leftovers(sandbox, subject, pluginId, record)
  const overview3 = dumped(sandbox, subject.name, 's3-overview')?.value
  if (findItem(overview3, pluginId)?.installed === true) left.push('the overview still lists it as installed')
  const roots: string[] = dumped(sandbox, subject.name, 's3-diagnostics')?.value?.skillRoots ?? []
  if (roots.some(path => path.startsWith(root) && root !== '')) left.push('a skill root of it is still served')
  if (s3.exitCode !== 0 || removed === undefined || !removed.ok) {
    result.remove = { status: 'fail', detail: removed?.error ?? `session exit ${String(s3.exitCode)}` }
    result.problems.push({ code: 'remove-failed', detail: `${subject.name}: ${result.remove.detail.slice(0, 200)}` })
  } else if (left.length > 0) {
    result.remove = { status: 'fail', detail: `left: ${left.join(', ')}` }
    for (const item_ of left) result.problems.push({ code: 'remove-leftover', detail: `${subject.name}: ${item_}` })
  } else {
    result.remove = { status: 'ok', detail: `state, data${dataBefore?.exists === true ? ` (${String(dataBefore.bytes)} bytes)` : ''} and skill roots gone` }
  }

  const checks = [result.install, result.skills, result.commands, result.agents, result.hooks, result.mcp, result.other, result.remove]
  const failed = checks.filter(check => check.status === 'fail').length
  const passed = checks.filter(check => check.status === 'ok').length
  const incomplete = Object.keys(result.states).some(state => !['works', 'inactive', 'off', 'provided'].includes(state))
  // Nothing but the install and the removal ran (every part waits behind a row the run switched off): that is not "works".
  const exercised = [result.skills, result.commands, result.agents, result.hooks, result.mcp, result.other].some(check => check.status === 'ok')
  result.verdict = failed > 0 ? passed > 1 ? 'partial' : 'fails' : incomplete ? 'partial' : exercised ? 'works' : 'installs only'
  result.seconds = Math.round((Date.now() - started) / 1000)
  return result
}

// ---------------------------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------------------------

const cell = (check: Check): string => {
  const text = check.detail.replace(/\|/gu, '\\|').replace(/\s+/gu, ' ').slice(0, 140)
  switch (check.status) {
    case 'ok': return text === '' ? 'ok' : `ok: ${text}`
    case 'fail': return `**FAIL** ${text}`
    case 'skip': return `skipped: ${text}`
    default: return '—'
  }
}

const partsCell = (result: Result): string => Object.entries(result.parts).map(([kind, count]) => `${String(count)} ${kind}`).join(', ') || '—'

export function render(results: readonly Result[], meta: { dsh: string; seconds: number }): string {
  const lines: string[] = []
  const verdicts = (list: readonly Result[]): string => ['works', 'installs only', 'partial', 'fails', 'not run'].map(verdict => `${String(list.filter(item => item.verdict === verdict).length)} ${verdict}`).join(', ')
  lines.push(`DSH ${meta.dsh}; ${String(results.length)} plugins; ${verdicts(results)}; ${String(Math.round(meta.seconds / 60))} min.`, '')
  for (const harness of ['claude-code', 'codex', 'opencode', 'gemini-cli', 'cursor', 'copilot-cli', 'kimi-code'] as const) {
    const list = results.filter(item => item.harness === harness)
    if (list.length === 0) continue
    lines.push(`### ${harness} (${verdicts(list)})`, '', '| Plugin | Version · origin | Parts | Install | Skills | Commands | Agents | Hooks | MCP | LSP · status line | Remove | Verdict | Notes |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const item of list) {
      lines.push(`| ${item.name} | ${item.version ?? '?'} · ${item.origin} | ${partsCell(item)} | ${cell(item.install)} | ${cell(item.skills)} | ${cell(item.commands)} | ${cell(item.agents)} | ${cell(item.hooks)} | ${cell(item.mcp)} | ${cell(item.other ?? none())} | ${cell(item.remove)} | **${item.verdict}** | ${[...new Set(item.notes)].slice(0, 4).join('; ').replace(/\|/gu, '\\|').slice(0, 300)} |`)
    }
    lines.push('')
  }
  const byCode = new Map<string, Array<{ plugin: string; detail: string }>>()
  for (const item of results) for (const problem of item.problems) byCode.set(problem.code, [...byCode.get(problem.code) ?? [], { plugin: item.name, detail: problem.detail }])
  lines.push('### Problems by kind', '', '| Kind | Plugins | Example |', '| --- | --- | --- |')
  for (const [code, list] of [...byCode].sort((left, right) => new Set(right[1].map(item => item.plugin)).size - new Set(left[1].map(item => item.plugin)).size)) {
    lines.push(`| ${code} | ${String(new Set(list.map(item => item.plugin)).size)} (${[...new Set(list.map(item => item.plugin))].slice(0, 6).join(', ')}) | ${list[0]!.detail.replace(/\|/gu, '\\|').replace(/\s+/gu, ' ').slice(0, 200)} |`)
  }
  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------------------------------------------

export async function main(): Promise<void> {
  const { values: options } = parseArgs({
    options: {
      only: { type: 'string', multiple: true },
      harness: { type: 'string' },
      root: { type: 'string' },
      out: { type: 'string' },
      'failed-from': { type: 'string' },
      fresh: { type: 'boolean', default: false },
      list: { type: 'boolean', default: false },
      'report-only': { type: 'boolean', default: false },
      path: { type: 'string', multiple: true },
    },
  })
  let chosen = subjects()
  // A plugin of your own, in a folder: `--path <dir>` (a Claude Code plugin) or `--path <harness>:<dir>`. Its code is yours: it may run.
  for (const entry of options.path ?? []) {
    const named = /^(claude-code|codex|opencode|gemini-cli|cursor|copilot-cli|kimi-code):(.+)$/u.exec(entry)
    const dir = resolvePath(named?.[2] ?? entry)
    const base = dir.split('/').pop() ?? dir
    chosen.push({ name: `local:${base}`, harness: (named?.[1] ?? 'claude-code') as Harness, local: join(HOME, '.cache/hf-live/local', base), code: true, mcp: false, origin: 'local folder' })
    // Containers see only the run's root and the checkouts: a copy under the root.
    rmSync(join(HOME, '.cache/hf-live/local', base), { recursive: true, force: true })
    cpSync(dir, join(HOME, '.cache/hf-live/local', base), { recursive: true })
  }
  const only = (options.only ?? []).flatMap(text => text.split(',')).filter(Boolean)
  if (only.length > 0 || (options.path ?? []).length > 0) chosen = chosen.filter(subject => (only.length === 0 && subject.origin === 'local folder') || only.some(text => subject.name.includes(text)))
  if (options.harness !== undefined) chosen = chosen.filter(subject => subject.harness === options.harness)
  if (options['failed-from'] !== undefined) {
    const earlier = JSON.parse(readFileSync(options['failed-from'], 'utf8')) as Result[]
    const names = new Set(earlier.filter(item => item.verdict !== 'works').map(item => item.name))
    chosen = chosen.filter(subject => names.has(subject.name))
  }
  if (options.list) {
    for (const subject of chosen) console.log(`${subject.harness}\t${subject.name}\tcode=${String(subject.code)} mcp=${String(subject.mcp)}`)
    return
  }
  const dsh = execFileSync('dsh', ['--version']).toString().trim()
  const sandbox = openRoot(options.root ?? join(HOME, '.cache/hf-live', `run-${dsh}`), dsh)
  if (options['report-only']) {
    // The tables again from what earlier runs stored, in the list's order.
    const stored = subjects().map(subject => readJson<Result>(join(sandbox.root, 'results', `${slug(subject.name)}.json`))).filter((item): item is Result => item !== undefined)
    const report = render(stored, { dsh, seconds: stored.reduce((sum, item) => sum + item.seconds, 0) })
    writeFileSync(join(sandbox.root, 'results.json'), JSON.stringify(stored, null, 1))
    if (options.out !== undefined) writeFileSync(options.out, report)
    console.log(report)
    return
  }
  const started = Date.now()
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { killContainers(); process.exit(130) })
  await ensureProfile(sandbox, options.fresh)
  const leftover = await cleanProfile(sandbox)
  if (leftover.length > 0) console.log(`removed ${leftover.join(', ')} left by an earlier run`)
  const fresh = await runBoxSession(sandbox, { name: 'baseline', task: 'HF-TASK baseline', rows: ALL_CODE_ROWS, policy: () => undefined })
  const baseline = fingerprint(fresh)
  const baselineSkills = new Set(catalogOf(fresh.requests.find(item => !isAuxiliary(item)) ?? { messages: [] }))
  const results: Result[] = []
  for (const subject of chosen) {
    let result: Result
    try {
      result = await runSubject(sandbox, subject, baseline, baselineSkills, results.at(-1))
    } catch (error: unknown) {
      result = emptyResult(subject, dsh)
      result.install = { status: 'fail', detail: `the matrix itself failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) }
      result.verdict = 'fails'
      result.problems.push({ code: 'matrix-error', detail: `${subject.name}: ${String(error)}`.slice(0, 300) })
      await cleanProfile(sandbox).catch(() => [])
    }
    results.push(result)
    mkdirSync(join(sandbox.root, 'results'), { recursive: true })
    writeFileSync(join(sandbox.root, 'results', `${slug(subject.name)}.json`), JSON.stringify(result, null, 1))
    console.log(`${result.verdict.padEnd(7)} ${subject.name} (${String(result.seconds)} s)${result.problems.length > 0 ? `: ${result.problems.slice(0, 2).map(problem => problem.code).join(', ')}` : ''}`)
  }
  // One more look at a clean profile, for the last plugin's removal.
  const last = results.at(-1)
  if (last !== undefined) {
    const closing = fingerprint(await runBoxSession(sandbox, { name: 'closing', task: 'HF-TASK closing', rows: ALL_CODE_ROWS, policy: () => undefined }))
    if (closing !== baseline && last.remove.status !== 'none') {
      last.remove = { status: 'fail', detail: `${last.remove.detail}; the next session still shows its skills, tools or agents` }
      last.problems.push({ code: 'remove-leftover-session', detail: 'a session after the removal differs from a fresh profile' })
    }
  }
  const seconds = Math.round((Date.now() - started) / 1000)
  const report = render(results, { dsh, seconds })
  writeFileSync(join(sandbox.root, 'results.json'), JSON.stringify(results, null, 1))
  if (options.out !== undefined) writeFileSync(options.out, report)
  console.log(`\n${report}`)
}

if (process.argv[1] !== undefined && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  }).finally(() => { killContainers() })
}
