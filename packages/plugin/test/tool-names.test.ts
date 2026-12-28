import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { DSH_TOOLS, knownTools, toolDialect, toolNameMentions, toolNameNote, withToolNameNote } from '../src/capabilities/tool-names.js'
import { registryOf } from '../src/capabilities/registry.js'
import { dshToolsFor, HARNESS_TOOL_NAMES, NO_DSH_EQUIVALENT } from '../src/hooks/vocabulary.js'
import { ForeignSkillProvider } from '../src/skills/provider.js'

const roots: string[] = []
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }) })

const shell = process.platform === 'win32' ? 'pwsh' : 'bash'

describe('the tool-name note', () => {
  it('maps only the Claude Code tool names a text mentions, in the order mentioned, and says which DSH lacks', () => {
    const text = [
      'Track the steps with TodoWrite, then use the Bash tool to run the tests.',
      'Read the file first and write a summary.',
      'Hand the review to the `Task` tool. Never use `NotebookEdit` or EnterPlanMode here.',
      'Allowed: Bash(git status:*)',
    ].join('\n')
    expect(toolNameMentions(text, 'claude-code')).toEqual([
      { name: 'TodoWrite', dsh: ['todo_write'] },
      { name: 'Bash', dsh: [shell] },
      { name: 'Task', dsh: ['subagent'] },
      { name: 'NotebookEdit', dsh: [] },
      { name: 'EnterPlanMode', dsh: [] },
    ])
    // "Read the file" and "write a summary" are prose, not the tools.
    expect(toolNameMentions('Read the file and Write it down. Edit nothing.', 'claude-code')).toEqual([])
    expect(toolNameNote(text, 'claude-code', 'skill')).toBe(`[Harness Forge: this skill was written for Claude Code, whose tool names differ from DSH's. In DSH, use \`todo_write\` for \`TodoWrite\`, \`${shell}\` for \`Bash\`, \`subagent\` for \`Task\`. DSH has no \`NotebookEdit\`, \`EnterPlanMode\`: do not call them.]`)
  })

  it('leaves Codex names DSH has as they are, maps the others, and names those with no equivalent', () => {
    const text = 'Edit with apply_patch, keep update_plan current, delegate with spawn_agent, search tools with tool_search, then call `web_search`.'
    expect(toolNameMentions(text, 'codex')).toEqual([
      { name: 'update_plan', dsh: ['todo_write'] },
      { name: 'spawn_agent', dsh: ['subagent'] },
      { name: 'tool_search', dsh: [] },
    ])
    // A Claude Code name in a Codex text is not Codex's.
    expect(toolNameMentions('Use the Bash tool.', 'codex')).toEqual([])
  })

  it('names a documented host-only tool as missing', () => {
    expect(toolNameMentions('Publish it with the Artifact tool.', 'claude-code')).toEqual([{ name: 'Artifact', dsh: [] }])
  })

  it('adds nothing to a text that names no such tool, or of another harness, and never changes the text', () => {
    expect(withToolNameNote('Just read the file.', 'claude-code', 'skill')).toBe('Just read the file.')
    expect(withToolNameNote('Use TodoWrite.', undefined, 'skill')).toBe('Use TodoWrite.')
    const noted = withToolNameNote('Use TodoWrite.  ', 'claude-code', 'command')
    expect(noted.startsWith('Use TodoWrite.  \n\n[Harness Forge: this command was written for Claude Code')).toBe(true)
    expect(noted.match(/\[Harness Forge:/gu)).toHaveLength(1)
  })

  it('names only tools the running DSH has', () => {
    // DSH ships no `lsp` tool; Harness Forge's own `LSP`, or a plugin's `lsp`, is in the registry while it runs.
    expect(toolNameMentions('Use the LSP tool.', 'claude-code')).toEqual([{ name: 'LSP', dsh: [] }])
    expect(toolNameMentions('Use the LSP tool.', 'claude-code', name => name === 'LSP' || DSH_TOOLS.has(name))).toEqual([])
    expect(toolNameMentions('Use the LSP tool.', 'claude-code', name => name === 'lsp' || DSH_TOOLS.has(name))).toEqual([{ name: 'LSP', dsh: ['lsp'] }])
  })

  it('counts Harness Forge\'s LSP while its LSP row runs, before a plugin\'s server registers the tool', () => {
    // An agent's note is made at mount; mount order across plugins is not fixed.
    const forge = {}
    const ctx = { get: (name: string) => (name === 'harnessForge' ? forge : undefined) }
    const text = 'Use the `LSP` tool to find the callers.'
    expect(toolNameNote(text, 'claude-code', 'agent', knownTools(ctx))).toContain('DSH has no `LSP`')
    // An adapter's provider is not Harness Forge's tool: its own `lsp` is named when it registers one.
    const adapter = registryOf(forge).provide({ capability: 'code-intelligence', by: 'adapter', name: 'lsp-adapter', status: 'active' })
    expect(toolNameNote(text, 'claude-code', 'agent', knownTools(ctx))).toContain('DSH has no `LSP`')
    adapter()
    const row = registryOf(forge).provide({ capability: 'code-intelligence', by: 'forge', name: 'Harness Forge', status: 'available' })
    expect(toolNameNote(text, 'claude-code', 'agent', knownTools(ctx))).toBeUndefined()
    row()
    expect(toolNameNote(text, 'claude-code', 'agent', knownTools(ctx))).toContain('DSH has no `LSP`')
  })

  it('has a DSH tool of DSH 0.4.0-rc.1 for every harness name it maps', () => {
    for (const harness of ['claude-code', 'codex'] as const) {
      for (const name of HARNESS_TOOL_NAMES[harness]) {
        // `LSP` has one only while a plugin brings it.
        if (NO_DSH_EQUIVALENT[harness].includes(name) || DSH_TOOLS.has(name) || name === 'LSP') continue
        const mapped = dshToolsFor(name, harness).filter(dsh => dsh !== 'agent')
        expect(mapped.length, `${harness} ${name}`).toBeGreaterThan(0)
        for (const dsh of mapped) expect(DSH_TOOLS.has(dsh), `${harness} ${name} → ${dsh}`).toBe(true)
      }
    }
  })

  it('is added once when a migrated skill is loaded, after the rendered text', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hf-tool-names-'))
    roots.push(root)
    mkdirSync(join(root, 'skills', 'plan'), { recursive: true })
    const body = join(root, 'skills', 'plan', 'SKILL.md')
    writeFileSync(body, '---\nname: plan\ndescription: Plan.\n---\nTrack the steps with TodoWrite. TodoWrite again.\n')
    const provider = new ForeignSkillProvider(undefined)
    provider.addSkill(body, { pluginRoot: root, pluginName: 'kit', harness: 'claude-code' })
    const [candidate] = await provider.list({})
    const definition = await provider.get(candidate!, {})
    expect(definition!.content.startsWith('Track the steps with TodoWrite. TodoWrite again.\n')).toBe(true)
    expect(definition!.content.match(/`todo_write` for `TodoWrite`/gu)).toHaveLength(1)
    // The same skill read as the person's own folder, of no known harness, gets no note.
    const plain = new ForeignSkillProvider(undefined)
    plain.addSkill(body, { pluginRoot: root, pluginName: 'kit' })
    const [other] = await plain.list({})
    expect((await plain.get(other!, {}))!.content).not.toContain('Harness Forge')
  })
})

describe('Gemini CLI tool names', () => {
  it('notes DSH\'s names for the Gemini CLI tools a text names, and those DSH lacks', () => {
    const note = toolNameNote('Use `run_shell_command` and read_many_files, then the `glob` tool; never enter_plan_mode. web_fetch is fine.', 'gemini-cli', 'command')
    expect(note).toBe(`[Harness Forge: this command was written for Gemini CLI, whose tool names differ from DSH's. In DSH, use \`${shell}\` for \`run_shell_command\`, \`read\` or \`glob\` for \`read_many_files\`. DSH has no \`enter_plan_mode\`: do not call it.]`)
    // A plain word is not a tool: "replace" and "glob" count only in a tool's shape.
    expect(toolNameMentions('Replace the glob pattern.', 'gemini-cli')).toEqual([])
    expect(toolDialect('gemini-cli')).toBe('gemini-cli')
  })
})
