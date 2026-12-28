/**
 * `pnpm computer-use`: an opt-in check of the capability providers Harness Forge installs, against a real DSH and a
 * real desktop, both inside Docker (skipped, exit 0, when Docker is missing). The host builds and packs the plugin;
 * the container runs Xvfb with a window manager, a private D-Bus session and the AT-SPI bus, a GTK notes app and
 * Chromium (`docker/desktop.Dockerfile`, `docker/desktop.sh`), with Node, DSH and pnpm mounted read-only and nothing
 * of the host's display, D-Bus or home. Inside, the testkit's own profile and scripted model (`dsh.ts`) drive:
 *
 * 1. `installCapability` through `lab_remote`, Harness Forge's own path (DSH's plugin manager installs the bundle);
 * 2. a new session where the scripted model lists the windows, reads the notes window's accessibility tree and
 *    screenshot, types into its entry and reads the text back, while the app itself records what its entry holds;
 * 3. the same for browser control on a local page: open it, fill the field, click Save, read the page back;
 * 4. `removeCapability` for both, then the profile holds neither bundle nor its packages.
 *
 * `CU_KEEP=1` keeps the sandbox. Uses the `dsh` on PATH, so prefix PATH with another DSH to check that one.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { createProfile, createSandbox, killAll, packAll, profileDir, REPO, runSession, type Sandbox } from './dsh.ts'
import { renderTable, toolResults, type Outcome } from './helpers.ts'
import { requestText, toolNames, type MessagesRequest, type Policy } from './mock-llm.ts'

const IMAGE = 'harness-forge-desktop-lab:1'
const DOCKER_DIR = join(REPO, 'packages/testkit/docker')
const NAMESPACE = 'harnessCompat'
const CU = 'mcp__cua-driver-mcp__'
const BROWSER = 'mcp__chrome-devtools-mcp__'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** The directory holding the installed package that `bin` (on PATH) belongs to, by its package.json name. */
function packageOf(bin: string, name: string): string {
  const found = (process.env['PATH'] ?? '').split(delimiter).map(dir => join(dir, bin)).find(candidate => existsSync(candidate))
  if (found === undefined) throw new Error(`\`${bin}\` is not on PATH`)
  for (let dir = dirname(realpathSync(found)); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json')
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string }).name === name) return dir
  }
  throw new Error(`${bin} on PATH does not belong to ${name}`)
}

/** Host side: pack, build the image when missing, run the inside half in the container. */
async function host(): Promise<number> {
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    console.log('SKIP computer-use: Docker is not available')
    return 0
  }
  if (spawnSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore' }).status !== 0) {
    const built = spawnSync('docker', ['build', '-t', IMAGE, '-f', join(DOCKER_DIR, 'desktop.Dockerfile'), DOCKER_DIR], { stdio: 'inherit' })
    if (built.status !== 0) throw new Error('building the desktop image failed')
  }
  // Only the packages are mounted, not the prefix they are installed under (it can be inside the real home).
  const dsh = packageOf('dsh', '@deepseek-ai/dsh')
  const pnpm = packageOf('pnpm', 'pnpm')
  const node = dirname(dirname(process.execPath))
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hf-cu-')))
  try {
    const tarballs = await packAll({ root })
    writeFileSync(join(root, 'tarballs.json'), JSON.stringify(tarballs))
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin/pnpm'), `#!/bin/sh\nexec /opt/node/bin/node /opt/pnpm/${(JSON.parse(readFileSync(join(pnpm, 'package.json'), 'utf8')) as { bin: Record<string, string> }).bin['pnpm']} "$@"\n`, { mode: 0o755 })
    // Chromium's own sandbox needs user namespaces, which this container does not give (the browser closes at once
    // with "Target closed"); on a desktop it has them. Only here is it started without it.
    writeFileSync(join(root, 'bin/chromium'), '#!/bin/sh\nexec /usr/bin/chromium --no-sandbox "$@"\n', { mode: 0o755 })
    // A link that resolves inside the container, so the testkit finds the Web bundle next to `dsh` as on a host.
    symlinkSync(`/opt/dsh/${(JSON.parse(readFileSync(join(dsh, 'package.json'), 'utf8')) as { bin: Record<string, string> }).bin['dsh']}`, join(root, 'bin/dsh'))
    const run = spawnSync('docker', [
      'run', '--rm', '--user', `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      '-v', `${node}:/opt/node:ro`, '-v', `${dsh}:/opt/dsh:ro`, '-v', `${pnpm}:/opt/pnpm:ro`,
      '-v', `${REPO}:${REPO}:ro`, '-v', `${root}:${root}`,
      '-e', `HOME=${root}/container-home`, '-e', `TMPDIR=${root}`, '-e', `PATH=${root}/bin:/opt/node/bin:/usr/bin:/bin`,
      ...process.env['CU_KEEP'] === '1' ? ['-e', 'CU_KEEP=1'] : [],
      '-e', 'npm_config_update_notifier=false',
      // CU_NODE_OPTIONS reaches every Node process in the container, pnpm's too (`--report-on-signal`, to see a stall).
      ...process.env['CU_NODE_OPTIONS'] !== undefined ? ['-e', `NODE_OPTIONS=${process.env['CU_NODE_OPTIONS']}`] : [],
      // pnpm's worker threads (PNPM_MAX_WORKERS, PNPM_WORKERS), to try them against pnpm 11's stall after "Done in".
      ...['PNPM_MAX_WORKERS', 'PNPM_WORKERS'].flatMap(key => process.env[key] !== undefined ? ['-e', `${key}=${process.env[key]}`] : []),
      '-w', root, IMAGE,
      'sh', '-c', `mkdir -p "$HOME" && LAB_DIR=${DOCKER_DIR} . ${DOCKER_DIR}/desktop.sh && node ${REPO}/packages/testkit/src/computer-use.ts --inside ${root} ${process.argv[2] ?? ''}`,
    ], { stdio: 'inherit' })
    return run.status ?? 1
  } finally {
    if (process.env['CU_KEEP'] === '1') console.log(`kept ${root}`)
    else rmSync(root, { recursive: true, force: true })
  }
}

/** The text of the tool results the last request carries. */
function lastResults(request: MessagesRequest): string {
  const message = [...request.messages ?? []].reverse().find(item => item.role === 'user')
  const flat = (content: unknown): string => typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((block: { type?: string; content?: unknown; text?: unknown }) => block.type === 'tool_result' ? flat(block.content) : typeof block.text === 'string' ? block.text : '').join('\n') : ''
  return flat(message?.content)
}

/** Whether the last request carries an image block in its tool results. */
function lastHasImage(request: MessagesRequest): boolean {
  const message = [...request.messages ?? []].reverse().find(item => item.role === 'user')
  return JSON.stringify(message?.content ?? '').includes('"type":"image"')
}

/** A policy from steps that each see the previous tool results; it ends when they run out. */
function adaptive(steps: ReadonlyArray<(results: string, request: MessagesRequest) => { name: string; input: Record<string, unknown> } | undefined>): Policy & { log: string[] } {
  let index = 0
  const log: string[] = []
  const policy = ((request: MessagesRequest) => {
    const results = lastResults(request)
    if (index > 0) log.push(results)
    const step = steps[index++]
    const call = step?.(results, request)
    return call === undefined ? { text: 'Finished.' } : { tools: [call] }
  }) as unknown as Policy & { log: string[] }
  policy.log = log
  return policy
}

const remote = (method: string, request: Record<string, unknown>) => ({ name: 'lab_remote', input: { namespace: NAMESPACE, method, request } })

/**
 * Wait in the session until tools with the prefix are offered: a provider starts beside DSH's own start, so the first
 * request of a headless run, sent at once, can come before its tools (the Web's first message comes later).
 */
function whenOffered(prefix: string, policy: Policy & { log: string[] }): Policy & { log: string[] } {
  let waits = 0
  const wrapped = ((request: MessagesRequest, seen: readonly MessagesRequest[]) => {
    if (waits < 30 && !toolNames(request).some(name => name.startsWith(prefix))) {
      waits += 1
      return { tools: [{ name: 'bash', input: { command: 'sleep 2', description: 'Wait for the provider' } }] }
    }
    return policy(request, seen)
  }) as unknown as Policy & { log: string[] }
  wrapped.log = policy.log
  return wrapped
}

async function remoteCall(sandbox: Sandbox, name: string, method: string, request: Record<string, unknown>): Promise<string> {
  const session = await runSession(sandbox, { name, task: `Call ${method}.`, policy: adaptive([() => remote(method, request)]), timeoutMs: 900_000 })
  const [result] = toolResults(session.events, 'lab_remote')
  assert(result?.ok === true, `${method} failed: ${result?.text ?? session.stderr.slice(-600)}`)
  return result.text
}

function profileHas(sandbox: Sandbox, name: string): boolean {
  const manifest = JSON.parse(readFileSync(join(profileDir(sandbox), 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
  return manifest.dependencies?.[name] !== undefined || existsSync(join(profileDir(sandbox), 'node_modules', name))
}

const checks: ReadonlyArray<{ readonly name: string; run(sandbox: Sandbox): Promise<string> }> = [
  {
    name: 'computer-use-install',
    async run(sandbox) {
      const text = await remoteCall(sandbox, 'cu-install', 'installCapability', { provider: 'cua-driver', agreed: true })
      assert(/"application":"(applied|restart-required)"/u.test(text), `unexpected answer: ${text}`)
      assert(profileHas(sandbox, 'harness-forge-computer-use'), 'the profile does not hold the bundle')
      return /"application":"([^"]+)"/u.exec(text)?.[1] ?? text
    },
  },
  {
    name: 'computer-use-session',
    async run(sandbox) {
      let pid = 0
      let window = 0
      let tools: string[] = []
      let guidance = false
      let screenshot = false
      const policy = adaptive([
        (_, request) => {
          tools = toolNames(request).filter(name => name.startsWith(CU))
          guidance = requestText(request).includes('delivery_mode "foreground"')
          return { name: `${CU}list_windows`, input: {} }
        },
        (results) => {
          const found = /\[xid=(\d+)\] pid=Some\((\d+)\) "Forge Lab Notes"/u.exec(results)
          window = Number(found?.[1])
          pid = Number(found?.[2])
          return { name: `${CU}get_window_state`, input: { pid, window_id: window } }
        },
        (results, request) => {
          screenshot = lastHasImage(request)
          // The entry is element [0] of the notes window; its token is `<snapshot_id>:0` (the line the server adds).
          const snapshot = /snapshot_id (\S+):/u.exec(results)?.[1]
          const token = snapshot === undefined ? undefined : `${snapshot}:0`
          return { name: `${CU}type_text`, input: { pid, window_id: window, element_token: token, text: 'typed by the scripted model' } }
        },
        () => ({ name: `${CU}get_window_state`, input: { pid, window_id: window, include_screenshot: false } }),
      ])
      const session = await runSession(sandbox, { name: 'cu-session', task: 'Type into the notes window and read it back.', policy: whenOffered(CU, policy), timeoutMs: 300_000 })
      assert(tools.length > 0, `no computer-use tools reached the model: ${session.stderr.slice(-800)}`)
      assert(tools.length === 10, `expected the 10 core tools, got ${tools.length}: ${tools.join(', ')}`)
      assert(guidance, 'the provider guidance did not reach the model')
      assert(window > 0, `list_windows did not list the notes window: ${policy.log[0]?.slice(0, 300) ?? ''}`)
      assert(screenshot, 'get_window_state brought no screenshot to the model')
      assert(/Typed \d+ character/u.test(policy.log[2] ?? ''), `type_text did not type: ${policy.log[2]?.slice(0, 300) ?? ''}`)
      const live = existsSync('/tmp/notes.txt.live') ? readFileSync('/tmp/notes.txt.live', 'utf8') : ''
      assert(live === 'typed by the scripted model', `the app's entry holds "${live}"`)
      assert((policy.log[3] ?? '').includes('typed by the scripted model'), 'the readback does not show the typed text')
      return `${tools.length} tools, guidance, screenshot, typed and read back ("${live}")`
    },
  },
  {
    name: 'browser-install',
    async run(sandbox) {
      const text = await remoteCall(sandbox, 'br-install', 'installCapability', { provider: 'chrome-devtools', agreed: true })
      assert(/"application":"(applied|restart-required)"/u.test(text), `unexpected answer: ${text}`)
      return /"application":"([^"]+)"/u.exec(text)?.[1] ?? text
    },
  },
  {
    name: 'browser-session',
    async run(sandbox) {
      const page = `file://${DOCKER_DIR}/page.html`
      let tools: string[] = []
      const uid = (results: string, label: RegExp): string | undefined => results.split('\n').find(line => label.test(line))?.match(/uid=(\S+)/u)?.[1]
      // chrome-devtools-mcp 1.9.0 addresses a page by `pageId`, which new_page's answer lists (`<id>: <url>`).
      let pageId = 0
      const page_ = (input: Record<string, unknown>) => ({ pageId, ...input })
      const policy = adaptive([
        (_, request) => {
          tools = toolNames(request).filter(name => name.startsWith(BROWSER))
          return { name: `${BROWSER}new_page`, input: { url: page } }
        },
        (results) => {
          pageId = Number(/^\s*(\d+):.*page\.html/mu.exec(results)?.[1] ?? 0)
          return { name: `${BROWSER}take_snapshot`, input: page_({}) }
        },
        results => ({ name: `${BROWSER}fill`, input: page_({ uid: uid(results, /textbox "Note"/u) ?? '', value: 'filled by the scripted model' }) }),
        () => ({ name: `${BROWSER}take_snapshot`, input: page_({}) }),
        results => ({ name: `${BROWSER}click`, input: page_({ uid: uid(results, /button "Save"/u) ?? '' }) }),
        () => ({ name: `${BROWSER}take_snapshot`, input: page_({}) }),
        () => ({ name: `${BROWSER}take_screenshot`, input: page_({}) }),
      ])
      const session = await runSession(sandbox, { name: 'br-session', task: 'Fill the note on the page and save it.', policy: whenOffered(BROWSER, policy), timeoutMs: 300_000 })
      assert(tools.length > 0, `no browser tools reached the model: ${session.stderr.slice(-800)}`)
      assert((policy.log[5] ?? '').includes('Saved: filled by the scripted model'), `the page does not show the saved note: ${policy.log.map(item => item.slice(0, 200)).join(' | ')}`)
      return `${tools.length} tools; filled, saved and read back`
    },
  },
  {
    name: 'remove-both',
    async run(sandbox) {
      // A headless profile has no live reload: the first removal switches the bundles off (they started with this
      // process), the second, after that restart, removes them.
      for (const round of [1, 2]) {
        const cu = await remoteCall(sandbox, `cu-remove-${round}`, 'removeCapability', { provider: 'cua-driver' })
        const br = await remoteCall(sandbox, `br-remove-${round}`, 'removeCapability', { provider: 'chrome-devtools' })
        if (round === 1) assert(cu.includes('"state":"off"') || cu.includes('"state":"absent"'), `first removal: ${cu}`)
        if (round === 2) assert(cu.includes('"state":"absent"') && br.includes('"state":"absent"'), `second removal: ${cu} ${br}`)
      }
      for (const name of ['harness-forge-computer-use', 'harness-forge-browser-control', '@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp', '@trycua/cua-driver', '@deepseek-ai/dsh-experimental-browser-use-chrome-devtools-mcp']) {
        assert(!profileHas(sandbox, name), `the profile still holds ${name}`)
      }
      return 'both bundles and their packages are gone'
    },
  },
]

/** Container side: the testkit profile, then the checks in order. */
async function inside(root: string): Promise<number> {
  assert((process.env['DISPLAY'] ?? '') === ':99', `refusing to run against DISPLAY=${process.env['DISPLAY'] ?? ''}`)
  const filter = process.argv[4]
  const sandbox = await createSandbox()
  const outcomes: Outcome[] = []
  try {
    console.log(`DSH ${sandbox.dshVersion}; sandbox ${sandbox.root}`)
    await createProfile(sandbox, JSON.parse(readFileSync(join(root, 'tarballs.json'), 'utf8')) as Parameters<typeof createProfile>[1])
    for (const check of checks.filter(item => filter === undefined || item.name.includes(filter))) {
      const started = Date.now()
      try {
        outcomes.push({ name: check.name, ok: true, detail: await check.run(sandbox), ms: Date.now() - started })
      } catch (error: unknown) {
        outcomes.push({ name: check.name, ok: false, detail: (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, ' ').slice(0, 400), ms: Date.now() - started })
      }
      console.log(`${outcomes.at(-1)!.ok ? 'ok  ' : 'FAIL'} ${check.name}`)
    }
  } catch (error: unknown) {
    console.error(error)
    outcomes.push({ name: 'setup', ok: false, detail: error instanceof Error ? error.message.split('\n')[0]! : String(error), ms: 0 })
  } finally {
    killAll()
    if (process.env['CU_KEEP'] !== '1') sandbox.dispose()
  }
  console.log(`\n${renderTable(outcomes)}`)
  return outcomes.length > 0 && outcomes.every(outcome => outcome.ok) ? 0 : 1
}

process.exit(process.argv[2] === '--inside' ? await inside(process.argv[3]!) : await host())
