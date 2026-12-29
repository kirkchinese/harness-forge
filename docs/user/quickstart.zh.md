# 快速开始

[English](quickstart.md) · 中文

## 安装

要求：DSH 0.2.2-rc.3 或更新、Node.js 22.19+ 或 24+。Windows 上运行 hook 需要 Git Bash（随 Git for Windows 安装），与 Claude Code 相同。OpenCode 代码插件需要 Bun：优先用 `PATH` 上或 `~/.bun` 里的，没有的话 Harness Forge 会在第一次用到时装一份到自己的数据目录（也可以用 `BUN_PATH` 指定 Bun 可执行文件）。Claude Code 的 mods（hooks 模块）用 rolldown 打包，同样在第一个 mod 加载时由 Harness Forge 用 npm 装到自己的数据目录。

在 DSH 里打开 **插件 › 添加插件**，输入 `@kirkchinese/harness-forge`（或这个仓库的地址 `https://github.com/kirkchinese/harness-forge`），点 **安装**，再点 **立即启用**。它会装进你正在使用的 profile，不用重启。DSH 用 pnpm 下载插件：页面提示没有找到时，运行一次 `npm install -g pnpm`，再点 **安装**（桌面版自带）。

![安装步骤：① 点左边的“插件”，② 点右上角的“添加插件”，③ 填 @kirkchinese/harness-forge，④ 点“安装”](../assets/install.zh.webp)

也可以在终端里装到 `dsh web` 使用的主 profile：

```sh
dsh plugin --profile web add @kirkchinese/harness-forge
```

正在运行的 DSH 几秒后会自动加载它。要装到其他 profile，把 `web` 换成它的名字；桌面版只能通过 **插件 › 添加插件** 安装。其他方式、更新、卸载和装不上时怎么办，见 [README](../../README.zh.md#安装)。

之后 DSH 侧边栏里会出现 **Harness Forge**。工作台跟随 DSH 的语言（中文或英文）。

## 页面

页面的布局和 DSH 自己的“插件”页一样。左边是插件及其各部分的搜索、各个页面（**总览**、**获取插件**、**导入会话**、**能力**，底部是 **设置** 和 **诊断**），以及找到的所有插件和设置：先列 **已在 DSH 中** 的，再列 **未迁移** 的。右边是打开的内容。窗口较窄时两边轮流显示，顶部的箭头回到列表。

![总览：有多少已在 DSH 中运行，每个工具一行并带“全部迁移”，左边是插件列表](../assets/overview.zh.jpg)

**总览** 说明这台电脑上的内容有多少已经在 DSH 中运行，列出等你处理的事（要信任的文件夹、要登录的服务、启动失败的部分、要合并的插件），有能力可以添加时点出最多插件在等的那一项，并为每个工具（Claude Code、Codex、OpenCode、Gemini CLI、Cursor、GitHub Copilot CLI、Kimi Code）列一行，写明找到了什么，带 **全部迁移** 按钮：

- **你自己的设置**：`~/.claude` 和 `~/.codex` 下的技能、命令、智能体、MCP 服务、hook 和设置；`~/.config/opencode`（以及 `OPENCODE_CONFIG`、`OPENCODE_CONFIG_DIR` 指向的位置）里的智能体、命令、技能、MCP 服务和 `AGENTS.md`；`~/.gemini/settings.json`、`~/.cursor/mcp.json`、`~/.copilot/mcp-config.json`、`~/.kimi-code/mcp.json` 里的 MCP 服务，以及它们旁边的技能和智能体（Cursor 和 Gemini CLI 还有命令），还有它们给每个会话加的指令（`~/.gemini/GEMINI.md`、`~/.kimi-code/AGENTS.md`、`~/.copilot/copilot-instructions.md`）。DSH 用不了的部分（比如它们的 hook）也会列出，并写明原因；
- **每个已安装的插件**：它的每个部分标为 **可用**、**部分可用** 或 **无法使用**，并写明原因。迁移前这是根据插件文件做的预计；实际运行过之后，这个部分会标为已核对。

这里只列出你在原工具里真正安装过的插件：Claude Code 的 `installed_plugins.json` 里用户范围（user scope）的安装、Codex 的 `config.toml` 中 `[plugins]` 列出的，以及 OpenCode 的 `~/.config/opencode/plugins`（或 `plugin`）文件夹下直接放着的插件文件和插件包、`~/.config/opencode/opencode.json(c)` 里配置的插件包；`~/.gemini/extensions` 里的扩展、`~/.cursor/plugins/local` 里的插件、Copilot CLI 放在 `~/.copilot/installed-plugins` 的插件，以及 Kimi Code 复制到 `~/.kimi-code/plugins/managed` 的插件。Cursor 从插件市场安装的插件找不到：Cursor 没有说明它们放在哪里。Copilot CLI 和 Kimi Code 没有公开它们在哪里记录插件是否关闭，所以这些插件都显示为开启。插件市场只是提供、你并没有安装的插件，以及原工具缓存里留下的其他版本，都不会列出；这些插件市场改为列在 **获取插件** 里（见下文）。只为某个项目安装的 Claude Code 插件（`--scope project` 或 `--scope local`）也不列出：它只在那个项目的会话里加载。

点 **全部迁移** 迁移所有尚未迁移的内容，进度条会显示正在迁移哪个插件，**停止** 会在当前这个完成后结束；也可以打开某个插件点 **迁移**。迁移不会改动原工具里的任何东西：插件从原来的安装位置运行。有些插件依赖你自己的设置：插件的 hook 如果调用你设置里的 MCP 服务（例如 OpenAI 随 Codex 附带的 `browser` 和 `chrome` 插件，它们的 hook 调用 `~/.codex/config.toml` 里的 `node_repl`），在你把这些设置也迁移过来之前会显示 **需要你的设置**；它的插件页有一个按钮可以直接迁移。在 Claude Code（`enabledPlugins`）或 Codex（`enabled = false`）里关掉的插件仍会列出，插件页会说明；**全部迁移** 不会带上它，也不计入数量。你仍可以单独迁移它，这会让它在 DSH 里启用。

## 插件页

插件页说明插件是什么、有几个部分能在 DSH 中使用，并按类型（技能、命令、智能体、MCP 服务、hook、代码、界面）列出各部分。每个部分写明它做什么、怎么用（`/commit`），以及不能完整运行时的原因。可以关闭单个部分，对启动失败的部分点 **重试**，为需要登录的远程 MCP 服务登录，或者用 **配置** 填写插件要求的选项。插件菜单里的 **移除** 会撤销它的迁移。

需要 DSH 提供某种能力（浏览器、桌面、状态行）的部分，会写明这里由谁提供，或者没有谁能提供，并带上和 **能力** 页一样的按钮。由提供者代为完成的部分显示 **已提供**：实际运行的是提供者，而不是这个部分本身。只能在自己应用里用的服务，例如 Codex 应用的 `browser`、`chrome`、`unified-computer-use` 插件里的 `node_repl`，会显示 **只能在 Codex 应用里用**，说明原因，并写出可以替代它的能力；**仍然启动** 会照样启动它，页面会提醒需要该应用的调用可能失败。OpenAI 托管的连接器（Codex 插件的 `.app.json`）会列出它连接的每个服务及其官方 MCP 服务器，可以改在 DSH 里添加。

![插件页：已迁移的 claude-hud，它的技能和状态行；插件自带的设置把状态行写进你的 Claude Code 设置后，状态行才会显示](../assets/plugin.zh.jpg)

已迁移的插件会跟随安装它的原工具。Claude Code 和 Codex 会把插件的每个新版本放进单独的文件夹，并可能删掉旧的。原工具更新了插件后，下次 DSH 启动或这个页面加载时，Harness Forge 会把已迁移的插件移到新版本的文件夹，你关掉的部分保持关闭。插件页随后显示 **已随 Codex 从 1.0 更新到 1.1**（或随 Claude Code）。

原工具不再运行某个已迁移的插件时，它在 DSH 里也不再运行。这包括你在原工具里卸载或关掉的插件，也包括早期版本的 Harness Forge 从原工具文件夹里迁移、但原工具从未安装过的插件（插件市场只是提供的插件，或者被当成 Claude Code 插件读取的 Codex 插件）。这样的插件仍会列出并写明原因。选 **保留** 会把它留作你自己的副本：它从现在所在的文件夹运行，不再跟随原工具。选 **移除** 会移除它。如果你迁移时插件在原工具里本来就是关闭的，它会继续运行。原工具自己的记录读不完整时（格式有误，或正赶上原工具在写它），从它迁移来的插件一律不变：“诊断”会说明是哪份记录，下次加载时再读。文件夹已经不在的插件，每个部分都显示为错误，并说明这一点。

DSH 启动后，已迁移的插件要重新应用一遍，每个大约一秒。全部完成之前，总览会显示 **正在应用已迁移的插件：已完成 N / M…**，列表会自己补全。

同一个插件装在好几个原工具里时（很多仓库为 Claude Code 和 Codex 各发一份），只列一次，放在这里运行得最好的那份所在的原工具下：能用的部分最多，其次版本更新。插件页会在名字下面写出其他原工具，并在 **其他副本** 里列出每一份及其在这里能用的部分数；**改用这份** 可以换成另一份。已经迁移的插件确认后会换到那一份，你关掉的部分、仍然启动的服务、它的选项、命令名和数据文件夹都保留。它的 MCP 服务在 DSH 里可能换个名字（Claude Code 插件的服务叫 `plugin_<插件>_<服务>`，其他原工具的保留原名），工具名也跟着变：确认之前页面会说明。它只迁移一次，所以 hook 只运行一次，技能名字也不会被加后缀。只是看起来像（同名、有部分相同）的插件分开列出，并各自注明。出现在好几处的技能或 MCP 服务也只挂载一次，例如同一个技能同时在 `~/.claude/skills`、`~/.codex/skills` 和 DSH 自己读取的 `~/.agents/skills` 里，或同一个服务同时配在 `~/.claude.json` 和 `~/.codex/config.toml` 里：其余几份会注明它由哪里提供。技能的名字和文件都相同才算同一个；服务则要在 DSH 里的名字、启动方式和允许的工具都相同。插件里的服务和你自己配的同名服务会都保留：DSH 把 Claude Code 插件的服务命名为 `plugin_<插件>_<服务>`，技能和 hook 按这个名字调用它的工具。

如果你在一个原工具里卸载了插件，而另一个原工具里还有，已迁移的插件会改用另一个原工具的那份继续运行，你关掉的部分保持关闭。如果早期版本的 Harness Forge 把同一个插件从两个原工具各迁移了一次，总览会提议合并，对话框会说明合并会去掉什么：另一份，以及只有它才有的部分。你不点就不会合并；合并保留你的选项，某个部分只要在任一份里开着，合并后就开着。**暂不** 会把提议藏起来，直到下次打开这个页面。

![合并迁移了两次的插件：保留哪一份、移除哪一份，以及不会丢失任何部分](../assets/merge.zh.jpg)

## 从网络获取插件

不用安装 Claude Code、Codex 或其他这些智能体，也能使用它们的插件。打开 **获取插件**，在输入框里粘贴下面任意一种，然后点 **打开**：

| 粘贴的内容 | 含义 |
| --- | --- |
| `owner/repo`、`owner/repo@v2`、`https://github.com/owner/repo` | GitHub 仓库：Claude Code、Codex、Cursor 或 Copilot CLI 的插件市场，或单个插件 |
| `https://github.com/owner/repo/tree/main/plugins/x` | 大仓库里的某一个插件 |
| 任意 git 地址（`https://…`、`git@host:path`、`ssh://…`），可加 `#ref` | 其他 git 托管站点上的插件市场或插件 |
| `https://example.com/marketplace.json` | 网站上的市场文件，也可以是 Kimi Code 的目录；网站上没有其他文件，所以其中的插件必须指向各自的仓库或 zip 文件 |
| `opencode-wakatime`、`@scope/name@1.2.0` | npm 上的 OpenCode 插件 |
| 文件夹路径 | 已在磁盘上的插件市场或插件 |

![获取插件：输入框、以卡片列出的插件市场，以及这台电脑上已有的插件市场](../assets/get-plugins.zh.webp)

下面这些插件市场以卡片列出，点开时才会获取：

- `claude-plugins-official`（`anthropics/claude-plugins-official`）和 `claude-community`（`anthropics/claude-plugins-community`）：[Anthropic 的官方与社区插件市场](https://code.claude.com/docs/en/plugins/anthropic-marketplaces)
- `anthropic-agent-skills`（`anthropics/skills`）和 `knowledge-work-plugins`（`anthropics/knowledge-work-plugins`）：Anthropic 的专题插件市场
- `openai-curated`（`openai/plugins`）：OpenAI 的 [Codex 插件](https://developers.openai.com/codex/plugins/build)
- `cursor-plugins`（`cursor/plugins`）：[Cursor 的官方市场](https://github.com/cursor/plugins)，约 500 个插件
- `awesome-copilot`（`github/awesome-copilot#marketplace`）和 `copilot-plugins`（`github/copilot-plugins`）：Copilot CLI 内置的市场和 GitHub 自己的 [Copilot 插件](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#copilot-plugin-marketplace-alias-marketplaces-subcommands)。`awesome-copilot` 从它的 `marketplace` 分支读取，插件的文件在那里；`main` 分支上的插件文件夹只有 `plugin.json`

打开的插件市场会列出其中的插件，可以搜索、按分类筛选；已安装或已迁移的插件会标出来。在插件上点 **安装**，Harness Forge 会先获取插件，并弹出对话框请你确认，确认之前不会安装任何东西。对话框会列出插件的来源（带链接）、确切的提交或版本，以及每个部分是否能在 DSH 中使用。它还会列出会以你的权限运行代码的部分（hook 及其事件、MCP 服务及其命令、命令或技能里的 shell 行、状态行等脚本、代码插件），并说明每个部分安装后会在 DSH 中运行，还是在你制作适配器之前什么都不运行（适配器会运行它自己的代码）。确认后，插件会像其他插件一样出现在列表里。

![安装对话框：插件来源、提交、包含的部分，以及其中没有会运行代码的内容](../assets/confirm.zh.jpg)

- **文件存放位置。** 下载的内容放在 Harness Forge 自己的目录 `<profile>/.harness-forge/data/remote/`，不会写入 `~/.claude`、`~/.codex`、OpenCode 的配置或 DSH 配置文件。每次安装都保留一份自己的副本，并固定在获取时的提交上。
- **有没有 git。** 装了 git 时，Harness Forge 会做浅克隆；如果插件在子目录里，还只检出那个子目录。没有 git 时（Windows 上很常见），GitHub 仓库会通过 HTTPS 下载压缩包；其他 git 托管站点需要 git。
- **更新。** 在 **通过“获取插件”安装** 下点 **检查更新**，它会把每个插件的提交（或 npm 版本）与来源当前指向的版本比较；有更新的插件会在这里和它自己的插件页上说明。**更新** 会获取检查时找到的那个版本，先像安装一样请你确认（显示哪些部分是新增的、哪些有改动，以及它是否会运行代码），确认后才应用，你关掉的部分保持关闭。
- **移除。** 打开插件，在它的菜单里选 **移除**，它下载的文件会一并删除。
- **代理。** Harness Forge、git 和 npm 都会使用 `HTTPS_PROXY`、`HTTP_PROXY` 或 `ALL_PROXY` 中的代理，并跳过 `NO_PROXY` 中的主机。通过代理时，Harness Forge 只访问 GitHub（`github.com`, `codeload.github.com`, `api.github.com`, `raw.githubusercontent.com`, `objects.githubusercontent.com`）、npm 官方仓库（`registry.npmjs.org`）或你配置的仓库，以及你粘贴的来源所在的主机。插件市场如果指向其他主机，会被拒绝，并给出主机名。在启用 fake-IP DNS 的代理后面（TUN 模式下的 mihomo/Clash Meta、sing-box、Surge，会把主机名解析成 `198.18.x.x` 地址）也是一样：插件市场条目指向其他主机时会被拒绝，提示里会说明是 fake-IP DNS。请自己粘贴那个来源，或者在代理里给该主机加一条 DIRECT 规则。检测到这种代理时，**诊断**页会说明。
- **不支持的内容。** 需要运行命令的市场条目（`"source": "command"`）会列出但不能安装，因为那会在你的电脑上运行市场提供的命令。ZIP64 格式的 zip 压缩包同样不支持。

原工具添加过的插件市场（Claude Code 的 `known_marketplaces.json`、Codex 的本地 `[marketplaces]`）列在 **其他工具添加过的** 下。其中的插件不会随 **全部迁移** 一起迁移：打开市场后，按需逐个安装，每次安装都会先经过上面同样的确认，列出插件包含的部分以及哪些会运行代码。Harness Forge 安装的是打开确认界面时复制的一份副本，插件市场的文件夹保持原工具管理的样子。输入框也可以打开其他已在磁盘上的插件市场文件夹。想让插件文件夹留在原处使用、不复制，选 **添加这台电脑上的插件文件夹**。

## 能力

你的插件在自身文件之外需要 DSH 提供的东西：可以操作的浏览器、桌面、状态行、语言服务器、DSH 里工具的名字、连接器连接的在线服务。每一项装一次，所有需要它的插件共用。每一行写明这项能力是做什么的、哪些插件需要它（每个都能点开插件页）、这里由谁提供，以及要做的那一件事：

| 这一行显示 | 你要做的 |
| --- | --- |
| 由 … 提供 | 不用做什么；Harness Forge 装的提供者可以 **移除** |
| 可以添加 | **添加 …** 会安装提供者，之前的对话框会说明它能做什么、你同意了什么（电脑操作：模型能看到并操作每个窗口）；**获取 …** 会打开“获取插件”并填好插件 |
| 已关闭 | **在 DSH 里打开** 会说明 DSH 自己的开关在哪里，例如“插件 › 内置插件设置 › 电脑操作” |
| 还没有提供者 | **用 AI 补上** 会开一个创造模式的会话，写一个提供者，所有需要它的插件都用它 |
| 这里用不了 | 在这个系统上没有谁能提供 |

展开一行可以看到具体会装什么、由谁提供、你同意了什么、这台电脑缺少什么，以及需要它的部分。状态行和语言服务器由 Harness Forge 自己提供；你为其中一项装了适配器时，适配器运行期间由它接手。

**在线服务** 列出 OpenAI 托管的连接器连接的每个服务（Linear、GitHub、Notion……）及其官方 MCP 服务器：可以复制的地址、服务自己的说明页链接，以及你是否已经添加。在 DSH 里添加（插件 › 连接器）并在那里登录。

**需要专门适配器的部分** 列出其余所有无法在 DSH 里完整运行的部分及原因，可以按缺少的东西分组（并列出需要它的插件），也可以按插件分组。能用适配器解决的，点 **用 AI 补上** 会直接开一个创造模式的会话来编写适配器并打开它；在智能体验证适配器之前，这个部分显示 **进行中**，验证之后显示 **已完成 — 已验证**。**查看任务** 会先显示交给 AI 的任务。见 [移植](porting.zh.md)。

![“能力”页：浏览器控制和电脑操作可以添加，状态行由 Harness Forge 自带](../assets/capabilities.zh.jpg)

## 导入会话、设置、诊断

| 页面 | 用途 |
|---|---|
| 导入会话 | 把 Claude Code、Codex、OpenCode 的会话导入为 DSH 会话，导入后可以立即打开，在 DSH 里接着聊。每个工具一个标签页，可以搜索，会话按所在文件夹分组；可以选中多个一起导入，中途可以 **停止**。再次导入同一个会话会打开之前导入的那个。打开时会让 DSH 重新认得这个会话（放进它所在文件夹的工作区，并让它处于可用状态），如果你在 DSH 里归档过它，会先把它移出归档；DSH 没有提供移出归档的办法时，页面会明确说它已归档。Codex 的子智能体线程不会列出，但旧版本导入过的那一份会继续列出，标为已导入，并有 **打开会话** 按钮。旧版本给 Codex 线程和它的分叉用的是同一个会话 id。这样的会话要和线程的创建时间相同，才算是这个线程。如果还有同一时间创建的别的线程共用这个 id，还要逐轮对比你说的话和助手的回答，全部一致才算，而且这些线程里只能有一个完全一致。对比出不同的线程会作为新会话导入。没有一个完全一致（一方只是另一方的开头），或者有好几个都完全一致时，这一行同时提供 **打开已有会话** 和 **作为新会话导入**。装有 [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) 时，这个页面改为指向侧边栏里它的 **导入会话** 按钮 |
| 设置 | 查找插件的文件夹以及每个文件夹里找到了什么（可以添加或移除，立即保存；Harness Forge 默认会查看、但这台电脑上没有的文件夹收在一行里）、打开本页时是否重新查找、哪些 CLAUDE.md / AGENTS.md 文件会加入新会话、插件的状态行是否显示在输入框下面，以及你信任过的文件夹 |
| 诊断 | 是否都正常启动、哪里出了问题（能重新启动的部分带 **重试**）、hook 使用的 shell、Bun，以及 Harness Forge、DSH 和 Node.js 的版本。**复制报告** 把这些复制成 Markdown，用于报告问题，不含你的主目录和密钥；**提交 issue** 会带着它新建一个 issue |

![导入 DSH 后接着聊的 Claude Code 会话](../assets/continue-session.jpg)

**搭配 dsh-chat-import。** 想导入更多来源（40 多种智能体）、需要更多选项，可以安装 [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import)：“导入会话”页顶部那一行里的 **安装** 会先确认，再通过 DSH 的插件管理器安装；那一行也可以隐藏。没有插件管理器时，运行 `dsh plugin --profile web add dsh-chat-import`。

## 在对话里使用

模型可以通过工具直接使用 Harness Forge：`harness_status`、`harness_discover`、`harness_capabilities`、`harness_scan`、`harness_plan`、`harness_install` 和 `harness_mcp_login`。随包的 `harness-forge` 技能告诉它何时使用这些工具。你也可以输入命令：

```text
/harness status | list | roots
/harness scan <path> [source] | plan <path> [source] | import <path> [source]
/harness undo <receipt-id> | remove <plugin-id> | login <server>
```

## 配置

全部可选。主行（`harness-forge`）：

| 字段 | 含义 |
|---|---|
| `modelAliases` | Claude 别名（`haiku`、`sonnet`、`opus`）使用哪个模型，写作 `provider/model`。不写时使用会话的模型 |
| `preload` | 启动时自动迁移的插件文件夹 |
| `debug` | 把生命周期诊断写到 Harness Forge 状态旁的 `debug.log`（`<profile>/.harness-forge/`） |

技能行（`harness-forge-skills`）接受 `skillRoots`：额外扫描 `SKILL.md` 技能的文件夹。这类文件夹里的每个技能都会原样提供，不经导入或审核。导入插件的技能则不同：只提供已导入且处于开启状态的技能，即使同一文件夹里还有其他技能。

```yaml
- id: harness-forge
  config:
    modelAliases:
      opus: deepseek-official/deepseek-flash
- id: harness-forge-skills
  config:
    skillRoots: [/home/me/shared-skills]
```

## 安全

迁移来的 hook、MCP 服务和插件代码以你的权限运行，与在原工具里相同。只迁移你信任的插件；从网络安装的插件也一样，安装前请看确认框里的来源和内容。
