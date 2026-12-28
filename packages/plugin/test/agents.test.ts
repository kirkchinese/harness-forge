import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentComponent } from '@kirkchinese/harness-forge-core'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { agentPresetId, agentTools, mountAgentPreset, nativeRows } from '../src/agents/presets.js'
import { apply as applyToolFilter, exclusion } from '../src/presets/tool-filter.js'

const STANDARD = [
  '- id: persona',
  '  name: \'@deepseek-ai/dsh-persona\'',
  '  config:',
  '    prefix: You are a coding agent powered by the {{model}} model.',
  '- id: tool-bash',
  '  name: \'@deepseek-ai/dsh-tool-bash\'',
  '  disabled: !!js process.platform === \'win32\'',
  '- id: tool-fs',
  '  name: \'@deepseek-ai/dsh-tool-fs\'',
  '- id: tool-fs-search',
  '  name: \'@deepseek-ai/dsh-tool-fs-search\'',
  '- id: tool-goal',
  '  name: \'@deepseek-ai/dsh-tool-goal\'',
  '- id: delegation',
  '  name: cordis:group',
  '  group: true',
  '  config:',
  '    - id: tool-subagent',
  '      name: \'@deepseek-ai/dsh-tool-subagent\'',
].join('\n')

function agent(overrides: Partial<AgentComponent> = {}): AgentComponent {
  return {
    id: 'test:agent:reviewer',
    kind: 'agent',
    name: 'reviewer',
    bodyPath: '/tmp/reviewer.md',
    body: 'You review code.',
    description: 'Reviews code for bugs',
    frontmatter: { tools: 'Read, Grep, UnknownTool' },
    ...overrides,
  }
}

function registryContext(capture: (definition: PresetDefinition) => void): Context {
  return {
    get(name: string) {
      if (name !== 'agentPresets') return undefined
      return {
        defaultId: 'standard',
        async readDocument() { return { content: STANDARD } },
        async register(definition: PresetDefinition) {
          capture(definition)
          return async () => {}
        },
      }
    },
  } as unknown as Context
}

describe('agent tool filter', () => {
  it('offers the model only the listed tools, whoever registered the rest, and hides global tools that appear later', async () => {
    const listeners = new Map<string, (...args: never[]) => unknown>()
    let schemas = [{ name: 'read' }, { name: 'glob' }]
    const restricted: string[][] = []
    const ctx = {
      effect: (setup: () => unknown) => { setup() },
      on: (name: string, listener: (...args: never[]) => unknown) => { listeners.set(name, listener); return () => {} },
      tools: {
        guard: () => () => {},
        schemas: () => schemas,
        restrict: (filter: { deny: string[] }) => { restricted.push(filter.deny); return () => {} },
      },
    } as unknown as Context
    applyToolFilter(ctx, { allow: ['read', 'grep'] })
    expect(restricted).toEqual([['glob']])
    // A delegation tool registered after the preset started.
    schemas = [...schemas, { name: 'agent' }]
    ;(listeners.get('tools/change') as () => void)()
    expect(restricted).toEqual([['glob'], ['agent']])
  })

  it('lists the tools to hide with getAll() on DSH 0.3, and waits for a root registry', () => {
    const listeners = new Map<string, (...args: never[]) => unknown>()
    let entries: { name: string }[] | undefined
    const restricted: string[][] = []
    const ctx = {
      effect: (setup: () => unknown) => { setup() },
      on: (name: string, listener: (...args: never[]) => unknown) => { listeners.set(name, listener); return () => {} },
      tools: {
        guard: () => () => {},
        getAll: () => {
          if (entries === undefined) throw new Error('TOOL_REGISTRY_UNAVAILABLE')
          return entries
        },
        restrict: (filter: { deny: string[] }) => { restricted.push(filter.deny); return () => {} },
      },
    } as unknown as Context
    applyToolFilter(ctx, { allow: ['read'] })
    expect(restricted).toEqual([])
    // Selecting the root registry raises tools/change.
    entries = [{ name: 'read' }, { name: 'bash' }]
    ;(listeners.get('tools/change') as () => void)()
    expect(restricted).toEqual([['bash']])
  })

  it('judges MCP entries as Claude Code does and a catalog call as the MCP tool it runs', () => {
    const config = { allow: ['read', 'mcp__github', 'capability_search', 'capability_describe', 'capability_call'], deny: ['mcp__github__delete_repo'] }
    expect(exclusion(config, 'read', {})).toBeUndefined()
    expect(exclusion(config, 'write', {})).toMatch(/not available/u)
    expect(exclusion(config, 'mcp__github__get_issue', {})).toBeUndefined()
    expect(exclusion(config, 'mcp__github__delete_repo', {})).toMatch(/not available/u)
    expect(exclusion(config, 'mcp__slack__post', {})).toMatch(/not available/u)
    expect(exclusion(config, 'capability_call', { id: 'mcp:github/get_issue', arguments: {} })).toBeUndefined()
    expect(exclusion(config, 'capability_call', { id: 'mcp:github/delete_repo' })).toBe('mcp__github__delete_repo is not available to this agent')
    expect(exclusion(config, 'capability_call', { id: 'mcp:slack/post' })).toBe('mcp__slack__post is not available to this agent')
    expect(exclusion(config, 'capability_search', {})).toBeUndefined()
    // An agent that lists no MCP tool keeps no catalog tool.
    expect(exclusion({ allow: ['read'] }, 'capability_search', {})).toMatch(/not available/u)
    expect(exclusion({ deny: ['mcp__github__*'] }, 'capability_call', { id: 'mcp:github/x' })).toMatch(/not available/u)
  })

  it('refuses a run_code program to an agent with a tool list: its Node calls are no tool calls', () => {
    expect(exclusion({ allow: ['read'] }, 'run_code', { code: 'await tools.read({ file_path: "a" })' })).toMatch(/not available/u)
  })
})

describe('nativeRows', () => {
  const ROOTS = { setRoot: () => () => {} }
  const ptcGroup = { id: 'roots', name: 'cordis:group', config: [{ id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' }, { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo' }] }

  it('takes the PTC root out, in groups too, and puts the agent on a native root', () => {
    const rows = nativeRows([{ id: 'persona', name: '@deepseek-ai/dsh-persona' }, { id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' }, ptcGroup] as never, ROOTS)
    expect(rows).toEqual([
      { id: 'persona', name: '@deepseek-ai/dsh-persona' },
      { id: 'roots', name: 'cordis:group', config: [{ id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo' }] },
      { id: 'tool-registry-native', name: '@deepseek-ai/dsh-tool-registry-native' },
    ])
  })

  it('takes DSH 0.2.2\'s PTC executor out, where an agent without one calls its tools itself', () => {
    const rows = [{ id: 'persona', name: '@deepseek-ai/dsh-persona' }, { id: 'tool-executor-ptc', name: '@deepseek-ai/dsh-tool-executor-ptc' }]
    expect(nativeRows(rows as never, {})).toEqual([{ id: 'persona', name: '@deepseek-ai/dsh-persona' }])
  })

  it('adds no second native root, and nothing where DSH composes no roots (0.2.2)', () => {
    const native = [{ id: 'roots', name: 'cordis:group', config: [{ id: 'mine', name: '@deepseek-ai/dsh-tool-registry-native', config: { allow: ['read'] } }] }]
    expect(nativeRows(native as never, ROOTS)).toEqual(native)
    const plain = [{ id: 'persona', name: '@deepseek-ai/dsh-persona' }]
    expect(nativeRows(plain as never, {})).toEqual(plain)
  })
})

describe('agentTools', () => {
  it('maps Claude and Codex tool names to DSH names and reports unknown ones', () => {
    expect(agentTools(agent({ frontmatter: { tools: 'Read, Grep, Bash, UnknownTool, mcp__github__read' } }))).toEqual({
      // An MCP tool is reachable directly or through the capability catalog.
      allow: ['read', 'read_image', 'grep', 'bash', 'pwsh', 'mcp__github__read', 'capability_search', 'capability_describe', 'capability_call'],
      unknown: ['UnknownTool'],
    })
    expect(agentTools(agent({ frontmatter: { disallowedTools: ['Write', 'Edit'] } }))).toEqual({
      deny: ['write', 'edit'],
      unknown: [],
    })
  })

  it('lets an agent name LSP, which is registered as `LSP` (Harness Forge\'s) or `lsp` (an adapter\'s)', () => {
    expect(agentTools(agent({ frontmatter: { tools: 'Read, LSP' } })).allow).toEqual(['read', 'read_image', 'lsp', 'LSP'])
    expect(agentTools(agent({ frontmatter: { disallowedTools: 'LSP' } })).deny).toEqual(['lsp', 'LSP'])
    expect(exclusion({ allow: ['read', 'lsp', 'LSP'] }, 'LSP', {})).toBeUndefined()
    expect(exclusion({ deny: ['lsp', 'LSP'] }, 'LSP', {})).toBe('LSP is not available to this agent')
  })
})

describe('agentTools for a Gemini CLI agent', () => {
  const gemini = (tools: unknown): AgentComponent => agent({ id: 'gemini-cli:ext:agent:auditor', frontmatter: { tools } })
  const catalog = ['capability_search', 'capability_describe', 'capability_call']

  it('maps Gemini CLI\'s tool names (https://geminicli.com/docs/reference/tools/) to DSH\'s', () => {
    expect(agentTools(gemini(['read_file', 'grep_search', 'search_file_content', 'run_shell_command', 'replace', 'write_file', 'google_web_search', 'enter_plan_mode']))).toEqual({
      allow: ['read', 'read_image', 'grep', 'bash', 'pwsh', 'edit', 'write', 'web_search'],
      unknown: ['enter_plan_mode'],
    })
    // Read as Claude Code's, none of them would be known.
    expect(agentTools(agent({ frontmatter: { tools: ['read_file', 'run_shell_command'] } })).allow).toEqual([])
  })

  it('reads the wildcards: * filters nothing, mcp_* every MCP tool, mcp_<server>_* one server\'s', () => {
    expect(agentTools(gemini(['*', 'read_file']))).toEqual({ unknown: [] })
    expect(agentTools(gemini(['mcp_*'])).allow).toEqual(['mcp__*', ...catalog])
    expect(agentTools(gemini(['mcp_my-server_*'])).allow).toEqual(['mcp__my-server__*', ...catalog])
    // A server name may hold "_": every way of reading the entry is allowed, and only a real server matches one.
    expect(agentTools(gemini(['mcp_git_hub_search'])).allow).toEqual(['mcp__git__hub_search', 'mcp__git_hub__search', ...catalog])
  })
})

describe('mountAgentPreset', () => {
  it('builds on the default preset, replaces the persona and narrows its tool rows', async () => {
    let definition: PresetDefinition | undefined
    const mount = await mountAgentPreset(registryContext((value) => { definition = value }), agent(), 'demo-plugin')
    expect(mount.presetId).toBe(agentPresetId('demo-plugin', 'reviewer'))
    expect(definition?.name).toBe('demo-plugin:reviewer')
    expect(definition?.description).toBe('Reviews code for bugs')
    // Read and Grep: tool-fs keeps read/read_image only, tool-fs-search stays,
    // the shell, host-only and delegation rows go.
    expect(definition?.plugins.map(row => row.id)).toEqual(['persona', 'tool-fs', 'tool-fs-search', 'harness-forge-tool-filter'])
    expect(definition?.plugins[0]).toMatchObject({ config: { prefix: 'You review code.' } })
    expect(definition?.plugins[1]).toMatchObject({ config: { read: true, readImage: true, write: false, edit: false } })
    expect(definition?.plugins[3]).toMatchObject({ config: { allow: ['read', 'read_image', 'grep'] } })
  })

  it('keeps every tool but delegation when the agent lists none, and keeps !!js conditions', async () => {
    let definition: PresetDefinition | undefined
    await mountAgentPreset(registryContext((value) => { definition = value }), agent({ frontmatter: {} }), 'demo')
    expect(definition?.plugins.map(row => row.id)).toEqual(['persona', 'tool-bash', 'tool-fs', 'tool-fs-search', 'tool-goal'])
    expect(typeof definition?.plugins[1]?.disabled).not.toBe('boolean')
  })

  it('keeps delegation for an agent that lists the Agent tool', async () => {
    let definition: PresetDefinition | undefined
    await mountAgentPreset(registryContext((value) => { definition = value }), agent({ frontmatter: { tools: 'Agent, Read' } }), 'demo')
    expect(definition?.plugins.map(row => row.id)).toContain('delegation')
  })

  it('leaves an agent whose every listed tool is unknown without tool rows', async () => {
    let definition: PresetDefinition | undefined
    await mountAgentPreset(registryContext((value) => { definition = value }), agent({ frontmatter: { tools: 'Nope' } }), 'demo')
    expect(definition?.plugins.map(row => row.id)).toEqual(['persona', 'harness-forge-tool-filter'])
    expect(definition?.plugins.at(-1)).toMatchObject({ config: { allow: [] } })
  })

  it('puts an agent with a tool list on a native root when the default preset is ptc, and leaves an unrestricted one on it', async () => {
    const document = `${STANDARD}\n- id: tool-registry-ptc\n  name: '@deepseek-ai/dsh-tool-registry-ptc'\n`
    const definitions: PresetDefinition[] = []
    const ctx = {
      get(name: string) {
        if (name === 'tools') return { setRoot: () => () => {} }
        if (name !== 'agentPresets') return undefined
        return {
          defaultId: 'ptc',
          async readDocument() { return { content: document } },
          async register(definition: PresetDefinition) { definitions.push(definition); return async () => {} },
        }
      },
    } as unknown as Context
    await mountAgentPreset(ctx, agent(), 'demo')
    await mountAgentPreset(ctx, agent({ name: 'free', frontmatter: {} }), 'demo')
    const [listed, free] = definitions.map(definition => definition.plugins.map(row => row.name))
    expect(listed).toContain('@deepseek-ai/dsh-tool-registry-native')
    expect(listed).not.toContain('@deepseek-ai/dsh-tool-registry-ptc')
    expect(free).toContain('@deepseek-ai/dsh-tool-registry-ptc')
    expect(free).not.toContain('@deepseek-ai/dsh-tool-registry-native')
  })

  it('names the profiles that compose presets when the registry is absent', async () => {
    const ctx = { get: () => undefined } as unknown as Context
    await expect(mountAgentPreset(ctx, agent(), 'demo')).rejects.toThrow(/Web and Desktop/u)
  })

  it('fails the agent with the way out when the profile has no default preset (DSH 0.3), registering nothing', async () => {
    const calls: string[] = []
    const ctx = {
      get: () => ({
        defaultId: undefined,
        // The 0.3 registry's answer to an unknown id, `undefined` included.
        async readDocument(id: string) { calls.push('read'); throw new Error(`Unknown agent preset: ${id}`) },
        async register() { calls.push('register'); return async () => {} },
      }),
    } as unknown as Context
    await expect(mountAgentPreset(ctx, agent(), 'demo')).rejects.toThrow(/no default agent preset.*set a default preset/u)
    expect(calls).toEqual([])
  })
})
