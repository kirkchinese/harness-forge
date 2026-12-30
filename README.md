<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner.en.dark.webp">
    <img src="docs/assets/banner.en.webp" width="100%" alt="Harness Forge: every other agent's plugins? Yoink.">
  </picture>
</h1>

<p align="center">
  <b>A migration plugin made for <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> (DSH).</b><br>
  It brings your plugins, skills, commands, agents, MCP servers and settings from Claude Code, Codex, OpenCode, Gemini CLI, Cursor, Copilot CLI and Kimi Code into DSH. Unfinished conversations from Claude Code, Codex and OpenCode can go on there too.<br>
  Never used any of them? You can open plugin marketplaces right in DSH.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@kirkchinese/harness-forge"><img src="https://img.shields.io/npm/v/@kirkchinese/harness-forge?label=npm&color=4d6bfe" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@kirkchinese/harness-forge"><img src="https://img.shields.io/npm/dm/@kirkchinese/harness-forge?label=downloads&color=ff6a00" alt="Downloads per month"></a>
  <a href="https://github.com/kirkchinese/harness-forge"><img src="https://img.shields.io/github/stars/kirkchinese/harness-forge?style=flat&label=stars&color=f4c430" alt="GitHub stars"></a>
  <a href="#install"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Funpkg.com%2F%40kirkchinese%2Fharness-forge%2Fpackage.json&query=%24.engines.dsh&label=DSH&color=2a30bd" alt="Supported DSH versions"></a>
  <a href="https://github.com/kirkchinese/harness-forge/actions/workflows/e2e.yml"><img src="https://img.shields.io/github/actions/workflow/status/kirkchinese/harness-forge/e2e.yml?branch=main&label=tests%20in%20real%20DSH" alt="Tests in a real DSH"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kirkchinese/harness-forge?color=22a565" alt="MIT license"></a>
</p>

<p align="center">
  English · <a href="README.zh.md">中文</a>
  &nbsp;|&nbsp;
  <a href="#install">Install</a> · <a href="#what-it-does">Features</a> · <a href="#what-changes">What changes</a> · <a href="#why-its-worth-it">Why</a> · <a href="#trouble-installing">Trouble installing?</a> · <a href="docs/user/tested-plugins.md">Does my plugin work?</a>
</p>

![Demo: add Harness Forge in DSH and enable it; it finds 8 things from Claude Code and Codex, "Migrate everything" brings them in, and typing / in a chat offers the commands](docs/assets/demo.en.gif)

<p align="center"><sub>The real app, with the waiting cut out.</sub></p>

## What it does

- **Moves in with one click.** It finds the plugins and settings of the other tools on this computer; **Migrate everything** puts them to work in DSH. What you have in several tools comes over once.
- **Installs their plugins directly.** Eight marketplaces from Anthropic, OpenAI, Cursor and GitHub are listed, with more than 3,400 plugins, and you don't need the original tools. A GitHub address or an npm package works too.
- **Picks up old conversations.** Import sessions from Claude Code, Codex and OpenCode and go on where you stopped.
- **Supplies what plugins rely on.** Browser control is one click away, and so is computer use on Linux; macOS and Windows use the one built into DSH. Claude Code's status line and language servers (LSP, which show the model the errors its edits cause) are connected too. Each is installed once and shared by every plugin.
- **Tells you up front what works.** Every plugin is split into parts, marked as working, partly working or not possible, with the reason. Switch off the parts you don't want.
- **Lets AI do the rest.** For a part DSH has nothing for, press **Fill with AI**: DSH's creation mode writes a small plugin for it, installs it and checks it.

## What changes

| | Without | With Harness Forge |
|---|---|---|
| You want a Claude Code or Codex plugin | Wait for someone to port it, then watch the port fall behind | The original runs, and follows when the original tool updates it |
| You never installed those tools | Install one first and learn to set it up | Open their marketplaces in DSH and press Install |
| Your own commands, agents, permission rules, global `CLAUDE.md` | Write them again for DSH | They come along |
| An unfinished conversation | It stays in the old tool | Import it and continue |
| Several plugins need a browser | An adapter for each | Installed once, shared by all |
| Will the plugin work at all? | Install it and hope | Marked part by part, with the reason |

## Why it's worth it

- **No fresh start.** Your rules, commands, agents and unfinished conversations carry on in DSH. The original tools stay as they are, so you can use both.
- **Better work.** Good skills raise pass rates: in [SkillsBench](https://arxiv.org/abs/2602.12670), an independent benchmark, DeepSeek V4 Pro went from 26.9% to 50.1% of tasks passed with curated skills (measured in OpenHands, not DSH). We ran our own comparison in DSH: DeepSeek V4.1 Flash wrote a function that checks email addresses, 15 times per group. Without a plugin it never wrote a test. With superpowers brought over, it wrote the test first in 14 runs. The price is about 7 times the tokens. [How we tested](docs/user/superpowers-test.md)
- **Straight answers.** We installed, used and removed 90 public plugins: 72 work (9 of them without starting their MCP servers), 15 in part. [Every result, with the reasons and what was not covered](docs/user/tested-plugins.md).
- **Easy to undo.** Switch off, undo or uninstall at any time. Install it again and what you brought over is still there.

<table align="center">
  <tr><td colspan="6" align="center"><sub>Tested and working in DSH, among others</sub></td></tr>
  <tr>
    <td align="center"><a href="https://github.com/anthropics/claude-plugins-official"><img src="docs/assets/logos/claude-code.svg" width="44" height="44" alt=""><br><sub><b>Anthropic's official plugins</b></sub></a><br><sub>38 of them</sub></td>
    <td align="center"><a href="https://github.com/obra/superpowers"><img src="docs/assets/logos/superpowers.svg" width="44" height="44" alt=""><br><sub><b>Superpowers</b></sub></a></td>
    <td align="center"><a href="https://github.com/blazickjp/arxiv-mcp-server"><img src="docs/assets/logos/arxiv.svg" width="44" height="44" alt=""><br><sub><b>arXiv MCP</b></sub></a></td>
    <td align="center"><a href="https://github.com/ChromeDevTools/chrome-devtools-mcp"><img src="docs/assets/logos/chrome-devtools.svg" width="44" height="44" alt=""><br><sub><b>Chrome DevTools</b></sub></a></td>
    <td align="center"><a href="https://github.com/jgraph/drawio-mcp"><img src="docs/assets/logos/drawio.svg" width="44" height="44" alt=""><br><sub><b>draw.io</b></sub></a></td>
    <td align="center"><a href="https://github.com/openai/plugins/tree/main/plugins/zotero"><img src="docs/assets/logos/zotero.svg" width="44" height="44" alt=""><br><sub><b>Zotero</b></sub></a></td>
  </tr>
</table>

## Install

> **First plugin in DSH?** In the desktop app, go straight to step 1. Otherwise install pnpm first, which DSH downloads plugins with: open a terminal (on Windows, search for `cmd` in the Start menu; on macOS, open Terminal) and run `npm install -g pnpm` once. Not sure? Skip this, and come back if the page shows an error with `pnpm` in it.

The rest is a few clicks in DSH:

1. Open DSH, choose **Plugins** on the left, then **Add plugin** at the top right.
2. Paste this name and press **Install**:

   ```text
   @kirkchinese/harness-forge
   ```

3. When it says "Installed", press **Enable now**. No restart needed: **Harness Forge** appears on the left.
4. Open **Harness Forge** and press **Migrate everything**. Start a new session and use what you brought.

![Install steps: 1 Plugins on the left, 2 Add plugin at the top right, 3 enter @kirkchinese/harness-forge, 4 Install](docs/assets/install.en.webp)

In step 2 you can also paste this project's GitHub address. You get the same plugin, but to update it you uninstall it and install it again:

```text
https://github.com/kirkchinese/harness-forge
```

<details>
<summary><b>Other ways: let DSH do it, the Discover page, the community market, the command line</b></summary>

- **Let DSH do it.** Send "install the plugin @kirkchinese/harness-forge" in a chat. It asks before it installs; press **Allow once**.
- **DSH's own Discover page.** Under **Plugins**, enable the experimental **Custom plugin indexes**. On the **Discover** tab, press **Add index source** and enter the address below, the index of the community list [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin). Then search for `harness-forge` and press **Install**:

  ```text
  https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json
  ```

- **Community market.** With [dsh-market](https://github.com/dsh-market/dsh-market) installed, open **Plugins › Plugin Market**, search for `harness-forge` and press **Install**.
- **Command line.** DSH may keep running; it loads the plugin after a few seconds.

  ```sh
  dsh plugin --profile web add @kirkchinese/harness-forge
  ```

  If you start DSH with `npx`, write `npx @deepseek-ai/dsh` in place of `dsh`. `web` is the profile `dsh web` uses; put another profile's name in its place. For the desktop app, install in the page: the command installs into `web`, which the desktop app does not use.

</details>

You need DSH 0.2.2-rc.3 or later (tested up to 0.4.0-rc.1), on Windows, macOS or Linux; any Node.js that runs DSH will do. On Windows, hooks need [Git for Windows](https://git-scm.com/downloads/win), as in Claude Code.

### Trouble installing?

| What you see | What to do |
|---|---|
| `spawn pnpm ENOENT`, or "pnpm was not found" | This computer has no pnpm yet. Run `npm install -g pnpm` in a terminal (with `sudo` in front if macOS or Linux says permission denied), then press **Install** again. DSH needs no restart |
| The terminal says "running scripts is disabled on this system" | PowerShell on Windows blocks `npm` by default. Search for `cmd` in the Start menu, open Command Prompt and run the command there |
| "Cannot access GitHub" or "GitHub connection timed out" | Enter the package name `@kirkchinese/harness-forge` instead; it does not go through GitHub |
| It stays at "Installing the plugin…" | Press **Cancel install**, choose another **Registry** under the field and install again: from "Official npm registry" to "Mainland China mirror", or the other way round |
| You got an older version | For the first day after a release, pnpm holds the new version back. Update a day later; or uninstall it and enter `@kirkchinese/harness-forge@<version>`, with the latest version from the npm badge at the top |
| No Harness Forge on the left | Reload the page; if it is still missing, restart DSH |

Still stuck? [Open an issue](https://github.com/kirkchinese/harness-forge/issues/new/choose) with the text under **Show install details**.

**Update:** open **Plugins** and choose **Harness Forge** in the list; when there is a new version, press **Update to …** (DSH 0.4 and later). You don't have to uninstall it first, whatever the install window says. Only in an older DSH, or when you installed by the GitHub address, uninstall it and install it again.

**Uninstall:** press **Uninstall** on the same page (in the **⋯** menu from DSH 0.4 on). What you brought over is remembered for the next install.

## What comes along

| What | In DSH | From |
|---|---|---|
| Skills (`SKILL.md`) | The model loads them when it needs them | All seven |
| Slash commands | Type `/` and choose, for example `/commit-commands-commit` (plugin name, then command name) | All seven |
| Agents (subagents) | Tasks can be delegated to them | All seven |
| MCP servers | Local and remote, with sign-in | All seven |
| Instruction files | The ones DSH does not read itself: your global `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, … | All seven |
| Hooks | Run at the matching moments | Claude Code, Codex |
| Permission rules | Still hold for tool calls | Claude Code, Codex |
| Conversations | DSH sessions you can continue | Claude Code, Codex, OpenCode |
| Code plugins | Run in a compatibility layer | Claude Code's mods, OpenCode |
| Status line | Shown under the message box | Claude Code |
| Language servers (LSP) | The model sees the new errors of its edits. You install the server program yourself, and it runs only in folders you trust, as in Claude Code | Claude Code |

How each kind connects to DSH is described in [compatibility](docs/user/compatibility.md).

**What does not come along yet:**

- Hooks of Gemini CLI, Cursor, Copilot CLI and Kimi Code do not run yet.
- Parts that answer only their own app, such as the Codex app's browser and computer use. **Capabilities** offers what can stand in for them.
- Plugins installed from Cursor's own marketplace are not found by themselves, because Cursor does not say where it keeps them. Install them again under **Get plugins**.
- Themes, workflows and similar interfaces have no place in DSH. **Fill with AI** can try to rebuild them.
- Plugins written only for OpenCode V2 do not load yet.

## Safety

The hooks, MCP servers and plugin code you bring run with your permissions, as in their original tool, so bring only plugins you trust. Before installing from the internet, Harness Forge shows the source, the exact commit and the parts, and warns about the ones that run code. Please report vulnerabilities privately, as [SECURITY](SECURITY.md) describes.

## Works well with

Separate, optional DSH plugins that Harness Forge works with when they are installed:

- [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import): conversations from many more tools.
- [Recollect](https://github.com/kirkchinese/DSH-Recollect): a memory system compatible with Claude Code's.
- [Capability catalog](https://github.com/kirkchinese/dsh-capability-catalog): with many MCP tools, the model no longer gets every definition in every request.

By the same author: [Self-curation](https://github.com/kirkchinese/dsh-self-curation) lets the model decide what stays when the context fills up.

## Help finish it

There is one goal: **a plugin written for any coding agent runs in DSH, with nothing for its author to change.** Today plugins of seven tools can be read, and a weekly check reads [more than 3,400 real ones](docs/user/tested-plugins.md#the-weekly-check) to find what Harness Forge gets wrong. That is more than one person can finish, so help is welcome:

- **Give it a star ⭐.** It takes a second and helps other DSH users find it.
- **Tell us which plugin doesn't work** with a [plugin report](https://github.com/kirkchinese/harness-forge/issues/new?template=plugin-compat.yml). Ones that do work are welcome in [#16](https://github.com/kirkchinese/harness-forge/issues/16).
- **Connect the hooks of four tools.** If you know Gemini CLI, Cursor, Copilot CLI or Kimi Code, this is the best place to begin.
- **Something else?** See [help wanted](https://github.com/kirkchinese/harness-forge/labels/help%20wanted) and [CONTRIBUTING](CONTRIBUTING.md).

Thanks to [HollowMan6](https://github.com/HollowMan6), [Beehtrix](https://github.com/Beehtrix), [TerinAd](https://github.com/TerinAd) and [Pybsama](https://github.com/Pybsama) for their contributions.

## Documentation

[Quick start](docs/user/quickstart.md) · [Does my plugin work?](docs/user/tested-plugins.md) · [Compatibility](docs/user/compatibility.md) · [Fill with AI](docs/user/porting.md) · [Architecture](docs/architecture/overview.md) · [Development](docs/contributing/development.md) · [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). This is a community project, not affiliated with DeepSeek or the makers of the tools above. Logos and names belong to their owners ([sources](docs/assets/logos/SOURCES.md)).
