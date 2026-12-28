import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findExecutable } from '../src/lsp/config.js'
import { findProgram } from '../src/mcp/mount.js'

describe('programs started by name, on Windows', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  let bin = ''
  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), 'hf-program-files-'))
    Object.defineProperty(process, 'platform', { value: 'win32' })
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform)
    rmSync(bin, { recursive: true, force: true })
  })

  it('find npm\'s .cmd shim, never the sh script it writes beside it', () => {
    // What `npm i -g typescript-language-server` leaves in the prefix (npm's cmd-shim).
    for (const name of ['typescript-language-server', 'typescript-language-server.cmd', 'typescript-language-server.ps1']) writeFileSync(join(bin, name), '')
    // Windows matches file names in any case; this test's file system does not.
    const env = { PATH: bin, PATHEXT: '.com;.exe;.bat;.cmd' }
    const shim = join(bin, 'typescript-language-server.cmd')
    expect(findExecutable('typescript-language-server', env)).toBe(shim)
    expect(findExecutable(join(bin, 'typescript-language-server'), env)).toBe(shim)
    expect(findProgram('typescript-language-server', bin, env)).toBe(shim)
    // A name that has its extension is the file itself, in any case.
    expect(findExecutable('typescript-language-server.cmd', env)).toBe(shim)
    expect(findExecutable('typescript-language-server.cmd', { PATH: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD' })).toBe(shim)
    expect(findProgram('typescript-language-server.cmd', bin, env)).toBe(shim)
    // The sh script alone cannot start, so the program is not installed.
    rmSync(shim)
    expect(findExecutable('typescript-language-server', env)).toBeUndefined()
    expect(findProgram('typescript-language-server', bin, env)).toBeUndefined()
  })
})
