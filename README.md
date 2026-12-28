<p align="center">
  <img src="docs/assets/logo.png" width="120" alt="Harness Forge">
</p>

<h1 align="center">Harness Forge</h1>

<p align="center">
  <b>Use your plugins and settings from Claude Code, Codex and five other coding agents in <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a>.</b>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@kirkchinese/harness-forge"><img src="https://img.shields.io/npm/v/@kirkchinese/harness-forge?label=npm&color=4d6bfe" alt="npm"></a>
  <a href="https://github.com/kirkchinese/harness-forge/actions/workflows/ci.yml"><img src="https://github.com/kirkchinese/harness-forge/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/kirkchinese/harness-forge/actions/workflows/e2e.yml"><img src="https://github.com/kirkchinese/harness-forge/actions/workflows/e2e.yml/badge.svg" alt="E2E"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT"></a>
  <a href="https://awesome-dsh-plugin.com"><img src="https://awesome-dsh-plugin.com/badge.svg" alt="Awesome DSH Plugin"></a>
</p>

<p align="center">English · <a href="README.zh.md">中文</a></p>

![Harness Forge in DSH: the overview of the Claude Code and Codex plugins found on this computer, with the plugin list beside it](packages/plugin/docs/hero.en.webp)

<table align="center">
  <tr><td colspan="7" align="center"><sub>Brings plugins and settings from</sub></td></tr>
  <tr>
    <td align="center"><a href="https://github.com/anthropics/claude-code"><img src="docs/assets/logos/claude-code.svg" width="56" height="56" alt="Claude Code"/><br/><b>Claude Code</b></a></td>
    <td align="center"><a href="https://github.com/openai/codex"><img src="docs/assets/logos/codex.svg" width="56" height="56" alt="Codex"/><br/><b>Codex</b></a></td>
    <td align="center"><a href="https://opencode.ai"><img src="docs/assets/logos/opencode.svg" width="56" height="56" alt="OpenCode"/><br/><b>OpenCode</b></a></td>
    <td align="center"><a href="https://github.com/google-gemini/gemini-cli"><img src="docs/assets/logos/gemini-cli.svg" width="56" height="56" alt="Gemini CLI"/><br/><b>Gemini CLI</b></a></td>
    <td align="center"><a href="https://cursor.com"><img src="docs/assets/logos/cursor.svg" width="56" height="56" alt="Cursor"/><br/><b>Cursor</b></a></td>
    <td align="center"><a href="https://github.com/github/copilot-cli"><img src="docs/assets/logos/copilot-cli.svg" width="56" height="56" alt="Copilot CLI"/><br/><b>Copilot CLI</b></a></td>
    <td align="center"><a href="https://www.kimi.com/code"><img src="docs/assets/logos/kimi-code.svg" width="56" height="56" alt="Kimi Code"/><br/><b>Kimi Code</b></a></td>
  </tr>
</table>

<table align="center">
  <tr><td colspan="6" align="center"><sub>Tested in DSH</sub></td></tr>
  <tr>
    <td align="center"><a href="https://github.com/anthropics/claude-plugins-official"><img src="docs/assets/logos/claude-code.svg" width="56" height="56" alt="Claude Code official plugins"/><br/><b>Official plugins</b></a><br/><sub>8 Claude Code plugins</sub></td>
    <td align="center"><a href="https://github.com/obra/superpowers"><img src="docs/assets/logos/superpowers.svg" width="56" height="56" alt="Superpowers"/><br/><b>Superpowers</b></a></td>
    <td align="center"><a href="https://github.com/blazickjp/arxiv-mcp-server"><img src="docs/assets/logos/arxiv.svg" width="56" height="56" alt="arXiv MCP Server"/><br/><b>arXiv MCP</b></a></td>
    <td align="center"><a href="https://github.com/ChromeDevTools/chrome-devtools-mcp"><img src="docs/assets/logos/chrome-devtools.svg" width="56" height="56" alt="Chrome DevTools MCP"/><br/><b>Chrome DevTools</b></a></td>
    <td align="center"><a href="https://github.com/jgraph/drawio-mcp"><img src="docs/assets/logos/drawio.svg" width="56" height="56" alt="draw.io MCP"/><br/><b>draw.io</b></a></td>
    <td align="center"><a href="https://github.com/openai/plugins/tree/main/plugins/zotero"><img src="docs/assets/logos/zotero.svg" width="56" height="56" alt="Zotero"/><br/><b>Zotero</b></a></td>
  </tr>
</table>

<p align="center"><sub>Checked live on 2026-12-28 with the Harness Forge 0.7 candidate: of 90 plugins in seven harnesses, 72 work in full and 15 in part; one, written for OpenCode V2, does not load yet. <a href="docs/user/tested-plugins.md">What was checked, versions, and what is missing</a> · Logos and names belong to their owners; showing them is not an endorsement.</sub></p>

## Why

Most plugin authors write for one harness. Harness Forge is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) plugin that reads the plugins you already have and runs them in DSH:

- **Claude Code** fully: plugins, marketplaces, your `~/.claude` and a project's `.claude/`, with its status line and its plugins' language servers.
- **Codex** and **OpenCode**: plugins, your own settings, OpenCode projects and code plugins.
- **Gemini CLI, Cursor, GitHub Copilot CLI** and **Kimi Code**: the skills, commands, agents and MCP servers of your plugins and your own settings, and the instructions they add to every session. Their hooks do not run yet.
- **Once, not twice**: a plugin, skill or MCP server you have in several harnesses is imported once, from the copy that runs best here. You can choose another.
- **Straight from the internet**: paste a Claude Code, Codex, Cursor or Copilot CLI marketplace (`owner/repo`, a git URL or a `marketplace.json` URL, also a Kimi Code catalogue), a single plugin repository, or an OpenCode npm package, then confirm and install. You don't need the original harness. Anthropic's, OpenAI's, Cursor's and GitHub's marketplaces are listed ready to open.
- **Any harness that uses the common formats**: `SKILL.md` skills, MCP JSON, `AGENTS.md`. Add a folder of skills (with an optional `.mcp.json`) to the plugin folders and it is read as one plugin. DSH already loads `~/.agents/skills` itself.

It converts at run time through DSH's public extension points. Your original installation stays as it is, and Harness Forge adds something to your DSH profile only when you press the button for it: a provider under **Capabilities**, or dsh-chat-import. Parts DSH has no equivalent for are listed with the reason, and **Fill with AI** can write an adapter for them.

![Get plugins: one field for a repository, URL or npm package, Anthropic's and OpenAI's marketplaces as cards, and a marketplace already on this computer](docs/assets/get-plugins.en.webp)

## Install

You need DSH 0.2.2-rc.3 or later and Node.js 22.19+ or 24+, on Windows, Linux or macOS.

In DSH, open **Plugins › Add plugin**, enter `@kirkchinese/harness-forge` and install. It goes into the profile you are using.

Or from a terminal, for the main profile that `dsh web` runs:

```sh
dsh plugin --profile web add @kirkchinese/harness-forge
```

then start DSH again. For another profile, put its name in place of `web`; the desktop app installs through **Plugins › Add plugin** only.

## Quick start

1. **Open Harness Forge** in the DSH sidebar. Its list and **Overview** show the plugins of every harness found on this computer, plus your own settings in each. Each part is marked as working, partly working or not possible, with the reason.
2. **Migrate.** Press **Migrate all**, or migrate one plugin at a time. You can switch single parts off or undo a migration later on the plugin's page.
   No Claude Code here? Under **Get plugins**, open a marketplace such as `anthropics/claude-plugins-official`, or paste `owner/repo` or an npm package, and install from the internet.
3. **Work.** Start a session. Skills are in the skill catalog, commands are in the `/` menu, agents can take delegated tasks, and hooks fire on their events.

![A DSH session with superpowers migrated from Claude Code: its SessionStart hook injects the startup prompt and the model loads the brainstorming skill](docs/assets/superpowers.en.webp)

*A real DSH session: superpowers, migrated from Claude Code. Its SessionStart hook injects the startup prompt, and the model loads the brainstorming skill on its own.*

More in the [quick start](docs/user/quickstart.md).

## What carries over

| From the original harness | In DSH |
|---|---|
| Skills (`SKILL.md`) | In DSH's skill catalog, served from where they are installed. `${CLAUDE_SKILL_DIR}`, `${CLAUDE_PLUGIN_ROOT}` and `` !`command` `` are expanded; `allowed-tools`, `model`, `effort` and `context: fork` apply |
| Slash commands | `/<plugin>-<command>`. `$ARGUMENTS`, `$0`, named arguments, `!` commands and `@file` work as in Claude Code. Codex prompts, OpenCode commands and Gemini CLI's TOML commands too |
| Subagents | DSH agent presets with their own prompt, tool list, model, skills, MCP servers and `maxTurns`, offered through one delegation tool |
| Hooks | Claude Code and Codex hooks from plugins, settings and skill/agent/command frontmatter, run by one broker. Matchers see the original tool names (`Bash`, `Edit`, …) |
| MCP servers | stdio, Streamable HTTP and SSE, with OAuth sign-in. Claude Code tool names are kept (`mcp__plugin_<plugin>_<server>__<tool>`) |
| Code plugins | Claude Code mods, and OpenCode plugins, each in its own Bun process |
| Status line | Claude Code's, from your settings or a plugin such as claude-hud, under the message box |
| Language servers | Those of Claude Code plugins: an `LSP` tool for the model, and the new errors of each edit. They run in folders you trust; you install the server program yourself, as in Claude Code |
| Your own setup | Skills, commands, agents, MCP servers, hooks, settings and permission rules from `~/.claude` and `~/.codex`, and a project's `.claude/`; MCP servers, skills, agents and commands of the other harnesses |
| Instruction files | The ones DSH does not read itself: `~/.claude/CLAUDE.md`, `.claude/CLAUDE.md`, `@path` imports, Codex's global `AGENTS.md`, `GEMINI.md`, Cursor rules that always apply, …; the same text once |
| Session history | Claude Code, Codex and OpenCode sessions, imported as DSH sessions you can continue |

![claude-hud's status line under DSH's message box, drawn by Harness Forge from your Claude Code statusLine](docs/assets/statusline.en.webp)

## What does not carry over

Every part that cannot fully run says why on its plugin's page; what your plugins need from DSH is under **Capabilities**. The reasons come from these limits:

- **UI surfaces** (themes, workflows, monitors, MCP apps) have no direct DSH equivalent. **Fill with AI** can write one.
- **Hooks of Gemini CLI, Cursor, Copilot CLI and Kimi Code** do not run yet; those of Claude Code and Codex do.
- **Parts bound to their own app.** Codex's browser and computer-use runtime answers only the Codex app, so it is not started. **Capabilities** offers what can stand in for it.
- **Output styles** are added to the system prompt. They cannot remove DSH's own coding instructions.
- **Hook events DSH never raises** do not fire. `PreCompact` hooks run, but cannot hold back a compaction.
- **Hook handler types** other than `command`, `http`, `mcp_tool`, `prompt` and `agent` stay inert.
- **Unmapped plugin parts**: `bin/` executables are listed, not run. A plugin's `userConfig` options are asked for in **Configure** and fill `${user_config.KEY}` in its MCP servers, exec-form hooks, and skill and agent text (a sensitive option shows as `[sensitive option KEY]` there, never its value). Command text does not substitute it yet.
- **Code plugins** use a compatibility layer for their host API. A call outside the supported part of that API fails, and plugins written only for OpenCode V2 (`Plugin.define`) do not load yet.
- **Codex app connectors** are hosted by OpenAI and only work signed in there. Where the service has an official MCP server, its address is shown instead.
- An MCP server with neither a command nor a URL, or one that uses `${user_config.KEY}` for an option the plugin does not declare, is marked not possible and not started. A `statusLine` in `plugin.json` is noted, not migrated: Claude Code does not read it there.

Details in [compatibility](docs/user/compatibility.md).

## Fill with AI

Next to a gap an adapter could fill, **Fill with AI** writes a task brief for that part: the original's files, why it cannot run, the nearest DSH extension points and how to check the result. It then opens a session in DSH's own creation mode (agent preset `cordis`) with that brief. The agent there builds a local DSH plugin, installs it in your profile and checks it. What several plugins need from their host is written once, for all of them. Publishing it is up to you, under your own npm scope. See [porting](docs/user/porting.md).

## Rows

Harness Forge is one npm package with several plugin rows. Each row can be switched off on its own in DSH's **Plugins** page; a row that fails to start is logged and the others keep running. Every row needs the main **Harness Forge** row.

| Row | What it does |
|---|---|
| Harness Forge (`harness-forge`) | Discovery, migration, undo and removal; imported settings; `/harness` and the `harness_*` model tools |
| Skills | Imported `SKILL.md` skills and their frontmatter |
| Commands | Imported slash commands and Claude Code output styles (`/output-style`) |
| Agents | Imported agents as DSH agent presets |
| Hooks | Claude Code and Codex hooks, Codex `notify` and global instructions |
| MCP servers | Imported MCP servers and their sign-in |
| Claude Code mods | Claude Code mods, one engine per session |
| OpenCode plugins | OpenCode code plugins in Bun |
| Instructions | Instruction files DSH does not read itself, and the text other harnesses add to every session; leaves Claude Code's and Codex's files to Recollect when it is installed |
| Sessions | Importing Claude Code, Codex and OpenCode sessions |
| Porting | **Fill with AI** |
| Workbench | The **Harness Forge** page in the sidebar |
| Status line | Claude Code's status line under the message box |
| Code intelligence | Plugins' LSP servers, the `LSP` tool and diagnostics after edits |

Turning a row off removes what it mounted; the parts it served show as inactive in the workbench. See [architecture](docs/architecture/overview.md).

## Works well with

Separate, optional DSH plugins. Harness Forge uses them when they are installed:

- [Capability catalog](https://github.com/kirkchinese/dsh-capability-catalog) (`@kirkchinese/dsh-capability-catalog`): imported stdio MCP servers go through its compact index.
- [Recollect](https://github.com/kirkchinese/DSH-Recollect) (`@kirkchinese/dsh-recollect`): memory and instruction files; Harness Forge leaves Claude Code's and Codex's instruction files to it.
- [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) (`dsh-chat-import`): imports conversations from Claude Code, Codex, OpenCode and 40+ other agents as DSH sessions you can continue. Harness Forge's session import steps aside for it; **Install** on the line at the top of **Import sessions** installs it through DSH's plugin manager.

## Safety

Migrated hooks, MCP servers and plugin code run with your permissions, as they do in their original harness. Migrate only plugins you trust. Before a plugin from the internet is installed, Harness Forge shows its source, exact commit and parts, and warns about parts that run code. On Windows, hooks run in Git Bash (as in Claude Code); elsewhere in bash.

## Vision

A plugin written for one agent harness should work in DSH as it is, with nothing for its author to change. Four goals lead there:

1. **Write once, use in DSH.** Plugins for other coding agents and in the common formats run in DSH unchanged. *Today: seven harnesses are read, and a part DSH has no equivalent for is listed with the reason.*
2. **Compatibility you can check.** Each harness's plugin contract is written down as data, with the documentation it comes from, and every plugin of the marketplaces Harness Forge lists is read against it every week, with the results published as a compatibility report. *Today: the check reads about 2,700 plugins each week; its report is a CI artifact for now.*
3. **Gaps filled together.** Adapters that **Fill with AI** writes for what DSH lacks are shared and reused, growing into a library anyone can install. *Today: adapters are written and installed locally; sharing them comes next.*
4. **Every part of every harness.** *Today: the hooks of Gemini CLI, Cursor, Copilot CLI and Kimi Code are missing; they are a good place to begin.*

Help with any of these is welcome: see [Contributing](#contributing) and the issues labelled [help wanted](https://github.com/kirkchinese/harness-forge/labels/help%20wanted).

## Contributing

Contributions are welcome, and many don't need much code. The easiest ways in:

- **Report a plugin that doesn't work** in DSH, with what Harness Forge shows for it and the report **Diagnostics** gives you to copy.
- **Add a plugin or repository to the corpus** in [`sources.json`](scripts/corpus-check/sources.json), so Forge's real code reads it every week.
- **Write an adapter** for a gap, as its own DSH plugin. See [porting](docs/user/porting.md).
- **Keep up with new DSH releases.**

Start with [CONTRIBUTING](CONTRIBUTING.md). Report vulnerabilities privately, as [SECURITY](SECURITY.md) describes. Thanks to [HollowMan6](https://github.com/HollowMan6) for DSH 0.2.x support ([#3](https://github.com/kirkchinese/harness-forge/pull/3)).

## Documentation

[Quick start](docs/user/quickstart.md) · [Compatibility](docs/user/compatibility.md) · [Porting](docs/user/porting.md) · [Architecture](docs/architecture/overview.md) · [Development](docs/contributing/development.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Development

```sh
pnpm install
pnpm build       # core, plugin and the workbench bundle
pnpm typecheck
pnpm test
pnpm e2e         # real DSH on PATH, scripted model, in-repo fixtures
```

| Package | Role |
|---|---|
| [`packages/core`](packages/core) (`@kirkchinese/harness-forge-core`) | Pure logic: dialect scanning, component model, planning, assessment, instruction discovery, session parsing, port briefs |
| [`packages/plugin`](packages/plugin) (`@kirkchinese/harness-forge`) | The DSH plugin and its rows |
| [`packages/testkit`](packages/testkit) | Private end-to-end smoke test |

See [development](docs/contributing/development.md), and [CONTRIBUTING](CONTRIBUTING.md) for how to send a change.

## License

[MIT](LICENSE)
