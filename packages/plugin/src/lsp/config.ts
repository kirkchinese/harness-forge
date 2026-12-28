/**
 * A Claude Code plugin's LSP server declaration (`.lsp.json` or `lspServers`), read as Claude Code reads it
 * (https://code.claude.com/docs/en/plugins/manifest-reference.md#lspservers): "a strict object … An unknown key
 * fails validation", with `command` and `extensionToLanguage` required and the documented defaults for the rest.
 * Also where the program comes from: Claude Code "takes the language server's configuration from the plugin, and
 * you install the server binary yourself" (tools-reference.md, "LSP tool behavior"), and the plugins say how in their
 * README (`## Installation`).
 * @module @kirkchinese/harness-forge/lsp
 */
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { programFileNames } from '../shared/program-files.js'

/** One validated server declaration. */
export interface LspServerConfig {
  readonly command: string
  readonly args: readonly string[]
  /** File extension (with its dot, as written: `.C` is not `.c`) → LSP language id. */
  readonly extensionToLanguage: Readonly<Record<string, string>>
  /** "Claude Code accepts `socket` but runs every server over stdio": so does Harness Forge. */
  readonly transport: 'stdio' | 'socket'
  readonly env: Readonly<Record<string, string>>
  readonly initializationOptions?: unknown
  /** Sent by `workspace/didChangeConfiguration`, and answered to `workspace/configuration`. */
  readonly settings?: unknown
  readonly workspaceFolder?: string
  /** Unset: requests wait for the server ("is still starting" past `requestTimeout`). */
  readonly startupTimeout?: number
  /** "Defaults to `60000`". */
  readonly shutdownTimeout: number
  /** "Defaults to `60000`, so a request the server never answers fails after 60 seconds". */
  readonly requestTimeout: number
  /** "Defaults to `true`". */
  readonly restartOnCrash: boolean
  /** "up to `maxRestarts` times, which is three by default" (components.md, "Configure a slow language server"). */
  readonly maxRestarts: number
  /** "Whether to push diagnostics into context after edits. Defaults to `true`". */
  readonly diagnostics: boolean
}

const FIELDS: ReadonlySet<string> = new Set([
  'command', 'extensionToLanguage', 'args', 'transport', 'env', 'initializationOptions', 'settings', 'workspaceFolder',
  'startupTimeout', 'shutdownTimeout', 'requestTimeout', 'restartOnCrash', 'maxRestarts', 'diagnostics',
])

export const DEFAULT_TIMEOUT_MS = 60_000
export const DEFAULT_MAX_RESTARTS = 3

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/** Validate one declaration; `invalid` says why it is not one, in Claude Code's terms. */
export function parseServerConfig(raw: unknown): LspServerConfig | { readonly invalid: string } {
  if (!isRecord(raw)) return { invalid: 'a server config must be an object' }
  const unknown = Object.keys(raw).filter(key => !FIELDS.has(key))
  if (unknown.length > 0) return { invalid: `unknown key${unknown.length > 1 ? 's' : ''} ${unknown.map(key => JSON.stringify(key)).join(', ')}` }
  const command = raw['command']
  if (typeof command !== 'string' || command.trim().length === 0) return { invalid: '"command" is required' }
  // "No spaces unless the value starts with `/`; put arguments in `args`".
  if (/\s/u.test(command) && !command.startsWith('/')) return { invalid: `"command" has spaces: put arguments in "args" (${command})` }
  const extensions = raw['extensionToLanguage']
  if (!isRecord(extensions) || Object.keys(extensions).length === 0) return { invalid: '"extensionToLanguage" needs at least one entry' }
  for (const [extension, language] of Object.entries(extensions)) {
    if (!extension.startsWith('.') || extension.length < 2) return { invalid: `extension ${JSON.stringify(extension)} must start with a dot` }
    if (typeof language !== 'string' || language.length === 0) return { invalid: `the language of ${extension} must be a string` }
  }
  const args = raw['args']
  if (args !== undefined && (!Array.isArray(args) || !args.every(arg => typeof arg === 'string'))) return { invalid: '"args" must be strings' }
  const transport = raw['transport']
  if (transport !== undefined && transport !== 'stdio' && transport !== 'socket') return { invalid: '"transport" is "stdio" or "socket"' }
  const env = raw['env']
  if (env !== undefined && (!isRecord(env) || !Object.values(env).every(value => typeof value === 'string'))) return { invalid: '"env" must map names to strings' }
  const folder = raw['workspaceFolder']
  if (folder !== undefined && typeof folder !== 'string') return { invalid: '"workspaceFolder" must be a path' }
  for (const key of ['startupTimeout', 'shutdownTimeout', 'requestTimeout'] as const) {
    if (raw[key] !== undefined && !positiveInteger(raw[key])) return { invalid: `"${key}" must be a positive integer` }
  }
  const restarts = raw['maxRestarts']
  if (restarts !== undefined && !(typeof restarts === 'number' && Number.isInteger(restarts) && restarts >= 0)) return { invalid: '"maxRestarts" must be zero or more' }
  for (const key of ['restartOnCrash', 'diagnostics'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') return { invalid: `"${key}" must be true or false` }
  }
  return {
    command,
    args: (args as string[] | undefined) ?? [],
    extensionToLanguage: extensions as Record<string, string>,
    transport: transport ?? 'stdio',
    env: (env as Record<string, string> | undefined) ?? {},
    ...(raw['initializationOptions'] !== undefined ? { initializationOptions: raw['initializationOptions'] } : {}),
    ...(raw['settings'] !== undefined ? { settings: raw['settings'] } : {}),
    ...(folder !== undefined ? { workspaceFolder: folder } : {}),
    ...(raw['startupTimeout'] !== undefined ? { startupTimeout: raw['startupTimeout'] as number } : {}),
    shutdownTimeout: (raw['shutdownTimeout'] as number | undefined) ?? DEFAULT_TIMEOUT_MS,
    requestTimeout: (raw['requestTimeout'] as number | undefined) ?? DEFAULT_TIMEOUT_MS,
    restartOnCrash: (raw['restartOnCrash'] as boolean | undefined) ?? true,
    maxRestarts: (restarts as number | undefined) ?? DEFAULT_MAX_RESTARTS,
    diagnostics: (raw['diagnostics'] as boolean | undefined) ?? true,
  }
}

/** Whether a parse failed. */
export function invalid(config: LspServerConfig | { readonly invalid: string }): config is { readonly invalid: string } {
  return 'invalid' in config
}

function executable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    if (process.platform !== 'win32') accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Where a command resolves: "Claude Code starts `command` by name from the user's `PATH`"; a path is taken as it is.
 * On Windows a name without a `PATHEXT` extension is tried with each one, as cmd does (see `programFileNames`).
 * Undefined when it is not installed.
 */
export function findExecutable(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const windows = process.platform === 'win32'
  const names = programFileNames(command, env)
  if (isAbsolute(command) || command.includes('/') || (windows && command.includes('\\'))) {
    return names.find(executable)
  }
  const path = env['PATH'] ?? env['Path'] ?? ''
  for (const dir of path.split(delimiter).filter(entry => entry.length > 0)) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (executable(candidate)) return candidate
    }
  }
  return undefined
}

/**
 * How the plugin says to install its server: the first command of the first code block under its README's
 * installation heading (`## Installation` in Anthropic's `*-lsp` plugins: `npm install -g typescript-language-server
 * typescript`, `go install golang.org/x/tools/gopls@latest`). Undefined when the README says nothing of it.
 */
export function installHint(pluginRoot: string): string | undefined {
  let text: string
  try {
    text = readFileSync(join(pluginRoot, 'README.md'), 'utf8')
  } catch {
    return undefined
  }
  const lines = text.split(/\r?\n/u)
  const heading = lines.findIndex(line => /^#{1,4}\s+.*\binstall/iu.test(line))
  if (heading === -1) return undefined
  let inBlock = false
  for (const line of lines.slice(heading + 1)) {
    if (/^#{1,4}\s/u.test(line) && !inBlock) return undefined
    if (/^\s*(?:```|~~~)/u.test(line)) {
      if (inBlock) return undefined
      inBlock = true
      continue
    }
    const command = line.trim().replace(/^\$\s+/u, '')
    if (inBlock && command.length > 0 && !command.startsWith('#')) return command.slice(0, 200)
  }
  return undefined
}
