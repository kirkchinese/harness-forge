/**
 * How each harness lays a plugin out on disk, as that harness documents it:
 * one declarative contract per dialect. The scanner (`manifest.ts`) reads a
 * plugin only through its dialect's contract, so a plugin read as Claude Code
 * never picks up a Codex manifest, an Agent Plugins `mcp.json` or a Gemini
 * extension that happens to sit beside it.
 *
 * Every part names where its files are by default, the manifest key that can
 * point elsewhere and the shapes that key accepts, and how the key combines
 * with the default:
 *
 * | combine | meaning |
 * | --- | --- |
 * | `replace` | a manifest value is read instead of the default location |
 * | `add` | the default location is read, then the manifest's |
 * | `merge` | the default file is read first, then each manifest value in order; a name declared later replaces an earlier one |
 * | `fixed` | only the default location exists; there is no key |
 *
 * A part a contract does not list is not read for that dialect. Where a
 * harness does not document a rule, the rule carries `undocumented` saying
 * why it was chosen.
 * @module @kirkchinese/harness-forge-core
 */
import type { ManifestKind } from '../types.js'

/** How a manifest key combines with the part's default location (see the module table). */
export type CombineMode = 'replace' | 'add' | 'merge' | 'fixed'

/** The plugin parts a layout contract can describe. */
export type LayoutPart =
  | 'skills'
  | 'commands'
  | 'agents'
  | 'hooks'
  | 'mcpServers'
  | 'lspServers'
  | 'apps'
  | 'outputStyles'
  | 'workflows'
  | 'themes'
  | 'monitors'
  | 'instructions'

/**
 * What a manifest key may hold: one path, an array of paths, a map of name to
 * entry (Claude's `commands` object map), an inline configuration object, an
 * array mixing paths and inline objects, or an MCP bundle (`.mcpb`/`.dxt`).
 */
export type ManifestShape = 'path' | 'paths' | 'map' | 'inline' | 'mixed-array' | 'bundle'

/** One part's rule in a dialect's layout. */
export interface LayoutRule {
  /** Default locations, relative to the plugin root, read in this order. */
  readonly defaults: readonly string[]
  /** Manifest keys (dotted for nested ones) that declare the part, the first one present winning. Empty for a fixed location. */
  readonly keys: readonly string[]
  readonly shapes: readonly ManifestShape[]
  readonly combine: CombineMode
  /** The file suffixes the part reads in a folder, lowercase (default `.md`); a file's name is its own without the suffix. */
  readonly files?: readonly string[]
  /** Where the harness documents the rule. */
  readonly doc: string
  /** Set when the harness does not document the rule: why this one was chosen. */
  readonly undocumented?: string
}

/** The contracts there are: one per dialect, plus Codex reading a portable Agent Plugins package. */
export type LayoutId = 'claude-code' | 'codex' | 'codex-portable' | 'agent-plugins' | 'agent-skills' | 'opencode' | 'gemini-cli' | 'cursor' | 'copilot-cli' | 'copilot-portable' | 'kimi-code'

/**
 * A location the harness reads but DSH cannot use. Report the part and why it is a gap. A directory rule reads its
 * files (any of the suffixes), or the files and folders the `override` manifest key names instead; a file rule the
 * first of its files present, or the one `override` names; a key rule the first of its keys the manifest sets; a
 * folders rule each folder in its directory, one part named as the folder.
 */
type UnmappedRule = { readonly kind: string; readonly reason: string; readonly doc: string } & (
  | {
    readonly directory: string
    readonly suffix: string | readonly string[]
    readonly recursive?: true
    readonly override?: string
    /** Files the part `instructions` reads instead (a Cursor rule with `alwaysApply: true`) are not gaps. */
    readonly unless?: 'always-apply'
  }
  | { readonly file: string | readonly string[]; readonly override?: string }
  | { readonly key: string | readonly string[] }
  | { readonly folders: string }
)

/** One dialect's plugin layout. */
export interface LayoutContract {
  readonly id: LayoutId
  /** Product name, for warnings; not translated. */
  readonly label: string
  /** The manifest files of this dialect, relative to the root, in the order the harness looks for them. */
  readonly manifests: readonly string[]
  readonly doc: string
  readonly parts: Readonly<Partial<Record<LayoutPart, LayoutRule>>>
  readonly unmapped?: readonly UnmappedRule[]
  /** Whether a `SKILL.md` at the root makes the root itself one skill, and what wins when a skills folder is there too. */
  readonly rootSkill?: RootSkillRule
}

/** The file that makes a directory a skill: "A skill is a directory containing, at minimum, a `SKILL.md` file". */
export const SKILL_FILE = 'SKILL.md'

/**
 * Claude Code's error for a manifest `skills` path that names a `SKILL.md` file: "`skills` entries must be
 * directories", and such an entry is "reported as `path is a file; skills entries must be directories containing
 * SKILL.md`" (https://code.claude.com/docs/en/plugins/troubleshooting#plugin-loads-but-its-skills-are-missing).
 */
export const SKILL_PATH_IS_FILE = 'path is a file; skills entries must be directories containing SKILL.md'

/**
 * A root `SKILL.md`: the root is one skill. `wins` says what is read when the root also has a skills folder: the
 * root skill alone (its folders are its own files), or the skills folder alone (the root file is not read).
 */
export interface RootSkillRule {
  readonly wins: 'root' | 'skills-folder'
  readonly doc: string
  readonly undocumented?: string
}

const CLAUDE_MANIFEST_DOC = 'https://code.claude.com/docs/en/plugins/manifest-reference'
const CLAUDE_COMBINE_DOC = `${CLAUDE_MANIFEST_DOC}#how-each-key-combines-with-its-default-location`
const CLAUDE_LAYOUT_DOC = `${CLAUDE_MANIFEST_DOC}#standard-layout`
const CODEX_DOC = 'https://developers.openai.com/plugins/build/plugins'
/** Codex's plugin loader, where the user docs are silent (default `.mcp.json`, `skills`, `commands`, `.app.json`). */
const CODEX_LOADER = 'https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs'
const CODEX_MANIFEST_SOURCE = 'https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/manifest.rs'
const AGENT_PLUGINS_DOC = 'https://agent-plugins.org/client-implementers/loading-and-discovery'
const AGENT_SKILLS_DOC = 'https://agentskills.io/specification'
const OPENCODE_DOC = 'https://opencode.ai/docs/config/'
/** Cursor's plugin reference; cursor.com/docs now serves it from docs.grok.com (Cursor's Agents Window). */
const CURSOR_DOC = 'https://cursor.com/docs/reference/plugins'
const CURSOR_DISCOVERY = `${CURSOR_DOC}#grok-build-plugin-component-discovery`
const COPILOT_DOC = 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference'
const COPILOT_PATHS = `${COPILOT_DOC}#component-path-fields`
const COPILOT_LOCATIONS = `${COPILOT_DOC}#file-locations`
const KIMI_DOC = 'https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html'
const KIMI_MANIFEST = `${KIMI_DOC}#plugin-manifest`

/** Claude Code: `.claude-plugin/plugin.json` and the standard layout. */
const CLAUDE_CODE: LayoutContract = {
  id: 'claude-code',
  label: 'Claude Code',
  manifests: ['.claude-plugin/plugin.json'],
  doc: CLAUDE_MANIFEST_DOC,
  parts: {
    // "Adds to the default: skills. The skills/ directory is still scanned." "`skills` entries must be directories"
    // (Path-only fields): a listed directory holding SKILL.md is one skill ("skills": ["./extra-skills/", "."]), any
    // other is read for its `<name>/SKILL.md` children; a loose .md file is never a skill.
    skills: { defaults: ['skills'], keys: ['skills'], shapes: ['path', 'paths'], combine: 'add', doc: CLAUDE_COMBINE_DOC },
    // "Replaces the default: commands, agents, outputStyles, workflows, experimental.themes, experimental.monitors."
    commands: { defaults: ['commands'], keys: ['commands'], shapes: ['path', 'paths', 'map'], combine: 'replace', doc: CLAUDE_COMBINE_DOC },
    agents: { defaults: ['agents'], keys: ['agents'], shapes: ['path', 'paths'], combine: 'replace', doc: CLAUDE_COMBINE_DOC },
    outputStyles: { defaults: ['output-styles'], keys: ['outputStyles'], shapes: ['path', 'paths'], combine: 'replace', doc: CLAUDE_COMBINE_DOC },
    workflows: { defaults: ['workflows'], keys: ['workflows'], shapes: ['path', 'paths'], combine: 'replace', doc: CLAUDE_COMBINE_DOC },
    // "A top-level themes key still loads" (Fields table), after `experimental.themes`.
    themes: { defaults: ['themes'], keys: ['experimental.themes', 'themes'], shapes: ['path', 'paths'], combine: 'replace', doc: CLAUDE_COMBINE_DOC },
    monitors: { defaults: ['monitors/monitors.json'], keys: ['experimental.monitors', 'monitors'], shapes: ['path', 'inline'], combine: 'replace', doc: CLAUDE_COMBINE_DOC },
    // "Merges: hooks, mcpServers, lspServers. The default file loads first, and what the manifest declares merges into it."
    hooks: { defaults: ['hooks/hooks.json'], keys: ['hooks'], shapes: ['path', 'inline', 'mixed-array'], combine: 'merge', doc: `${CLAUDE_MANIFEST_DOC}#hooks` },
    // "Claude Code loads .mcp.json at the plugin root first, then each declared shape in order. A server name declared later replaces an earlier one."
    mcpServers: { defaults: ['.mcp.json'], keys: ['mcpServers'], shapes: ['path', 'bundle', 'inline', 'mixed-array'], combine: 'merge', doc: `${CLAUDE_MANIFEST_DOC}#mcpservers` },
    lspServers: { defaults: ['.lsp.json'], keys: ['lspServers'], shapes: ['path', 'inline', 'mixed-array'], combine: 'merge', doc: `${CLAUDE_MANIFEST_DOC}#lspservers` },
  },
  // "A plugin with SKILL.md at its root, no skills/, and no skills key loads as a single skill".
  rootSkill: { wins: 'skills-folder', doc: `${CLAUDE_MANIFEST_DOC}.md#standard-layout` },
}

/** Codex's compatibility manifest `.codex-plugin/plugin.json` (or a Claude/Cursor manifest Codex falls back to). */
const CODEX: LayoutContract = {
  id: 'codex',
  label: 'Codex',
  manifests: ['.codex-plugin/plugin.json'],
  doc: CODEX_DOC,
  parts: {
    // `plugin_skill_roots`: the manifest's paths when it declares any, else `skills/`.
    skills: { defaults: ['skills'], keys: ['skills'], shapes: ['path', 'paths'], combine: 'replace', doc: CODEX_LOADER, undocumented: 'the Codex docs only say the scaffold declares skills: "./skills/"; the loader reads the declared paths instead of skills/' },
    // `load_plugin_command_paths`: Codex turns a legacy plugin's commands into skills.
    commands: { defaults: ['commands'], keys: ['commands'], shapes: ['path', 'paths'], combine: 'replace', doc: CODEX_MANIFEST_SOURCE, undocumented: 'not in the Codex docs; the manifest loader reads `commands` paths, and the default commands/ folder like Claude Code, whose manifests Codex also reads' },
    // "An explicit value replaces default-file discovery; it doesn't add to hooks/hooks.json."
    hooks: { defaults: ['hooks/hooks.json'], keys: ['hooks'], shapes: ['path', 'paths', 'inline', 'mixed-array'], combine: 'replace', doc: `${CODEX_DOC}#bundled-mcp-servers-and-lifecycle-hooks` },
    // `plugin_mcp_config_paths`: a declared path or object is read instead of `.mcp.json`; a later name overwrites an earlier one.
    mcpServers: { defaults: ['.mcp.json'], keys: ['mcpServers'], shapes: ['path', 'inline'], combine: 'replace', doc: CODEX_LOADER, undocumented: 'the Codex docs say the manifest "references these files when requested"; the loader reads the declared value instead of .mcp.json' },
    apps: { defaults: ['.app.json'], keys: ['apps'], shapes: ['path'], combine: 'replace', doc: `${CODEX_DOC}#path-rules` },
  },
}

/** Agent Plugins: root `plugin.json` with the agent-plugins.org schema; components only in their fixed locations. */
const AGENT_PLUGINS: LayoutContract = {
  id: 'agent-plugins',
  label: 'Agent Plugins',
  manifests: ['plugin.json'],
  doc: AGENT_PLUGINS_DOC,
  parts: {
    // "Skills: skills/ — immediate child directories containing a regular SKILL.md. MCP servers: mcp.json."
    skills: { defaults: ['skills'], keys: [], shapes: [], combine: 'fixed', doc: `${AGENT_PLUGINS_DOC}#discover-supported-components` },
    mcpServers: { defaults: ['mcp.json'], keys: [], shapes: [], combine: 'fixed', doc: `${AGENT_PLUGINS_DOC}#discover-supported-components` },
  },
}

/**
 * Codex reading a portable package: root identity and portable components stay canonical ("Root identity and
 * portable components remain canonical in either case"); hooks and apps come from `extensions.com.openai`, or the
 * `.codex-plugin/plugin.json` overlay when that object is absent.
 */
const CODEX_PORTABLE: LayoutContract = {
  id: 'codex-portable',
  label: 'Codex',
  manifests: ['plugin.json', '.codex-plugin/plugin.json'],
  doc: `${CODEX_DOC}#add-openai-specific-metadata`,
  parts: {
    ...AGENT_PLUGINS.parts,
    hooks: CODEX.parts.hooks!,
    apps: CODEX.parts.apps!,
  },
}

/** A folder of Agent Skills read as one plugin: no harness documents an MCP file beside them. */
const AGENT_SKILLS: LayoutContract = {
  id: 'agent-skills',
  label: 'Agent Skills',
  manifests: [],
  doc: AGENT_SKILLS_DOC,
  parts: {
    skills: { defaults: [], keys: ['skills'], shapes: ['paths'], combine: 'replace', doc: AGENT_SKILLS_DOC, undocumented: 'the folder has no manifest; the scanner lists the skill folders it found' },
    mcpServers: {
      defaults: ['.mcp.json', 'mcp.json'],
      keys: [],
      shapes: [],
      combine: 'merge',
      doc: AGENT_SKILLS_DOC,
      undocumented: 'no harness defines MCP servers beside bare skills; both common file names are read, .mcp.json first, and a name in mcp.json replaces the same name, as Claude Code merges',
    },
  },
  // "A skill is a directory containing, at minimum, a SKILL.md file", which may hold "Any additional files or
  // directories": a root SKILL.md makes the folder one skill, and a skills/ inside it is that skill's own files.
  rootSkill: { wins: 'root', doc: `${AGENT_SKILLS_DOC}#directory-structure` },
}

const GEMINI_DOC = 'https://geminicli.com/docs/extensions/reference/'
const GEMINI_MANIFEST = `${GEMINI_DOC}#gemini-extensionjson`

/** Gemini CLI extensions have a single manifest. Neither of the common MCP files belongs to it. */
const GEMINI_CLI: LayoutContract = {
  id: 'gemini-cli',
  label: 'Gemini CLI',
  manifests: ['gemini-extension.json'],
  doc: GEMINI_MANIFEST,
  parts: {
    skills: { defaults: ['skills'], keys: [], shapes: [], combine: 'fixed', doc: `${GEMINI_DOC}#agent-skills` },
    mcpServers: { defaults: [], keys: ['mcpServers'], shapes: ['inline'], combine: 'replace', doc: GEMINI_MANIFEST },
    // "Provide custom commands by placing TOML files in a `commands/` subdirectory"; "a file at `<project>/.gemini/
    // commands/git/commit.toml` becomes the namespaced command `/git:commit`" (https://geminicli.com/docs/cli/custom-commands/).
    commands: { defaults: ['commands'], keys: [], shapes: [], combine: 'fixed', files: ['.toml'], doc: `${GEMINI_DOC}#custom-commands` },
    // "Provide sub-agents that users can delegate tasks to. Add agent definition files (`.md`) to an `agents/` directory".
    agents: { defaults: ['agents'], keys: [], shapes: [], combine: 'fixed', doc: `${GEMINI_DOC}#sub-agents` },
    // `contextFileName`: "This will be used to load the context from the extension directory. If this property is not
    // used but a `GEMINI.md` file is present in your extension directory, then that file will be loaded." A string or
    // an array of names (`context.fileName` of settings.json, https://geminicli.com/docs/cli/gemini-md/).
    instructions: { defaults: ['GEMINI.md'], keys: ['contextFileName'], shapes: ['path', 'paths'], combine: 'replace', doc: GEMINI_MANIFEST },
  },
  unmapped: [
    { kind: 'gemini-policy', directory: 'policies', suffix: '.toml', reason: 'Rules require the Gemini CLI policy engine', doc: `${GEMINI_DOC}#policy-engine` },
    { kind: 'gemini-hooks', file: 'hooks/hooks.json', reason: 'Gemini CLI hook events and payloads have no adapter', doc: `${GEMINI_DOC}#hooks` },
    { kind: 'gemini-settings', key: 'settings', reason: 'Gemini CLI prompts for extension settings at install time', doc: `${GEMINI_DOC}#extension-settings` },
    { kind: 'gemini-themes', key: 'themes', reason: 'Themes target the Gemini CLI interface', doc: `${GEMINI_DOC}#themes` },
    { kind: 'gemini-tools', key: 'excludeTools', reason: 'Gemini CLI tool exclusions do not carry over to DSH', doc: GEMINI_MANIFEST },
    { kind: 'gemini-plan', key: 'plan', reason: 'Gemini CLI plan storage is configured separately from DSH', doc: GEMINI_MANIFEST },
    { kind: 'gemini-migration', key: 'migratedTo', reason: 'Only the Gemini CLI updater follows extension migrations', doc: GEMINI_MANIFEST },
  ],
}

/**
 * Cursor plugins: `.cursor-plugin/plugin.json`. "If a manifest field is specified … it replaces folder discovery for
 * that component. The default folder is not also scanned." A Cursor install of an Agent Plugin (a root `plugin.json`)
 * is read through {@link AGENT_PLUGINS}.
 */
const CURSOR: LayoutContract = {
  id: 'cursor',
  label: 'Cursor',
  manifests: ['.cursor-plugin/plugin.json'],
  doc: `${CURSOR_DOC}#grok-build-plugin-manifest`,
  parts: {
    // "Each subdirectory containing a SKILL.md file".
    skills: { defaults: ['skills'], keys: ['skills'], shapes: ['path', 'paths'], combine: 'replace', doc: CURSOR_DISCOVERY },
    // "All .md, .mdc, or .markdown files"; commands also ".txt".
    agents: { defaults: ['agents'], keys: ['agents'], shapes: ['path', 'paths'], combine: 'replace', files: ['.md', '.mdc', '.markdown'], doc: CURSOR_DISCOVERY },
    commands: { defaults: ['commands'], keys: ['commands'], shapes: ['path', 'paths'], combine: 'replace', files: ['.md', '.mdc', '.markdown', '.txt'], doc: CURSOR_DISCOVERY },
    // "Path to MCP config file, inline MCP server config, or an array of either. Overrides default mcp.json discovery."
    mcpServers: { defaults: ['mcp.json'], keys: ['mcpServers'], shapes: ['path', 'inline', 'mixed-array'], combine: 'replace', doc: `${CURSOR_DOC}#mcp-servers` },
    // `alwaysApply`: "If true, rule applies to all files. If false, rule is available on request." Those apply to every
    // session; the others stay gaps (`cursor-rule` below).
    instructions: { defaults: ['rules'], keys: ['rules'], shapes: ['path', 'paths'], combine: 'replace', files: ['.md', '.mdc', '.markdown'], doc: `${CURSOR_DOC}#rules-format` },
  },
  unmapped: [
    { kind: 'cursor-rule', directory: 'rules', suffix: ['.md', '.mdc', '.markdown'], recursive: true, override: 'rules', unless: 'always-apply', reason: 'Cursor rules apply by file patterns and modes DSH does not have', doc: `${CURSOR_DOC}#rules-format` },
    { kind: 'cursor-hooks', file: 'hooks/hooks.json', override: 'hooks', reason: 'Cursor hook events and payloads have no adapter', doc: `${CURSOR_DOC}#hooks-format` },
    { kind: 'cursor-variables', key: 'variables', reason: 'Cursor plugin variables are set in the Cursor dashboard, which DSH cannot read', doc: `${CURSOR_DOC}#variables` },
  ],
  // "Treated as a single-skill plugin (only if no skills/ dir and no manifest skills field)".
  rootSkill: { wins: 'skills-folder', doc: CURSOR_DISCOVERY },
}

/**
 * GitHub Copilot CLI's legacy plugins: a manifest without the Agent Plugins `$schema`, at "`.plugin/plugin.json`,
 * `plugin.json`, `.github/plugin/plugin.json`, or `.claude-plugin/plugin.json` (checked in this order)". Component
 * paths "tell the CLI where to find your plugin's components … The CLI uses default conventions if omitted".
 */
const COPILOT_CLI: LayoutContract = {
  id: 'copilot-cli',
  label: 'GitHub Copilot CLI',
  manifests: ['.plugin/plugin.json', 'plugin.json', '.github/plugin/plugin.json', '.claude-plugin/plugin.json'],
  doc: `${COPILOT_DOC}#legacy-manifest-fields`,
  parts: {
    skills: { defaults: ['skills'], keys: ['skills'], shapes: ['path', 'paths'], combine: 'replace', doc: COPILOT_PATHS, undocumented: 'the docs give skills/ as the default and the manifest paths as an override; an override is read instead of skills/, as the word says' },
    // "Path(s) to agent directories (`.agent.md` files)"; "the agent ID … is derived from its file name".
    agents: { defaults: ['agents'], keys: ['agents'], shapes: ['path', 'paths'], combine: 'replace', files: ['.agent.md'], doc: COPILOT_PATHS, undocumented: 'the docs give agents/ as the default and the manifest paths as an override; an override is read instead of agents/' },
    // "Path(s) to command directories", default "—".
    commands: { defaults: [], keys: ['commands'], shapes: ['path', 'paths'], combine: 'replace', doc: COPILOT_PATHS, undocumented: 'the docs do not give the command file format; Markdown command files are read as Claude Code commands' },
    mcpServers: {
      defaults: ['.github/mcp.json', '.mcp.json'],
      keys: ['mcpServers'],
      shapes: ['path', 'inline'],
      combine: 'replace',
      doc: COPILOT_LOCATIONS,
      undocumented: 'the docs list .mcp.json, .github/mcp.json and the manifest field without an order; a declared value is read instead of the files, and .mcp.json wins over .github/mcp.json as it does in a project',
    },
    // "`lsp.json` or `.github/lsp.json`", and "`lsp-config/servers.json` … or the `lspServers` field".
    lspServers: { defaults: ['lsp-config/servers.json', '.github/lsp.json', 'lsp.json'], keys: ['lspServers'], shapes: ['path', 'inline'], combine: 'replace', doc: `${COPILOT_DOC}#lsp-server-configuration`, undocumented: 'the docs name three files and the field without an order; all are reported' },
  },
  unmapped: [
    { kind: 'copilot-hooks', file: ['hooks.json', 'hooks/hooks.json'], override: 'hooks', reason: 'Copilot CLI hook events and payloads have no adapter', doc: COPILOT_LOCATIONS },
    { kind: 'copilot-extensions', key: 'extensions', reason: 'Copilot CLI extensions run only inside Copilot CLI', doc: COPILOT_PATHS },
  ],
  // "falling back to a root SKILL.md when no skills/ directory exists".
  rootSkill: { wins: 'skills-folder', doc: COPILOT_LOCATIONS },
}

const COPILOT_OWN = `${COPILOT_DOC}#components`

/**
 * Copilot CLI reading an Agent Plugins 1.0 package: skills and `mcp.json` in their fixed places ("there is no root
 * `SKILL.md` fallback"), and Copilot's own parts in the `com.github.copilot` directory.
 */
const COPILOT_PORTABLE: LayoutContract = {
  id: 'copilot-portable',
  label: 'GitHub Copilot CLI',
  manifests: ['plugin.json'],
  doc: COPILOT_OWN,
  parts: {
    ...AGENT_PLUGINS.parts,
    // The table names the folder, not a suffix (`.agent.md` is the legacy `agents` row's). GitHub's built-in
    // awesome-copilot marketplace publishes its agents there as `<name>.md`, so both are read.
    agents: { defaults: ['com.github.copilot/agents'], keys: [], shapes: [], combine: 'fixed', files: ['.agent.md', '.md'], doc: COPILOT_OWN },
    commands: { defaults: ['com.github.copilot/commands'], keys: [], shapes: [], combine: 'fixed', doc: COPILOT_OWN, undocumented: 'the docs do not give the command file format; Markdown command files are read as Claude Code commands' },
    lspServers: { defaults: ['com.github.copilot/lsp.json'], keys: [], shapes: [], combine: 'fixed', doc: COPILOT_OWN },
  },
  unmapped: [
    { kind: 'copilot-rule', directory: 'com.github.copilot/rules', suffix: '.md', recursive: true, reason: 'Copilot CLI rules are not loaded into DSH', doc: COPILOT_OWN },
    { kind: 'copilot-hooks', file: 'com.github.copilot/hooks/hooks.json', reason: 'Copilot CLI hook events and payloads have no adapter', doc: COPILOT_OWN },
    // Not in the docs' table: awesome-copilot's CONTRIBUTING.md says its "extensions are emitted under
    // `com.github.copilot/`", and its marketplace branch ships one folder per extension there.
    { kind: 'copilot-extensions', folders: 'com.github.copilot/extensions', reason: 'Copilot CLI extensions run only inside Copilot CLI', doc: COPILOT_OWN },
  ],
}

/**
 * Kimi Code plugins: `kimi.plugin.json`, else `.kimi-plugin/plugin.json` ("When both files exist, `kimi.plugin.json`
 * takes precedence"). Every path is a `./` path inside the plugin root.
 */
const KIMI_CODE: LayoutContract = {
  id: 'kimi-code',
  label: 'Kimi Code',
  manifests: ['kimi.plugin.json', '.kimi-plugin/plugin.json'],
  doc: KIMI_MANIFEST,
  parts: {
    // "One or more `./` paths within the plugin root; if omitted, root `SKILL.md` is the single Skill root".
    skills: { defaults: [], keys: ['skills'], shapes: ['path', 'paths'], combine: 'replace', doc: KIMI_MANIFEST },
    // "if omitted, `agents/` is auto-discovered"; "Each directory is scanned recursively for `.md` files".
    agents: { defaults: ['agents'], keys: ['agents'], shapes: ['path', 'paths'], combine: 'replace', doc: KIMI_MANIFEST },
    // "One or more `./` paths to a directory or `.md` file"; a directory "collects every `.md` file under it recursively".
    commands: { defaults: [], keys: ['commands'], shapes: ['path', 'paths'], combine: 'replace', doc: `${KIMI_DOC}#declaring-commands-the-commands-field` },
    mcpServers: { defaults: [], keys: ['mcpServers'], shapes: ['inline'], combine: 'replace', doc: `${KIMI_DOC}#mcp-servers-in-plugins` },
    // "`systemPrompt`: Inline instructions contributed to the agent's system prompt while the plugin is enabled";
    // "`systemPromptPath`: A `./` path to a UTF-8 text file; content is appended after `systemPrompt`". "Each field … is
    // limited to 32 KB (UTF-8 bytes): oversized content is ignored".
    instructions: { defaults: [], keys: ['systemPrompt', 'systemPromptPath'], shapes: ['inline', 'path'], combine: 'replace', doc: `${KIMI_DOC}#system-prompt-instructions` },
  },
  unmapped: [
    { kind: 'kimi-hooks', key: 'hooks', reason: 'Kimi Code hook rules have no adapter', doc: `${KIMI_DOC}#hooks-in-plugins` },
    { kind: 'kimi-session-start', key: 'sessionStart', reason: 'DSH does not load a plugin skill when a session starts', doc: `${KIMI_DOC}#skills-and-session-start` },
    { kind: 'kimi-skill-instructions', key: 'skillInstructions', reason: 'DSH does not add a plugin\'s extra skill instructions', doc: `${KIMI_DOC}#skills-and-session-start` },
  ],
  rootSkill: { wins: 'skills-folder', doc: KIMI_MANIFEST },
}

/** OpenCode: `opencode.json(c)` and its `.opencode/` folders; read by its own scanner (`opencode/scan.ts`). */
const OPENCODE: LayoutContract = {
  id: 'opencode',
  label: 'OpenCode',
  manifests: ['opencode.json', 'opencode.jsonc'],
  doc: OPENCODE_DOC,
  parts: {
    skills: { defaults: ['.opencode/skills'], keys: [], shapes: [], combine: 'fixed', doc: 'https://opencode.ai/docs/skills/' },
    commands: { defaults: ['.opencode/commands'], keys: ['command'], shapes: ['map'], combine: 'add', doc: 'https://opencode.ai/docs/commands/' },
    agents: { defaults: ['.opencode/agents'], keys: ['agent'], shapes: ['map'], combine: 'add', doc: 'https://opencode.ai/docs/agents/' },
    // "Add MCP servers under mcp in your OpenCode config"; `mcpServers` is not an OpenCode key.
    mcpServers: { defaults: [], keys: ['mcp'], shapes: ['inline'], combine: 'replace', doc: 'https://opencode.ai/docs/mcp-servers/' },
  },
}

/**
 * A Claude Code marketplace entry is also a manifest. What it may carry and how it combines with the plugin's own
 * `plugin.json` ("How entry fields combine with plugin.json", and the marketplace reference's "Strict mode"):
 *
 * | `plugin.json` | `strict` | entry component fields | result |
 * | --- | --- | --- | --- |
 * | absent | any | any | the entry is the manifest (`asManifest`) |
 * | present | `true` (default) | any | `plugin.json`, with the entry's `appended` keys appended and its `hooks` matchers replacing the manifest's per event |
 * | present | `false` | none | `plugin.json` |
 * | present | `false` | one or more | conflict: the plugin fails to load |
 *
 * An entry whose source is the marketplace root and that lists `skills` loads only those: `skills/` is not scanned.
 */
export interface MarketplaceEntryContract {
  /** "the entry's six component fields, `commands`, `agents`, `skills`, `hooks`, `outputStyles`, and `themes`". */
  readonly componentKeys: readonly LayoutPart[]
  /** The component keys appended to `plugin.json`'s ("appends the entry's `commands`, `agents`, `skills`, `outputStyles`, and `themes`"). */
  readonly appended: readonly LayoutPart[]
  /** "Entry `mcpServers`, `lspServers`, `userConfig`, and `channels` don't apply" when `plugin.json` is present. */
  readonly manifestOnly: readonly string[]
  /** The entry's own fields (marketplace-reference "Plugin entries"), never part of the manifest it stands for. */
  readonly entryOnly: readonly string[]
  /** "Default `true`." */
  readonly strictDefault: boolean
  /** "Write entry `hooks` as an inline object …": a path or an array in an entry never runs. */
  readonly hooksShape: ManifestShape
  /** The error Claude Code gives for entry hooks in another shape. */
  readonly hooksUnsupported: string
  /** The error Claude Code gives a `strict: false` entry with component fields and a `plugin.json`. */
  readonly conflict: string
  readonly doc: string
  readonly rootSkillsDoc: string
  /** Choices the docs leave open. */
  readonly undocumented: string
}

const CLAUDE_MARKETPLACE_DOC = 'https://code.claude.com/docs/en/plugins/marketplace-reference'

/** Claude Code's marketplace entry contract. */
export const CLAUDE_MARKETPLACE_ENTRY: MarketplaceEntryContract = {
  componentKeys: ['commands', 'agents', 'skills', 'hooks', 'outputStyles', 'themes'],
  appended: ['commands', 'agents', 'skills', 'outputStyles', 'themes'],
  manifestOnly: ['mcpServers', 'lspServers', 'userConfig', 'channels'],
  entryOnly: ['source', 'strict', 'category', 'tags', 'policy', 'relevance', 'metadata', 'headers', 'headersHelper', 'defaultEnabled', 'engines', 'dependencies'],
  strictDefault: true,
  hooksShape: 'inline',
  hooksUnsupported: 'not yet supported in a marketplace entry',
  conflict: 'has conflicting manifests: both plugin.json and marketplace entry specify components',
  doc: `${CLAUDE_MANIFEST_DOC}#how-entry-fields-combine-with-plugin-json`,
  rootSkillsDoc: `${CLAUDE_MANIFEST_DOC}#how-entry-fields-combine-with-plugin-json`,
  undocumented: 'appending to a plugin.json that does not set a key whose manifest value replaces its default folder (commands, agents, …) keeps that folder, which plugin.json alone would read; a path appended twice is read once',
}

/** The marketplace reference, for the entry's own fields and strict mode. */
export const CLAUDE_MARKETPLACE_STRICT_DOC = `${CLAUDE_MARKETPLACE_DOC}#strict-mode`

const CONTRACTS: Readonly<Record<LayoutId, LayoutContract>> = {
  'claude-code': CLAUDE_CODE,
  codex: CODEX,
  'codex-portable': CODEX_PORTABLE,
  'agent-plugins': AGENT_PLUGINS,
  'agent-skills': AGENT_SKILLS,
  'gemini-cli': GEMINI_CLI,
  cursor: CURSOR,
  'copilot-cli': COPILOT_CLI,
  'copilot-portable': COPILOT_PORTABLE,
  'kimi-code': KIMI_CODE,
  opencode: OPENCODE,
}

/** Every contract, for tests and documentation. */
export function layoutContracts(): readonly LayoutContract[] {
  return Object.values(CONTRACTS)
}

/** One contract by id. */
export function layoutContract(id: LayoutId): LayoutContract {
  return CONTRACTS[id]
}

/**
 * The contract a plugin is read through: its manifest's dialect, or, for a folder without one (or a bare
 * `package.json`), the dialect that asked for the scan. Codex and Copilot CLI reading a portable root `plugin.json`
 * have contracts of their own. A source with no layout of its own (a community dialect) reads the portable one.
 */
export function layoutFor(manifestKind: ManifestKind, source: string, portableRoot = false): LayoutContract {
  if (source === 'codex' && portableRoot) return CODEX_PORTABLE
  if (source === 'copilot-cli' && portableRoot) return COPILOT_PORTABLE
  if (OWN_LAYOUTS.has(manifestKind)) return CONTRACTS[manifestKind as LayoutId]
  if (OWN_LAYOUTS.has(source)) return CONTRACTS[source as LayoutId]
  return AGENT_PLUGINS
}

/** The manifest kinds and sources with a contract of their own. */
const OWN_LAYOUTS: ReadonlySet<string> = new Set(['claude-code', 'codex', 'agent-plugins', 'agent-skills', 'opencode', 'gemini-cli', 'cursor', 'copilot-cli', 'kimi-code'])

/**
 * Manifests other harnesses read, by file, with the harness's name. A plugin that ships several is read through one;
 * the others are named in an info note so the person knows they were seen and left alone.
 */
export const HARNESS_MANIFESTS: ReadonlyArray<{ readonly path: string; readonly label: string }> = [
  { path: '.claude-plugin/plugin.json', label: 'Claude Code' },
  { path: '.codex-plugin/plugin.json', label: 'Codex' },
  { path: '.cursor-plugin/plugin.json', label: CURSOR.label },
  // Copilot CLI's legacy manifest place that no other harness reads (COPILOT_CLI).
  { path: '.github/plugin/plugin.json', label: 'GitHub Copilot' },
  { path: 'kimi.plugin.json', label: KIMI_CODE.label },
  { path: '.kimi-plugin/plugin.json', label: KIMI_CODE.label },
  // Shipped for Kimi Code by some repositories (chrome-devtools-mcp), but Kimi Code reads only kimi.plugin.json and
  // .kimi-plugin/plugin.json (KIMI_MANIFEST; "No manifest at kimi.plugin.json or .kimi-plugin/plugin.json" is its
  // error): named in the note, never read.
  { path: '.kimi-code-plugin/plugin.json', label: 'Kimi Code' },
  { path: 'gemini-extension.json', label: GEMINI_CLI.label },
  { path: 'plugin.json', label: 'Agent Plugins' },
  { path: 'opencode.json', label: 'OpenCode' },
]
