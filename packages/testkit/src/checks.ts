/**
 * The smoke checks. Each one boots a real DSH with the plugin installed, lets a scripted model act, and asserts
 * what was observed: what reached the model, what a tool returned, what a hook left on disk. Checks name no
 * internal module of the plugin, only what a person or the model can see.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FIXTURES, profileDir, REPO, runSession, type Sandbox, type Session } from './dsh.ts'
import { listedEntry, toolResults } from './helpers.ts'
import { isAuxiliary, requestText, systemText, toolNames, type MessagesRequest, type Policy, type Reply } from './mock-llm.ts'

export interface Check {
  readonly name: string
  /** Throws when the behaviour is missing; returns a short note on success. */
  run(sandbox: Sandbox): Promise<string>
}

const CLAUDE_PLUGIN = join(FIXTURES, 'claude-plugin')
const CODEX_PLUGIN = join(FIXTURES, 'codex-plugin')
/** A Codex plugin with only hooks, which call `e2e_echo`: a server of the person's own Codex settings, as `node_repl` is for OpenAI's browser plugin. */
const CODEX_HOOKS_PLUGIN = join(FIXTURES, 'codex-hooks-plugin')
/** The server those hooks call, configured only in the sandbox's `~/.codex/config.toml`. */
const SETTINGS_SERVER = 'e2e_echo'
/** How the plugin names a command: the plugin's name, then the command's. */
const GREET_COMMAND = '/e2e-claude-e2e-greet'
/** The tool that delegates to the plugin's agents. */
const AGENT_TOOL = 'agent'
/** How a `run_code` program prints: `inspect` in DSH 0.3 and later, `console.log` in 0.2.2, where a program has no `inspect`. */
const PROGRAM_PRINT = "const show = typeof inspect === 'function' ? inspect : console.log"
/** How the plugin names an agent: a DSH agent preset named after the plugin and the agent. */
const AGENT_PRESET = 'e2e-claude-e2e-helper'
/** The Gemini CLI extension's TOML command `commands/e2e/hello.toml` and its agent, as DSH names them. */
const GEMINI_COMMAND = '/e2e-gemini-parts-e2e-hello'
const GEMINI_PRESET = 'e2e-gemini-parts-e2e-gemini-helper'
/** The fixture's agent without a tool list. */
const FREE_PRESET = 'e2e-claude-e2e-free'
const MCP_TOOL = 'mcp__plugin_e2e-claude_e2e-echo__echo'
/** DSH's profile management tool, and the package name of the trivial bundle a session installs with it. */
const PLUGIN_MANAGER_TOOL = 'plugin_manager'
const NOOP_BUNDLE = 'e2e-noop-bundle'
/**
 * How long DSH lets a silent pnpm run before it terminates it (`plugin-manager` row, `idleTimeoutMs`, 10 minutes by
 * default): short here, so a stalled pnpm fails the check quickly (see the check).
 */
const PNPM_IDLE_MS = 20_000
/** The Remote namespace the plugin serves to the browser. */
const REMOTE_NAMESPACE = 'harnessCompat'
/** The surface the status line row publishes, which the browser reads under the composer. */
const STATUS_SURFACE = 'harness-forge-statusline'
/** The stub language server the plugin's own tests use. */
const LSP_STUB = join(REPO, 'packages', 'plugin', 'test', 'fixtures', 'lsp-stub-server.mjs')

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/**
 * The packages of `root`'s production dependency closure in a hoisted profile that declare `os` or `cpu`,
 * as `name@version`. Resolved as Node resolves them: nested `node_modules` first, then the profile's.
 */
function platformPackagesOf(profile: string, root: string): string[] {
  const top = join(profile, 'node_modules')
  const found: string[] = []
  const seen = new Set<string>()
  const visit = (dir: string): void => {
    if (seen.has(dir)) return
    seen.add(dir)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; os?: unknown; cpu?: unknown; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
    if (manifest.os !== undefined || manifest.cpu !== undefined) found.push(`${manifest.name}@${manifest.version}`)
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
      let at = dir
      let resolved: string | undefined
      while (resolved === undefined && at.startsWith(top)) {
        const candidate = join(at, 'node_modules', ...name.split('/'))
        if (existsSync(join(candidate, 'package.json'))) resolved = candidate
        else at = dirname(at)
      }
      if (resolved === undefined && existsSync(join(top, ...name.split('/'), 'package.json'))) resolved = join(top, ...name.split('/'))
      if (resolved !== undefined) visit(resolved)
    }
  }
  visit(join(top, ...root.split('/')))
  return found
}

/** A script for the main agent: its n-th model request gets the n-th reply, then a closing text. */
function steps(...replies: Reply[]): Policy {
  return (_request, seen) => replies[seen.filter(request => !isAuxiliary(request)).length]
}

const call = (name: string, input: Record<string, unknown>): Reply => ({ tools: [{ name, input }] })

/** The text of a request's last message: the result of the tool call the model made last. */
function lastMessageText(request: MessagesRequest): string {
  const last = request.messages?.at(-1)
  return last === undefined ? '' : requestText({ messages: [last] })
}

/** The first request that offered tools: what the model sees at the start of a session. */
function firstAgentRequest(session: Session) {
  const request = session.requests.find(item => !isAuxiliary(item))
  assert(request !== undefined, `the session never reached the model (exit ${String(session.exitCode)}): ${session.stderr.slice(-400)}`)
  return request
}

/** A session several checks read; it runs once. */
const scenarios = new Map<string, Promise<Session>>()
function scenario(name: string, start: () => Promise<Session>): Promise<Session> {
  let session = scenarios.get(name)
  if (session === undefined) {
    session = start()
    scenarios.set(name, session)
  }
  return session
}

/**
 * A Claude Code marketplace in a local git repository, as one on GitHub is: an entry inside it and its
 * `.claude-plugin/marketplace.json`. Returns its `file://` URL, which Harness Forge clones as it clones a remote.
 */
function localMarketplace(sandbox: Sandbox): string {
  const dir = sandbox.directory('net-market')
  const files: Record<string, string> = {
    '.claude-plugin/marketplace.json': JSON.stringify({ name: 'e2e-net-market', owner: { name: 'E2E' }, plugins: [{ name: 'net-plugin', source: './plugins/net-plugin', description: 'Fetched from a marketplace' }] }),
    'plugins/net-plugin/.claude-plugin/plugin.json': JSON.stringify({ name: 'net-plugin', version: '1.0.0' }),
    'plugins/net-plugin/skills/net-skill/SKILL.md': '---\nname: net-skill\ndescription: E2E network skill\n---\n\nNET-BODY-6e1f: the network word is lantern.\n',
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=E2E', ...args], { cwd: dir, stdio: 'ignore' }) }
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'marketplace')
  return pathToFileURL(dir).href
}

const hookScenario = (sandbox: Sandbox): Promise<Session> => scenario('hooks', () => runSession(sandbox, {
  name: 'hooks',
  task: 'Run the commands.',
  preload: [CLAUDE_PLUGIN],
  policy: steps(
    call('bash', { command: 'echo E2E-ALLOWED', description: 'Print a word' }),
    call('bash', { command: 'touch denied-ran.txt # E2E-DENY', description: 'Create a file' }),
  ),
}))

export const checks: readonly Check[] = [
  {
    name: 'skill',
    async run(sandbox) {
      const session = await runSession(sandbox, {
        name: 'skill',
        task: 'What is the e2e secret word?',
        preload: [CLAUDE_PLUGIN],
        policy: steps(call('skill', { name: 'e2e-skill' })),
      })
      assert(requestText(firstAgentRequest(session)).includes('`e2e-skill`: E2E smoke skill'), 'the skill is not in the model\'s skill catalog')
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('SKILL-BODY-7f3a'), `the skill did not load: ${loaded?.text ?? 'no skill call'}`)
      return 'listed in the catalog and loaded'
    },
  },
  {
    name: 'command',
    async run(sandbox) {
      const session = await runSession(sandbox, {
        name: 'command',
        task: 'Run the command.',
        preload: [CLAUDE_PLUGIN],
        policy: steps(call('lab_command', { line: `${GREET_COMMAND} World` })),
      })
      const [dispatch] = toolResults(session.events, 'lab_command')
      assert(dispatch !== undefined && !dispatch.text.includes('unknown-command'), `the command is not registered: ${dispatch?.text ?? 'no lab_command call'}`)
      // The expanded body, with the argument in place of $ARGUMENTS, reaches the model after the dispatch.
      const expanded = session.requests.find(request => requestText(request).includes('COMMAND-BODY-91c2: greet World in one short sentence'))
      assert(expanded !== undefined, `the expanded command never reached the model (dispatch: ${dispatch.text})`)
      return 'dispatched with its argument expanded'
    },
  },
  {
    name: 'agent',
    async run(sandbox) {
      // The parent delegates to the plugin's agent and waits for it; the child answers under the agent's own prompt.
      const policy: Policy = (request, seen) => {
        if (systemText(request).includes('AGENT-BODY-5d1e')) return { text: 'HELPER-DONE' }
        const turns = seen.filter(item => !isAuxiliary(item) && !systemText(item).includes('AGENT-BODY-5d1e')).length
        if (turns === 0) return call(AGENT_TOOL, { description: 'Ask the helper', prompt: 'Say your word.', agent_preset: AGENT_PRESET })
        if (turns === 1 && toolNames(request).includes('wait_agent')) return call('wait_agent', { timeout_ms: 60_000 })
        return undefined
      }
      const session = await runSession(sandbox, { name: 'agent', task: 'Delegate to the e2e helper.', preload: [CLAUDE_PLUGIN], policy })
      const offered = firstAgentRequest(session).tools?.find(tool => tool.name === AGENT_TOOL)
      assert(JSON.stringify(offered).includes(AGENT_PRESET), 'the agent is not offered for delegation')
      assert(session.requests.some(request => systemText(request).includes('AGENT-BODY-5d1e')), 'the delegated agent did not run under its own prompt')
      const last = session.requests.filter(request => !isAuxiliary(request) && !systemText(request).includes('AGENT-BODY-5d1e')).at(-1)!
      assert(requestText(last).includes('HELPER-DONE'), 'the agent\'s answer did not come back to the parent')
      return 'offered for delegation, ran under its prompt, answered the parent'
    },
  },
  {
    name: 'agent-ptc',
    async run(sandbox) {
      // With DSH's `ptc` preset as the default, agents call their tools from `run_code` programs, whose Node calls no
      // tool list holds. So an agent with a tool list (`tools: Read`) runs on a native root, calling `read` itself,
      // while an agent without one (`e2e-free`) stays on the preset's `run_code`.
      const cwd = sandbox.directory('agent-ptc')
      mkdirSync(cwd, { recursive: true })
      const probe = join(cwd, 'ptc-probe.txt')
      writeFileSync(probe, 'PTC-PROBE-4e7a\n')
      const helper = (request: MessagesRequest): boolean => systemText(request).includes('AGENT-BODY-5d1e')
      const free = (request: MessagesRequest): boolean => systemText(request).includes('FREE-BODY-9c3b')
      const policy: Policy = (request, seen) => {
        if (helper(request)) return seen.filter(item => !isAuxiliary(item) && helper(item)).length === 0 ? call('read', { file_path: probe }) : { text: 'HELPER-DONE' }
        if (free(request)) return { text: 'FREE-DONE' }
        if (seen.filter(item => !isAuxiliary(item) && !helper(item) && !free(item)).length > 0) return undefined
        // DSH 0.2.2 has no `wait_agent`: there the delegation itself answers.
        const start = (preset: string): string => `show(await tools.${AGENT_TOOL}({ description: 'Ask ${preset}', prompt: 'Answer.', agent_preset: '${preset}' }))\ntry { show(await tools.wait_agent({ timeout_ms: 60000 })) } catch (error) { show(String(error)) }`
        return call('run_code', { description: 'Ask both agents', code: [PROGRAM_PRINT, start(AGENT_PRESET), start(FREE_PRESET)].join('\n') })
      }
      const session = await runSession(sandbox, {
        name: 'agent-ptc',
        task: 'Delegate to the e2e agents.',
        cwd,
        preload: [CLAUDE_PLUGIN],
        rows: [{ id: 'agent-preset-registry', config: { default: 'ptc' } }],
        policy,
      })
      assert(toolNames(firstAgentRequest(session)).includes('run_code'), `the parent does not run on the ptc preset: ${toolNames(firstAgentRequest(session)).join(', ')}`)
      const [asked, answered] = session.requests.filter(helper)
      assert(asked !== undefined, 'the helper never ran')
      const offered = toolNames(asked)
      assert(offered.includes('read') && !offered.includes('run_code'), `the helper is not on a native root: ${offered.join(', ')}`)
      assert(answered !== undefined && lastMessageText(answered).includes('PTC-PROBE-4e7a'), `the helper's read did not return the probe: ${answered === undefined ? 'no second request' : lastMessageText(answered).slice(0, 400)}`)
      const unrestricted = session.requests.find(free)
      assert(unrestricted !== undefined, 'the unrestricted agent never ran')
      assert(toolNames(unrestricted).includes('run_code'), `the unrestricted agent left the ptc preset: ${toolNames(unrestricted).join(', ')}`)
      return 'an agent with a tool list runs on a native root and reads; one without stays on run_code'
    },
  },
  {
    name: 'hook-runs',
    async run(sandbox) {
      const session = await hookScenario(sandbox)
      const log = join(session.cwd, 'e2e-plugin-hook.log')
      assert(existsSync(log), 'the PreToolUse hook left no log: it never ran')
      assert(readFileSync(log, 'utf8').includes('E2E-ALLOWED'), 'the hook ran without the tool call on its stdin')
      const [allowed] = toolResults(session.events, 'bash')
      assert(allowed?.ok === true && allowed.text.includes('E2E-ALLOWED'), `an allowed command did not run: ${allowed?.text ?? 'no bash call'}`)
      return 'ran before the tool call and let it through'
    },
  },
  {
    name: 'hooks-ptc',
    async run(sandbox) {
      // On DSH's `ptc` preset the model calls tools from a `run_code` program: each call a program makes is a tool
      // call of its own, which PreToolUse and PostToolUse hooks see and a hook can block.
      const plugin = sandbox.directory('ptc-hooks-plugin')
      const hook = (script: string): Record<string, unknown> => ({ type: 'command', command: `bash "\${CLAUDE_PLUGIN_ROOT}/hooks/${script}"` })
      const files: Record<string, string> = {
        '.claude-plugin/plugin.json': JSON.stringify({ name: 'e2e-ptc-hooks', version: '1.0.0' }),
        'hooks/hooks.json': JSON.stringify({ hooks: {
          PreToolUse: [{ matcher: '*', hooks: [hook('log.sh')] }, { matcher: 'Bash', hooks: [hook('deny.sh')] }],
          PostToolUse: [{ matcher: '*', hooks: [hook('log.sh')] }],
        } }),
        'hooks/log.sh': 'printf \'%s\\n\' "$(cat)" >> "$CLAUDE_PROJECT_DIR/ptc-hooks.log"\n',
        'hooks/deny.sh': 'case "$(cat)" in *PTC-BLOCK*) echo "blocked by the ptc hook" >&2; exit 2;; esac\n',
      }
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(plugin, path)), { recursive: true })
        writeFileSync(join(plugin, path), content)
      }
      const code = [
        PROGRAM_PRINT,
        'show(await tools.bash({ command: \'echo E2E-ALLOWED\', description: \'Print a word\' }))',
        'try { show(await tools.bash({ command: \'touch denied-ran.txt # PTC-BLOCK\', description: \'Create a file\' })) } catch (error) { show(`REFUSED: ${String(error)}`) }',
      ].join('\n')
      const session = await runSession(sandbox, {
        name: 'hooks-ptc',
        task: 'Run the commands.',
        // Its own marker: the plugins earlier checks installed block `E2E-DENY` themselves.
        preload: [`claude-code:${plugin}`],
        rows: [{ id: 'agent-preset-registry', config: { default: 'ptc' } }],
        policy: steps(call('run_code', { description: 'Run the commands', code })),
      })
      assert(toolNames(firstAgentRequest(session)).includes('run_code'), 'the session does not run on the ptc preset')
      const logged = existsSync(join(session.cwd, 'ptc-hooks.log'))
        ? readFileSync(join(session.cwd, 'ptc-hooks.log'), 'utf8').split('\n').filter(line => line.length > 0).map(line => JSON.parse(line) as { hook_event_name?: string; tool_name?: string; tool_input?: { command?: string } })
        : []
      const seen = (event: string, command: string): boolean => logged.some(input => input.hook_event_name === event && input.tool_name === 'Bash' && input.tool_input?.command === command)
      assert(seen('PreToolUse', 'echo E2E-ALLOWED'), `PreToolUse did not see the program's Bash call: ${JSON.stringify(logged).slice(0, 600)}`)
      assert(seen('PostToolUse', 'echo E2E-ALLOWED'), `PostToolUse did not see the program's Bash call: ${JSON.stringify(logged).slice(0, 600)}`)
      assert(!existsSync(join(session.cwd, 'denied-ran.txt')), 'the blocked command ran anyway')
      const result = lastMessageText(session.requests.filter(request => !isAuxiliary(request)).at(1) ?? {})
      assert(result.includes('E2E-ALLOWED') && result.includes('blocked by the ptc hook'), `the program did not see the hook's reason: ${result.slice(0, 600)}`)
      const outer = logged.filter(input => input.tool_name !== 'Bash').map(input => `${input.hook_event_name ?? '?'} ${input.tool_name ?? '?'}`)
      return `the program's calls reach PreToolUse and PostToolUse, exit 2 blocks one with its reason; the program itself: ${outer.length > 0 ? [...new Set(outer)].join(', ') : 'no hook'}`
    },
  },
  {
    name: 'hook-deny',
    async run(sandbox) {
      const session = await hookScenario(sandbox)
      const denied = toolResults(session.events, 'bash')[1]
      assert(denied !== undefined && !denied.ok, `the denied command was not reported as failed: ${denied?.text ?? 'no second bash call'}`)
      assert(denied.text.includes('blocked by the e2e hook'), `the deny reason did not reach the model: ${denied.text}`)
      assert(!existsSync(join(session.cwd, 'denied-ran.txt')), 'the denied command ran anyway')
      return 'blocked the tool call with its reason'
    },
  },
  {
    name: 'mcp',
    async run(sandbox) {
      const session = await runSession(sandbox, {
        name: 'mcp',
        task: 'Echo ping.',
        preload: [CLAUDE_PLUGIN],
        policy: steps(call(MCP_TOOL, { text: 'ping' })),
      })
      assert(toolNames(firstAgentRequest(session)).includes(MCP_TOOL), 'the MCP tool is not offered to the model')
      const [echoed] = toolResults(session.events, MCP_TOOL)
      assert(echoed?.ok === true && echoed.text.includes('MCP-ECHO:ping'), `the MCP tool call failed: ${echoed?.text ?? 'no call'}`)
      return 'listed and callable'
    },
  },
  {
    name: 'user-setup',
    async run(sandbox) {
      cpSync(join(FIXTURES, 'claude-home/.claude'), join(sandbox.home, '.claude'), { recursive: true })
      const session = await runSession(sandbox, {
        name: 'user-setup',
        task: 'Run a command.',
        preload: [`claude-code:${join(sandbox.home, '.claude')}`],
        policy: steps(call('skill', { name: 'home-skill' }), call('bash', { command: 'echo E2E-USER', description: 'Print a word' })),
      })
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('HOME-BODY-c04d'), `the ~/.claude skill did not load: ${loaded?.text ?? 'no skill call'}`)
      const log = join(session.cwd, 'e2e-user-hook.log')
      assert(existsSync(log) && readFileSync(log, 'utf8').includes('E2E-USER'), 'the ~/.claude settings hook did not run')
      return '~/.claude skill loads and its settings hook runs'
    },
  },
  {
    name: 'codex-plugin',
    async run(sandbox) {
      const session = await runSession(sandbox, {
        name: 'codex',
        task: 'What is the codex secret word?',
        preload: [`codex:${CODEX_PLUGIN}`],
        policy: steps(call('skill', { name: 'codex-skill' })),
      })
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('CODEX-BODY-2b8c'), `the Codex skill did not load: ${loaded?.text ?? 'no skill call'}`)
      return 'Codex skill loads'
    },
  },
  {
    name: 'gemini-cli',
    async run(sandbox) {
      const cwd = sandbox.directory('gemini-workspace')
      const root = join(sandbox.root, 'e2e-gemini')
      cpSync(join(FIXTURES, 'gemini-cli'), root, { recursive: true })
      // Reuse the tiny echo server. Gemini supplies both its path and the log's workspace path.
      cpSync(join(CLAUDE_PLUGIN, 'mcp'), join(root, 'mcp'), { recursive: true })
      const tool = 'mcp__gemini-echo__echo'
      const session = await runSession(sandbox, {
        name: 'gemini-cli',
        task: 'Load the Gemini word and echo ping.',
        cwd,
        preload: [root],
        policy: steps(call('skill', { name: 'gemini-word' }), call(tool, { text: 'ping' }), call('mcp__gemini-hidden__echo', { text: 'hidden' })),
      })
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('GEMINI-BODY-55a9'), `the Gemini skill did not load: ${loaded?.text ?? 'no skill call'}`)
      assert(toolNames(firstAgentRequest(session)).includes(tool), 'the Gemini MCP tool is not offered to the model')
      const [echoed] = toolResults(session.events, tool)
      assert(echoed?.ok === true && echoed.text.includes('MCP-ECHO:ping'), `the Gemini MCP call failed: ${echoed?.text ?? 'no call'}`)
      assert(readFileSync(join(cwd, 'gemini-echo.jsonl'), 'utf8').includes('ping'), 'the server did not log in the workspace')
      // `excludeTools` keeps a tool from running, whether or not the server's route lists it.
      const [hidden] = toolResults(session.events, 'mcp__gemini-hidden__echo')
      assert(hidden !== undefined, 'the call to a tool the extension excludes has no result')
      assert(hidden.ok !== true && !hidden.text.includes('MCP-ECHO:'), `a tool the extension excludes ran: ${hidden.text}`)
      return 'Gemini CLI extension detected, skill loaded, MCP paths resolved and an excluded tool refused'
    },
  },
  {
    name: 'gemini-parts',
    async run(sandbox) {
      // A Gemini CLI extension's context file (with an import) in the system prompt, its TOML command with `{{args}}`
      // and `!{…}`, and its agent with a Gemini CLI tool list.
      const cwd = sandbox.directory('gemini-parts-workspace')
      const root = join(sandbox.root, 'e2e-gemini-parts')
      cpSync(join(FIXTURES, 'gemini-parts'), root, { recursive: true })
      const command = await runSession(sandbox, {
        name: 'gemini-parts-command',
        task: 'Run the Gemini command.',
        cwd,
        preload: [root],
        policy: steps(call('lab_command', { line: `${GEMINI_COMMAND} World` })),
      })
      const system = systemText(firstAgentRequest(command))
      assert(system.includes('GEMINI-CONTEXT-6e21') && system.includes('GEMINI-IMPORT-0b4d'), 'the extension\'s context file and its import are not in the system prompt')
      assert(system.includes('(Gemini CLI context of the plugin e2e-gemini-parts)'), 'the context file\'s heading does not say where it comes from')
      const [dispatch] = toolResults(command.events, 'lab_command')
      assert(dispatch !== undefined && !dispatch.text.includes('unknown-command'), `the TOML command is not registered: ${dispatch?.text ?? 'no lab_command call'}`)
      const expanded = command.requests.find(request => requestText(request).includes('GEMINI-COMMAND-4a7f: greet World.'))
      assert(expanded !== undefined, `the expanded TOML command never reached the model (dispatch: ${dispatch.text})`)
      assert(requestText(expanded).includes('Shell said: SHELL-42 World'), 'the !{…} injection did not run with the argument')
      const policy: Policy = (request, seen) => {
        if (systemText(request).includes('GEMINI-AGENT-8c3d')) return { text: 'GEMINI-HELPER-DONE' }
        const turns = seen.filter(item => !isAuxiliary(item) && !systemText(item).includes('GEMINI-AGENT-8c3d')).length
        if (turns === 0) return call(AGENT_TOOL, { description: 'Ask the Gemini helper', prompt: 'Say your word.', agent_preset: GEMINI_PRESET })
        if (turns === 1 && toolNames(request).includes('wait_agent')) return call('wait_agent', { timeout_ms: 60_000 })
        return undefined
      }
      const agent = await runSession(sandbox, { name: 'gemini-parts-agent', task: 'Delegate to the Gemini helper.', cwd, preload: [root], policy })
      const child = agent.requests.find(request => systemText(request).includes('GEMINI-AGENT-8c3d'))
      assert(child !== undefined, 'the Gemini agent did not run under its own prompt')
      // `tools: [read_file]` is DSH's `read` (and `read_image`): no shell for this agent.
      const tools = toolNames(child)
      assert(tools.includes('read') && !tools.includes('bash') && !tools.includes('write'), `the agent's Gemini tool list did not filter its tools: ${tools.join(', ')}`)
      const last = agent.requests.filter(request => !isAuxiliary(request) && !systemText(request).includes('GEMINI-AGENT-8c3d')).at(-1)!
      assert(requestText(last).includes('GEMINI-HELPER-DONE'), 'the Gemini agent\'s answer did not come back to the parent')
      return 'context file and its import in the system prompt, TOML command expanded with its shell output, agent ran with its tool list'
    },
  },
  {
    name: 'cursor',
    async run(sandbox) {
      const cwd = sandbox.directory('cursor-workspace')
      const root = join(sandbox.root, 'e2e-cursor')
      cpSync(join(FIXTURES, 'cursor'), root, { recursive: true })
      cpSync(join(CLAUDE_PLUGIN, 'mcp'), join(root, 'mcp'), { recursive: true })
      const tool = 'mcp__cursor-echo__echo'
      const session = await runSession(sandbox, {
        name: 'cursor',
        task: 'Load the word and echo ping.',
        cwd,
        preload: [root],
        policy: steps(call('skill', { name: 'cursor-word' }), call(tool, { text: 'ping' })),
      })
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('CURSOR-BODY-31c7'), `the Cursor skill did not load: ${loaded?.text ?? 'no skill call'}`)
      assert(toolNames(firstAgentRequest(session)).includes(tool), 'the Cursor MCP tool is not offered to the model')
      const [echoed] = toolResults(session.events, tool)
      assert(echoed?.ok === true && echoed.text.includes('MCP-ECHO:ping'), `the Cursor MCP call failed: ${echoed?.text ?? 'no call'}`)
      assert(readFileSync(join(cwd, 'cursor-echo.jsonl'), 'utf8').includes('ping'), 'the server did not log where its configuration says')
      return 'Cursor plugin detected, skill loaded and MCP server called'
    },
  },
  {
    name: 'copilot-cli',
    async run(sandbox) {
      const cwd = sandbox.directory('copilot-cli-workspace')
      const root = join(sandbox.root, 'e2e-copilot')
      cpSync(join(FIXTURES, 'copilot-cli'), root, { recursive: true })
      cpSync(join(CLAUDE_PLUGIN, 'mcp'), join(root, 'mcp'), { recursive: true })
      const tool = 'mcp__copilot-echo__echo'
      const session = await runSession(sandbox, {
        name: 'copilot-cli',
        task: 'Load the word and echo ping.',
        cwd,
        preload: [root],
        policy: steps(call('skill', { name: 'copilot-word' }), call(tool, { text: 'ping' })),
      })
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('COPILOT-BODY-8e2f'), `the Copilot CLI skill did not load: ${loaded?.text ?? 'no skill call'}`)
      assert(toolNames(firstAgentRequest(session)).includes(tool), 'the Copilot CLI MCP tool is not offered to the model')
      const [echoed] = toolResults(session.events, tool)
      assert(echoed?.ok === true && echoed.text.includes('MCP-ECHO:ping'), `the Copilot CLI MCP call failed: ${echoed?.text ?? 'no call'}`)
      assert(readFileSync(join(root, 'copilot-echo.jsonl'), 'utf8').includes('ping'), 'the server did not log where its configuration says')
      return 'Copilot CLI plugin detected, skill loaded and MCP server called'
    },
  },
  {
    name: 'kimi-code',
    async run(sandbox) {
      const cwd = sandbox.directory('kimi-code-workspace')
      const root = join(sandbox.root, 'e2e-kimi')
      cpSync(join(FIXTURES, 'kimi-code'), root, { recursive: true })
      cpSync(join(CLAUDE_PLUGIN, 'mcp'), join(root, 'mcp'), { recursive: true })
      const tool = 'mcp__kimi-echo__echo'
      const session = await runSession(sandbox, {
        name: 'kimi-code',
        task: 'Load the word and echo ping.',
        cwd,
        preload: [root],
        policy: steps(call('skill', { name: 'kimi-word' }), call(tool, { text: 'ping' })),
      })
      const [loaded] = toolResults(session.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('KIMI-BODY-4d0b'), `the Kimi Code skill did not load: ${loaded?.text ?? 'no skill call'}`)
      assert(toolNames(firstAgentRequest(session)).includes(tool), 'the Kimi Code MCP tool is not offered to the model')
      const [echoed] = toolResults(session.events, tool)
      assert(echoed?.ok === true && echoed.text.includes('MCP-ECHO:ping'), `the Kimi Code MCP call failed: ${echoed?.text ?? 'no call'}`)
      assert(readFileSync(join(root, 'kimi-echo.jsonl'), 'utf8').includes('ping'), 'the server did not log where its configuration says')
      return 'Kimi Code plugin detected, skill loaded and MCP server called'
    },
  },
  {
    name: 'instructions',
    async run(sandbox) {
      // DSH reads CLAUDE.md itself; the plugin adds what DSH does not: the user's file, .claude/CLAUDE.md and @imports.
      const cwd = sandbox.directory('instructions')
      mkdirSync(join(cwd, '.claude'), { recursive: true })
      writeFileSync(join(cwd, 'CLAUDE.md'), 'ROOT-INSTRUCTION-52f0 @notes.md\n')
      writeFileSync(join(cwd, '.claude/CLAUDE.md'), 'DOT-INSTRUCTION-3c9e\n')
      writeFileSync(join(cwd, 'notes.md'), 'IMPORTED-NOTE-8b21\n')
      const userFile = join(sandbox.home, '.claude/CLAUDE.md')
      mkdirSync(join(sandbox.home, '.claude'), { recursive: true })
      writeFileSync(userFile, 'USER-INSTRUCTION-aa17\n')
      try {
        const session = await runSession(sandbox, { name: 'instructions', task: 'Hello.', cwd, policy: () => undefined })
        const request = firstAgentRequest(session)
        const system = systemText(request)
        for (const marker of ['USER-INSTRUCTION-aa17', 'DOT-INSTRUCTION-3c9e', 'IMPORTED-NOTE-8b21']) assert(system.includes(marker), `${marker} is not in the system prompt`)
        assert(requestText(request).includes('ROOT-INSTRUCTION-52f0'), 'DSH did not load the project CLAUDE.md')
        assert(!system.includes('ROOT-INSTRUCTION-52f0'), 'the project CLAUDE.md was added twice')
        return 'user, .claude and imported files in the system prompt; the project file left to DSH'
      } finally {
        rmSync(userFile, { force: true })
      }
    },
  },
  {
    name: 'session-import',
    async run(sandbox) {
      const cwd = sandbox.directory('import')
      const transcript = join(sandbox.root, '11111111-2222-4333-8444-555555555555.jsonl')
      writeFileSync(transcript, readFileSync(join(FIXTURES, 'sessions/claude-session.jsonl'), 'utf8').replaceAll('__CWD__', cwd))
      mkdirSync(cwd, { recursive: true })
      const imported = await runSession(sandbox, {
        name: 'import',
        task: 'Import the session.',
        cwd,
        policy: steps(call('lab_remote', { namespace: REMOTE_NAMESPACE, method: 'importSession', request: { path: transcript, source: 'claude-code' } })),
      })
      const [result] = toolResults(imported.events, 'lab_remote')
      assert(result?.ok === true, `importSession failed: ${result?.text ?? 'no call'}`)
      const sessionId = /"(?:sessionId|id|targetId)":"([^"]+)"/u.exec(result.text)?.[1]
      assert(sessionId !== undefined, `importSession returned no session id: ${result.text}`)
      // Registered with the running DSH, so it opens at once (no restart), grouped under its project.
      assert(result.text.includes('"live":true'), `the imported session is not live in DSH: ${result.text}`)
      assert(result.text.includes('"workspace":'), `the imported session is not in the workspace of its directory: ${result.text}`)
      // The imported history is what the model sees when the session continues in DSH.
      const resumed = await runSession(sandbox, { name: 'resume', task: 'Continue.', cwd, args: ['--session-id', sessionId], policy: () => undefined })
      const request = firstAgentRequest(resumed)
      assert(requestText(request).includes('IMPORT-MARK-a1b2'), 'the imported conversation did not reach the model')
      return `imported as ${sessionId}, live at once in its workspace, and continued with its history`
    },
  },
  {
    name: 'project-trust',
    async run(sandbox) {
      // A cloned project's own hook must not run until the person trusts the folder; then it runs in the open session.
      // Its deny rule is a restriction, so it blocks a call at once even though the same file also holds an allow rule and an env.
      const cwd = sandbox.directory('project-trust')
      mkdirSync(join(cwd, '.claude'), { recursive: true })
      writeFileSync(join(cwd, '.claude/settings.json'), JSON.stringify({
        permissions: { allow: ['Bash(echo E2E-GRANTED:*)'], deny: ['Bash(echo E2E-DENIED:*)'] },
        env: { E2E_PROJECT_ENV: 'set' },
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'cat >> "$CLAUDE_PROJECT_DIR/project-hook.log"' }] }] },
      }))
      const remote = (method: string, request: Record<string, unknown>): Reply => call('lab_remote', { namespace: REMOTE_NAMESPACE, method, request })
      const session = await runSession(sandbox, {
        name: 'project-trust',
        task: 'Run the commands.',
        cwd,
        policy: steps(
          call('bash', { command: 'echo E2E-UNTRUSTED', description: 'Print a word' }),
          call('bash', { command: 'echo E2E-DENIED', description: 'Print a word the project denies' }),
          remote('workspaceTrust', { cwd }),
          remote('trustWorkspace', { cwd, trusted: true }),
          call('bash', { command: 'echo E2E-TRUSTED', description: 'Print a word' }),
        ),
      })
      const log = join(cwd, 'project-hook.log')
      const ran = existsSync(log) ? readFileSync(log, 'utf8') : ''
      const [before, denied, after] = toolResults(session.events, 'bash')
      assert(before?.ok === true && after?.ok === true, `the commands did not run: ${before?.text ?? 'none'} / ${after?.text ?? 'none'}`)
      assert(denied?.ok === false && denied.text.includes('denied by the rule Bash(echo E2E-DENIED:*)'), `the untrusted project's deny rule did not block the call: ${denied?.text ?? 'none'}`)
      assert(!ran.includes('E2E-DENIED'), 'the project hook saw a call its deny rule blocks')
      assert(!ran.includes('E2E-UNTRUSTED'), 'the project hook ran before the workspace was trusted')
      const [status] = toolResults(session.events, 'lab_remote')
      assert(status?.ok === true && status.text.includes('"trusted":false') && status.text.includes('waiting for you to trust this workspace'), `workspaceTrust did not report the waiting hook: ${status?.text ?? 'no call'}`)
      assert(ran.includes('E2E-TRUSTED'), 'the project hook did not run after the workspace was trusted')
      return 'hook held back while untrusted, deny rule applied at once, hook ran once trusted'
    },
  },
  {
    name: 'project-trust-revoke',
    async run(sandbox) {
      // Trust is a decision the person can take back: after it, a new session in the folder holds the project hook back again.
      const cwd = sandbox.directory('trust-revoke')
      mkdirSync(join(cwd, '.claude'), { recursive: true })
      writeFileSync(join(cwd, '.claude/settings.json'), JSON.stringify({
        permissions: { deny: ['Bash(echo E2E-DENIED:*)'] },
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'cat >> "$CLAUDE_PROJECT_DIR/project-hook.log"' }] }] },
      }))
      const remote = (method: string, request: Record<string, unknown>): Reply => call('lab_remote', { namespace: REMOTE_NAMESPACE, method, request })
      const trusting = await runSession(sandbox, {
        name: 'trust-revoke-grant',
        task: 'Trust the folder, run a command, then take the trust back.',
        cwd,
        policy: steps(
          remote('trustWorkspace', { cwd, trusted: true }),
          call('bash', { command: 'echo E2E-TRUSTED', description: 'Print a word' }),
          remote('trustWorkspace', { cwd, trusted: false }),
        ),
      })
      const log = join(cwd, 'project-hook.log')
      assert(existsSync(log) && readFileSync(log, 'utf8').includes('E2E-TRUSTED'), 'the project hook did not run while the workspace was trusted')
      const [granted, revoked] = toolResults(trusting.events, 'lab_remote')
      assert(granted?.ok === true && granted.text.includes('"trusted":true'), `trustWorkspace did not trust the folder: ${granted?.text ?? 'no call'}`)
      assert(revoked?.ok === true && revoked.text.includes('"trusted":false') && revoked.text.includes('"stillLive":[]'), `trustWorkspace did not revoke the trust: ${revoked?.text ?? 'no call'}`)
      rmSync(log)

      const after = await runSession(sandbox, {
        name: 'trust-revoke-after',
        task: 'Run the commands.',
        cwd,
        policy: steps(
          remote('workspaceTrust', { cwd }),
          call('bash', { command: 'echo E2E-REVOKED', description: 'Print a word' }),
          call('bash', { command: 'echo E2E-DENIED', description: 'Print a word the project denies' }),
        ),
      })
      const [status] = toolResults(after.events, 'lab_remote')
      assert(status?.ok === true && status.text.includes('"trusted":false') && status.text.includes('waiting for you to trust this workspace'), `the folder is still trusted in a new session: ${status?.text ?? 'no call'}`)
      const [ran, denied] = toolResults(after.events, 'bash')
      assert(ran?.ok === true, `the command did not run: ${ran?.text ?? 'no bash call'}`)
      assert(!existsSync(log), `the project hook ran after the trust was revoked: ${existsSync(log) ? readFileSync(log, 'utf8').slice(0, 200) : ''}`)
      assert(denied?.ok === false && denied.text.includes('denied by the rule Bash(echo E2E-DENIED:*)'), `the deny rule did not apply after the revoke: ${denied?.text ?? 'none'}`)
      return 'hook ran while trusted; after the revoke a new session holds it back and the deny rule still applies'
    },
  },
  {
    name: 'agent-skills-folder',
    async run(sandbox) {
      // A folder of SKILL.md skills with no plugin manifest, listed in Forge's settings: found, installed, and its skills load.
      const folder = join(sandbox.root, 'team-skills')
      cpSync(join(FIXTURES, 'agent-skills'), folder, { recursive: true })
      const remote = (method: string, request: Record<string, unknown>): Reply => call('lab_remote', { namespace: REMOTE_NAMESPACE, method, request })
      const installing = await runSession(sandbox, {
        name: 'agent-skills-install',
        task: 'List the skills folder and install it.',
        policy: steps(
          remote('saveSettings', { discoveryRoots: [folder] }),
          remote('discover', {}),
          remote('installPlugin', { path: folder, source: 'agent-skills' }),
        ),
      })
      const [, discovered, installed] = toolResults(installing.events, 'lab_remote')
      assert(discovered?.ok === true && discovered.text.includes('"source":"agent-skills"') && discovered.text.includes(folder), `discover did not find the listed folder as Agent Skills: ${discovered?.text.slice(0, 400) ?? 'no call'}`)
      assert(installed?.ok === true, `installPlugin failed: ${installed?.text ?? 'no call'}`)

      // The folder's `agents` skill is a skill, not a plugin directory: it must not turn the folder into a Claude plugin.
      const using = await runSession(sandbox, { name: 'agent-skills-use', task: 'What is the folder word?', policy: steps(call('skill', { name: 'agents' })) })
      const catalog = requestText(firstAgentRequest(using))
      for (const line of ['`triage`: E2E triage skill', '`agents`: E2E skill named like a plugin directory']) assert(catalog.includes(line), `${line} is not in the model's skill catalog`)
      const [loaded] = toolResults(using.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('AGENTS-SKILL-BODY-3e7d'), `the skill did not load: ${loaded?.text ?? 'no skill call'}`)
      return 'folder listed, discovered as Agent Skills and installed; its skills are listed and one loads'
    },
  },
  {
    name: 'plugin-install',
    async run(sandbox) {
      // What Fill with AI's agent does: install a local bundle directory with plugin_manager from inside a session.
      const bundle = join(sandbox.root, 'noop-bundle')
      cpSync(join(FIXTURES, 'noop-bundle'), bundle, { recursive: true })
      // pnpm 11 with DSH's hoisted layout finishes the first install after a package with platform-specific optional
      // dependencies lands in the profile, then never exits. Harness Forge brings none, so the first call completes.
      const policy = steps(
        call(PLUGIN_MANAGER_TOOL, { action: 'install_bundle', target: bundle }),
        call(PLUGIN_MANAGER_TOOL, { action: 'list_bundles', limit: 100 }),
      )
      const session = await runSession(sandbox, {
        name: 'plugin-install',
        task: 'Install the bundle.',
        policy,
        // Live apply, as in the Web profile Fill with AI runs in: headless turns DSH's HMR off.
        rows: [{ id: 'hmr', disabled: false }, { id: 'plugin-manager', config: { idleTimeoutMs: PNPM_IDLE_MS } }],
        timeoutMs: 180_000,
      })
      const results = toolResults(session.events, PLUGIN_MANAGER_TOOL)
      assert(session.exitCode === 0, `the session did not finish (exit ${String(session.exitCode)}): ${results.at(-1)?.text.slice(0, 300) ?? session.stderr.slice(-400)}`)
      assert(results.length === 2, `a plugin_manager call never returned (${String(results.length)} results for 2 calls)`)
      const done = JSON.parse(results[0]!.text) as { application?: string; changed?: boolean }
      assert(done.changed === true && done.application === 'applied', `the first install_bundle did not install and apply the bundle live: ${results[0]!.text.slice(0, 400)}`)
      // The listing as the model received it: the JSON event clips long results.
      const listing = lastMessageText(session.requests.filter(item => !isAuxiliary(item)).at(-1)!)
      const listed = listedEntry(listing, NOOP_BUNDLE)
      assert(listed?.['enabled'] === true, `list_bundles does not show the bundle enabled: ${listing.slice(0, 400)}`)
      const manifest = JSON.parse(readFileSync(join(profileDir(sandbox), 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
      assert(manifest.dependencies?.[NOOP_BUNDLE] !== undefined, 'the profile does not depend on the installed bundle')
      const platformBound = platformPackagesOf(profileDir(sandbox), '@kirkchinese/harness-forge')
      assert(platformBound.length === 0, `Harness Forge brings packages restricted to an OS or CPU into the profile: ${platformBound.join(', ')}`)
      return 'installed on the first call, applied live and listed; no platform-specific package from Harness Forge'
    },
  },
  {
    name: 'network-install',
    async run(sandbox) {
      // What "Get plugins" does: open a marketplace, fetch an entry and show what it contains, then install it.
      const url = localMarketplace(sandbox)
      const remote = (method: string, request: Record<string, unknown>): Reply => call('lab_remote', { namespace: REMOTE_NAMESPACE, method, request })
      const policy: Policy = (request, seen) => {
        const turn = seen.filter(item => !isAuxiliary(item)).length
        if (turn === 0) return remote('remoteOpen', { input: url })
        if (turn === 1) return remote('remotePrepare', { input: url, entry: 'net-plugin' })
        if (turn === 2) {
          const token = /"token":"([0-9a-f]+)"/u.exec(lastMessageText(request))?.[1]
          return token === undefined ? { text: 'no token' } : remote('remoteInstall', { token })
        }
        return undefined
      }
      const installing = await runSession(sandbox, { name: 'network-install', task: 'Install the plugin.', policy })
      const [opened, prepared, installed] = toolResults(installing.events, 'lab_remote')
      assert(opened?.ok === true && opened.text.includes('e2e-net-market') && opened.text.includes('net-plugin'), `remoteOpen did not list the marketplace: ${opened?.text ?? 'no call'}`)
      assert(prepared?.ok === true && prepared.text.includes('"name":"net-skill"') && /"revision":"[0-9a-f]{12}"/u.test(prepared.text), `remotePrepare did not show the parts and the commit: ${prepared?.text ?? 'no call'}`)
      assert(installed?.ok === true, `remoteInstall failed: ${installed?.text ?? 'no call'}`)
      const fetched = join(profileDir(sandbox), '.harness-forge', 'data', 'remote', 'plugins')
      assert(existsSync(fetched), 'nothing was fetched into Harness Forge\'s data directory')
      assert(!existsSync(join(sandbox.home, '.claude', 'plugins')), 'the install wrote into ~/.claude')

      // The next session has the plugin, as one installed from disk.
      const using = await runSession(sandbox, { name: 'network-skill', task: 'What is the network word?', policy: steps(call('skill', { name: 'net-skill' })) })
      assert(requestText(firstAgentRequest(using)).includes('`net-skill`: E2E network skill'), 'the fetched skill is not in the model\'s skill catalog')
      const [loaded] = toolResults(using.events, 'skill')
      assert(loaded?.ok === true && loaded.text.includes('NET-BODY-6e1f'), `the fetched skill did not load: ${loaded?.text ?? 'no skill call'}`)
      return 'opened a git marketplace, confirmed, installed; its skill loads in the next session'
    },
  },
  {
    name: 'codex-hooks-settings',
    async run(sandbox) {
      // The person's own Codex settings configure the server the plugin's hooks call; the stub logs every call it gets.
      const codex = join(sandbox.home, '.codex')
      const calls = join(sandbox.root, 'settings-server-calls.jsonl')
      mkdirSync(codex, { recursive: true })
      writeFileSync(join(codex, 'config.toml'), `[mcp_servers.${SETTINGS_SERVER}]\ncommand = "node"\nargs = [${JSON.stringify(join(CLAUDE_PLUGIN, 'mcp', 'server.mjs'))}]\n\n[mcp_servers.${SETTINGS_SERVER}.env]\nE2E_MCP_LOG = ${JSON.stringify(calls)}\n`)
      const remote = (method: string, request: Record<string, unknown> = {}): Reply => call('lab_remote', { namespace: REMOTE_NAMESPACE, method, request })
      /** The hooks part of the plugin in the overview the model received last. */
      const hooksPart = (session: Session): { state?: string; reasons?: Array<{ code: string; detail: string }> } | undefined => {
        const text = lastMessageText(session.requests.filter(item => !isAuxiliary(item)).at(-1)!)
        const overview = JSON.parse(text.slice(text.indexOf('{'))) as { harnesses: Array<{ items: Array<{ name: string; parts: Array<{ kind: string; state: string; reasons: Array<{ code: string; detail: string }> }> }> }> }
        return overview.harnesses.flatMap(harness => harness.items).find(item => item.name === 'e2e-codex-hooks')?.parts.find(part => part.kind === 'hooks')
      }

      // Only the plugin is migrated: its hooks need the settings, and its Stop hook calls nothing.
      const alone = await runSession(sandbox, { name: 'codex-hooks-alone', task: 'Show the overview.', preload: [`codex:${CODEX_HOOKS_PLUGIN}`], policy: steps(remote('overview')) })
      const before = hooksPart(alone)
      assert(before?.state === 'needs-settings' && before.reasons?.[0]?.code === 'needs-own-settings' && before.reasons[0].detail === SETTINGS_SERVER, `the overview does not say the hooks need the Codex settings: ${JSON.stringify(before)}`)
      assert(!existsSync(calls), 'the hook called a server that is not connected')

      // The settings are migrated as the Discover row's button does it; the plugin is not migrated again.
      const migrated = await runSession(sandbox, { name: 'codex-hooks-settings', task: 'Migrate my Codex settings.', policy: steps(remote('installPlugin', { path: codex, source: 'codex' }), remote('overview')) })
      const [installed] = toolResults(migrated.events, 'lab_remote')
      assert(installed?.ok === true, `the Codex settings did not migrate: ${installed?.text ?? 'no call'}`)
      const after = hooksPart(migrated)
      assert(after?.state === 'works', `the hooks do not work once the settings are migrated: ${JSON.stringify(after)}`)

      // This session's Stop ran the hook on the settings' server, with the input filled from the event.
      const ran = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { text?: string }) : []
      assert(ran.some(item => /^Stop\|[^|]+\|\d+$/u.test(item.text ?? '')), `Stop did not call ${SETTINGS_SERVER} with the filled input: ${JSON.stringify(ran)}`)
      return 'needs the Codex settings while only the plugin is migrated; works once they are, and Stop calls their server'
    },
  },
  {
    name: 'statusline',
    async run(sandbox) {
      // The person's Claude Code status line: migrated with their settings, run with the session's JSON on stdin.
      const claude = join(sandbox.home, '.claude')
      mkdirSync(claude, { recursive: true })
      const script = join(sandbox.root, 'e2e-statusline.mjs')
      writeFileSync(script, [
        "let input = ''",
        "process.stdin.on('data', chunk => { input += chunk })",
        "process.stdin.on('end', () => {",
        '  const data = JSON.parse(input)',
        "  console.log(`\\x1b[32mE2E-STATUS\\x1b[0m ${data.session_id} ${data.model?.id ?? 'no-model'} ${data.context_window.total_input_tokens} ${data.workspace.current_dir === data.cwd}`)",
        '})',
      ].join('\n'))
      writeFileSync(join(claude, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `node ${JSON.stringify(script)}` } }))
      const read = call('lab_remote', { namespace: REMOTE_NAMESPACE, method: 'adapterRead', request: { adapter: STATUS_SURFACE, session: '$SESSION', wait: true, columns: 80 } })
      const session = await runSession(sandbox, { name: 'statusline', task: 'Show the status line.', preload: [`claude-code:${claude}`], policy: steps(read) })
      const [result] = toolResults(session.events, 'lab_remote')
      assert(result?.ok === true, `adapterRead failed: ${result?.text ?? 'no call'}`)
      const snapshot = JSON.parse(result.text) as { state?: string; lines?: Array<Array<{ text: string; style?: unknown }>>; source?: { origin?: string } }
      const line = (snapshot.lines?.[0] ?? []).map(segment => segment.text).join('')
      assert(snapshot.state === 'shown' && snapshot.source?.origin === 'settings', `the status line is not shown from the settings: ${result.text.slice(0, 300)}`)
      assert(/^E2E-STATUS \S+ \S+ \d+ true$/u.test(line), `the status line did not print from its stdin: ${JSON.stringify(line)}`)
      assert(!line.includes('no-model'), `the stdin had no model: ${line}`)
      assert(JSON.stringify(snapshot.lines?.[0]?.[0]?.style) === '{"fg":{"ansi":2}}', `the colour was not read: ${JSON.stringify(snapshot.lines?.[0]?.[0])}`)
      return `ran with the session's JSON and drew "${line}"`
    },
  },
  {
    name: 'lsp',
    async run(sandbox) {
      // A plugin's language server runs the folder's code, so it waits for the folder's trust: the LSP tool says where
      // to trust it and an edit gets no problems; trusted in the same session, the tool asks the server, and an edit's
      // new problem reaches the model with the edit.
      const plugin = join(sandbox.root, 'e2e-lsp')
      mkdirSync(join(plugin, '.claude-plugin'), { recursive: true })
      cpSync(LSP_STUB, join(plugin, 'server.mjs'))
      writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'e2e-lsp', license: 'MIT' }))
      writeFileSync(join(plugin, '.lsp.json'), JSON.stringify({ stub: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'], extensionToLanguage: { '.stub': 'stub' } } }))
      const cwd = sandbox.directory('lsp')
      writeFileSync(join(cwd, 'a.stub'), 'function alpha\n')
      const symbols = call('LSP', { operation: 'documentSymbol', filePath: 'a.stub' })
      const session = await runSession(sandbox, {
        name: 'lsp',
        task: 'List the symbols, then edit the file.',
        cwd,
        preload: [`claude-code:${plugin}`],
        policy: steps(
          symbols,
          call('write', { file_path: 'a.stub', content: 'function alpha\nERROR:E2E-UNTRUSTED\n' }),
          call('lab_remote', { namespace: REMOTE_NAMESPACE, method: 'workspaceTrust', request: { cwd } }),
          call('lab_remote', { namespace: REMOTE_NAMESPACE, method: 'trustWorkspace', request: { cwd, trusted: true } }),
          symbols,
          call('write', { file_path: 'a.stub', content: 'function alpha\nERROR:E2E-BROKEN\n' }),
        ),
      })
      assert(toolNames(firstAgentRequest(session)).includes('LSP'), 'the LSP tool is not offered to the model')
      const [refused, answered] = toolResults(session.events, 'LSP')
      assert(refused?.ok === false && refused.text.includes('is not trusted, so Harness Forge starts no language server in it: trust it in Harness Forge → Overview'), `the LSP tool did not refuse in an untrusted folder: ${refused?.text ?? 'no call'}`)
      const requests = session.requests.filter(request => !isAuxiliary(request))
      const afterUntrustedEdit = requestText(requests[2]!)
      assert(!afterUntrustedEdit.includes('new diagnostic'), `an edit in an untrusted folder got problems from a server: ${afterUntrustedEdit.slice(-600)}`)
      const [trust, trusted] = toolResults(session.events, 'lab_remote')
      const state = JSON.parse(trust?.text ?? '{}') as { trusted?: boolean; waiting?: Array<{ kind: string; name: string }> }
      assert(state.trusted === false && state.waiting?.some(part => part.kind === 'lsp' && part.name === 'stub (e2e-lsp)') === true, `the folder's trust does not name the waiting server: ${trust?.text.slice(0, 400) ?? 'no call'}`)
      assert(trusted?.ok === true, `trusting the folder failed: ${trusted?.text ?? 'no call'}`)
      assert(answered?.ok === true && answered.text.includes('alpha (Function) - line 1'), `the LSP tool did not answer once the folder was trusted: ${answered?.text ?? 'no call'}`)
      const [, written] = toolResults(session.events, 'write')
      assert(written?.ok === true, `the edit failed: ${written?.text ?? 'no call'}`)
      const text = requestText(requests.at(-1)!)
      assert(text.includes('Found 1 new diagnostic issue in 1 file') && text.includes('2:1 error: E2E-BROKEN'), `the new problem did not reach the model after the edit: ${text.slice(-600)}`)
      return 'refused in the untrusted folder (no problems after an edit, the server named for its trust); once trusted in the same session, answered documentSymbol and told the edit\'s new problem'
    },
  },
]
