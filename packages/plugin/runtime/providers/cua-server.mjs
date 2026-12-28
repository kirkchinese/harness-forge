#!/usr/bin/env node
/**
 * Cua Driver as a stdio MCP server, for DSH's `@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp` provider:
 * Harness Forge's computer-use bundle starts it as that provider's `command`, so the driver's native library runs in
 * this process and not in DSH's (the native provider's README: "native crashes can terminate that process"); the
 * provider's MCP client reconnects when it ends.
 *
 * The SDK is `@trycua/cua-driver`, at the version DeepSeek's `-cua-driver-native` package pins (found from that
 * package, which the bundle depends on and never mounts). `listToolsJson` gives the catalog and `callTool` an MCP
 * `CallToolResult` as JSON (https://cua.ai/docs/reference/cua-driver/sdk-reference); this file only frames them as
 * MCP (newline-delimited JSON-RPC, https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#stdio).
 *
 * - `--tools core` (the default) lists only what a session usually needs (`CORE_TOOLS`, about 26 600 characters of
 *   definitions instead of 88 600 for all 59 tools of 0.28.0); `--tools all` lists every tool. Calls to an unlisted
 *   tool are refused.
 * - A call without `session` gets this process's: without one, each call is its own implicit session and the element
 *   tokens of a snapshot are refused as stale on the next call (seen with 0.28.0 on X11).
 * - `--health` prints the driver's `health_report` as JSON and exits, for Harness Forge's status line.
 * @module @kirkchinese/harness-forge
 */
import { readFileSync, existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

/** What a session usually needs: find a window, look at it, act on it. */
export const CORE_TOOLS = ['list_apps', 'list_windows', 'get_window_state', 'get_desktop_state', 'launch_app', 'click', 'type_text', 'press_key', 'scroll', 'drag']

/**
 * Shorter descriptions for the parameters every input tool repeats, in the driver's own terms (its descriptions in
 * 0.28.0 run to 400-500 characters each, mostly about macOS, Windows and Wayland). Names, types and enums stay.
 */
const PARAMETER_TEXT = {
  delivery_mode: 'background (default): input reaches the target without raising it. foreground: activate the target, act, then restore the previous window; use it when a call answers background_unavailable.',
  target: 'Alternative to pid/window_id: {kind:"window",pid,window_id}, or {kind:"desktop",display_id:"primary"} for desktop coordinates.',
  session: 'Driver session label; omit it (this server supplies one).',
  element_token: 'Element handle "<snapshot_id>:<N>" from the latest get_window_state of this window.',
  element_index: 'Element number [N] from get_window_state; needs snapshot_id. Prefer element_token.',
  snapshot_id: 'snapshot_id of the get_window_state that numbered element_index.',
  capture_mode: 'Ignored (deprecated).',
  scope: 'window (default) or desktop coordinates.',
}

/**
 * A parameter's schema without what only annotates it below its top: nested descriptions (the `target` variants
 * repeat their parent's) and `format` names such as `uint32`, which DSH ignores (it logs "unknown format") and which
 * `minimum` already bounds.
 */
function withoutNotes(schema, top = true) {
  if (Array.isArray(schema)) return schema.map(item => withoutNotes(item, false))
  if (typeof schema !== 'object' || schema === null) return schema
  return Object.fromEntries(Object.entries(schema)
    .filter(([key]) => key !== 'format' && (top || key !== 'description'))
    .map(([key, value]) => [key, key === 'properties' && typeof value === 'object' && value !== null
      ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withoutNotes(item, false)]))
      : withoutNotes(value, false)]))
}

/** Keep a description's first `max` characters, ending at a sentence or line where one ends before. */
function firstSentences(text, max) {
  if (typeof text !== 'string' || text.length <= max) return text
  const cut = text.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('\n\n'))
  return end > max / 3 ? cut.slice(0, end + 1).trim() : `${cut.trimEnd()}…`
}

/**
 * A tool as the model reads it: its description cut to its first sentences (`INSTRUCTIONS` says how the tools work
 * together) and each parameter's description shortened; every name, type, enum, default and requirement is kept.
 * For the 10 core tools of 0.28.0 this halves the definitions every request carries.
 */
export function compactTool(tool) {
  const properties = Object.fromEntries(Object.entries(tool.inputSchema?.properties ?? {}).map(([name, schema]) => {
    if (typeof schema !== 'object' || schema === null) return [name, schema]
    const description = PARAMETER_TEXT[name] ?? firstSentences(schema.description, 120)
    const inner = withoutNotes(schema)
    return [name, description === undefined ? inner : { ...inner, description }]
  }))
  return {
    ...tool,
    ...tool.description !== undefined ? { description: firstSentences(tool.description, 300) } : {},
    inputSchema: { ...tool.inputSchema, ...tool.inputSchema?.properties !== undefined ? { properties } : {} },
  }
}

/** The session label calls without one get. */
const SESSION = 'dsh'

export const INSTRUCTIONS = `These tools operate this computer's desktop through Cua Driver (X11 or XWayland apps).
- Find the target with list_windows (or list_apps, then launch_app), then call get_window_state with its pid and window_id: it returns the window's accessibility tree, its elements numbered [N], a screenshot, and a last line with the snapshot_id.
- Act on element [N] with element_token "<snapshot_id>:N" plus the window's pid and window_id, else with x,y pixels of that screenshot. A newer get_window_state of the same window, also one another session takes, makes earlier tokens stale (other windows' tokens stay valid); take a fresh one and retry.
- Input goes to the window in the background by default. A terminal or another app that refuses it answers background_unavailable: repeat that call with delivery_mode "foreground", which needs a window manager.
- Check the outcome from a fresh get_window_state; a delivered click or "effect": "unverifiable" does not prove the change. get_desktop_state is a screenshot of the whole screen.
- Other people and programs can change the same desktop between calls.`

/** The `@trycua/cua-driver` that the installed `-cua-driver-native` package resolves to. */
async function loadSdk() {
  const require = createRequire(import.meta.url)
  const native = dirname(require.resolve('@deepseek-ai/dsh-experimental-computer-use-cua-driver-native/package.json'))
  // Its "exports" offer only an `import` condition, so the directory is found as Node would find it from there.
  for (let dir = native; ; dir = dirname(dir)) {
    const candidates = [join(dir, 'node_modules', '@trycua', 'cua-driver')]
    if (parse(dir).base === 'node_modules') candidates.push(join(dir, '@trycua', 'cua-driver'))
    for (const candidate of candidates) {
      if (existsSync(join(candidate, 'package.json'))) {
        const manifest = JSON.parse(readFileSync(join(candidate, 'package.json'), 'utf8'))
        const entry = manifest.exports?.['.']?.import ?? manifest.main ?? 'index.js'
        return import(pathToFileURL(join(candidate, entry)).href)
      }
    }
    if (dirname(dir) === dir) throw new Error(`@trycua/cua-driver was not found next to ${native}`)
  }
}

const SDK_TIMEOUT_MS = 120_000

/**
 * A window snapshot's id and element tokens are only in `structuredContent`, which DSH's MCP bridge keeps for
 * programs and does not show the model (its result text is `content`); the markdown tree names elements by index
 * alone. One more text line gives the model what `element_token` takes: `<snapshot_id>:<index>` (the driver's own
 * token format, `s00000001:0`).
 */
export function withSnapshotLine(result) {
  const snapshot = result?.structuredContent?.snapshot_id
  if (typeof snapshot !== 'string' || !Array.isArray(result.content)) return result
  const line = `snapshot_id ${snapshot}: act on element [N] of this snapshot with element_token "${snapshot}:N" (with this window's pid and window_id).`
  return { ...result, content: [...result.content, { type: 'text', text: line }] }
}

/**
 * Serve MCP on `input`/`output` over a driver.
 * @param driver - `listToolsJson(options)` and `callTool(name, json, options)` of a Cua Driver.
 * @param options - `tools`: `core` or `all`.
 */
export async function serve(driver, { input, output, tools = 'core', version = '0' }) {
  const catalog = JSON.parse(await driver.listToolsJson({ signal: AbortSignal.timeout(SDK_TIMEOUT_MS) })).tools
  const listed = tools === 'all' ? catalog : catalog.filter(tool => CORE_TOOLS.includes(tool.name))
  const byName = new Map(listed.map(tool => [tool.name, tool]))
  const running = new Map()
  const send = message => output.write(`${JSON.stringify(message)}\n`)
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
  const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

  async function call(id, params) {
    const tool = byName.get(params?.name)
    if (tool === undefined) return reply(id, { content: [{ type: 'text', text: `Unknown tool: ${String(params?.name)}` }], isError: true })
    const args = { ...params.arguments ?? {} }
    if (tool.inputSchema?.properties?.session !== undefined && args.session === undefined) args.session = SESSION
    const abort = new AbortController()
    running.set(id, abort)
    try {
      const result = await driver.callTool(tool.name, JSON.stringify(args), { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(SDK_TIMEOUT_MS)]) })
      reply(id, withSnapshotLine(JSON.parse(result.rawJson)))
    } catch (error) {
      reply(id, { content: [{ type: 'text', text: `Cua Driver failed: ${error instanceof Error ? error.message : String(error)}` }], isError: true })
    } finally {
      running.delete(id)
    }
  }

  const pending = new Set()
  const lines = createInterface({ input, crlfDelay: Infinity })
  for await (const line of lines) {
    if (line.trim() === '') continue
    let message
    try {
      message = JSON.parse(line)
    } catch {
      fail(null, -32700, 'Parse error')
      continue
    }
    const { id, method, params } = message
    if (method === 'initialize') {
      reply(id, {
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'harness-forge-cua-driver', version },
        instructions: INSTRUCTIONS,
      })
    } else if (method === 'tools/list') {
      reply(id, { tools: listed.map(compactTool).map(tool => ({ name: tool.name, ...tool.description !== undefined ? { description: tool.description } : {}, inputSchema: tool.inputSchema, ...tool.outputSchema !== undefined ? { outputSchema: tool.outputSchema } : {} })) })
    } else if (method === 'tools/call') {
      const done = call(id, params)
      pending.add(done)
      done.finally(() => pending.delete(done))
    } else if (method === 'ping') {
      reply(id, {})
    } else if (method === 'notifications/cancelled') {
      running.get(params?.requestId)?.abort()
    } else if (id !== undefined && method !== undefined) {
      fail(id, -32601, `Method not found: ${String(method)}`)
    }
  }
  await Promise.allSettled(pending)
}

async function main() {
  const args = process.argv.slice(2)
  const toolsAt = args.indexOf('--tools')
  const tools = toolsAt >= 0 && args[toolsAt + 1] === 'all' ? 'all' : 'core'
  const { CuaDriver } = await loadSdk()
  const driver = CuaDriver.create(undefined)
  const close = async () => {
    await driver.shutdown().catch(() => {})
    driver.uniffiDestroy?.()
  }
  try {
    if (args.includes('--health')) {
      const result = await driver.callTool('health_report', '{}', { signal: AbortSignal.timeout(SDK_TIMEOUT_MS) })
      process.stdout.write(`${JSON.stringify(JSON.parse(result.rawJson).structuredContent ?? null)}\n`)
      return
    }
    let version = '0'
    try {
      version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '0'
    } catch {}
    await serve(driver, { input: process.stdin, output: process.stdout, tools, version })
  } finally {
    await close()
  }
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().then(() => process.exit(0), (error) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exit(1)
  })
}
