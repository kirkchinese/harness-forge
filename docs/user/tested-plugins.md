# Tested plugins

English · [中文](tested-plugins.zh.md)

This page answers one question: **does my plugin work in DSH?** 90 real plugins from public repositories were installed, used and removed in DSH with Harness Forge. **72 work, 15 work in part, 1 only install, 1 fails to load and 1 could not be checked.**

| Result | What it means |
| --- | --- |
| **works** | Everything the plugin brings loads in DSH, and everything the check could try, it tried: skills were loaded, commands expanded, agents ran under their own prompt, hooks fired, language servers answered. |
| **partial** | Most of it works, but something it brings has no counterpart in DSH or is not wired up yet. The last column says what. |
| **installed only** | It installs and removes cleanly, but this check did not run its code. |
| **fails** | A part of it does not load in DSH, and the page says why. |
| **not checked** | The check could not finish for a reason outside the plugin (here: a download that timed out). |

Read **works** with the last column in mind: for 9 of the 72 plugins, the check did not start their MCP servers (see [what this check did not cover](#what-this-check-did-not-cover)).

## How they were checked

- **Date:** 2026-12-28
- **Harness Forge:** a candidate of 0.7.0 built that day, core and plugin installed from their tarballs
- **DSH:** 0.4.0-rc.1 and 0.3.0-rc.5, each with the full list of plugins; Node.js 22.23.2, Linux, third-party code only inside Docker
- **Where:** a fresh, isolated DSH for every run (its own `DSH_HOME` and `HOME`), with nothing from Claude Code, Codex or any other harness on the computer
- **What was done:** every plugin got three short sessions. In the first it was installed from a checkout of the commit named below (OpenCode plugins from npm), and Harness Forge's Overview and Diagnostics were read: is every part marked works, did anything fail to start? In the second, a scripted stand-in for the model used each thing the plugin brings: it loaded every skill, ran every command, started every agent and checked its prompt arrived, triggered every hook event it could, and called one tool of each MCP server that was allowed to start. In the third, the plugin was removed and the checker looked for anything left behind, including in a new session. What counts is DSH's own session log, not what the plugin or Harness Forge says about itself. Language-server plugins were asked for the symbols of a file in a trusted folder (TypeScript and Python, whose servers are installed in the check). claude-hud's status line was set up as its own skill says and then read.
- **Two DSH versions, one answer:** the results are the same on both, except one plugin on 0.3.0-rc.5: drawio's server lost its TLS connection once while starting (a network error; it works on 0.4.0-rc.1). Counts below are from 0.4.0-rc.1.
- **Re-run later, on DSH 0.4.0-rc.1 only:** the OpenCode plugins and claude-hud, with a later candidate of the same day (among other changes, a plugin's status line is recognised in more cases). OpenCode's code was switched on, inside Docker with Bun 1.5.0, and the plugins were fetched from npm; two more OpenCode plugins were added. Each one's tools were called once with no arguments (a tool must answer, even to refuse); opencode-pty's tools were driven for real. claude-hud was checked with only the plugin installed (your own Claude Code settings not migrated), once with its own `hud install` and once with the older `bash -c` setting.
- **Not re-run since:** the last changes before the release went through Harness Forge's own tests and its end-to-end check on four DSH versions, not through this list again.

## Totals

| Harness | Plugins | Work | Partial | Installed only | Fails | Not checked |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | 48 | 43 | 4 | 1 | 0 | 0 |
| Codex | 15 | 10 | 5 | 0 | 0 | 0 |
| OpenCode | 7 | 4 | 1 | 0 | 1 | 1 |
| Gemini CLI | 5 | 4 | 1 | 0 | 0 | 0 |
| Cursor | 5 | 3 | 2 | 0 | 0 | 0 |
| Copilot CLI | 5 | 4 | 1 | 0 | 0 | 0 |
| Kimi Code | 5 | 4 | 1 | 0 | 0 | 0 |
| **All** | **90** | **72** | **15** | **1** | **1** | **1** |

Against the first full check (73 plugins, 41 work, 27 partial, 5 installed only): no plugin got worse. 17 got better: the 12 language-server plugins, claude-hud, chrome-devtools-mcp (in Claude Code and in Gemini CLI), clairvoyance and gemini-skills. The OpenCode plugins moved from "installed only" to checked with their code running (the five of the first list, and two more).

## Results by harness

### Claude Code

43 of 48 work.

Checked at: [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) `c9308d8f85c0`, [obra/superpowers](https://github.com/obra/superpowers) `522986dabe61`, [jarrodwatts/claude-hud](https://github.com/jarrodwatts/claude-hud) `34bd955b6d42`, [blazickjp/arxiv-mcp-server](https://github.com/blazickjp/arxiv-mcp-server) `d9c98930e756`, [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) `333be5796775`, [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) `2b6ac5072dec`.

| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| agent-sdk-dev | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 command, 2 agents | **works** |  |
| champion-kit | 0.5.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 7 skills, 1 agent | **works** |  |
| clangd-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| claude-code-setup | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **works** |  |
| claude-for-manufacturing | 1.0.3 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 17 skills, 1 MCP server | **works** | Its MCP server was not started in this check. |
| claude-md-management | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill, 1 command | **works** |  |
| claude-security | 0.13.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 6 skills, 17 agents, 1 hook group, 2 UI parts, 1 code module, 1 other part | **partial** | Skills, agents and hooks work. Its two "workflow" panels (scan, triage) have no place in DSH. Four hook events (PermissionRequest, PostToolUse, PostToolUseFailure, UserPromptExpansion) were not triggered by the check. |
| code-modernization | 1.2.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 13 commands, 8 agents, 1 hook group, 6 UI parts, 1 code module, 1 other part | **partial** | Commands, agents and hooks work (the check did not trigger its StopFailure hook). Its six "workflow" panels have no place in DSH. |
| code-review | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 command | **works** |  |
| code-simplifier | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 agent | **works** |  |
| commit-commands | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 3 commands | **works** |  |
| csharp-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| cwc-makers | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 2 skills, 1 command | **works** |  |
| example-plugin | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 2 skills, 1 command, 1 MCP server | **works** | Its MCP server was not started in this check. |
| explanatory-output-style | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 hook group | **works** | Its hooks fired. |
| feature-dev | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 command, 3 agents | **works** |  |
| frontend-design | 1.1.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **works** |  |
| gopls-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| hookify | 0.1.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill, 4 commands, 1 agent, 1 hook group | **works** | Its hooks fired. |
| jdtls-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| kotlin-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| learning-output-style | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 hook group | **works** | Its hooks fired. |
| lua-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| math-olympiad | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **works** |  |
| math-proof | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 2 skills, 3 agents | **works** |  |
| mcp-server-dev | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 3 skills | **works** |  |
| mcp-tunnels | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 command | **works** |  |
| php-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| playground | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **works** |  |
| plugin-dev | 0.1.2 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 7 skills, 1 command, 3 agents | **works** | One of its skills (command-development) names a folder the plugin does not ship; that is the plugin's own mistake. |
| pr-review-toolkit | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 command, 6 agents | **works** |  |
| project-artifact | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **partial** | The skill loads, but it publishes its page with Claude Code's own Artifact tool, which DSH does not have. |
| pyright-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The language server answered a symbol request in a trusted folder. |
| ralph-loop | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 3 commands, 1 hook group | **works** | Its hooks fired. |
| receipts | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **partial** | The skill loads, but it builds its report with Claude Code's own Artifact tool, which DSH does not have. |
| ruby-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| rust-analyzer-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| security-guidance | 2.0.27 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 hook group | **works** | Its hooks fired. |
| session-report | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **works** |  |
| skill-creator | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 skill | **works** |  |
| swift-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The server program is not installed in the check; Harness Forge named it and how to install it, and the plugin starts once it is. |
| theme-examples | 0.6.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 code module | **installed only** | It paints backdrops behind the Claude Code desktop window. It installs and registers, but DSH has no such window, so there was nothing to try. |
| typescript-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 language server | **works** | The language server answered a symbol request in a trusted folder. |
| superpowers | 7.1.0 · [obra/superpowers](https://github.com/obra/superpowers) | 15 skills, 1 hook group | **works** | Its hooks fired. |
| claude-hud | 0.23.0 · [jarrodwatts/claude-hud](https://github.com/jarrodwatts/claude-hud) | 1 skill, 1 status line | **works** | The status line draws once the plugin's own setup (`hud install`) has run; your own Claude Code settings need not be migrated. The plugin alone does not turn it on. The older `bash -c` setting that claude-hud used before 0.14 is recognised too. |
| arxiv-mcp-server | 0.8.3 · [blazickjp/arxiv-mcp-server](https://github.com/blazickjp/arxiv-mcp-server) | 1 skill, 1 MCP server | **works** | The MCP server started and listed 19 tools. |
| drawio | 1.3.4 · [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) | 1 skill, 1 MCP server | **works** | The MCP server started and listed 4 tools. |
| chrome-devtools-mcp | 1.17.0 · [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 8 skills, 1 MCP server | **works** | The MCP server started and listed 38 tools. |

### Codex

10 of 15 work.

Checked at: [openai/plugins](https://github.com/openai/plugins) `e9ae26d8afef`.

| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| zotero | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 1 skill | **works** |  |
| superpowers | 6.3.0 · [openai/plugins](https://github.com/openai/plugins) | 14 skills, 1 hook group | **works** | Its hook was not fired: plugin code was not allowed to run for Codex plugins in this check. |
| figma | 2.0.20 · [openai/plugins](https://github.com/openai/plugins) | 12 skills, 4 commands, 1 MCP server, 1 other part | **partial** | The skills and commands work. Its service is a connector OpenAI hosts inside ChatGPT and Codex, which nothing in DSH can replace. The plugin's own remote MCP server needs a sign-in and was not started; the Harness Forge page offers the service's official server to add in DSH. |
| vercel | 0.21.4 · [openai/plugins](https://github.com/openai/plugins) | 54 skills, 6 commands, 1 MCP server, 1 other part | **partial** | The skills and commands work. Its service is a connector OpenAI hosts inside ChatGPT and Codex, which nothing in DSH can replace. The plugin's own remote MCP server needs a sign-in and was not started; the Harness Forge page offers the service's official server to add in DSH. |
| zoom | 1.0.0 · [openai/plugins](https://github.com/openai/plugins) | 27 skills, 26 commands, 1 MCP server, 1 other part | **partial** | The skills and commands work. Its service is a connector OpenAI hosts inside ChatGPT and Codex, which nothing in DSH can replace. The plugin's own remote MCP server needs a sign-in and was not started; the Harness Forge page offers the service's official server to add in DSH. |
| build-macos-apps | 0.1.4 · [openai/plugins](https://github.com/openai/plugins) | 11 skills, 3 commands | **works** |  |
| expo | 1.0.2 · [openai/plugins](https://github.com/openai/plugins) | 13 skills, 1 command | **works** |  |
| notion | 0.1.7 · [openai/plugins](https://github.com/openai/plugins) | 4 skills, 1 MCP server, 1 other part | **partial** | The skills work. Its service is a connector OpenAI hosts inside ChatGPT and Codex, which nothing in DSH can replace. The plugin's own remote MCP server needs a sign-in and was not started; the Harness Forge page offers the service's official server to add in DSH. |
| life-science-research | 1.0.3 · [openai/plugins](https://github.com/openai/plugins) | 50 skills | **works** |  |
| cloudflare | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 9 skills, 2 commands, 1 MCP server | **works** | Its MCP server was not started in this check. |
| defense-factory | 0.1.98 · [openai/plugins](https://github.com/openai/plugins) | 22 skills, 1 MCP server | **works** | Its MCP server was not started in this check. |
| build-ios-apps | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 9 skills, 1 MCP server | **works** | Its MCP server was not started in this check. |
| github | 0.1.12 · [openai/plugins](https://github.com/openai/plugins) | 1 MCP server, 1 other part | **partial** | It brings nothing but the connector. Its service is a connector OpenAI hosts inside ChatGPT and Codex, which nothing in DSH can replace. The plugin's own remote MCP server needs a sign-in and was not started; the Harness Forge page offers the service's official server to add in DSH. |
| game-studio | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 9 skills | **works** |  |
| product-design | 0.1.52 · [openai/plugins](https://github.com/openai/plugins) | 10 skills | **works** |  |

### OpenCode

4 of 7 work.


| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| oh-my-opencode | 5.1.201 · npm `oh-my-opencode` | 16 skills, 5 commands | **works** | Its skills and commands work, and its code loads and runs; it registers no tools. |
| @tarquinen/opencode-dcp | 3.2.2 · npm `@tarquinen/opencode-dcp` | 1 code module | **not checked** | Not checked: its dependencies (a large download) did not finish in 180 s, twice, so it never started. A fault found on the way, where Bun stopped on a `workspaces` entry the package does not ship, is fixed and tested without the download. |
| opencode-wakatime | 1.4.0 · npm `opencode-wakatime` | 1 code module | **works** | Its code loads and runs in DSH and registers no tools. Its hooks were not watched, and what it lacks without a WakaTime account was not looked at. |
| @mohak34/opencode-notifier | 1.4.0 · npm `@mohak34/opencode-notifier` | 1 code module | **works** | Its code loads and runs in DSH and registers no tools. Its hooks were not watched; whether a notification shows was not looked at. |
| opencode-pty | 0.4.0 · npm `opencode-pty` | 1 code module | **works** | Its five tools were used for real: a shell was started in a terminal, read, written to, read again, listed, killed and removed. |
| @ramtinj95/opencode-tokenscope | 2.1.0 · npm `@ramtinj95/opencode-tokenscope` | 1 code module | **fails** | Does not load: it is an OpenCode V2 plugin (`Plugin.define` with `setup(ctx)`), and Harness Forge runs V1 plugins only. The part says so; nothing else breaks. |
| @franlol/opencode-md-table-formatter | 0.0.6 · npm `@franlol/opencode-md-table-formatter` | 1 code module | **partial** | Its code loads and runs. Harness Forge marks OpenCode code as experimental, so the part reads "partial"; its hook was not watched. |

### Gemini CLI

4 of 5 work.

Checked at: [obra/superpowers](https://github.com/obra/superpowers) `522986dabe61`, [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) `2b6ac5072dec`, [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) `333be5796775`, [codybrom/clairvoyance](https://github.com/codybrom/clairvoyance) `6ad4db5b0478`, [buildatscale-tv/gemini-skills](https://github.com/buildatscale-tv/gemini-skills) `3282bbc85ceb`.

| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| superpowers | 7.1.0 · [obra/superpowers](https://github.com/obra/superpowers) | 15 skills, 2 other parts | **partial** | The 15 skills work. Its Gemini CLI hooks are not mapped to DSH yet, so its start-of-session prompt is not injected. |
| chrome-devtools-mcp | 1.17.0 · [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 8 skills, 1 MCP server | **works** | The MCP server started and listed 38 tools. |
| drawio-mcp | 1.0.0 · [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) | 1 MCP server | **works** | The MCP server started and listed 9 tools. |
| clairvoyance | 1.3.1 · [codybrom/clairvoyance](https://github.com/codybrom/clairvoyance) | 16 skills, 1 agent | **works** |  |
| gemini-skills | 1.0.0 · [buildatscale-tv/gemini-skills](https://github.com/buildatscale-tv/gemini-skills) | 2 skills, 1 other part | **works** |  |

### Cursor

3 of 5 work.

Checked at: [cursor/plugins](https://github.com/cursor/plugins) `3f7f415a493a`.

| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| teaching | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 2 skills | **works** |  |
| continual-learning | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 1 skill, 1 agent, 1 other part | **partial** | The agent works, and the skill is user-only (the model's list leaves it out, as the plugin asks). Its Cursor hooks are not mapped yet. |
| cursor-team-kit | 1.2.0 · [cursor/plugins](https://github.com/cursor/plugins) | 18 skills, 2 agents, 2 other parts | **works** |  |
| create-plugin | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 2 skills, 1 agent, 1 other part | **works** |  |
| ralph-loop | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 3 skills, 1 other part | **partial** | The 3 skills work. Its Cursor hooks (the loop itself) are not mapped yet. |

### Copilot CLI

4 of 5 work.

Checked at: [github/copilot-plugins](https://github.com/github/copilot-plugins) `b0216dbc8f6f`, [samueltauil/skills-hub](https://github.com/samueltauil/skills-hub) `81572707a93b`, [alibaba/open-code-review](https://github.com/alibaba/open-code-review) `4e30678ac36c`, [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) `f86bda736bdb`, [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) `7fe7e4b6a1f8`.

| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| build-perf-cpp | 1.0.0 · [github/copilot-plugins](https://github.com/github/copilot-plugins) | 1 skill, 1 other part | **partial** | The skill works, but it asks Copilot's `ask_user` tool, which DSH does not have, and its Copilot hooks are not mapped yet. |
| copilot-cli-quickstart | 1.0.0 · [samueltauil/skills-hub](https://github.com/samueltauil/skills-hub) | 1 skill | **works** |  |
| open-code-review | 1.0.0 · [alibaba/open-code-review](https://github.com/alibaba/open-code-review) | 2 skills | **works** |  |
| modern-web-guidance | 1.0.5 · [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | 2 skills | **works** |  |
| neon-postgres | 3.1.7 · [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) | 7 skills, 1 MCP server | **works** | Its MCP server was not started in this check. |

### Kimi Code

4 of 5 work.

Checked at: [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) `f86bda736bdb`, [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) `7fe7e4b6a1f8`, [songkeys/kimi-computer-use](https://github.com/songkeys/kimi-computer-use) `41fb8d062456`, [KalimeroMK/kimi-mcp-hub](https://github.com/KalimeroMK/kimi-mcp-hub) `4f24fac26bbf`, [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code) `071007daca75`.

| Plugin | Version · source | Brings | Result | What to know |
| --- | --- | --- | --- | --- |
| modern-web-guidance | 1.0.5 · [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | 2 skills | **works** |  |
| neon-postgres | 3.1.7 · [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) | 7 skills, 1 MCP server | **works** | Its MCP server was not started in this check. |
| kimi-computer-use | 0.1.0 · [songkeys/kimi-computer-use](https://github.com/songkeys/kimi-computer-use) | 1 skill, 1 MCP server, 1 other part | **partial** | The skill works. DSH does not load a plugin's skill when a session starts, which this plugin relies on; its MCP server was not started. |
| kimi-mcp-hub | 0.8.0 · [KalimeroMK/kimi-mcp-hub](https://github.com/KalimeroMK/kimi-mcp-hub) | 58 skills, 3 commands, 13 MCP servers | **works** | Its MCP servers (13) not started in this check. |
| org-standards | 1.0.0 · [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code) | 1 skill, 1 MCP server, 1 other part | **works** | Its MCP server was not started in this check. |

## Why some are not "works"

| Whose limit | What | Plugins |
| --- | --- | --- |
| DSH | No place for Claude Code's "workflow" panels, its Artifact tool, its desktop-window backdrops, or ChatGPT's hosted connectors; no skill loaded at session start; Copilot's `ask_user` tool | claude-security, code-modernization, project-artifact, receipts, theme-examples, the five Codex connectors (figma, vercel, zoom, notion, github), kimi-computer-use, build-perf-cpp |
| Harness Forge, could still be done | Hooks of Gemini CLI, Cursor and Copilot CLI are not mapped to DSH events yet | gemini:superpowers, cursor:continual-learning, cursor:ralph-loop, copilot:build-perf-cpp |
| Harness Forge, a bigger piece of work | Runs OpenCode V1 plugins only; the V2 plugin API (`Plugin.define`, `setup(ctx)`) is not served | opencode-tokenscope |
| This check | A download that did not finish in 180 s, twice | opencode-dcp |

For the Codex connectors, Harness Forge already helps where it can: its page names the service's official server, which you add in DSH and sign in to yourself.

## What this check did not cover

- **MCP servers were started for only five plugins** (arxiv-mcp-server, drawio and chrome-devtools-mcp in Claude Code, and drawio and chrome-devtools-mcp in Gemini CLI). For every other plugin that brings one, the server's part was marked works by Harness Forge but the server was not started, so its tools were not listed or called. Many of them need a sign-in or an outside service anyway.
- **Cursor, Copilot CLI and Kimi Code**: their hooks and MCP servers were not run at all; the check used only their skills, agents and commands.
- **Hooks of Claude Code plugins** were fired only for the plugins whose code was allowed to run (the official ones, superpowers, claude-hud); a hook event the scripted session did not cause (for example PermissionRequest) shows as not triggered.
- **Language servers:** only TypeScript and Python were installed in the check and asked real questions. For the other ten (clangd, C#, Go, Java, Kotlin, Lua, PHP, Ruby, Rust, Swift) the check confirmed that Harness Forge starts them once their program is installed and says how to install it when it is not; it did not run them.
- **OpenCode plugins:** the check shows that the code loads, that its tools answer and (for opencode-pty) work, and that nothing is left after removal. It did not watch what each plugin's hooks do (chat messages, tool calls, events), because the scripted model does not trigger the effects those plugins produce (a notification, a heartbeat to WakaTime, a rewritten table). No account or key was used.
- **Not tried:** Windows and macOS; plugins you sign in to; real model behaviour. The model was a scripted stand-in, so this page says a plugin's parts are loaded and offered and that its hooks and servers run, not that a model will use them well.
- A plugin missing from this page was not checked. It may work.

## The weekly check

The 90 plugins above were really installed and used. Besides that, every Monday a job reads the plugins of the 8 marketplaces Harness Forge lists by default and of 4 single repositories, looking for parts that are read wrongly or missed. It **only reads files and runs no plugin's code**, so a plugin that is read correctly may still not work in DSH.

On 2026-12-28 the 8 marketplaces listed 3,590 plugins and 3,449 of them were read; the others could not be downloaded at the time. With 5 from the single repositories, that makes 3,454. Every run is on [GitHub Actions](https://github.com/kirkchinese/harness-forge/actions/workflows/corpus.yml), and what it looks for is in the [development guide](../contributing/development.md#real-plugin-corpus-check).

## Report a plugin

If a plugin doesn't work for you, or works and isn't listed, [open a plugin report](https://github.com/kirkchinese/harness-forge/issues/new?template=plugin-compat.yml). The form asks where the plugin comes from, which harness it was written for and what Harness Forge showed. The versions and the text under **Diagnostics**, and what the plugin's own page shows, help most.

Logos and names on the README belong to their owners. Showing them only means the plugin was tested to work with Harness Forge, not that its owner endorses Harness Forge. Where each logo comes from: [logo sources](../assets/logos/SOURCES.md).
