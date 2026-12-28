/**
 * Replacing a small file whole, never leaving it half written.
 * @module @kirkchinese/harness-forge
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** What Windows answers a rename over a file another process is reading or replacing: it passes within milliseconds. */
const IN_USE = new Set(['EPERM', 'EACCES', 'EBUSY'])
const IN_USE_MS = 200
const PAUSE_MS = 5

/** Rename over `path`; on Windows, again while another process has it, for a fifth of a second at most (it blocks). */
function renameOver(temporary: string, path: string): void {
  const deadline = Date.now() + IN_USE_MS
  for (;;) {
    try {
      renameSync(temporary, path)
      return
    } catch (error: unknown) {
      if (process.platform !== 'win32' || !IN_USE.has((error as NodeJS.ErrnoException).code ?? '') || Date.now() > deadline) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
    }
  }
}

/**
 * Write `text` to `path` through a temporary file of this write's own, then rename it over `path`. Two DSH processes
 * on one profile write the same files, and a shared `<path>.tmp` let one rename the other's away (its own rename then
 * failed with ENOENT). The pid names the writer; the random part keeps two pid namespaces (containers sharing a
 * profile) apart. The last rename wins; a failed write leaves no temporary file behind.
 */
export function replaceFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${String(process.pid)}-${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(temporary, text, 'utf8')
    renameOver(temporary, path)
  } catch (error: unknown) {
    rmSync(temporary, { force: true })
    throw error
  }
}
