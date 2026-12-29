# Harness Forge

![Harness Forge in DSH: the overview of the Claude Code and Codex plugins found on this computer, with the plugin list beside it](docs/hero.en.webp)

**A migration plugin made for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).** It brings what you have in Claude Code, Codex, OpenCode, Gemini CLI, Cursor, Copilot CLI and Kimi Code into DSH.

- **What it brings:** plugins, skills, slash commands, subagents, MCP servers (stdio, HTTP, SSE, OAuth), your own settings and instruction files; hooks of Claude Code and Codex; conversations of Claude Code, Codex and OpenCode that you can continue; Claude Code mods, status lines and language servers; OpenCode code plugins.
- **What changes:** the original plugin runs in DSH, so nobody has to port it first, and you don't need the original tool to install one. Every part says whether it works here, and why not.
- **What you gain:** your rules, commands and unfinished conversations carry on. The original tools stay as they are, and every migration can be undone.

## Install

In DSH, open **Plugins › Add plugin**, enter `@kirkchinese/harness-forge`, press **Install**, then **Enable now**. If the page says pnpm was not found, run `npm install -g pnpm` once and try again. From a terminal, for the main profile that `dsh web` runs:

```sh
dsh plugin --profile web add @kirkchinese/harness-forge
```

Requires DSH 0.2.2-rc.3 or later and Node.js 22.19+ or 24+; on Windows, hooks run in Git Bash. Pictures, other ways and what to do when it fails: [README](https://github.com/kirkchinese/harness-forge/blob/main/README.md#install).

## Use

Open **Harness Forge** in the DSH sidebar:

- The list and the **Overview** show the plugins found on this computer and your own settings, and migrate them (**Migrate everything**). A plugin's page marks each part as working, partly working or not possible with the reason, switches single parts off and undoes the migration.
- **Get plugins** opens a marketplace, a repository or an npm package and installs from the internet after a confirmation that says what runs code.
- **Capabilities** lists what your plugins need from DSH (a browser, the desktop, a status line…), who provides it and the one thing to do, then the parts that need an adapter of their own. **Fill with AI** opens a session in DSH's creation mode that builds a local adapter plugin (`dsh-adapter-<plugin>-<part>`); publishing it is optional and under your own npm scope.

Also: **Import sessions**, **Settings**, **Diagnostics**. The model can use the `harness_*` tools, and you can type `/harness status | list | scan | plan | import | undo | remove | roots | login`.

## Rows

This package installs one DSH plugin row per capability: Harness Forge (required by the others), skills, commands, agents, hooks, MCP servers, Claude Code mods, OpenCode plugins, instructions, sessions, status line, code intelligence, porting and workbench. Each can be switched off in DSH's **Plugins** page without affecting the rest.

## Works well with

[dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) imports conversations from Claude Code, Codex, OpenCode and 40+ other agents as DSH sessions you can continue. While it is installed, Harness Forge's own session import steps aside for it; **Install** on the line at the top of **Import sessions** installs it through DSH's plugin manager.

## Safety

Migrated hooks, MCP servers and plugin code run with your permissions, as in their original harness. Migrate only plugins you trust.

## Documentation

- [Quick start](https://github.com/kirkchinese/harness-forge/blob/main/docs/user/quickstart.md)
- [Compatibility](https://github.com/kirkchinese/harness-forge/blob/main/docs/user/compatibility.md)
- [Porting (Fill with AI)](https://github.com/kirkchinese/harness-forge/blob/main/docs/user/porting.md)
- [Architecture](https://github.com/kirkchinese/harness-forge/blob/main/docs/architecture/overview.md)
- [Changelog](https://github.com/kirkchinese/harness-forge/blob/main/CHANGELOG.md)

Chinese documentation: [README](https://github.com/kirkchinese/harness-forge/blob/main/README.zh.md).

## License

MIT
