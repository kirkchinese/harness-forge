# Porting: Fill with AI

English · [中文](porting.zh.md)

Some parts have no equivalent in DSH, such as a Claude Code monitor or theme (a status line and LSP servers no longer need one: Harness Forge runs them itself). An **adapter** can fill that gap: a small DSH plugin that rebuilds the part in DSH and, wherever it can, calls the original plugin's own code instead of copying it.

Harness Forge does not write adapters itself. It **describes the gap** and hands it to DSH's own creation mode, the agent preset `cordis` (the Plugin Manager's "let the agent create a plugin"). That agent has the dsh-doc skill, runtime inspection and the plugin manager, so it can write, install and check a plugin.

## Capabilities: one provider for every plugin

Many parts do not need an adapter of their own: they need something their host provides. A **capability** is one such thing, with one contract and one provider for every plugin that needs it:

| Capability | Plugins that need it | Provider in DSH, in order |
| --- | --- | --- |
| `status-line` | Claude Code status lines (`statusLine`) | Harness Forge's status line, unless an enabled adapter already draws it |
| `code-intelligence` | Claude Code `lspServers` | Harness Forge's language servers |
| `tool-names` | skills, commands and agents that name Claude Code or Codex tools (`Bash`, `TodoWrite`, `apply_patch`, …) | Harness Forge: a short note after the text with DSH's names, and which tools DSH does not have |
| `computer-use` | Codex's computer-use runtime with desktop surfaces; skills calling `mcp__computer-use__…` | whatever is registered with DSH's computer use: DSH Computer Use (macOS and Windows, a switch under Plugins → Built-in plugin settings), else DSH's experimental Cua Driver provider, published on npm (Linux) |
| `browser-control` | Codex `browser`, `chrome`, and `unified-computer-use` when it controls browsers only; skills calling Claude in Chrome | whatever is registered with DSH's browser use (DSH's experimental Chrome DevTools, Playwright or Stagehand providers, published on npm), else a migrated browser MCP server, else the chrome-devtools-mcp plugin from **Get plugins** |
| `hosted-connector` | Codex app connectors (`.app.json`: Notion, Slack, Linear, …) | the service's own official MCP server, where the service documents one, which you add in DSH (Plugins → Connectors) |

A provider is DSH itself, Harness Forge, an installed adapter that declares the capability, or a plugin you can install from Get plugins. Harness Forge offers that plugin or server and never installs it by itself. While a provider runs, every part that needs the capability shows as provided by it.

Some parts **only work inside their own app**. Codex's `browser`, `chrome` and `unified-computer-use` start a server of the Codex app that accepts calls only from the app's own turns (it checks variables only the app sets, `BROWSER_USE_ACCESS_*`); in DSH every browser action fails with "Cannot verify browser access without the current turn". That check is OpenAI's access control, so Harness Forge never imitates it: it does not start such a server, and these parts say **Only works inside the Codex app**, name the capability, and offer its provider. Their hooks, which only call that server, skip those calls and count for nothing either. Detection can be wrong, and the vendor may lift its check: switch the server's part on to start it anyway. It then reads as working in part, still saying it only works inside its app, and the app's refusal fails it; switch it off to leave it out again. Such a server is read strictly: each failed call counts, and a tool that fails the same way twice in a row marks its part failed, in the server's own words.

**Fill with AI works per capability.** For a part that needs a capability, the task names the capability, its contract, every plugin here that needs it and the check the adapter must pass; the adapter is one package for all of them (`dsh-adapter-<capability>`). It is refused, naming the provider, while one is there already, even switched off or only offered: switch that on or install it instead of writing another.

## How it goes

1. On **Capabilities**, press **Fill with AI** next to a capability nothing provides, or under **Parts that need their own adapter** next to a part. Harness Forge writes the task, starts a new creation-mode session with it as the first message, and opens that conversation. **View task** shows the same task first, if you want to read it.
2. **The agent asks once.** Before it writes anything, it asks a few short questions in one message, each with a default: where to keep the adapter's source (by default `~/dsh-adapters/dsh-adapter-<plugin>-<part>`, under the creation session's working directory, separate from the original plugin), and anything this part leaves open, for example where a status line should show. Reply "ok" to take the defaults. It talks in the language of your DSH interface.
3. **It builds on its own.** It reads the original plugin's files, writes the adapter, reusing the original's code where it can, installs it as a **local plugin** in your current profile and enables it.
4. **It checks before it says done.** It confirms the adapter loaded without errors, tries the behaviour the task names, and calls Harness Forge's `harness_verify_port` tool. Only when that tool reports the part as covered does it report done, with what it saw. Otherwise it fixes and checks again, or says exactly what blocks it.
5. Publishing is up to you. Nothing is published unless you ask, and then only under your own npm scope.

In **Workspace Write**, the agent can write under `~/dsh-adapters` without approval, but Plugin Manager actions still ask each time; choosing **Full access** for that session avoids those prompts.

![Capabilities: what can be added, what is provided, and Fill with AI](../assets/capabilities.en.jpg)

While a port session exists, the part shows **In progress** with **Open conversation**. Once `harness_verify_port` confirmed it, the part moves to **Covered by adapters** and shows **Done — verified**. This survives reloads. If you delete the session before the port is verified, the part offers **Fill with AI** again.

If your profile has no creation mode, Harness Forge says so; use **View task** and copy the task into a session yourself.

To stop offering porting, switch off the **Porting** row in DSH's **Plugins** page.

## How the check works

`harness_verify_port({ pluginId, componentId })`, or `harness_verify_port({ capability })` for a capability, is a tool Harness Forge registers in DSH's global tool registry, so every agent sees it, the creation-mode preset `cordis` included. It reads the installed adapter packages again and reports these checks:

- **declared**: an installed package declares the part in `harnessForge.ports` (or is named for it), or the capability in `harnessForge.provides`. A part that needs a capability, and that no package's `ports` names, is checked as its capability;
- **enabled**: DSH's plugin manager lists that package as a bundle that is switched on and has no load error;
- **loaded**: every plugin row of the bundle is running, with no startup failure;
- **contract** (a capability): the capability's check against the running DSH. `computer-use`: a provider is registered with DSH's computer use (`ctx.computerUse.register`); `browser-control`: a provider is registered with DSH's browser use, or tools to navigate and to take a screenshot are; `code-intelligence`: a tool named `LSP` or `lsp` is registered besides Harness Forge's own `LSP` tool; `status-line`: the package declares a Client plugin (`cordis.client`). `tool-names` and `hosted-connector` take no adapter;
- **paths**: the adapter's JavaScript and TypeScript source (comments and `node_modules` aside) writes no DSH home into the code (`~/.dsh`, `/home/<user>/.dsh`) and lists no `profiles` directory. It finds the common mistake, not every one: a path built at run time from `$DSH_HOME` and the running profile passes.

It answers `covered: true` only when all of them pass, and records the result for the Capabilities page. You can call it yourself in any session.

## What the task contains

The task starts with the working protocol above (ask once, build, check, report), then the part's brief:

- **The original**: name, version, source, root folder on disk, license; the part's entry points and every file of it (absolute paths), the part as Harness Forge read it, and a manifest excerpt.
- **Why Harness Forge cannot run it**: the part's gaps from the assessment.
- **The nearest DSH extension points**, for example Web slots for UI surfaces, tool and agent lifecycle events for hooks, Host plugins that register tools for code. The agent is asked to confirm them with dsh-doc.
- **Where DSH keeps its data**: the DSH home of this session (`$DSH_HOME`, default `~/.dsh`) and the current profile's name and folder, for the agent's checks, with how the adapter finds them at run time (`profileContext`, `$DSH_PROFILE_DIR`, `$DSH_HOME`).
- **Data access rules**: use DSH's runtime services and the context the adapter receives for session and profile data; when a path is truly needed, resolve it at run time from `$DSH_HOME` and the running profile, never a hard-coded home path; never read or list other profiles; read no private file of DSH or another harness beyond what the part needs.
- **Questions for you**: where the source goes, with its default, and the choices this part leaves open.
- **Acceptance criteria**: the original's behaviour happens in a DSH session; the adapter calls the original's own code; it loads without errors and disabling it removes everything it registered; its `package.json` declares `harnessForge.ports`; its README says what it restores and what still differs; `harness_verify_port` reports the part covered, its `paths` check included; the adapter keeps the data access rules.
- **Constraints**: package name `dsh-adapter-<plugin>-<part>`, unscoped, authored in the folder you agreed to; installed as a local plugin in the current profile only; publishing optional, only on request, under your own scope; respect the original's license; no tokens or session data in the adapter.

## How an adapter is recognized

An adapter declares the parts it covers in its `package.json`:

```json
{
  "name": "dsh-adapter-claude-hud-statusline",
  "harnessForge": { "ports": [{ "plugin": "claude-hud", "component": "statusline" }] }
}
```

An adapter that provides a capability declares it instead, and then covers every part of every plugin that needs it:

```json
{
  "name": "dsh-adapter-browser-control",
  "harnessForge": { "provides": ["browser-control"] }
}
```

A package named `dsh-adapter-…` counts for the part it is named for even without the declaration. Once DSH's plugin manager lists it as installed and switched on (the **enabled** check above), the part shows as working through the adapter, and as checked only after it has run. A package that is only present under the profile's `node_modules`, such as a link left behind by a failed install, does not count.

## When the install stalls

Harness Forge itself does not cause this. pnpm 11 in a DSH profile can finish an install and then not exit, once another plugin has put a package with platform-specific binaries (such as `rolldown` or `lightningcss`) in the profile. DSH stops it after 10 silent minutes and reports the install as failed ("pnpm printed nothing for … and was terminated").

Install again: the agent calls `install_bundle` once more, and the second run finishes at once. If DSH was stopped meanwhile, ask any session to install the adapter directory again, or run `dsh plugin --profile <profile> add <adapter directory>` while DSH is stopped.
