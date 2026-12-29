# Quick start

English · [中文](quickstart.zh.md)

## Install

Requirements: DSH 0.2.2-rc.3 or later, Node.js 22.19+ or 24+. On Windows, hooks need Git Bash (it comes with Git for Windows), as in Claude Code. OpenCode code plugins need Bun: one on `PATH` or in `~/.bun` is used, otherwise Harness Forge installs one into its own data directory the first time it is needed (or set `BUN_PATH` to a Bun executable). Claude Code mods (hooks modules) are bundled with rolldown, which Harness Forge likewise installs with npm into its data directory when the first mod loads.

In DSH, open **Plugins › Add plugin**, enter `@kirkchinese/harness-forge` (or this repository's address, `https://github.com/kirkchinese/harness-forge`), press **Install**, then **Enable now**. It goes into the profile you are using and needs no restart. DSH downloads plugins with pnpm: if the page says it was not found, run `npm install -g pnpm` once and press **Install** again (the desktop app has it built in).

![Install steps: 1 Plugins on the left, 2 Add plugin at the top right, 3 enter @kirkchinese/harness-forge, 4 Install](../assets/install.en.webp)

Or from a terminal, for the main profile that `dsh web` runs:

```sh
dsh plugin --profile web add @kirkchinese/harness-forge
```

A running DSH loads it after a few seconds. For another profile, put its name in place of `web`; the desktop app installs through **Plugins › Add plugin** only. More ways, updating, uninstalling and what to do when it fails: [README](../../README.md#install).

**Harness Forge** now appears in the DSH sidebar. The workbench follows DSH's language (English or Chinese).

## The page

The page is laid out like DSH's own Plugins page. On the left, a search over plugins and their parts, the pages (**Overview**, **Get plugins**, **Import sessions**, **Capabilities**, and at the foot **Settings** and **Diagnostics**), and every plugin and setting found: those **In DSH** first, then those **Not migrated**. On the right, what you opened. In a narrow window the two take turns; the arrow at the top goes back to the list.

![The overview: how much runs in DSH, each harness with Migrate all, and the plugins in the list](../assets/overview.en.jpg)

The **Overview** says how much of what this computer has runs in DSH, lists what waits for you (a folder to trust, a sign-in, a part that failed, a plugin to merge), names the capability most of your plugins wait for when one can be added, and has a line per harness (Claude Code, Codex, OpenCode, Gemini CLI, Cursor, GitHub Copilot CLI, Kimi Code) with what was found and **Migrate all**:

- **Your own settings**: skills, commands, agents, MCP servers, hooks and settings under `~/.claude` and `~/.codex`; agents, commands, skills, MCP servers and `AGENTS.md` of `~/.config/opencode` (and of `OPENCODE_CONFIG` and `OPENCODE_CONFIG_DIR`); MCP servers of `~/.gemini/settings.json`, `~/.cursor/mcp.json`, `~/.copilot/mcp-config.json` and `~/.kimi-code/mcp.json`, with the skills and agents (and the commands of Cursor and Gemini CLI) beside them, and the instructions they add to every session (`~/.gemini/GEMINI.md`, `~/.kimi-code/AGENTS.md`, `~/.copilot/copilot-instructions.md`). What DSH cannot use, such as their hooks, is listed with the reason.
- **Every installed plugin**, with each of its parts marked as **works**, **partly works** or **not possible**, and the reason. Before you migrate, this is a prediction from the plugin's files; after it runs, a part is marked as checked.

Only plugins you installed in that harness are listed: the user-scope installs in Claude Code's `installed_plugins.json`, those Codex's `config.toml` lists under `[plugins]`, and for OpenCode the plugin files and packages right inside `~/.config/opencode/plugins` (or `plugin`) and the packages `~/.config/opencode/opencode.json(c)` configures; the extensions in `~/.gemini/extensions`, the plugins in `~/.cursor/plugins/local`, those Copilot CLI keeps in `~/.copilot/installed-plugins`, and those Kimi Code copied into `~/.kimi-code/plugins/managed`. Cursor's marketplace installs are not found: Cursor does not say where it keeps them. Copilot CLI and Kimi Code do not document where they record which plugins are off, so their plugins show as on. Plugins a marketplace only offers, and other versions left in a harness's cache, are not; their marketplaces are under **Get plugins** instead (see below). A Claude Code plugin installed only for one project (`--scope project` or `--scope local`) is not listed either: it loads only in that project's sessions.

Press **Migrate all** to migrate everything not migrated yet; a line shows which plugin it is at, and **Stop** ends it after that one. Or open a plugin and press **Migrate**. Migrating changes nothing in the original harness: plugins run from where they are installed. Some plugins rely on your own settings: a plugin whose hooks call an MCP server from your settings (such as OpenAI's bundled Codex `browser` and `chrome` plugins, whose hooks call `node_repl` from `~/.codex/config.toml`) shows **Needs your settings** until you migrate those settings too; its page offers a button for that. A plugin you switched off in Claude Code (`enabledPlugins`) or Codex (`enabled = false`) is listed, and its page says so; **Migrate all** leaves it out and does not count it. You can still migrate it on its own, which turns it on in DSH.

## A plugin's page

A plugin's page says what it is, how many of its parts work in DSH, and lists them by kind: skills, commands, agents, MCP servers, hooks, code, interface. Each part says what it does, how to use it (`/commit`), and why it doesn't fully run where it doesn't. Switch single parts off, **Retry** a part that failed to start, sign in to a remote MCP server that needs it, or **Configure** the options a plugin asks for. **Remove**, in the plugin's menu, undoes its migration.

A part that needs something from DSH (a browser, the desktop, a status line) says who provides it here, or that nothing does, with the same button as on **Capabilities**. A part such a provider stands in for reads **Provided**: what ran is the provider, not the part. A server that only works inside its app, such as the `node_repl` of the Codex app's `browser`, `chrome` and `unified-computer-use` plugins, reads **Only in the Codex app**, says why, and names the capability that replaces it; **Start it anyway** starts it all the same, and the page warns that calls needing the app may fail. A connector OpenAI hosts (a Codex plugin's `.app.json`) lists each service it reaches with its official MCP server, to add in DSH instead.

![A plugin's page: claude-hud migrated, its skill and its status line, which shows once the plugin's own setup has put it in your Claude Code settings](../assets/plugin.en.jpg)

A migrated plugin follows the harness that installed it. Claude Code and Codex put each new version of a plugin in a folder of its own and may delete the old one. When the harness updates a plugin, Harness Forge moves the migrated plugin to the new version's folder the next time DSH starts or this page loads, and the parts you switched off stay off. The plugin's page then shows **Updated by Codex from 1.0 to 1.1**, or by Claude Code.

When the harness no longer runs a migrated plugin, nothing of it runs in DSH either. That covers a plugin you uninstalled or switched off in the harness, and one an earlier Harness Forge migrated from the harness's folders that the harness never installed (a marketplace offer, or a Codex plugin read as a Claude Code one). The plugin stays listed with the reason. Choose **Keep** to keep it as your own copy: it runs from the folder it is in and no longer follows the harness. Choose **Remove** to remove it. A plugin you migrated while it was switched off in its harness keeps running. When a harness's own record can't be read in full (malformed, or caught while the harness writes it), nothing changes for the plugins migrated from it: Diagnostics says which record, and it is read again at the next load. A plugin whose folder is gone shows every part as an error, saying so.

After DSH starts, migrated plugins take a moment to be applied again, about a second each. Until they all are, the overview shows **Applying migrated plugins: N of M done…** and the list fills in by itself.

The same plugin installed in several harnesses (many repositories ship one plugin for Claude Code and Codex) is listed once, under the harness whose copy runs best here: the most parts that work, then the newer version. Its page names the other harnesses under its name and lists every copy under **Other copies**, with how many of its parts work here; **Use this copy** switches to another one. A plugin already migrated then moves to that copy, after you confirm, keeping the parts you switched off, the servers you started anyway, its options, its command names and its data folder. Its MCP servers can get another name in DSH (a Claude Code plugin's server is `plugin_<plugin>_<server>`, another harness's keeps its own name), and so can their tools: the page says so before you confirm. It is migrated once, so its hooks run once and its skills keep their names. Plugins that only look alike (the same name, some parts in common) are kept apart, and each says so. A skill or MCP server that is in several places, such as the same skill in `~/.claude/skills`, `~/.codex/skills` and `~/.agents/skills` (which DSH loads itself), or the same server in `~/.claude.json` and `~/.codex/config.toml`, is mounted once: the other copies show where it comes from. Two skills count as the same when their name and their files are; a server, when it has the same name in DSH, starts the same way and allows the same tools. A plugin's server and your own server of the same name keep both: DSH names a Claude Code plugin's server `plugin_<plugin>_<server>`, and skills and hooks call its tools by that name.

When you uninstall a plugin from one harness while another harness still has it, the migrated plugin goes on from the other harness's copy, keeping the parts you switched off. If an earlier Harness Forge migrated the same plugin from two harnesses, the overview offers to merge them, and the dialog says what merging removes: the other copy, and any part only it has. Nothing is merged until you choose to; merging keeps your options, and a part stays on if it was on in either copy. **Not now** hides the offer until the page is opened again.

![Merging a plugin migrated twice: the copy kept, the copy removed, and that nothing is lost](../assets/merge.en.jpg)

## Get plugins from the internet

You don't need Claude Code, Codex or any other of these agents installed to use their plugins. Open **Get plugins**, paste one of these into the field and press **Open**:

| You paste | What it is |
| --- | --- |
| `owner/repo`, `owner/repo@v2`, `https://github.com/owner/repo` | A GitHub repository: a Claude Code, Codex, Cursor or Copilot CLI marketplace, or a single plugin |
| `https://github.com/owner/repo/tree/main/plugins/x` | One plugin inside a larger repository |
| Any git URL (`https://…`, `git@host:path`, `ssh://…`), optionally with `#ref` | A marketplace or plugin on another git host |
| `https://example.com/marketplace.json` | A marketplace file on a website, also a Kimi Code catalogue. Its plugins must point at their own repositories or zip files, because the website has no other files |
| `opencode-wakatime`, `@scope/name@1.2.0` | An OpenCode plugin on npm |
| A folder path | A marketplace or plugin already on disk |

![Get plugins: the field, the marketplaces as cards, and a marketplace already on this computer](../assets/get-plugins.en.webp)

These marketplaces are listed as cards, ready to open. Each one is fetched only when you open it:

- `claude-plugins-official` (`anthropics/claude-plugins-official`) and `claude-community` (`anthropics/claude-plugins-community`): [Anthropic's official and community marketplaces](https://code.claude.com/docs/en/plugins/anthropic-marketplaces)
- `anthropic-agent-skills` (`anthropics/skills`) and `knowledge-work-plugins` (`anthropics/knowledge-work-plugins`): Anthropic's topic marketplaces
- `openai-curated` (`openai/plugins`): OpenAI's [Codex plugins](https://developers.openai.com/codex/plugins/build)
- `cursor-plugins` (`cursor/plugins`): [Cursor's official marketplace](https://github.com/cursor/plugins), about 500 plugins
- `awesome-copilot` (`github/awesome-copilot#marketplace`) and `copilot-plugins` (`github/copilot-plugins`): Copilot CLI's built-in marketplace and GitHub's own [Copilot plugins](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#copilot-plugin-marketplace-alias-marketplaces-subcommands). `awesome-copilot` is read from its `marketplace` branch, where its plugins' files are; on `main` a plugin folder has only its `plugin.json`

An opened marketplace lists its plugins with a search and its categories; plugins already installed or migrated are marked. Press **Install** on a plugin. Harness Forge fetches it and asks you to confirm in a dialog before it installs anything. The dialog lists where the plugin comes from (with a link), the exact commit or version, and every part with whether it works in DSH. It also lists the parts that would run code with your permissions (hooks with their events, MCP servers with their commands, shell lines in commands or skills, status line and other scripts, code plugins) and says for each whether it runs in DSH once installed or runs nothing until you build an adapter, which would run its own code. Confirm, and the plugin appears in the list like any other.

![The install dialog: where the plugin comes from, its commit, its parts, and that nothing in it runs code](../assets/confirm.en.jpg)

- **Where files go.** Downloads go into Harness Forge's own folder, `<profile>/.harness-forge/data/remote/`. Nothing is written into `~/.claude`, `~/.codex`, OpenCode's configuration or your DSH profile's configuration. Each install keeps its own copy, pinned to the commit it was fetched at.
- **git or not.** With git installed, Harness Forge makes a shallow clone; for a plugin in a subfolder it is also sparse. Without git, which is common on Windows, GitHub repositories are downloaded as an archive over HTTPS. Other git hosts need git.
- **Updates.** Under **Installed through Get plugins**, press **Check for updates**. It compares each plugin's commit (or npm version) with what its source points at now; a plugin with an update says so here and on its own page. **Update** fetches exactly the revision the check found and shows it for confirmation, like an install: what's new or changed, and whether it runs code. Only then is it applied, and parts you switched off stay off.
- **Removal.** Open the plugin and choose **Remove** in its menu; its downloaded files are deleted with it.
- **Proxies.** Harness Forge, git and npm use the proxy in `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY`, minus the hosts in `NO_PROXY`. Through a proxy, Harness Forge reaches only GitHub (`github.com`, `codeload.github.com`, `api.github.com`, `raw.githubusercontent.com`, `objects.githubusercontent.com`), npm's registry (`registry.npmjs.org`) or yours, and the hosts of sources you paste. A marketplace that points elsewhere is refused, with the host named. The same holds behind a proxy with fake-IP DNS (mihomo/Clash Meta, sing-box or Surge in TUN mode, which answer host names with `198.18.x.x` addresses): there, a marketplace entry on another host is refused with a message naming fake-IP DNS. Paste that source yourself, or give the host a DIRECT rule in the proxy. **Diagnostics** says when it detects such a proxy.
- **Not supported.** Marketplace entries that run a command (`"source": "command"`) are listed but can't be installed, since that would run a command from the marketplace on your computer. The same goes for zip archives in the ZIP64 format.

The marketplaces your harnesses added (Claude Code's `known_marketplaces.json`, Codex's local `[marketplaces]`) are listed under **Added by your other agents**. Their plugins are never migrated with **Migrate all**: open one and install the plugins you want, each after the same confirmation as above, which shows its parts and what runs code. Harness Forge installs its own copy, taken when the confirmation opens; the marketplace's folder stays as your harness keeps it. The field also opens any other marketplace folder already on disk. To use a plugin folder where it is, without a copy, choose **Add a plugin folder from this computer**.

## Capabilities

What your plugins need from DSH beyond their own files: a browser to operate, the desktop, a status line, language servers, the names of DSH's tools, the online services a connector reaches. Each is added once and used by every plugin that needs it. A row says what the capability is for, which plugins need it (each a link to its page), who provides it here, and the one thing to do:

| The row says | What you do |
| --- | --- |
| Provided by … | Nothing; **Remove** for a provider Harness Forge installed |
| Can be added | **Add …** installs the provider, after a dialog that says what it can do and what you agree to (computer use: the model can see and operate every window); **Get …** opens Get plugins with the plugin filled in |
| Off | **Turn on in DSH** says where DSH's own switch is, such as Plugins › Built-in plugin settings › Computer use |
| Nothing provides it yet | **Fill with AI** writes one provider in a creation-mode session, for every plugin that needs it |
| Not available here | Nothing can provide it on this system |

Open a row to see what exactly gets installed and by whom, what you agree to, what this computer lacks for it, and the parts that need it. The status line and language servers are provided by Harness Forge itself; an adapter you install for one of them takes over while it runs.

**Online services** lists each service a connector OpenAI hosts reaches (Linear, GitHub, Notion…) with its official MCP server: the address to copy, a link to the service's page about it, and whether you added it already. Add it in DSH (Plugins › Connectors) and sign in there.

**Parts that need their own adapter** lists every other part that cannot fully run in DSH, and why, grouped by what is missing (with the plugins that need it) or by plugin. Where an adapter could do it, **Fill with AI** starts a creation-mode session that writes the adapter and opens it right away; the part shows **In progress** until the agent has verified the adapter, then **Done — verified**. **View task** shows what the AI is given first. See [porting](porting.md).

![Capabilities: browser control and computer use can be added, the status line comes with Harness Forge](../assets/capabilities.en.jpg)

## Import sessions, Settings, Diagnostics

| Page | What it is for |
|---|---|
| Import sessions | Import Claude Code, Codex and OpenCode sessions as DSH sessions and open them at once to continue them in DSH. A tab per harness, a search, the sessions grouped by the folder they ran in; choose several and import them together, with **Stop**. Importing one again opens the session it became. Opening one asks DSH to know it again (in the workspace of its folder, live), and takes it out of DSH's archive if you had archived it there; if DSH offers no way to do that, the page says the session is archived. Codex subagent threads are not listed, except one an earlier version imported: that copy stays listed, as imported, with **Open session**. An earlier version gave a Codex thread and its forks one session id. Such a session is taken for a thread when it was created at the same time. If other threads created at that time share the id, every turn must also match: what you said and the assistant's answer. Of those threads, exactly one may match in full. A thread whose turns differ is imported as new. When none matches in full (one only begins like the other) or several do, the row offers both: **Open existing** or **Import as new**. While [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) is installed, this page points to its **Import sessions** button in the sidebar instead |
| Settings | The folders searched for plugins, with what was found in each (add or remove one; it is saved at once; the folders Harness Forge looks in by itself that are not on this computer are behind one line), whether to look again when the page opens, which CLAUDE.md / AGENTS.md files are added to new sessions, whether a plugin's status line shows under the message box, and the folders you trusted |
| Diagnostics | Whether everything started, what failed (with **Retry** where a part can start again), the shell hooks run in, Bun, and the Harness Forge, DSH and Node.js versions. **Copy report** copies them as Markdown for a bug report, without your home folder or secrets; **Open an issue** starts one with it |

![A Claude Code session imported into DSH and continued](../assets/continue-session.jpg)

**Works well with dsh-chat-import.** For more sources (40+ agents) and options, install [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import): **Install** on the line at the top of Import sessions asks first, then installs it through DSH's plugin manager; the line can be hidden. Without the plugin manager, run `dsh plugin --profile web add dsh-chat-import`.

## In a conversation

The model can use Harness Forge directly through its tools: `harness_status`, `harness_discover`, `harness_capabilities`, `harness_scan`, `harness_plan`, `harness_install` and `harness_mcp_login`. A bundled skill, `harness-forge`, tells it when to use them. You can also type:

```text
/harness status | list | roots
/harness scan <path> [source] | plan <path> [source] | import <path> [source]
/harness undo <receipt-id> | remove <plugin-id> | login <server>
```

## Configuration

All optional. The main row (`harness-forge`):

| Field | Meaning |
|---|---|
| `modelAliases` | Which model a Claude alias (`haiku`, `sonnet`, `opus`) runs on, as `provider/model`. Without an entry the session's model is used |
| `preload` | Plugin folders migrated at startup |
| `debug` | Write lifecycle diagnostics to `debug.log` next to Harness Forge's state (`<profile>/.harness-forge/`) |

The skills row (`harness-forge-skills`) takes `skillRoots`: extra folders scanned for `SKILL.md` skills. Every skill in such a folder is served as it is, without import or review. An imported plugin's skills are different: only the skills that were imported and are switched on are served, even when other skills sit in the same folder.

```yaml
- id: harness-forge
  config:
    modelAliases:
      opus: deepseek-official/deepseek-flash
- id: harness-forge-skills
  config:
    skillRoots: [/home/me/shared-skills]
```

## Safety

Migrated hooks, MCP servers and plugin code run with your permissions, as they do in their original harness. Migrate only plugins you trust. The same goes for plugins from the internet: check the source and contents in the confirmation before you install.
