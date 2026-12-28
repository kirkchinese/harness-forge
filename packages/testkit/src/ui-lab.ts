/**
 * The UI lab: Harness Forge's pages in a real DSH web app, with plugins, settings and sessions of every harness, in a
 * DSH_HOME and a HOME of its own. It is for working on the pages and for the documentation's screenshots; nothing in
 * it reads or writes the person's own DSH or harness folders, and no model is called.
 *
 *   pnpm ui                       pack this build, boot it at http://127.0.0.1:3190, print the page's address and stay
 *   pnpm ui --shots <dir>         also take a screenshot of every page, in both languages and themes, then stop
 *   pnpm ui --forge <spec>        boot a published release instead (an npm spec such as `@kirkchinese/harness-forge@0.6.5`)
 *   pnpm ui --sync                put this build's `lib` into a running lab: reload the page to see it
 *   pnpm ui --sync --shots <dir>  the same, then photograph the running lab
 *
 * The world also has what 0.7's pages show: the Codex app's bundled browser plugins, which only work inside the app
 * (a capability DSH can provide instead), a connector OpenAI hosts, the same plugin in Claude Code and Codex, and a
 * plugin an older Harness Forge migrated from both (offered to be merged).
 *
 * Options: `--port`, `--root <dir>` (the lab's world, kept between runs; default `~/.cache/hf-uilab/lab`), `--sources
 * <dir>` (checkouts of public plugin repositories, such as anthropics/claude-plugins-official), `--only <text>` (shots
 * whose name contains it), `--fresh` (delete the world first), `--empty` (a person with no harness at all).
 * @module @kirkchinese/harness-forge-testkit
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { labEnv, must, packAll, REPO } from './dsh.ts'

const { values: options } = parseArgs({
  options: {
    port: { type: 'string', default: '3190' },
    root: { type: 'string', default: join(homedir(), '.cache', 'hf-uilab', 'lab') },
    sources: { type: 'string', default: join(homedir(), '.cache', 'hf-uilab', 'src') },
    shots: { type: 'string' },
    only: { type: 'string' },
    looks: { type: 'string' },
    fresh: { type: 'boolean', default: false },
    sync: { type: 'boolean', default: false },
    empty: { type: 'boolean', default: false },
    forge: { type: 'string' },
  },
})

const root = resolve(options.root)
const dshHome = join(root, 'dsh-home')
const home = join(root, 'home')
const profile = join(dshHome, 'profiles', 'web')
const installed = join(profile, 'node_modules', '@kirkchinese', 'harness-forge')
const stateFile = join(root, 'lab.json')

/** Copy this build into a running lab, as `pnpm ui` installed it. */
function sync(): void {
  for (const part of ['lib', 'presets']) {
    const from = join(REPO, 'packages/plugin', part)
    if (existsSync(from)) cpSync(from, join(installed, part), { recursive: true, force: true })
  }
  const core = join(profile, 'node_modules', '@kirkchinese', 'harness-forge-core')
  if (existsSync(core)) cpSync(join(REPO, 'packages/core/lib'), join(core, 'lib'), { recursive: true, force: true })
}

const json = (path: string, value: unknown): void => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}
const text = (path: string, value: string): void => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, value)
}

/** The harness folders of someone who used Claude Code, Codex and OpenCode before DSH. */
function seedHome(): void {
  const sources = resolve(options.sources)
  const market = join(sources, 'claude-plugins-official')
  const plugins: Record<string, unknown> = {}
  const enabled: Record<string, boolean> = {}
  const install = (name: string, from: string, marketplace: string, version: string, on = true): void => {
    if (!existsSync(from)) return
    const path = join(home, '.claude/plugins/cache', marketplace, name, version)
    cpSync(from, path, { recursive: true })
    rmSync(join(path, '.git'), { recursive: true, force: true })
    plugins[`${name}@${marketplace}`] = [{ scope: 'user', installPath: path, version, installedAt: '2026-11-02T09:00:00.000Z', lastUpdated: '2026-12-20T09:00:00.000Z' }]
    enabled[`${name}@${marketplace}`] = on
  }
  for (const name of ['commit-commands', 'feature-dev', 'hookify', 'security-guidance', 'typescript-lsp', 'explanatory-output-style']) install(name, join(market, 'plugins', name), 'claude-plugins-official', '1.0.0')
  install('frontend-design', join(market, 'plugins/frontend-design'), 'claude-plugins-official', '1.0.0', false)
  install('superpowers', join(sources, 'superpowers'), 'superpowers-dev', '6.0.3')
  install('claude-hud', join(sources, 'claude-hud'), 'claude-hud', '0.1.4')
  install('arxiv-mcp-server', join(sources, 'arxiv-mcp-server'), 'arxiv', '0.8.2')
  // The same plugin in Claude Code and Codex, from one repository; and one an older Harness Forge migrated from both.
  for (const [name, marketplace] of [[SHARED, 'audit-tools'], [TWICE, 'release-tools']] as const) {
    for (const [harness, dir] of [['claude', `.claude/plugins/cache/${marketplace}/${name}/1.4.0`], ['codex', `.codex/plugins/cache/${marketplace}/${name}/1.4.0`]] as const) {
      const root = join(home, dir)
      sharedPlugin(root, name)
      // The Codex copy of the plugin migrated twice has a skill of its own, which merging would drop with it.
      if (name === TWICE && harness === 'codex') text(join(root, 'skills/changelog/SKILL.md'), '---\nname: changelog\ndescription: Draft the changelog of a release\n---\n\nDraft the changelog.\n')
      if (harness === 'claude') {
        plugins[`${name}@${marketplace}`] = [{ scope: 'user', installPath: root, version: '1.4.0', installedAt: '2026-10-02T09:00:00.000Z', lastUpdated: '2026-12-01T09:00:00.000Z' }]
        enabled[`${name}@${marketplace}`] = true
      }
    }
  }
  json(join(home, '.claude/plugins/installed_plugins.json'), { version: 2, plugins })
  // The marketplace those came from, as Claude Code keeps its local copy: Get plugins offers its other plugins.
  if (existsSync(market)) {
    const copy = join(home, '.claude/plugins/marketplaces/claude-plugins-official')
    cpSync(market, copy, { recursive: true, filter: path => !path.includes('/.git') })
    json(join(home, '.claude/plugins/known_marketplaces.json'), { 'claude-plugins-official': { source: { source: 'github', repo: 'anthropics/claude-plugins-official' }, installLocation: copy, lastUpdated: '2026-12-20T09:00:00.000Z' } })
  }
  json(join(home, '.claude/settings.json'), {
    enabledPlugins: enabled,
    env: { DEMO_REGION: 'eu-west-1' },
    permissions: { allow: ['Bash(git status:*)', 'Bash(pnpm test:*)'], ask: ['Bash(git push:*)'], deny: ['Read(./.env)', 'Bash(rm -rf:*)'] },
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node ~/.claude/hooks/guard.mjs' }] }],
      // A hook DSH runs only after the compaction has started: the one part of your own settings that partly works.
      PreCompact: [{ hooks: [{ type: 'command', command: 'node ~/.claude/hooks/notify.mjs' }] }],
    },
  })
  text(join(home, '.claude/hooks/guard.mjs'), 'process.stdin.resume()\nprocess.stdin.on("end", () => process.exit(0))\n')
  text(join(home, '.claude/hooks/notify.mjs'), 'process.stdin.resume()\nprocess.stdin.on("end", () => process.exit(0))\n')
  text(join(home, '.claude/CLAUDE.md'), '# How I work\n\n- Answer in the language I write in.\n- Run the tests before saying something is done.\n')
  text(join(home, '.claude/skills/release-notes/SKILL.md'), '---\nname: release-notes\ndescription: Write release notes from the merged pull requests of a tag range\n---\n\nRead the merged pull requests since the last tag and group them.\n')
  text(join(home, '.claude/commands/standup.md'), '---\ndescription: Summarize yesterday\'s commits for the standup\n---\n\nSummarize my commits since yesterday: $ARGUMENTS\n')
  text(join(home, '.claude/agents/reviewer.md'), '---\nname: reviewer\ndescription: Reviews a diff for bugs and missing tests\ntools: Read, Grep, Bash\n---\n\nReview the diff and report the problems you find, worst first.\n')

  // Codex: its own settings, a plugin of its cache, the app's bundled browser plugins, a hosted connector, global instructions.
  const bundled = join(REPO, 'packages/plugin/test/fixtures/codex-bundled')
  const enabledInCodex = ['e2e-codex@demo', 'browser@openai-bundled', 'chrome@openai-bundled', 'unified-computer-use@openai-bundled', 'linear-sync@openai-curated', `${SHARED}@audit-tools`, `${TWICE}@release-tools`]
  text(join(home, '.codex/config.toml'), [
    'model = "gpt-6"\nnotify = ["node", "/tmp/notify.mjs"]\n',
    '[mcp_servers.docs]\nurl = "https://example.com/mcp"\nenabled = false\n',
    '[mcp_servers.sqlite]\ncommand = "node"\nargs = ["-e", "process.stdin.resume()"]\ndisabled_tools = ["drop_table"]\n',
    readFileSync(join(bundled, 'codex-home/config.toml'), 'utf8'),
    ...enabledInCodex.map(key => `[plugins."${key}"]\nenabled = true\n`),
  ].join('\n'))
  text(join(home, '.codex/AGENTS.md'), 'Prefer small, focused changes.\n')
  cpSync(join(REPO, 'packages/testkit/fixtures/codex-plugin'), join(home, '.codex/plugins/cache/demo/e2e-codex/1.0.0'), { recursive: true })
  for (const name of ['browser', 'chrome', 'unified-computer-use']) cpSync(join(bundled, name), join(home, '.codex/plugins/cache/openai-bundled', name, '26.1201.41126'), { recursive: true })
  const linear = join(home, '.codex/plugins/cache/openai-curated/linear-sync/1.0.0')
  json(join(linear, '.codex-plugin/plugin.json'), { name: 'linear-sync', version: '1.0.0', description: 'Read and update Linear issues from your conversations', apps: './.app.json' })
  json(join(linear, '.app.json'), { apps: { linear: { id: 'connector_linear' }, github: { id: 'connector_github' } } })
  text(join(linear, 'skills/triage/SKILL.md'), '---\nname: triage\ndescription: Triage new Linear issues by area and priority\n---\n\nRead the new issues and label them.\n')


  // Gemini CLI: an extension whose GEMINI.md it adds to every session (migrated below, so Settings lists the file).
  json(join(home, '.gemini/extensions', STYLE, 'gemini-extension.json'), { name: STYLE, version: '0.3.0', description: 'The team\'s writing and code style' })
  text(join(home, '.gemini/extensions', STYLE, 'GEMINI.md'), '# Style\n\nWrite short sentences. Name things for what they do.\n')

  // OpenCode: a user-level agent, a command and an MCP server.
  json(join(home, '.config/opencode/opencode.json'), { $schema: 'https://opencode.ai/config.json', mcp: { context7: { type: 'remote', url: 'https://mcp.context7.com/mcp', enabled: false } } })
  text(join(home, '.config/opencode/agents/docs-writer.md'), '---\ndescription: Writes and maintains project documentation\nmode: subagent\n---\n\nYou write clear documentation.\n')
  text(join(home, '.config/opencode/commands/changelog.md'), '---\ndescription: Draft a changelog entry\n---\n\nDraft a changelog entry for $ARGUMENTS.\n')

  seedSessions()
}

/** The plugin found in both Claude Code and Codex, and the one migrated from both. */
const SHARED = 'page-audit'
const TWICE = 'release-kit'
/** claude-hud, when its sources are here, migrated: a plugin that works, whose status line waits for its own setup. */
const HUD = '.claude/plugins/cache/claude-hud/claude-hud/0.1.4'
/** A Gemini CLI extension that adds its GEMINI.md to every session. */
const STYLE = 'style-guide'

/** One repository's plugin for Claude Code and Codex: its two manifests and two skills. */
function sharedPlugin(root: string, name: string): void {
  const manifest = { name, version: '1.4.0', description: name === SHARED ? 'Audit a web page for speed and accessibility' : 'Cut a release: bump, tag and publish', repository: `https://github.com/example/${name}`, author: { name: 'Example Tools' } }
  json(join(root, '.claude-plugin/plugin.json'), manifest)
  json(join(root, '.codex-plugin/plugin.json'), { ...manifest, skills: './skills/' })
  for (const skill of name === SHARED ? ['lcp', 'a11y'] : ['bump', 'publish']) text(join(root, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: ${skill} of ${name}\n---\n\nDo ${skill}.\n`)
}

/**
 * The ledger of an older Harness Forge that migrated release-kit from Claude Code and from Codex (and a Gemini CLI
 * extension that adds its GEMINI.md to every session, and claude-hud): written by this
 * build's own service in a child process with the lab's environment, before DSH starts.
 */
async function seedLedger(): Promise<void> {
  const service = join(REPO, 'packages/plugin/lib/forge/service.js')
  const data = join(profile, '.harness-forge')
  const script = `
    const { HarnessForge } = await import(${JSON.stringify(service)})
    const ctx = { get: () => undefined, on: () => () => {}, effect: run => run(), inject: () => ({ dispose() {} }) }
    const forge = new HarnessForge(ctx, ${JSON.stringify(join(data, 'state.json'))}, ${JSON.stringify(join(data, 'data'))})
    await forge.start()
    await forge.install(${JSON.stringify(join(home, `.claude/plugins/cache/release-tools/${TWICE}/1.4.0`))}, 'claude-code')
    await forge.install(${JSON.stringify(join(home, `.codex/plugins/cache/release-tools/${TWICE}/1.4.0`))}, 'codex')
    await forge.install(${JSON.stringify(join(home, '.gemini/extensions', STYLE))}, 'gemini-cli')
    if (${JSON.stringify(existsSync(join(home, HUD)))}) await forge.install(${JSON.stringify(join(home, HUD))}, 'claude-code')
    await forge.dispose()
  `
  await must(process.execPath, ['--input-type=module', '-e', script], { env: labEnv({ root, dshHome, home }) })
}

/** A few conversations with Claude Code and Codex, in two projects. */
function seedSessions(): void {
  // Under the lab's home, so the page shows them as `~/…` and no screenshot carries the real home folder.
  const projects = { shop: join(home, 'work/shop'), 'design-system': join(home, 'work/design-system') }
  for (const path of Object.values(projects)) {
    mkdirSync(path, { recursive: true })
    text(join(path, 'README.md'), `# ${path.split('/').pop() ?? ''}\n`)
  }
  json(join(projects.shop, '.claude/settings.json'), { hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'pnpm lint --fix' }] }] }, permissions: { deny: ['Read(./secrets/**)'] } })
  json(join(projects.shop, '.mcp.json'), { mcpServers: { orders: { command: 'node', args: ['tools/orders-mcp.mjs'] } } })
  const claude: ReadonlyArray<readonly [string, keyof typeof projects, string, string, string]> = [
    ['7d0c5f0e-1c55-4f7e-9a51-0b6f0c1d2e01', 'shop', '2026-12-21T09:12:00.000Z', 'Fix the rounding error in the cart total', 'The total rounded each line before adding them up. It now adds in cents and rounds once.'],
    ['7d0c5f0e-1c55-4f7e-9a51-0b6f0c1d2e02', 'shop', '2026-12-24T15:40:00.000Z', 'Why does checkout time out on slow connections?', 'The payment request has no retry: one dropped packet waits out the 30-second timeout.'],
    ['7d0c5f0e-1c55-4f7e-9a51-0b6f0c1d2e03', 'design-system', '2026-12-26T08:05:00.000Z', '把按钮组件的焦点样式统一成设计稿里的样子', '已统一成 2px 的描边，并补上了键盘操作的测试。'],
  ]
  for (const [id, project, at, prompt, reply] of claude) {
    const cwd = projects[project]
    const line = (entry: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, cwd, sessionId: id, version: '2.1.0', ...entry })
    const later = new Date(Date.parse(at) + 42_000).toISOString()
    text(join(home, '.claude/projects', cwd.replace(/[^a-zA-Z0-9]/gu, '-'), `${id}.jsonl`), [
      line({ type: 'user', uuid: `${id}-u1`, parentUuid: null, timestamp: at, message: { role: 'user', content: prompt } }),
      line({ type: 'assistant', uuid: `${id}-a1`, parentUuid: `${id}-u1`, timestamp: later, message: { role: 'assistant', model: 'claude', content: [{ type: 'text', text: reply }] } }),
      '',
    ].join('\n'))
  }
  const thread = '019b3c1a-0000-7000-8000-0000000000a1'
  const at = '2026-12-22T11:20:00.000Z'
  text(join(home, `.codex/sessions/2026/12/22/rollout-2026-12-22T11-20-00-${thread}.jsonl`), [
    { timestamp: at, type: 'session_meta', payload: { id: thread, timestamp: at, cwd: projects['design-system'], originator: 'codex_cli_rs', cli_version: '1.0.0', source: 'cli' } },
    { timestamp: at, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add dark mode tokens for the table component' }] } },
    { timestamp: at, type: 'event_msg', payload: { type: 'user_message', message: 'Add dark mode tokens for the table component' } },
    { timestamp: at, type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added six table tokens to the dark theme and checked their contrast.' }] } },
  ].map(entry => JSON.stringify(entry)).join('\n').concat('\n'))
}

/** Pack this build and install it into the lab's web profile, as a person installs it. */
async function prepare(): Promise<void> {
  if (options.fresh) rmSync(root, { recursive: true, force: true })
  const seeded = existsSync(profile)
  for (const path of [dshHome, home, join(root, 'agents-home'), join(root, 'work/shop')]) mkdirSync(path, { recursive: true })
  if (!options.empty && !seeded) seedHome()
  mkdirSync(profile, { recursive: true })
  rmSync(join(root, 'tarballs'), { recursive: true, force: true })
  if (!existsSync(join(profile, 'package.json'))) await must('dsh', ['--profile', 'web', '--dump-config'], { env: labEnv({ root, dshHome, home }), timeoutMs: 120_000 })
  if (options.forge !== undefined) {
    writeFileSync(join(profile, 'pnpm-workspace.yaml'), 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n')
    await must('dsh', ['plugin', '--profile', 'web', 'add', options.forge], { env: labEnv({ root, dshHome, home }), timeoutMs: 600_000 })
    return
  }
  const tarballs = await packAll({ root })
  if (!options.empty && !seeded) await seedLedger()
  writeFileSync(join(profile, 'pnpm-workspace.yaml'), `packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n\noverrides:\n  '@kirkchinese/harness-forge-core': 'file:${tarballs.core}'\n`)
  await must('dsh', ['plugin', '--profile', 'web', 'add', tarballs.core, tarballs.plugin], { env: labEnv({ root, dshHome, home }) })
  // pnpm keeps what it unpacked for a tarball of the same name and version: this build goes over it.
  sync()
}

/** Boot the lab's web app; the address it prints carries the page's sign-in. */
async function boot(): Promise<{ readonly url: string; readonly child: ChildProcess }> {
  const child = spawn('dsh', ['--profile', 'web', '--port', options.port, '--no-open'], {
    cwd: join(root, 'work/shop'),
    env: labEnv({ root, dshHome, home }, { DEEPSEEK_API_KEY: 'ui-lab' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const log = join(root, 'web.log')
  writeFileSync(log, '')
  let output = ''
  const url = await new Promise<string>((done, fail) => {
    const read = (chunk: Buffer): void => {
      output += chunk.toString()
      writeFileSync(log, output)
      const found = /https?:\/\/(?:127\.0\.0\.1|localhost):\d+\S*/u.exec(output)
      if (found !== null) done(found[0])
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('exit', code => { fail(new Error(`dsh web ended (${String(code)}):\n${output}`)) })
    setTimeout(() => { fail(new Error(`dsh web printed no address within 90 s:\n${output}`)) }, 90_000).unref()
  })
  json(stateFile, { url, pid: child.pid, port: Number(options.port), startedAt: new Date().toISOString() })
  return { url, child }
}

if (options.sync) {
  sync()
  console.log('synced; reload the page (Host changes need the lab restarted)')
  if (options.shots !== undefined) {
    const { shoot } = await import('./ui-shots.ts')
    const { url } = JSON.parse(readFileSync(stateFile, 'utf8')) as { url: string }
    await shoot({ url, out: resolve(options.shots), only: options.only, looks: options.looks?.split(',') })
  }
} else {
  await prepare()
  const { url, child } = await boot()
  console.log(`Harness Forge UI lab: ${url}`)
  console.log(`world: ${root}`)
  const stop = (): void => { child.kill('SIGTERM') }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  if (options.shots !== undefined) {
    const { shoot } = await import('./ui-shots.ts')
    try {
      await shoot({ url, out: resolve(options.shots), only: options.only, looks: options.looks?.split(',') })
    } finally {
      stop()
    }
  } else {
    await new Promise(done => child.on('exit', done))
  }
}
