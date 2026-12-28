/**
 * What DSH knows of a session, gathered for the status line's stdin (`payload.ts`). Everything is read through
 * DSH's declared services (`dsh/host.ts`); a service the profile does not compose leaves its fields out.
 * @module @kirkchinese/harness-forge/statusline
 */
import { createRequire } from 'node:module'
import { contextPressureOf, dshService, presetOfSession } from '../dsh/host.js'
import type { HarnessForge } from '../forge/service.js'
import { gitFacts, type ResponseUsage, type StatusFacts } from './payload.js'

/** The agent facts read here. */
export interface StatusAgent {
  readonly session: {
    readonly header: { readonly id: string; readonly cwd?: string; readonly delegationDepth?: number }
    snapshotEvents?(): ReadonlyArray<{ readonly type: string; readonly data: unknown }>
  }
  readonly options?: { readonly provider?: string; readonly model?: string; readonly reasoningEffort?: string }
}

interface LlmLike {
  resolveModelInfo?(provider: string, model: string, signal?: AbortSignal): Promise<{ readonly name?: string; readonly context?: { readonly contextWindow?: number }; readonly reasoning?: { readonly defaultEffort?: string } }>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** DSH's `TokenUsage` of an `assistant/message` event, when it has one. */
export function usageOf(data: unknown): ResponseUsage | undefined {
  const usage = isRecord(data) ? data['usage'] : undefined
  if (!isRecord(usage) || typeof usage['inputTokens'] !== 'number' || typeof usage['outputTokens'] !== 'number') return undefined
  return {
    inputTokens: usage['inputTokens'],
    outputTokens: usage['outputTokens'],
    ...(typeof usage['cacheReadTokens'] === 'number' ? { cacheReadTokens: usage['cacheReadTokens'] } : {}),
    ...(typeof usage['cacheWriteTokens'] === 'number' ? { cacheWriteTokens: usage['cacheWriteTokens'] } : {}),
  }
}

/** The model an `assistant/message` names (`message.source.model`), as the hooks' transcript reads it. */
function modelOf(data: unknown): string | undefined {
  const message = isRecord(data) && isRecord(data['message']) ? data['message'] : undefined
  const source = message !== undefined && isRecord(message['source']) ? message['source'] : undefined
  return typeof source?.['model'] === 'string' ? source['model'] : undefined
}

/** DSH's version, as the package of its sessions reports it (the Diagnostics screen reads it the same way). */
function dshVersion(): string | undefined {
  try {
    return (createRequire(import.meta.url)('@deepseek-ai/dsh-session/package.json') as { version?: string }).version
  } catch {
    return undefined
  }
}

/** What DSH's model catalog says of a model: its name, window, and the effort its adapter sends when none is chosen. */
interface ModelInfo {
  readonly name?: string
  readonly contextWindow?: number
  readonly defaultEffort?: string
}

/** Reads a session's facts; keeps each session's last response usage as its events arrive. */
export class SessionFacts {
  private readonly usage = new Map<string, ResponseUsage>()
  private readonly lastModel = new Map<string, string>()
  private readonly models = new Map<string, Promise<ModelInfo>>()
  private readonly version = dshVersion()

  constructor(private readonly ctx: object, private readonly forge: Pick<HarnessForge, 'directory' | 'lookup'>) {}

  /** The live root session's agent. */
  agent(sessionId: string): StatusAgent | undefined {
    try {
      const agent = (dshService(this.ctx, 'agents') as { get?(id: string): StatusAgent | undefined } | undefined)?.get?.(sessionId)
      return agent === undefined || (agent.session.header.delegationDepth ?? 0) > 0 ? undefined : agent
    } catch {
      return undefined
    }
  }

  /** A session event: a model response carries the usage the context window fields report. */
  event(sessionId: string, type: string, data: unknown): void {
    if (type !== 'assistant/message') return
    const usage = usageOf(data)
    if (usage !== undefined) this.usage.set(sessionId, usage)
    const model = modelOf(data)
    if (model !== undefined) this.lastModel.set(sessionId, model)
  }

  forget(sessionId: string): void {
    this.usage.delete(sessionId)
    this.lastModel.delete(sessionId)
  }

  /** The last usage of a session, read from its log the first time (a session opened before this row started). */
  private lastUsage(sessionId: string, agent: StatusAgent): ResponseUsage | undefined {
    if (!this.usage.has(sessionId)) {
      let events: ReadonlyArray<{ readonly type: string; readonly data: unknown }> = []
      try {
        events = agent.session.snapshotEvents?.() ?? []
      } catch {
        events = []
      }
      for (let index = events.length - 1; index >= 0; index--) {
        const event = events[index]!
        if (event.type !== 'assistant/message') continue
        if (!this.lastModel.has(sessionId)) {
          const model = modelOf(event.data)
          if (model !== undefined) this.lastModel.set(sessionId, model)
        }
        const usage = usageOf(event.data)
        if (usage !== undefined) {
          this.usage.set(sessionId, usage)
          break
        }
      }
    }
    return this.usage.get(sessionId)
  }

  /** The model's name and window in DSH's model catalog, asked once per model. */
  private modelInfo(provider: string | undefined, model: string, signal: AbortSignal): Promise<ModelInfo> {
    const key = `${provider ?? ''}\0${model}`
    let info = this.models.get(key)
    if (info === undefined) {
      const llm = dshService(this.ctx, 'llm') as LlmLike | undefined
      info = provider === undefined || llm?.resolveModelInfo === undefined
        ? Promise.resolve({})
        : llm.resolveModelInfo(provider, model, signal).then(
            resolved => ({
              ...(typeof resolved.name === 'string' && resolved.name.length > 0 ? { name: resolved.name } : {}),
              ...(typeof resolved.context?.contextWindow === 'number' ? { contextWindow: resolved.context.contextWindow } : {}),
              ...(typeof resolved.reasoning?.defaultEffort === 'string' ? { defaultEffort: resolved.reasoning.defaultEffort } : {}),
            }),
            () => {
              this.models.delete(key)
              return {}
            },
          )
      this.models.set(key, info)
    }
    return info
  }

  /** The facts of a live root session; undefined when DSH has no such session. */
  async read(sessionId: string, signal: AbortSignal): Promise<StatusFacts | undefined> {
    const agent = this.agent(sessionId)
    if (agent === undefined) return undefined
    const session = agent.session
    const projectDir = session.header.cwd ?? process.cwd()
    const cwd = await this.forge.directory(agent, signal).catch(() => projectDir)
    const usage = this.lastUsage(sessionId, agent)
    const modelId = agent.options?.model ?? this.lastModel.get(sessionId)
    const info: ModelInfo = modelId === undefined ? {} : await this.modelInfo(agent.options?.provider, modelId, signal)
    // The effort the session chose, else the one its adapter sends: "this shows the level Claude Code ran instead".
    const effort = agent.options?.reasoningEffort ?? info.defaultEffort
    const pressure = contextPressureOf(this.ctx, session)
    const windowSize = pressure?.contextWindow ?? info.contextWindow
    const title = this.title(session)
    const preset = presetOfSession(this.ctx, session)
    const agentName = preset === undefined ? undefined : this.forge.lookup('agents')?.foreignName(preset)
    const outputStyle = this.forge.lookup('commands')?.outputStyle?.()
    const transcriptPath = this.forge.lookup('hooks')?.transcriptPath?.(sessionId)
    return {
      sessionId,
      ...(title !== undefined ? { sessionName: title } : {}),
      cwd,
      projectDir,
      ...(transcriptPath !== undefined ? { transcriptPath } : {}),
      ...(modelId !== undefined ? { model: { id: modelId, displayName: info.name ?? modelId } } : {}),
      ...(windowSize !== undefined ? { contextWindowSize: windowSize } : {}),
      ...(usage !== undefined ? { usage } : {}),
      ...(effort !== undefined ? { effort } : {}),
      ...(outputStyle !== undefined ? { outputStyle } : {}),
      ...(agentName !== undefined ? { agentName } : {}),
      ...(this.version !== undefined ? { version: this.version } : {}),
      git: gitFacts(cwd),
    }
  }

  /** A name the person gave the session or a model gave it; DSH's first-words fallback is its default name, left out. */
  private title(session: unknown): string | undefined {
    try {
      const snapshot = (dshService(this.ctx, 'sessionTitle') as { get?(session: unknown): { title?: unknown; source?: { kind?: unknown } } | undefined } | undefined)?.get?.(session)
      return typeof snapshot?.title === 'string' && snapshot.title.length > 0 && snapshot.source?.kind !== 'fallback' ? snapshot.title : undefined
    } catch {
      return undefined
    }
  }
}
