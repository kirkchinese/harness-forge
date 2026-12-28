/**
 * JSON-RPC 2.0 over a language server's stdio, framed as the Language Server Protocol frames it
 * (https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#baseProtocol): a
 * `Content-Length` header, a blank line, then that many bytes of UTF-8 JSON. Claude Code "reads a server's stdout as
 * protocol messages only, and accepts message headers up to 64 KiB and a message body up to 32 MiB", and
 * "disconnects a server that exceeds either limit or writes non-protocol output to stdout"
 * (https://code.claude.com/docs/en/plugins/components.md#lsp-servers); so does this connection.
 * @module @kirkchinese/harness-forge/lsp
 */
import type { Readable, Writable } from 'node:stream'

export const MAX_HEADER_BYTES = 64 * 1024
export const MAX_BODY_BYTES = 32 * 1024 * 1024

/** A request the server answered with an error. */
export class ResponseError extends Error {
  constructor(message: string, readonly code: number, readonly data?: unknown) {
    super(message)
    this.name = 'ResponseError'
  }
}

/** A request that got no answer in time. */
export class RequestTimeout extends Error {
  constructor(method: string, ms: number) {
    super(`${method} got no answer in ${String(ms / 1000)} s`)
    this.name = 'RequestTimeout'
  }
}

/** What a wait rejects with when its call was stopped: the signal's reason. */
export function stoppedBy(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('the call was stopped')
}

/** What the connection hands to its owner. */
export interface ConnectionHandlers {
  notification(method: string, params: unknown): void
  /** A request from the server; its result (or a thrown `ResponseError`) is the answer. */
  request(method: string, params: unknown): unknown
  /** The connection broke: a framing violation, or the stream ended. */
  closed(reason: string): void
}

interface Pending {
  readonly method: string
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer?: ReturnType<typeof setTimeout>
}

const HEADER_END = Buffer.from('\r\n\r\n')

export class JsonRpcConnection {
  private buffer: Buffer = Buffer.alloc(0)
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private ended: string | undefined

  constructor(private readonly input: Readable, private readonly output: Writable, private readonly handlers: ConnectionHandlers) {
    input.on('data', (chunk: Buffer) => { this.receive(chunk) })
    input.on('end', () => { this.close('the server closed its output') })
    input.on('error', (error: Error) => { this.close(`its output failed: ${error.message}`) })
    output.on('error', (error: Error) => { this.close(`its input failed: ${error.message}`) })
  }

  /** Why the connection ended, once it did. */
  get closedBecause(): string | undefined {
    return this.ended
  }

  /**
   * Send a request. Past `timeoutMs`, or once `signal` aborts, it rejects at once and the server is told the answer is
   * no longer wanted (`$/cancelRequest`).
   */
  request(method: string, params: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<unknown> {
    if (this.ended !== undefined) return Promise.reject(new Error(`the server is not connected: ${this.ended}`))
    if (signal?.aborted === true) return Promise.reject(stoppedBy(signal))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const abandon = (error: Error): void => {
        if (timer !== undefined) clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        this.pending.delete(id)
        this.notify('$/cancelRequest', { id })
        reject(error)
      }
      const abort = (): void => { abandon(stoppedBy(signal!)) }
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => { abandon(new RequestTimeout(method, timeoutMs)) }, timeoutMs)
      timer?.unref?.()
      signal?.addEventListener('abort', abort, { once: true })
      const settled = (): void => { signal?.removeEventListener('abort', abort) }
      this.pending.set(id, {
        method,
        resolve: (value) => { settled(); resolve(value) },
        reject: (error) => { settled(); reject(error) },
        ...(timer !== undefined ? { timer } : {}),
      })
      this.send({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) })
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.ended !== undefined) return
    this.send({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })
  }

  /** End the connection; pending requests fail with `reason`. */
  close(reason: string): void {
    if (this.ended !== undefined) return
    this.ended = reason
    for (const [id, pending] of this.pending) {
      if (pending.timer !== undefined) clearTimeout(pending.timer)
      pending.reject(new Error(`${pending.method} failed: ${reason}`))
      this.pending.delete(id)
    }
    this.handlers.closed(reason)
  }

  private send(message: Record<string, unknown>): void {
    const body = Buffer.from(JSON.stringify(message), 'utf8')
    try {
      this.output.write(Buffer.concat([Buffer.from(`Content-Length: ${String(body.length)}\r\n\r\n`, 'ascii'), body]))
    } catch (error: unknown) {
      this.close(`its input failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private receive(chunk: Buffer): void {
    if (this.ended !== undefined) return
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    for (;;) {
      const end = this.buffer.indexOf(HEADER_END)
      if (end === -1) {
        const newline = this.buffer.indexOf(10)
        const first = this.buffer.toString('latin1', 0, newline === -1 ? Math.min(this.buffer.length, 1) : newline).replace(/\r$/u, '')
        if (this.buffer.length > MAX_HEADER_BYTES) this.close('its message header is larger than 64 KiB')
        else if (this.buffer.length > 0 && (newline === -1 ? !/^[A-Za-z]/u.test(first) : !/^[A-Za-z][A-Za-z0-9-]*:/u.test(first))) this.close('it wrote output that is not the protocol to stdout')
        return
      }
      if (end > MAX_HEADER_BYTES) return this.close('its message header is larger than 64 KiB')
      const header = this.buffer.toString('ascii', 0, end)
      const fields = header.split('\r\n')
      if (!fields.every(field => /^[A-Za-z][A-Za-z0-9-]*:\s?.*$/u.test(field))) return this.close('it wrote output that is not the protocol to stdout')
      const length = Number(/^content-length:\s*(\d+)\s*$/imu.exec(header)?.[1])
      if (!Number.isFinite(length)) return this.close('a message has no Content-Length')
      if (length > MAX_BODY_BYTES) return this.close('a message body is larger than 32 MiB')
      const start = end + HEADER_END.length
      if (this.buffer.length < start + length) return
      const body = this.buffer.subarray(start, start + length).toString('utf8')
      this.buffer = this.buffer.subarray(start + length)
      let message: unknown
      try {
        message = JSON.parse(body) as unknown
      } catch {
        return this.close('a message body is not JSON')
      }
      this.dispatch(message)
      if (this.ended !== undefined) return
    }
  }

  private dispatch(message: unknown): void {
    if (typeof message !== 'object' || message === null) return
    const record = message as { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } }
    if (typeof record.method === 'string') {
      if (record.id === undefined || record.id === null) {
        try {
          this.handlers.notification(record.method, record.params)
        } catch {
          // A notification handler that fails changes nothing for the server.
        }
        return
      }
      void this.answer(record.id, record.method, record.params)
      return
    }
    if (typeof record.id !== 'number') return
    const pending = this.pending.get(record.id)
    if (pending === undefined) return
    this.pending.delete(record.id)
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    if (record.error !== undefined) pending.reject(new ResponseError(typeof record.error.message === 'string' ? record.error.message : 'the server answered with an error', typeof record.error.code === 'number' ? record.error.code : 0, record.error.data))
    else pending.resolve(record.result ?? null)
  }

  private async answer(id: unknown, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.handlers.request(method, params)
      this.send({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (error: unknown) {
      const code = error instanceof ResponseError ? error.code : -32603
      this.send({ jsonrpc: '2.0', id, error: { code, message: error instanceof Error ? error.message : String(error) } })
    }
  }
}
