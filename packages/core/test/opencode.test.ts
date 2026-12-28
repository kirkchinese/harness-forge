import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanOpenCodeProject, stripJsonc } from '../src/dialects/opencode/scan.js'
import { childId, uniqueName } from '../src/naming.js'

const temporary: string[] = []

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-opencode-'))
  temporary.push(root)
  return root
}

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('OpenCode scanner', () => {
  it('strips comments without touching strings', () => {
    expect(stripJsonc('{ // comment\n "a": "http://x//y", /* block */ "b": 1, }')).toBe('{ \n "a": "http://x//y",  "b": 1 }')
    expect(stripJsonc('{"a":"tail,}","b":"x, ]"}')).toBe('{"a":"tail,}","b":"x, ]"}')
  })

  it('scans skills, commands, MCP and a local plugin', () => {
    const root = tempRoot()
    writeFileSync(join(root, 'opencode.jsonc'), '{\n // config\n "plugin": ["./plugins/demo"],\n "mcp": { "demo": { "type": "local", "command": "node", "args": ["server.js"] } }\n}', 'utf8')
    mkdirSync(join(root, '.opencode', 'skills', 'demo'), { recursive: true })
    writeFileSync(join(root, '.opencode', 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: Demo\n---\n\nDemo.\n', 'utf8')
    mkdirSync(join(root, '.opencode', 'commands'), { recursive: true })
    writeFileSync(join(root, '.opencode', 'commands', 'greet.md'), '---\ndescription: Greet\n---\n\nHello $ARGUMENTS\n', 'utf8')
    mkdirSync(join(root, 'plugins', 'demo'), { recursive: true })
    writeFileSync(join(root, 'plugins', 'demo', 'index.ts'), 'export default {}\n', 'utf8')

    const { plugin } = scanOpenCodeProject(root)
    expect(plugin.source).toBe('opencode')
    expect(plugin.components.filter(component => component.kind === 'skill')).toHaveLength(1)
    expect(plugin.components.filter(component => component.kind === 'command')).toHaveLength(1)
    expect(plugin.components.filter(component => component.kind === 'mcp')).toHaveLength(1)
    expect(plugin.components.filter(component => component.kind === 'code')).toHaveLength(1)
  })

  it('starts a local server whose command is the executable followed by its arguments (https://opencode.ai/docs/mcp-servers/#local), and leaves one with no command unstarted', () => {
    const root = tempRoot()
    // claude-community thumbgate / codex-bridge: "type": "local", "command": ["node", "bin/cli.js", "serve"].
    writeFileSync(join(root, 'opencode.json'), JSON.stringify({ mcp: { thumbgate: { type: 'local', command: ['node', 'bin/cli.js', 'serve'], enabled: true }, empty: { type: 'local' } } }), 'utf8')
    const servers = new Map(scanOpenCodeProject(root).plugin.components.filter(component => component.kind === 'mcp').map(component => [component.name, component]))
    expect(servers.get('thumbgate')).toMatchObject({ transport: 'stdio', command: 'node', args: ['bin/cli.js', 'serve'] })
    expect(servers.get('thumbgate')).not.toHaveProperty('notStarted')
    expect(servers.get('empty')).toMatchObject({ transport: 'unknown', notStarted: { reason: 'unsupported', code: 'unknown-transport' } })
  })

  it('leaves a remote server with no URL unstarted (https://opencode.ai/docs/mcp-servers/#remote: `url` is required)', () => {
    const root = tempRoot()
    writeFileSync(join(root, 'opencode.json'), JSON.stringify({ mcp: { remote: { type: 'remote' }, blank: { type: 'remote', url: ' ' }, ok: { type: 'remote', url: 'https://mcp.example.com/mcp' } } }), 'utf8')
    const servers = new Map(scanOpenCodeProject(root).plugin.components.filter(component => component.kind === 'mcp').map(component => [component.name, component]))
    expect(servers.get('remote')).toMatchObject({ notStarted: { reason: 'unsupported', code: 'no-url' } })
    expect(servers.get('blank')).toMatchObject({ notStarted: { reason: 'unsupported', code: 'no-url' } })
    expect(servers.get('ok')).not.toHaveProperty('notStarted')
  })
})

describe('OpenCode parts of one name', () => {
  const skill = (root: string, folder: string): string => {
    mkdirSync(join(root, folder, 'review'), { recursive: true })
    writeFileSync(join(root, folder, 'review', 'SKILL.md'), '---\nname: review\ndescription: Review\n---\n\nReview.\n', 'utf8')
    return join(root, folder, 'review', 'SKILL.md')
  }

  it('tell apart by the path inside the plugin, so a copy of the folder names them alike', () => {
    const [one, other] = [tempRoot(), tempRoot()]
    for (const root of [one, other]) {
      skill(root, join('.opencode', 'skills'))
      skill(root, join('.claude', 'skills'))
    }
    const names = (root: string): string[] => scanOpenCodeProject(root, { name: 'demo' }).plugin.components.filter(component => component.kind === 'skill').map(component => component.name)
    expect(names(one)).toEqual(names(other))
    expect(names(one)[1]).toMatch(/^review-[0-9a-f]+$/u)
  })

  it('list the ids an earlier Harness Forge gave them, which hashed the absolute path', () => {
    const root = tempRoot()
    skill(root, join('.opencode', 'skills'))
    const second = skill(root, join('.claude', 'skills'))
    const { plugin } = scanOpenCodeProject(root, { name: 'demo' })
    const old = childId(plugin.id, 'skill', uniqueName('review', new Set(['review']), `${plugin.id}:${second}`))
    const now = plugin.components.filter(component => component.kind === 'skill')[1]?.id
    expect(now).toBeDefined()
    expect(now).not.toBe(old)
    expect(plugin.formerIds).toEqual({ [old]: now })
  })

  it('list nothing when no part of a name is repeated', () => {
    const root = tempRoot()
    skill(root, join('.opencode', 'skills'))
    expect(scanOpenCodeProject(root, { name: 'demo' }).plugin.formerIds).toBeUndefined()
  })
})
