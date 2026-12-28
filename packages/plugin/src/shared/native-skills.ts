/**
 * The skills DSH lists itself from the person's and the project's roots: `~/.dsh/skills`, `$DSH_AGENTS_HOME` (else
 * `~/.agents`) `/skills`, and `.dsh/skills`, `.agents/skills` of the project, the session directory and its parents up
 * to the repository root, below the home directory (dsh docs/subsystems/skills.md). A foreign skill with the same name
 * and the same `SKILL.md` is the same skill: DSH's own copy serves it, so it is neither listed again (the skills row)
 * nor mounted (the ledger).
 * @module @kirkchinese/harness-forge
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { childDirectories, isFile, leadsToShare, readMarkdownAsset } from '@kirkchinese/harness-forge-core'

/** The roots DSH reads skills from, the person's first; with `cwd`, the project's too. */
export function nativeSkillRoots(cwd?: string, home = homedir()): string[] {
  const top = resolve(home)
  const roots = [
    join(process.env['DSH_HOME'] ?? join(top, '.dsh'), 'skills'),
    join(process.env['DSH_AGENTS_HOME'] ?? join(top, '.agents'), 'skills'),
  ]
  for (let dir = cwd === undefined ? undefined : resolve(cwd); dir !== undefined && dir.toLowerCase() !== top.toLowerCase();) {
    roots.push(join(dir, '.dsh', 'skills'), join(dir, '.agents', 'skills'))
    const parent = dirname(dir)
    dir = parent === dir || isFile(join(dir, '.git')) || existsSync(join(dir, '.git')) ? undefined : parent
  }
  return roots
}

/**
 * The skills of those roots: each name with the content hash of each copy's `SKILL.md` and where that copy is.
 * @returns name → hash → `SKILL.md` path.
 */
export function nativeSkills(cwd?: string, home = homedir()): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>()
  for (const root of nativeSkillRoots(cwd, home)) {
    for (const child of childDirectories(root)) {
      const bodyPath = join(root, child, 'SKILL.md')
      if (!isFile(bodyPath)) continue
      const asset = readMarkdownAsset(bodyPath)
      const name = typeof asset?.data['name'] === 'string' ? asset.data['name'] : child
      const copies = out.get(name) ?? new Map<string, string>()
      const hash = skillFileHash(bodyPath) ?? ''
      if (!copies.has(hash)) copies.set(hash, bodyPath)
      out.set(name, copies)
    }
  }
  return out
}

/** sha256 of a `SKILL.md` with line endings normalised, or undefined when unreadable. */
export function skillFileHash(path: string): string | undefined {
  // On a link to a network share the path is not on: as unreadable (see `leadsToShare`).
  if (leadsToShare(path)) return undefined
  try {
    return createHash('sha256').update(readFileSync(path, 'utf8').replace(/\r\n/gu, '\n')).digest('hex')
  } catch {
    return undefined
  }
}
