/**
 * The JSON a status line command reads on stdin, as Claude Code documents it
 * (https://code.claude.com/docs/en/statusline.md, "Available data" and its full JSON schema), filled with what DSH
 * knows of the session and nothing else: a field DSH has no value for is left out, never made up. The fields DSH
 * cannot fill are listed in `docs/user/compatibility.md` ("Status line").
 *
 * | Field | From |
 * | --- | --- |
 * | `session_id`, `session_name` | the DSH session; its name only when the person renamed it or a model titled it (DSH's first-words fallback is its default display name, which Claude Code leaves out too) |
 * | `cwd`, `workspace.current_dir` | the session's working directory |
 * | `workspace.project_dir` | the directory the session started in |
 * | `workspace.added_dirs` | `[]`: a DSH session has one working directory |
 * | `workspace.git_worktree`, `workspace.repo` | the `.git` of the working directory, read from disk |
 * | `model.id`, `model.display_name` | the session's model and its name in DSH's model catalog |
 * | `context_window.*`, `exceeds_200k_tokens` | the usage of the session's last model response and the model's context window |
 * | `effort.level` | the session's reasoning effort, else the one its model's adapter sends by default, when it is one of Claude Code's levels |
 * | `output_style.name` | the style `/output-style` selected |
 * | `transcript_path` | the Claude Code–format transcript the hooks row keeps for hooks |
 * | `agent.name` | the imported agent the session runs as |
 * | `version` | DSH's version (Claude Code puts its own here) |
 * @module @kirkchinese/harness-forge/statusline
 */
import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/** Token counts of one model response (DSH's `TokenUsage`: input is uncached input only). */
export interface ResponseUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
}

/** What DSH knows of a session when the status line runs. */
export interface StatusFacts {
  readonly sessionId: string
  readonly sessionName?: string
  readonly cwd: string
  readonly projectDir: string
  readonly transcriptPath?: string
  readonly model?: { readonly id: string; readonly displayName: string }
  readonly contextWindowSize?: number
  /** The last model response's usage; absent before the first one. */
  readonly usage?: ResponseUsage
  readonly effort?: string
  readonly outputStyle?: string
  readonly agentName?: string
  readonly version?: string
  readonly git?: GitFacts
}

/** What the working directory's repository says of itself. */
export interface GitFacts {
  /** The linked worktree's name; absent in the main working tree. */
  readonly worktree?: string
  readonly repo?: { readonly host: string; readonly owner: string; readonly name: string }
}

/** Claude Code's reasoning effort levels (`effort.level`). */
const EFFORT_LEVELS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max'])

/** The documented threshold of `exceeds_200k_tokens`: "a fixed threshold regardless of actual context window size". */
const EXCEEDS_TOKENS = 200_000

/**
 * The stdin object. `context_window` follows "Context window fields": the combined input is uncached input plus
 * cache writes and reads, `current_usage` is `null` and both totals `0` before the first response, and the
 * percentages are `null` until both a response and the window size are known. DSH has no auto-compact window, so
 * `used_percentage` is of `context_window_size`, as Claude Code computed it before v2.1.336.
 */
export function statusPayload(facts: StatusFacts): Record<string, unknown> {
  const usage = facts.usage
  const cacheRead = usage?.cacheReadTokens ?? 0
  const cacheWrite = usage?.cacheWriteTokens ?? 0
  const totalInput = usage === undefined ? 0 : usage.inputTokens + cacheRead + cacheWrite
  const totalOutput = usage?.outputTokens ?? 0
  const size = facts.contextWindowSize
  const used = usage !== undefined && size !== undefined && size > 0 ? Math.min(100, Math.round((totalInput * 100) / size)) : null
  return {
    cwd: facts.cwd,
    session_id: facts.sessionId,
    ...(facts.sessionName !== undefined ? { session_name: facts.sessionName } : {}),
    ...(facts.transcriptPath !== undefined ? { transcript_path: facts.transcriptPath } : {}),
    ...(facts.model !== undefined ? { model: { id: facts.model.id, display_name: facts.model.displayName } } : {}),
    workspace: {
      current_dir: facts.cwd,
      project_dir: facts.projectDir,
      added_dirs: [],
      ...(facts.git?.worktree !== undefined ? { git_worktree: facts.git.worktree } : {}),
      ...(facts.git?.repo !== undefined ? { repo: facts.git.repo } : {}),
    },
    ...(facts.version !== undefined ? { version: facts.version } : {}),
    ...(facts.outputStyle !== undefined ? { output_style: { name: facts.outputStyle } } : {}),
    context_window: {
      total_input_tokens: totalInput,
      total_output_tokens: totalOutput,
      ...(size !== undefined ? { context_window_size: size } : {}),
      used_percentage: used,
      remaining_percentage: used === null ? null : 100 - used,
      current_usage: usage === undefined
        ? null
        : { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead },
    },
    exceeds_200k_tokens: totalInput + totalOutput > EXCEEDS_TOKENS,
    ...(facts.effort !== undefined && EFFORT_LEVELS.has(facts.effort) ? { effort: { level: facts.effort } } : {}),
    ...(facts.agentName !== undefined ? { agent: { name: facts.agentName } } : {}),
  }
}

/** The repository identity of a remote URL: `host`, `owner` (the whole namespace path) and `name`, as Claude Code parses `origin`. */
export function parseRemote(url: string): { host: string; owner: string; name: string } | undefined {
  const text = url.trim()
  // scp-like `git@host:owner/name.git`, or a URL with a scheme.
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/u.exec(text)
  let host: string | undefined
  let path: string | undefined
  if (scp !== null && !/^[a-z][a-z0-9+.-]*:\/\//iu.test(text)) {
    host = scp[1]
    path = scp[2]
  } else {
    try {
      const parsed = new URL(text)
      if (parsed.protocol === 'file:') return undefined
      host = parsed.hostname
      path = decodeURIComponent(parsed.pathname)
    } catch {
      return undefined
    }
  }
  const parts = (path ?? '').replace(/\.git\/?$/u, '').split('/').filter(part => part.length > 0)
  if (host === undefined || host.length === 0 || parts.length < 2) return undefined
  return { host: host.toLowerCase(), owner: parts.slice(0, -1).join('/'), name: parts.at(-1)! }
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** The `url` of `[remote "origin"]` in a git config file. */
function originUrl(config: string): string | undefined {
  let inOrigin = false
  for (const raw of config.split(/\r?\n/u)) {
    const line = raw.trim()
    const section = /^\[\s*([^\]\s"]+)(?:\s+"([^"]*)")?\s*\]$/u.exec(line)
    if (section !== null) {
      inOrigin = section[1]?.toLowerCase() === 'remote' && section[2] === 'origin'
      continue
    }
    const entry = inOrigin ? /^url\s*=\s*(.+)$/iu.exec(line) : null
    if (entry !== null) return entry[1]!.replace(/^"(.*)"$/u, '$1').trim()
  }
  return undefined
}

/**
 * The worktree and origin of the repository `cwd` lies in, read from its files without running git: the nearest
 * `.git` up from `cwd`; a `.git` file names a linked worktree's directory (`gitdir: …/worktrees/<name>`), whose
 * `commondir` leads to the shared config.
 */
export function gitFacts(cwd: string): GitFacts {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const dotGit = join(dir, '.git')
    let stat: ReturnType<typeof statSync> | undefined
    try {
      stat = statSync(dotGit)
    } catch {
      stat = undefined
    }
    if (stat !== undefined) {
      let gitDir = dotGit
      let worktree: string | undefined
      if (stat.isFile()) {
        const target = /^gitdir:\s*(.+)$/mu.exec(readText(dotGit) ?? '')?.[1]?.trim()
        if (target === undefined) return {}
        gitDir = isAbsolute(target) ? target : resolve(dir, target)
        if (basename(dirname(gitDir)) === 'worktrees') worktree = basename(gitDir)
      }
      const common = readText(join(gitDir, 'commondir'))?.trim()
      const commonDir = common === undefined || common.length === 0 ? gitDir : isAbsolute(common) ? common : resolve(gitDir, common)
      const url = originUrl(readText(join(commonDir, 'config')) ?? '')
      const repo = url === undefined ? undefined : parseRemote(url)
      return { ...(worktree !== undefined ? { worktree } : {}), ...(repo !== undefined ? { repo } : {}) }
    }
    if (dirname(dir) === dir) return {}
  }
}
