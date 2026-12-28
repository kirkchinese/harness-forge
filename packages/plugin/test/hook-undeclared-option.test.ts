import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { Session } from '@deepseek-ai/dsh-session'
import { planPlugin, scanPlugin, type HookComponent, type ForeignPlugin } from '@kirkchinese/harness-forge-core'
import { mountKindOf } from '../src/forge/contract.js'
import { HookBroker, type HookObservation } from '../src/hooks/broker.js'
import { hookSource, readHookTable } from '../src/hooks/config.js'
import { createForeignShell } from '../src/hooks/shell.js'
import { itemOf } from '../src/workbench/overview.js'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

/** Records the label it is given, and the value of the option beside it, when it runs. */
const HOOK_SCRIPT = `
const fs = require('fs')
fs.appendFileSync(process.env.CLAUDE_PLUGIN_DATA + '/seen.jsonl', JSON.stringify({ label: process.argv[2], value: process.argv[3] }) + '\\n')
`

const DECLARED = { token: { type: 'string', title: 'T', description: 'T' } }

const execHandler = (label: string, option: string): object => ({ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hook.js', label, `\${user_config.${option}}`] })

/** A PreToolUse file with one handler that uses the undeclared `missing` and one that uses the declared `token`. */
function plugin(userConfig: object | undefined = DECLARED, handlers: readonly object[] = [execHandler('bad', 'missing'), execHandler('good', 'token')]): ForeignPlugin {
  const root = mkdtempSync(join(tmpdir(), 'hf-hook-undeclared-'))
  roots.push(root)
  mkdirSync(join(root, '.claude-plugin'), { recursive: true })
  mkdirSync(join(root, 'hooks'), { recursive: true })
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'p', ...(userConfig !== undefined ? { userConfig } : {}) }))
  writeFileSync(join(root, 'hook.js'), HOOK_SCRIPT)
  writeFileSync(join(root, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: handlers }] } }))
  return scanPlugin(root, { source: 'claude-code' }).plugin
}

const hooksOf = (item: ForeignPlugin): HookComponent => item.components.find((component): component is HookComponent => component.kind === 'hooks')!

describe('a hooks file with one handler that uses an undeclared ${user_config.KEY}', () => {
  it('is still mounted: the file is not left out because of one handler', () => {
    const item = plugin()
    const action = planPlugin(item).actions.find(candidate => candidate.kind === 'mount-hooks')!
    expect(mountKindOf(action, hooksOf(item))).toBe('hooks')
  })

  it('reads Partly works in the overview, naming the option, with nothing waiting for configuration', () => {
    const part = itemOf(plugin(), undefined, [], undefined, { token: 'secret' }).parts.find(candidate => candidate.kind === 'hooks')
    expect(part).toMatchObject({ state: 'partial', reasons: [{ code: 'user-config-undeclared', detail: '${user_config.missing}' }] })
    expect(part?.portGap).toBeUndefined()
  })

  it('reads Works when the option is declared', () => {
    const part = itemOf(plugin({ ...DECLARED, missing: { type: 'string', title: 'M', description: 'M' } }), undefined, [], undefined, { token: 'secret', missing: 'x' }).parts.find(candidate => candidate.kind === 'hooks')
    expect(part).toMatchObject({ state: 'works', reasons: [] })
  })

  it('runs the handler that uses a declared option, and does not start the one that uses the undeclared option', async () => {
    const item = plugin()
    const { seen, observations, component } = await runPreToolUse(item)
    expect(seen).toEqual([{ label: 'good', value: 'secret' }])
    expect(observations.filter(observation => observation.ok)).toHaveLength(1)
    expect(observations.filter(observation => !observation.ok)).toEqual([expect.objectContaining({ componentId: component.id, detail: expect.stringContaining('${user_config.missing}') })])
  }, 30_000)
})

/** A shell-form handler that references the declared `token`: Claude Code fails it since v2.1.207. */
const shellHandler = { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hook.js" shell ${user_config.token}' }

describe('a hooks file with a shell-form handler that uses ${user_config.KEY}', () => {
  it('records that handler as blocked, and not the same reference in exec form', () => {
    expect(hooksOf(plugin(DECLARED, [shellHandler, execHandler('good', 'token')])).blockedHandlers).toEqual([
      { event: 'PreToolUse', command: shellHandler.command, code: 'user-config-shell-form', options: ['${user_config.token}'] },
    ])
    expect(hooksOf(plugin(DECLARED, [execHandler('good', 'token')])).blockedHandlers).toBeUndefined()
  })

  it('records a reference in the Windows command alone', () => {
    const windowsOnly = { type: 'command', command: 'node hook.js', commandWindows: 'node hook.js ${user_config.token}' }
    expect(hooksOf(plugin(DECLARED, [windowsOnly])).blockedHandlers).toEqual([
      { event: 'PreToolUse', command: 'node hook.js', code: 'user-config-shell-form', options: ['${user_config.token}'] },
    ])
  })

  it('reads Partly works in the overview, naming the reference', () => {
    const part = itemOf(plugin(DECLARED, [shellHandler, execHandler('good', 'token')]), undefined, [], undefined, { token: 'secret' }).parts.find(candidate => candidate.kind === 'hooks')
    expect(part).toMatchObject({ state: 'partial', reasons: [{ code: 'user-config-shell-form', detail: '${user_config.token}' }] })
    expect(part?.portGap).toBeUndefined()
  })

  it('runs the exec-form handler and fails the shell-form one at start', async () => {
    const { seen, observations, component } = await runPreToolUse(plugin(DECLARED, [shellHandler, execHandler('good', 'token')]))
    expect(seen).toEqual([{ label: 'good', value: 'secret' }])
    expect(observations.filter(observation => !observation.ok)).toEqual([expect.objectContaining({ componentId: component.id, detail: expect.stringContaining('shell-form') })])
  }, 30_000)
})

/** Raise one PreToolUse for the plugin's hooks: what its hook script saw, and the broker's observations. */
async function runPreToolUse(item: ForeignPlugin): Promise<{ seen: Array<{ label: string; value: string }>; observations: HookObservation[]; component: HookComponent }> {
  const component = hooksOf(item)
  const root = item.root
  const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
  const ctx = {
    fiber: { state: 2, parent: { fiber: { state: 2 } } },
    get: () => undefined,
    on(name: string, listener: (...args: unknown[]) => unknown) {
      listeners.set(name, [...listeners.get(name) ?? [], listener])
      return () => {}
    },
  }
  const observations: HookObservation[] = []
  const broker = new HookBroker(ctx as unknown as Context, {
    shell: createForeignShell(),
    dataRoot: join(root, 'data'),
    observe: (observation) => { observations.push(observation) },
    agentName: () => undefined,
    environment: () => ({}),
    permissionRules: () => ({ allow: [], deny: [], ask: [] }),
    hooksDisabled: () => false,
  })
  const stop = broker.install()
  try {
    broker.add(hookSource(component.id, item, root, readHookTable(component.configPath), 'plugin', { token: 'secret' }))
    const call = { name: 'pwsh', arguments: { command: 'ls' }, callId: 'call-1', agent: { session: Session.create('s' as never), options: { provider: 'p', model: 'm' }, inject: () => {}, steer: () => {}, followup: () => {}, cancel: () => {} }, signal: new AbortController().signal }
    await listeners.get('tools/pre-execute')?.[0]?.(call, async () => ({ kind: 'allow' }))
    await broker.drain()
  } finally {
    await stop()
  }
  const seenFile = join(root, 'seen.jsonl')
  const seen = existsSync(seenFile) ? readFileSync(seenFile, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { label: string; value: string }) : []
  return { seen, observations, component }
}
