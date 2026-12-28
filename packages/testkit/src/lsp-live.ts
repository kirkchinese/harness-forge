/**
 * `pnpm lsp:live`: Harness Forge's language-server client against real servers (typescript-language-server and
 * pyright from npm), in Docker. It builds the image `hf-lsp-live` from `lsp-live/Dockerfile` when it is missing, then
 * runs `lsp-live/check.mjs` there on a small project in a temporary folder: definition, references, hover, symbols,
 * call hierarchy, the new problems after an edit, the message for a program that is not installed, and stopping idle
 * servers. Opt-in: it needs Docker and, the first time, the network to pull `node:22-bookworm-slim` and the servers.
 *
 * The container runs as the person's user without a network, with this checkout read-only (the built
 * `packages/plugin/lib`) and only the temporary project writable; no home folder is mounted. Run `pnpm build` first.
 * `--rebuild` builds the image again.
 * @module @kirkchinese/harness-forge-testkit
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPO } from './dsh.ts'

const IMAGE = 'hf-lsp-live:1'
const HERE = join(REPO, 'packages', 'testkit', 'lsp-live')

function docker(args: readonly string[]): number {
  const result = spawnSync('docker', args, { stdio: 'inherit' })
  if (result.error !== undefined) throw new Error(`docker could not run: ${result.error.message}`)
  return result.status ?? 1
}

if (!existsSync(join(REPO, 'packages', 'plugin', 'lib', 'lsp', 'servers.js'))) {
  console.error('packages/plugin/lib is not built: run `pnpm build` first')
  process.exit(1)
}
const present = spawnSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore' }).status === 0
if (!present || process.argv.includes('--rebuild')) {
  if (docker(['build', '-t', IMAGE, HERE]) !== 0) process.exit(1)
}
const project = mkdtempSync(join(tmpdir(), 'hf-lsp-live-'))
try {
  const user = `${String(process.getuid?.() ?? 1000)}:${String(process.getgid?.() ?? 1000)}`
  process.exitCode = docker([
    'run', '--rm', '--user', user, '--network', 'none',
    '-v', `${REPO}:${REPO}:ro`, '-v', `${project}:${project}`, '-w', project, '-e', 'HOME=/tmp',
    IMAGE, 'node', join(HERE, 'check.mjs'), project,
  ])
} finally {
  rmSync(project, { recursive: true, force: true })
}
