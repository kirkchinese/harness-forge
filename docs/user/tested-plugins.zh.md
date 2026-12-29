# 实测可用的插件

[English](tested-plugins.md) · 中文

这一页回答一个问题：**我的插件在 DSH 里能用吗？** 我们用 Harness Forge 在 DSH 里安装、使用并移除了 90 个来自公开仓库的真实插件。**72 个可用，15 个部分可用，1 个只验证了安装，1 个加载不了，1 个没能检查。**

| 结果 | 含义 |
| --- | --- |
| **可用** | 插件带的每样东西都能在 DSH 里加载，检查能试的都试了：技能加载过、命令展开过、智能体按自己的提示词运行过、hook 触发过、语言服务器回答过。 |
| **部分可用** | 大部分可用，但它带的某样东西在 DSH 里没有对应物，或者还没接上。最后一列说明是什么。 |
| **只装上了** | 能干净地安装和移除，但这次检查没有运行它的代码。 |
| **失败** | 它的某个部分在 DSH 里加载不了，页面会说明原因。 |
| **没检查成功** | 检查因插件之外的原因没能完成（这里是下载超时）。 |

看 **可用** 时请连着最后一列一起看：72 个“可用”的插件里，有 9 个这次检查没有启动它们的 MCP 服务（见 [这次检查没有覆盖的](#这次检查没有覆盖的)）。

## 怎么检查的

- **日期：** 2026-12-28
- **Harness Forge：** 当天构建的 0.7.0 候选版，core 和插件都从打包文件安装
- **DSH：** 0.4.0-rc.1 和 0.3.0-rc.5，各跑一遍完整名单；Node.js 22.23.2，Linux，第三方代码只在 Docker 里运行
- **环境：** 每次运行都是一个全新、隔离的 DSH（独立的 `DSH_HOME` 和 `HOME`），电脑上没有 Claude Code、Codex 或其他工具的任何内容
- **做了什么：** 每个插件跑三次简短的会话。第一次，从下面写明的提交的检出安装（OpenCode 插件从 npm 安装），读 Harness Forge 的总览和诊断：每个部分是不是都标为可用，有没有启动失败的？第二次，用一个照剧本说话的“模型替身”把插件带的东西都用一遍：加载每个技能、运行每条命令、启动每个智能体并确认它的提示词送到了、尽量触发每个 hook 事件，并对每个允许启动的 MCP 服务调用一个工具。第三次，把插件移除，检查有没有残留，包括在新会话里。算数的是 DSH 自己的会话日志，不是插件或 Harness Forge 的自我说明。语言服务器插件会在已信任的文件夹里请求一个文件的符号（TypeScript 和 Python，检查环境里装了这两个服务器）。claude-hud 的状态行按它自己技能的说明设置，然后读取。
- **两个 DSH 版本，同一个答案：** 两边结果相同，只有 0.3.0-rc.5 上的一个插件不同：drawio 的服务在启动时 TLS 连接被断开了一次（网络错误，在 0.4.0-rc.1 上正常）。下面的数字取自 0.4.0-rc.1。
- **之后又跑过一次，只在 DSH 0.4.0-rc.1 上：** OpenCode 插件和 claude-hud，Harness Forge 是同一天更晚的候选版（其中一处改动是能认出更多情况下的插件状态行）。OpenCode 的代码打开了，在装有 Bun 1.5.0 的 Docker 里运行，插件从 npm 获取；另外加了两个 OpenCode 插件。每个插件的工具都不带参数调用了一次（工具哪怕拒绝也必须有回应）；opencode-pty 的工具真实驱动。claude-hud 只装了插件（没有迁移你自己的 Claude Code 设置），用它自己的 `hud install` 试了一次，用旧式 `bash -c` 设置又试了一次。
- **之后没有重跑：** 发布前最后的改动经过了 Harness Forge 自己的测试和四个 DSH 版本上的端到端检查，没有再用这份名单跑一遍。

## 汇总

| 工具 | 插件数 | 可用 | 部分可用 | 只装上了 | 失败 | 没检查成功 |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Code | 48 | 43 | 4 | 1 | 0 | 0 |
| Codex | 15 | 10 | 5 | 0 | 0 | 0 |
| OpenCode | 7 | 4 | 1 | 0 | 1 | 1 |
| Gemini CLI | 5 | 4 | 1 | 0 | 0 | 0 |
| Cursor | 5 | 3 | 2 | 0 | 0 | 0 |
| Copilot CLI | 5 | 4 | 1 | 0 | 0 | 0 |
| Kimi Code | 5 | 4 | 1 | 0 | 0 | 0 |
| **合计** | **90** | **72** | **15** | **1** | **1** | **1** |

与第一次完整检查（73 个插件，41 个可用，27 个部分可用，5 个只装上了）相比：没有插件变差。17 个变好：12 个语言服务器插件、claude-hud、chrome-devtools-mcp（Claude Code 和 Gemini CLI 里各一个）、clairvoyance 和 gemini-skills。OpenCode 插件从“只装上了”变成了代码真正运行过的检查（第一次名单上的五个，另外又加了两个）。

## 按工具分的结果

### Claude Code

48 个里 43 个可用。

检查所用的版本：[anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) `c9308d8f85c0`，[obra/superpowers](https://github.com/obra/superpowers) `522986dabe61`，[jarrodwatts/claude-hud](https://github.com/jarrodwatts/claude-hud) `34bd955b6d42`，[blazickjp/arxiv-mcp-server](https://github.com/blazickjp/arxiv-mcp-server) `d9c98930e756`，[jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) `333be5796775`，[ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) `2b6ac5072dec`。

| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| agent-sdk-dev | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 条命令、2 个智能体 | **可用** |  |
| champion-kit | 0.5.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 7 个技能、1 个智能体 | **可用** |  |
| clangd-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| claude-code-setup | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **可用** |  |
| claude-for-manufacturing | 1.0.3 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 17 个技能、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |
| claude-md-management | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能、1 条命令 | **可用** |  |
| claude-security | 0.13.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 6 个技能、17 个智能体、1 组 hook、2 个界面部分、1 个代码模块、1 个其他部分 | **部分可用** | 技能、智能体和 hook 都可用。它的两个“工作流”面板（scan、triage）在 DSH 里没有对应的位置。有四个 hook 事件（PermissionRequest、PostToolUse、PostToolUseFailure、UserPromptExpansion）检查时没有触发。 |
| code-modernization | 1.2.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 13 条命令、8 个智能体、1 组 hook、6 个界面部分、1 个代码模块、1 个其他部分 | **部分可用** | 命令、智能体和 hook 都可用（检查时没有触发它的 StopFailure hook）。它的六个“工作流”面板在 DSH 里没有对应的位置。 |
| code-review | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 条命令 | **可用** |  |
| code-simplifier | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个智能体 | **可用** |  |
| commit-commands | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 3 条命令 | **可用** |  |
| csharp-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| cwc-makers | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 2 个技能、1 条命令 | **可用** |  |
| example-plugin | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 2 个技能、1 条命令、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |
| explanatory-output-style | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 组 hook | **可用** | 它的 hook 触发了。 |
| feature-dev | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 条命令、3 个智能体 | **可用** |  |
| frontend-design | 1.1.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **可用** |  |
| gopls-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| hookify | 0.1.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能、4 条命令、1 个智能体、1 组 hook | **可用** | 它的 hook 触发了。 |
| jdtls-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| kotlin-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| learning-output-style | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 组 hook | **可用** | 它的 hook 触发了。 |
| lua-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| math-olympiad | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **可用** |  |
| math-proof | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 2 个技能、3 个智能体 | **可用** |  |
| mcp-server-dev | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 3 个技能 | **可用** |  |
| mcp-tunnels | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 条命令 | **可用** |  |
| php-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| playground | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **可用** |  |
| plugin-dev | 0.1.2 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 7 个技能、1 条命令、3 个智能体 | **可用** | 它的一个技能（command-development）提到了插件自己没带的文件夹，这是插件本身的问题。 |
| pr-review-toolkit | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 条命令、6 个智能体 | **可用** |  |
| project-artifact | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **部分可用** | 技能能加载，但它靠 Claude Code 自带的 Artifact 工具发布页面，DSH 没有这个工具。 |
| pyright-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 在已信任的文件夹里，语言服务器回答了符号请求。 |
| ralph-loop | 1.0.1 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 3 条命令、1 组 hook | **可用** | 它的 hook 触发了。 |
| receipts | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **部分可用** | 技能能加载，但它靠 Claude Code 自带的 Artifact 工具生成报告，DSH 没有这个工具。 |
| ruby-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| rust-analyzer-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| security-guidance | 2.0.27 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 组 hook | **可用** | 它的 hook 触发了。 |
| session-report | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **可用** |  |
| skill-creator | — · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个技能 | **可用** |  |
| swift-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 检查环境里没有装这个服务器程序；Harness Forge 指出了程序名和安装方法，装好后插件就会启动。 |
| theme-examples | 0.6.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个代码模块 | **只装上了** | 它给 Claude Code 桌面窗口画背景。能安装、能注册，但 DSH 没有这样的窗口，所以没有可以试的东西。 |
| typescript-lsp | 1.0.0 · [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | 1 个语言服务器 | **可用** | 在已信任的文件夹里，语言服务器回答了符号请求。 |
| superpowers | 7.1.0 · [obra/superpowers](https://github.com/obra/superpowers) | 15 个技能、1 组 hook | **可用** | 它的 hook 触发了。 |
| claude-hud | 0.23.0 · [jarrodwatts/claude-hud](https://github.com/jarrodwatts/claude-hud) | 1 个技能、1 个状态行 | **可用** | 跑过插件自己的设置（`hud install`）后，状态行就能画出来，不需要迁移你自己的 Claude Code 设置。光装插件不会自动打开它。claude-hud 0.14 之前写的旧式 `bash -c` 设置也能识别。 |
| arxiv-mcp-server | 0.8.3 · [blazickjp/arxiv-mcp-server](https://github.com/blazickjp/arxiv-mcp-server) | 1 个技能、1 个 MCP 服务 | **可用** | MCP 服务启动了，列出 19 个工具。 |
| drawio | 1.3.4 · [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) | 1 个技能、1 个 MCP 服务 | **可用** | MCP 服务启动了，列出 4 个工具。 |
| chrome-devtools-mcp | 1.17.0 · [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 8 个技能、1 个 MCP 服务 | **可用** | MCP 服务启动了，列出 38 个工具。 |

### Codex

15 个里 10 个可用。

检查所用的版本：[openai/plugins](https://github.com/openai/plugins) `e9ae26d8afef`。

| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| zotero | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 1 个技能 | **可用** |  |
| superpowers | 6.3.0 · [openai/plugins](https://github.com/openai/plugins) | 14 个技能、1 组 hook | **可用** | 它的 hook 没有触发：这次检查不允许运行 Codex 插件的代码。 |
| figma | 2.0.20 · [openai/plugins](https://github.com/openai/plugins) | 12 个技能、4 条命令、1 个 MCP 服务、1 个其他部分 | **部分可用** | 技能和命令可用。它的服务是 OpenAI 在 ChatGPT 和 Codex 里托管的连接器，DSH 里没有东西能替代。插件自带的远程 MCP 服务需要登录，没有启动；Harness Forge 页面会给出该服务的官方服务，可以在 DSH 里自己添加。 |
| vercel | 0.21.4 · [openai/plugins](https://github.com/openai/plugins) | 54 个技能、6 条命令、1 个 MCP 服务、1 个其他部分 | **部分可用** | 技能和命令可用。它的服务是 OpenAI 在 ChatGPT 和 Codex 里托管的连接器，DSH 里没有东西能替代。插件自带的远程 MCP 服务需要登录，没有启动；Harness Forge 页面会给出该服务的官方服务，可以在 DSH 里自己添加。 |
| zoom | 1.0.0 · [openai/plugins](https://github.com/openai/plugins) | 27 个技能、26 条命令、1 个 MCP 服务、1 个其他部分 | **部分可用** | 技能和命令可用。它的服务是 OpenAI 在 ChatGPT 和 Codex 里托管的连接器，DSH 里没有东西能替代。插件自带的远程 MCP 服务需要登录，没有启动；Harness Forge 页面会给出该服务的官方服务，可以在 DSH 里自己添加。 |
| build-macos-apps | 0.1.4 · [openai/plugins](https://github.com/openai/plugins) | 11 个技能、3 条命令 | **可用** |  |
| expo | 1.0.2 · [openai/plugins](https://github.com/openai/plugins) | 13 个技能、1 条命令 | **可用** |  |
| notion | 0.1.7 · [openai/plugins](https://github.com/openai/plugins) | 4 个技能、1 个 MCP 服务、1 个其他部分 | **部分可用** | 技能可用。它的服务是 OpenAI 在 ChatGPT 和 Codex 里托管的连接器，DSH 里没有东西能替代。插件自带的远程 MCP 服务需要登录，没有启动；Harness Forge 页面会给出该服务的官方服务，可以在 DSH 里自己添加。 |
| life-science-research | 1.0.3 · [openai/plugins](https://github.com/openai/plugins) | 50 个技能 | **可用** |  |
| cloudflare | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 9 个技能、2 条命令、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |
| defense-factory | 0.1.98 · [openai/plugins](https://github.com/openai/plugins) | 22 个技能、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |
| build-ios-apps | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 9 个技能、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |
| github | 0.1.12 · [openai/plugins](https://github.com/openai/plugins) | 1 个 MCP 服务、1 个其他部分 | **部分可用** | 它只带了这个连接器。它的服务是 OpenAI 在 ChatGPT 和 Codex 里托管的连接器，DSH 里没有东西能替代。插件自带的远程 MCP 服务需要登录，没有启动；Harness Forge 页面会给出该服务的官方服务，可以在 DSH 里自己添加。 |
| game-studio | 0.1.2 · [openai/plugins](https://github.com/openai/plugins) | 9 个技能 | **可用** |  |
| product-design | 0.1.52 · [openai/plugins](https://github.com/openai/plugins) | 10 个技能 | **可用** |  |

### OpenCode

7 个里 4 个可用。


| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| oh-my-opencode | 5.1.201 · npm `oh-my-opencode` | 16 个技能、5 条命令 | **可用** | 技能和命令可用，它的代码也加载并运行；它不注册工具。 |
| @tarquinen/opencode-dcp | 3.2.2 · npm `@tarquinen/opencode-dcp` | 1 个代码模块 | **没检查成功** | 没有检查成功：它的依赖（体积很大）两次都没能在 180 秒内下载完，所以没有启动。途中发现的一个问题已修复：Bun 被包里声明、但包并不附带的 `workspaces` 卡住；修复用不需要下载的测试验证。 |
| opencode-wakatime | 1.4.0 · npm `opencode-wakatime` | 1 个代码模块 | **可用** | 它的代码在 DSH 里加载并运行，不注册工具。没有观察它的 hook，也没有看没有 WakaTime 账号时它缺什么。 |
| @mohak34/opencode-notifier | 1.4.0 · npm `@mohak34/opencode-notifier` | 1 个代码模块 | **可用** | 它的代码在 DSH 里加载并运行，不注册工具。没有观察它的 hook，也没有看通知是否弹出。 |
| opencode-pty | 0.4.0 · npm `opencode-pty` | 1 个代码模块 | **可用** | 它的五个工具都真实用过：在终端里启动一个 shell，读取、写入、再读取、列出、结束并移除。 |
| @ramtinj95/opencode-tokenscope | 2.1.0 · npm `@ramtinj95/opencode-tokenscope` | 1 个代码模块 | **失败** | 加载不了：它是 OpenCode V2 插件（`Plugin.define` 加 `setup(ctx)`），而 Harness Forge 目前只运行 V1 插件。该部分明确这样说明，其他一切不受影响。 |
| @franlol/opencode-md-table-formatter | 0.0.6 · npm `@franlol/opencode-md-table-formatter` | 1 个代码模块 | **部分可用** | 它的代码加载并运行。Harness Forge 把 OpenCode 代码标为实验性，所以该部分显示“部分可用”；没有观察它的 hook。 |

### Gemini CLI

5 个里 4 个可用。

检查所用的版本：[obra/superpowers](https://github.com/obra/superpowers) `522986dabe61`，[ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) `2b6ac5072dec`，[jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) `333be5796775`，[codybrom/clairvoyance](https://github.com/codybrom/clairvoyance) `6ad4db5b0478`，[buildatscale-tv/gemini-skills](https://github.com/buildatscale-tv/gemini-skills) `3282bbc85ceb`。

| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| superpowers | 7.1.0 · [obra/superpowers](https://github.com/obra/superpowers) | 15 个技能、2 个其他部分 | **部分可用** | 15 个技能可用。它的 Gemini CLI hook 还没有映射到 DSH，所以会话开始时的提示不会注入。 |
| chrome-devtools-mcp | 1.17.0 · [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 8 个技能、1 个 MCP 服务 | **可用** | MCP 服务启动了，列出 38 个工具。 |
| drawio-mcp | 1.0.0 · [jgraph/drawio-mcp](https://github.com/jgraph/drawio-mcp) | 1 个 MCP 服务 | **可用** | MCP 服务启动了，列出 9 个工具。 |
| clairvoyance | 1.3.1 · [codybrom/clairvoyance](https://github.com/codybrom/clairvoyance) | 16 个技能、1 个智能体 | **可用** |  |
| gemini-skills | 1.0.0 · [buildatscale-tv/gemini-skills](https://github.com/buildatscale-tv/gemini-skills) | 2 个技能、1 个其他部分 | **可用** |  |

### Cursor

5 个里 3 个可用。

检查所用的版本：[cursor/plugins](https://github.com/cursor/plugins) `3f7f415a493a`。

| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| teaching | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 2 个技能 | **可用** |  |
| continual-learning | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 1 个技能、1 个智能体、1 个其他部分 | **部分可用** | 智能体可用；技能只能由用户调用（模型的技能列表里不显示，这是插件自己要求的）。它的 Cursor hook 还没有映射。 |
| cursor-team-kit | 1.2.0 · [cursor/plugins](https://github.com/cursor/plugins) | 18 个技能、2 个智能体、2 个其他部分 | **可用** |  |
| create-plugin | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 2 个技能、1 个智能体、1 个其他部分 | **可用** |  |
| ralph-loop | 1.0.0 · [cursor/plugins](https://github.com/cursor/plugins) | 3 个技能、1 个其他部分 | **部分可用** | 3 个技能可用。它的 Cursor hook（循环本身）还没有映射。 |

### Copilot CLI

5 个里 4 个可用。

检查所用的版本：[github/copilot-plugins](https://github.com/github/copilot-plugins) `b0216dbc8f6f`，[samueltauil/skills-hub](https://github.com/samueltauil/skills-hub) `81572707a93b`，[alibaba/open-code-review](https://github.com/alibaba/open-code-review) `4e30678ac36c`，[GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) `f86bda736bdb`，[neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) `7fe7e4b6a1f8`。

| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| build-perf-cpp | 1.0.0 · [github/copilot-plugins](https://github.com/github/copilot-plugins) | 1 个技能、1 个其他部分 | **部分可用** | 技能可用，但它会调用 Copilot 的 `ask_user` 工具，DSH 没有；它的 Copilot hook 也还没有映射。 |
| copilot-cli-quickstart | 1.0.0 · [samueltauil/skills-hub](https://github.com/samueltauil/skills-hub) | 1 个技能 | **可用** |  |
| open-code-review | 1.0.0 · [alibaba/open-code-review](https://github.com/alibaba/open-code-review) | 2 个技能 | **可用** |  |
| modern-web-guidance | 1.0.5 · [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | 2 个技能 | **可用** |  |
| neon-postgres | 3.1.7 · [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) | 7 个技能、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |

### Kimi Code

5 个里 4 个可用。

检查所用的版本：[GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) `f86bda736bdb`，[neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) `7fe7e4b6a1f8`，[songkeys/kimi-computer-use](https://github.com/songkeys/kimi-computer-use) `41fb8d062456`，[KalimeroMK/kimi-mcp-hub](https://github.com/KalimeroMK/kimi-mcp-hub) `4f24fac26bbf`，[MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code) `071007daca75`。

| 插件 | 版本 · 来源 | 包含 | 结果 | 需要知道的 |
| --- | --- | --- | --- | --- |
| modern-web-guidance | 1.0.5 · [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | 2 个技能 | **可用** |  |
| neon-postgres | 3.1.7 · [neondatabase/agent-skills](https://github.com/neondatabase/agent-skills) | 7 个技能、1 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务。 |
| kimi-computer-use | 0.1.0 · [songkeys/kimi-computer-use](https://github.com/songkeys/kimi-computer-use) | 1 个技能、1 个 MCP 服务、1 个其他部分 | **部分可用** | 技能可用。这个插件依赖会话开始时加载技能，DSH 不会这样做；它的 MCP 服务没有启动。 |
| kimi-mcp-hub | 0.8.0 · [KalimeroMK/kimi-mcp-hub](https://github.com/KalimeroMK/kimi-mcp-hub) | 58 个技能、3 条命令、13 个 MCP 服务 | **可用** | 这次检查没有启动它的 MCP 服务（13 个）。 |
| org-standards | 1.0.0 · [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code) | 1 个技能、1 个 MCP 服务、1 个其他部分 | **可用** | 这次检查没有启动它的 MCP 服务。 |

## 为什么有些不是“可用”

| 谁的限制 | 是什么 | 插件 |
| --- | --- | --- |
| DSH | 没有 Claude Code 的“工作流”面板、Artifact 工具、桌面窗口背景，也没有 ChatGPT 托管的连接器；不会在会话开始时加载技能；没有 Copilot 的 `ask_user` 工具 | claude-security、code-modernization、project-artifact、receipts、theme-examples、五个 Codex 连接器（figma、vercel、zoom、notion、github）、kimi-computer-use、build-perf-cpp |
| Harness Forge，还可以做 | Gemini CLI、Cursor 和 Copilot CLI 的 hook 还没有映射到 DSH 的事件 | gemini:superpowers、cursor:continual-learning、cursor:ralph-loop、copilot:build-perf-cpp |
| Harness Forge，要多做一些 | 只运行 OpenCode 的 V1 插件，没有提供 V2 插件接口（`Plugin.define`、`setup(ctx)`） | opencode-tokenscope |
| 这次检查 | 下载两次都没能在 180 秒内完成 | opencode-dcp |

对 Codex 的连接器，Harness Forge 已经尽力：它的页面会给出该服务的官方服务，由你在 DSH 里添加并自己登录。

## 这次检查没有覆盖的

- **只有五个插件的 MCP 服务启动过**（Claude Code 里的 arxiv-mcp-server、drawio、chrome-devtools-mcp，以及 Gemini CLI 里的 drawio 和 chrome-devtools-mcp）。其他带 MCP 服务的插件，Harness Forge 把它的部分标为可用，但服务本身没有启动，所以没有列出或调用过它的工具。其中很多本来就需要登录或外部服务。
- **Cursor、Copilot CLI 和 Kimi Code**：它们的 hook 和 MCP 服务完全没有运行；检查只用了它们的技能、智能体和命令。
- **Claude Code 插件的 hook** 只在允许运行代码的插件上触发过（官方插件、superpowers、claude-hud）；剧本式会话没有引发的 hook 事件（例如 PermissionRequest）会显示为未触发。
- **语言服务器：** 检查环境里只装了 TypeScript 和 Python 的服务器，并提了真正的问题。其余十个（clangd、C#、Go、Java、Kotlin、Lua、PHP、Ruby、Rust、Swift）只确认了：程序装好后 Harness Forge 会启动它，没装时会告诉你怎么装；没有真正运行它们。
- **OpenCode 插件：** 检查说明代码加载了、工具有回应（opencode-pty 的真正可用），移除后没有残留。没有观察各插件的 hook 做了什么（聊天消息、工具调用、事件），因为剧本式模型引不出这些插件产生的效果（通知、发给 WakaTime 的心跳、改写表格）。没有使用任何账号或密钥。
- **没试过：** Windows 和 macOS；需要登录的插件；真实模型的表现。模型是照剧本说话的替身，所以这一页说的是插件的各个部分已加载、可调用，hook 和服务能运行，不是说模型一定会把它们用好。
- 不在这一页的插件就是没检查过，它也许能用。

## 每周的大范围检查

上面这 90 个是真正装上、用过的。另外，每周一还会自动把 Harness Forge 默认列出的 8 个插件市场和 4 个单独仓库里的插件读一遍，看有没有哪个部分读错或漏读。它**只读文件，不运行任何插件的代码**，所以读对了不等于在 DSH 里一定能用。

2026-12-28 那次，8 个市场共列出 3,590 个插件，读到了 3,449 个，其余的当时没能下载；加上 4 个单独仓库里的 5 个，一共 3,454 个。每次的记录都在 [GitHub Actions](https://github.com/kirkchinese/harness-forge/actions/workflows/corpus.yml)，检查哪些内容见[开发文档](../contributing/development.zh.md#真实插件语料检查)。

## 报告插件

如果某个插件在你那里不能用，或者能用但不在这里，请[提交插件报告](https://github.com/kirkchinese/harness-forge/issues/new?template=plugin-compat.yml)。表单会问插件从哪里来、原本面向哪个工具，以及 Harness Forge 显示了什么。版本号、**诊断** 里的文字，以及插件自己的页面上显示的内容最有帮助。

README 上的图标和名称归各自所有者。展示它们只表示插件经过测试、能在 Harness Forge 中使用，不代表其所有者为 Harness Forge 背书。每个图标的来源见[图标来源](../assets/logos/SOURCES.md)。
