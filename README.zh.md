<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner.zh.dark.webp">
    <img src="docs/assets/banner.zh.webp" width="100%" alt="Harness Forge：别人家的插件，拿来吧你">
  </picture>
</h1>

<p align="center">
  <b>为 <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a>（DSH）设计的迁移插件。</b><br>
  把你在 Claude Code、Codex、OpenCode、Gemini CLI、Cursor、Copilot CLI 和 Kimi Code 里的插件、技能、命令、智能体、MCP 服务和设置搬进 DSH 直接用。Claude Code、Codex 和 OpenCode 里没聊完的对话，也能接着聊。<br>
  没用过这些工具也行：现成的插件市场，在 DSH 里就能打开。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@kirkchinese/harness-forge"><img src="https://img.shields.io/npm/v/@kirkchinese/harness-forge?label=npm&color=4d6bfe" alt="npm 版本"></a>
  <a href="https://www.npmjs.com/package/@kirkchinese/harness-forge"><img src="https://img.shields.io/npm/dm/@kirkchinese/harness-forge?label=%E4%B8%8B%E8%BD%BD%E9%87%8F&color=ff6a00" alt="每月下载量"></a>
  <a href="https://github.com/kirkchinese/harness-forge"><img src="https://img.shields.io/github/stars/kirkchinese/harness-forge?style=flat&label=stars&color=f4c430" alt="GitHub stars"></a>
  <a href="#安装"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Funpkg.com%2F%40kirkchinese%2Fharness-forge%2Fpackage.json&query=%24.engines.dsh&label=DSH&color=2a30bd" alt="支持的 DSH 版本"></a>
  <a href="https://github.com/kirkchinese/harness-forge/actions/workflows/e2e.yml"><img src="https://img.shields.io/github/actions/workflow/status/kirkchinese/harness-forge/e2e.yml?branch=main&label=%E7%9C%9F%E5%AE%9E%20DSH%20%E6%B5%8B%E8%AF%95" alt="真实 DSH 测试"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kirkchinese/harness-forge?label=%E8%AE%B8%E5%8F%AF%E8%AF%81&color=22a565" alt="MIT 许可证"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 中文
  &nbsp;|&nbsp;
  <a href="#安装">安装</a> · <a href="#有什么功能">功能</a> · <a href="#和原来有什么区别">区别</a> · <a href="#好处">好处</a> · <a href="#装不上">装不上？</a> · <a href="docs/user/tested-plugins.zh.md">我的插件能用吗？</a>
</p>

![演示：在 DSH 里添加 Harness Forge，启用后它自动找到 Claude Code 和 Codex 里的 8 项内容，点“全部迁移”，在对话里输入 / 就能用搬来的命令](docs/assets/demo.zh.gif)

<p align="center"><sub>真实界面，剪掉了等待时间。</sub></p>

## 有什么功能

- **一键迁移。** 自动找到这台电脑上各个工具的插件和你自己的设置，点 **全部迁移** 就在 DSH 里生效。几个工具里都有的，只搬一份。
- **直接装别家的插件。** Anthropic、OpenAI、Cursor 和 GitHub 的 8 个插件市场已经列好，一共 3,400 多个插件，不用先装原来的工具。也可以粘贴 GitHub 地址或 npm 包名。
- **接着聊。** 把 Claude Code、Codex、OpenCode 的历史对话导入 DSH，从停下的地方继续。
- **补上插件要用的能力。** 浏览器控制一键添加；电脑操作在 Linux 上一键添加，在 macOS 和 Windows 上用 DSH 自带的。Claude Code 的状态行和语言服务器（LSP，模型改完代码就能看到报错）也接好了。每样只装一次，所有插件共用。
- **能不能用，提前告诉你。** 每个插件拆成一个个部分，标出可用、部分可用或无法使用，并写明原因。不想要的部分可以单独关掉。
- **缺的让 AI 写。** DSH 里没有对应功能的部分，点 **用 AI 补上**：DSH 的创造模式会写一个小插件补上，装好再自己检查。

## 和原来有什么区别

| | 原来 | 有了 Harness Forge |
|---|---|---|
| 想用 Claude Code、Codex 的插件 | 等人移植成 DSH 版；原作者一更新，移植版又落后 | 直接运行原来那一份；原工具里更新了，DSH 里也跟着更新 |
| 没装过那些工具 | 先装一个，再学怎么配 | 在 DSH 里打开它们的插件市场，点安装 |
| 自己攒的命令、智能体、权限规则、全局 `CLAUDE.md` | 到 DSH 里重写一遍 | 一起搬过来 |
| 没聊完的对话 | 留在原来的工具里 | 导入 DSH 接着聊 |
| 几个插件都要操作浏览器 | 每个插件各写一个适配 | 装一次，大家共用 |
| 插件到底能不能用 | 装上再碰运气 | 提前逐项标好，带原因 |

## 好处

- **不断档。** 规则、命令、智能体和没聊完的对话都接得上，换到 DSH 不用从头再来。原来的工具保持原样，两边可以一起用。
- **活干得更好。** 好的技能可以提高任务通过率：第三方评测 [SkillsBench](https://arxiv.org/abs/2602.12670) 里，DeepSeek V4 Pro 配上人工编写的技能，通过率从 26.9% 升到 50.1%（在 OpenHands 里测的，不是 DSH）。我们在 DSH 里也做过对照：让 DeepSeek V4.1 Flash 写一个检查邮箱格式的函数，每组 15 次。不装插件，一次测试也没写；装上搬来的 superpowers，14 次先写测试再写代码。代价是 token 用量约为 7 倍。[怎么测的](docs/user/superpowers-test.zh.md)
- **说实话。** 90 个公开插件逐个装上、用过、再卸掉：72 个可用（其中 9 个没启动它们的 MCP 服务），15 个部分可用。[每一个的结果、原因和没测到的地方](docs/user/tested-plugins.zh.md) 都写出来了。
- **不怕试。** 随时可以关掉、撤销或卸载。卸载后重装，搬过的东西还在。

<table align="center">
  <tr><td colspan="6" align="center"><sub>在 DSH 里实测可用，例如</sub></td></tr>
  <tr>
    <td align="center"><a href="https://github.com/anthropics/claude-plugins-official"><img src="docs/assets/logos/claude-code.svg" width="44" height="44" alt=""><br><sub><b>Anthropic 官方插件</b></sub></a><br><sub>38 个</sub></td>
    <td align="center"><a href="https://github.com/obra/superpowers"><img src="docs/assets/logos/superpowers.svg" width="44" height="44" alt=""><br><sub><b>Superpowers</b></sub></a></td>
    <td align="center"><a href="https://github.com/blazickjp/arxiv-mcp-server"><img src="docs/assets/logos/arxiv.svg" width="44" height="44" alt=""><br><sub><b>arXiv MCP</b></sub></a></td>
    <td align="center"><a href="https://github.com/ChromeDevTools/chrome-devtools-mcp"><img src="docs/assets/logos/chrome-devtools.svg" width="44" height="44" alt=""><br><sub><b>Chrome DevTools</b></sub></a></td>
    <td align="center"><a href="https://github.com/jgraph/drawio-mcp"><img src="docs/assets/logos/drawio.svg" width="44" height="44" alt=""><br><sub><b>draw.io</b></sub></a></td>
    <td align="center"><a href="https://github.com/openai/plugins/tree/main/plugins/zotero"><img src="docs/assets/logos/zotero.svg" width="44" height="44" alt=""><br><sub><b>Zotero</b></sub></a></td>
  </tr>
</table>

## 安装

> **第一次给 DSH 装插件？** 桌面版直接从第 1 步开始。其他情况先装 pnpm，DSH 靠它下载插件：打开终端（Windows 在开始菜单搜 `cmd`，macOS 打开“终端”），运行一次 `npm install -g pnpm`。拿不准就先跳过，页面报错里出现 `pnpm` 再回来做。

然后在 DSH 的页面里点几下就好：

1. 打开 DSH，点左边的 **插件**，再点右上角的 **添加插件**。
2. 在输入框里粘贴下面这个名字，点 **安装**：

   ```text
   @kirkchinese/harness-forge
   ```

3. 出现“已安装”后，点 **立即启用**。不用重启，左边会多出 **Harness Forge**。
4. 打开 **Harness Forge**，点 **全部迁移**。新开一个会话就能用了。

![安装步骤：① 点左边的“插件”，② 点右上角的“添加插件”，③ 填 @kirkchinese/harness-forge，④ 点“安装”](docs/assets/install.zh.webp)

第 2 步也可以粘贴这个项目的 GitHub 地址。装到的是同一个插件，只是以后更新要先卸载再装：

```text
https://github.com/kirkchinese/harness-forge
```

<details>
<summary><b>其他安装方式：让 DSH 自己装、“发现”页、社区插件市场、命令行</b></summary>

- **让 DSH 自己装。** 在对话里发一句“帮我安装插件 @kirkchinese/harness-forge”。动手前它会请你批准，点 **允许一次**。
- **DSH 自带的“发现”页。** 先在 **插件** 里启用实验性的 **自定义插件索引**，再到 **发现** 页点 **添加索引源**，填下面这个地址，它是社区列表 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 的索引。然后搜 `harness-forge`，点 **安装**：

  ```text
  https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json
  ```

- **社区插件市场。** 装过 [dsh-market](https://github.com/dsh-market/dsh-market) 的话，打开 **插件 › 插件市场**，搜 `harness-forge`，点 **安装**。
- **命令行。** 运行下面这行。DSH 开着也没关系，几秒后会自动加载：

  ```sh
  dsh plugin --profile web add @kirkchinese/harness-forge
  ```

  用 `npx` 启动 DSH 的，把 `dsh` 换成 `npx @deepseek-ai/dsh`。`web` 是 `dsh web` 使用的 profile，用别的就换成它的名字。桌面版请在页面里装：命令行会装到 `web`，桌面版看不到。

</details>

需要 DSH 0.2.2-rc.3 或更新版本（测到 0.4.0-rc.1），支持 Windows、macOS 和 Linux；Node.js 能运行 DSH 就行。在 Windows 上，钩子（hook）需要 [Git for Windows](https://git-scm.com/downloads/win)，和 Claude Code 一样。

### 装不上？

| 看到什么 | 怎么办 |
|---|---|
| `spawn pnpm ENOENT`，或“没有找到 pnpm” | 这台电脑上还没有 pnpm。在终端运行 `npm install -g pnpm`（macOS 和 Linux 提示没有权限时，前面加 `sudo`），回到页面再点一次 **安装**，不用重启 DSH |
| 终端里提示“禁止运行脚本” | Windows 的 PowerShell 默认会拦下 `npm`。在开始菜单搜 `cmd`，打开命令提示符，在那里运行 |
| “无法访问 GitHub”或“连接 GitHub 超时” | 改填包名 `@kirkchinese/harness-forge`，不经过 GitHub |
| 一直停在“插件安装中…” | 点 **取消安装**，把输入框下面的 **安装源** 换一个再装：从“npm 官方源”换成“中国大陆镜像源”，或者反过来 |
| 装到的不是最新版 | 新版本发布后的头一天，pnpm 默认先不装它。等一天再更新；或者先卸载，再填 `@kirkchinese/harness-forge@版本号` 重装，最新版本号看本页顶部的 npm 徽章 |
| 左边没有 Harness Forge | 刷新页面；还是没有，就重启 DSH |

还不行，就[提个 issue](https://github.com/kirkchinese/harness-forge/issues/new/choose)，附上 **查看安装详情** 里的文字。

**更新：** 打开 **插件**，点列表里的 **Harness Forge**，有新版本时会出现 **升级到 …** 按钮，点它就行（DSH 0.4 起），不用照安装窗口里那句话先卸载。更早的 DSH，或者用 GitHub 地址装的，才要先卸载再装一次。

**卸载：** 在同一页点 **卸载**（DSH 0.4 起收在 **⋯** 菜单里）。搬过的东西会记着，重装后还在。

## 能带过来什么

| 内容 | 到了 DSH 里 | 来自 |
|---|---|---|
| 技能（`SKILL.md`） | 模型需要时自己加载 | 七个工具 |
| 斜杠命令 | 输入 `/` 就能选，如 `/commit-commands-commit`（插件名-命令名） | 七个工具 |
| 智能体（子智能体） | 可以把任务委派给它 | 七个工具 |
| MCP 服务 | 本地和远程的都行，支持登录 | 七个工具 |
| 指令文件 | 全局 `CLAUDE.md`、`AGENTS.md`、`GEMINI.md` 等 DSH 自己不读的那些 | 七个工具 |
| 钩子（hook） | 在对应的时机自动运行 | Claude Code、Codex |
| 权限规则 | 继续约束工具调用 | Claude Code、Codex |
| 历史对话 | 变成可以接着聊的 DSH 会话 | Claude Code、Codex、OpenCode |
| 代码插件 | 在兼容层里运行 | Claude Code 的 mods、OpenCode |
| 状态行 | 显示在输入框下面 | Claude Code |
| 语言服务器（LSP） | 模型改完代码就能看到新报错。服务器程序要自己装，只在你信任的文件夹里运行，和 Claude Code 一样 | Claude Code |

每一类怎么接进 DSH，见[兼容性](docs/user/compatibility.zh.md)。

**还带不过来的：**

- Gemini CLI、Cursor、Copilot CLI 和 Kimi Code 的钩子还不运行；
- 只认自家应用的部分用不了，比如 Codex 应用的浏览器和电脑操作。**能力** 页会给出替代品；
- 从 Cursor 自己的市场装的插件不会被自动找到，因为 Cursor 没有说明它们放在哪里。请在 **获取插件** 里再装一次；
- 主题、工作流这类界面在 DSH 里没有位置，可以试试 **用 AI 补上**；
- 只为 OpenCode V2 写的插件暂时加载不了。

## 安全

搬来的钩子、MCP 服务和插件代码以你的权限运行，和在原来的工具里一样，所以只搬你信任的插件。从网络安装之前，Harness Forge 会先给你看来源、确切的提交和包含的部分，并提醒哪些部分会运行代码。发现漏洞请按 [SECURITY](SECURITY.md) 私下报告。

## 搭配使用

都是可选的独立 DSH 插件，装了会自动配合：

- [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import)：导入更多工具的对话；
- [Recollect](https://github.com/kirkchinese/DSH-Recollect)：兼容 Claude Code 的记忆系统；
- [能力目录](https://github.com/kirkchinese/dsh-capability-catalog)：MCP 工具很多时，不再每次都把全部定义发给模型。

同作者的[自整理上下文](https://github.com/kirkchinese/dsh-self-curation)：上下文快满时，让模型自己决定留什么。

## 一起把它做完

目标只有一个：**为任何一个编程工具写的插件，作者不用改一行，就能在 DSH 里跑。** 现在能读七个工具的插件，每周还会自动把 [3,400 多个真实插件](docs/user/tested-plugins.zh.md#每周的大范围检查)读一遍，找出读错的地方。这件事一个人做不完，欢迎搭把手：

- **点个 star ⭐**：最省事的一种，能让更多用 DSH 的人看到它；
- **告诉我们哪个插件不好用**：[提交插件报告](https://github.com/kirkchinese/harness-forge/issues/new?template=plugin-compat.yml)，好用的也欢迎到 [#16](https://github.com/kirkchinese/harness-forge/issues/16) 说一声；
- **接上四个工具的钩子**：熟悉 Gemini CLI、Cursor、Copilot CLI 或 Kimi Code 的话，从这里入手最合适；
- **其他想法**：看看 [help wanted](https://github.com/kirkchinese/harness-forge/labels/help%20wanted) 和[参与开发](CONTRIBUTING.zh.md)。

感谢 [HollowMan6](https://github.com/HollowMan6)、[Beehtrix](https://github.com/Beehtrix)、[TerinAd](https://github.com/TerinAd) 和 [Pybsama](https://github.com/Pybsama) 的贡献。

## 文档

[快速开始](docs/user/quickstart.zh.md) · [我的插件能用吗](docs/user/tested-plugins.zh.md) · [兼容性](docs/user/compatibility.zh.md) · [用 AI 补上](docs/user/porting.zh.md) · [架构](docs/architecture/overview.zh.md) · [开发](docs/contributing/development.zh.md) · [更新日志](CHANGELOG.md)

## 许可证

[MIT](LICENSE)。这是社区项目，与 DeepSeek 和上面各个工具的厂商没有隶属关系；图标与名称归各自所有者，[来源](docs/assets/logos/SOURCES.md)。
