# 移植：用 AI 补上

[English](porting.md) · 中文

有些部分在 DSH 里没有对应功能，例如 Claude Code 的监视器或主题（状态行和 LSP 服务已不再需要适配器：Harness Forge 自己运行它们）。**适配器** 可以补上这类缺口：一个小的 DSH 插件，在 DSH 里重建这个部分，并尽量调用原插件自己的代码，而不是复制它。

Harness Forge 自己不写适配器。它负责 **说明缺口**，然后交给 DSH 自己的创造模式，也就是智能体预设 `cordis`（插件管理里的“让 Agent 创建插件”）。这个智能体带有 dsh-doc 技能、运行时检查工具和插件管理器，能编写、安装并检查插件。

## 能力：一个提供者，服务所有插件

很多部分其实不需要自己的适配器，它们需要的是宿主提供的某样东西。这样的东西叫 **能力**：每项能力有一份约定，由一个提供者统一服务所有需要它的插件：

| 能力 | 需要它的插件 | DSH 里的提供者（按顺序） |
| --- | --- | --- |
| `status-line` | Claude Code 的状态行（`statusLine`） | Harness Forge 的状态行；已启用的适配器已经在显示时由它显示 |
| `code-intelligence` | Claude Code 的 `lspServers` | Harness Forge 的语言服务 |
| `tool-names` | 提到 Claude Code 或 Codex 工具名（`Bash`、`TodoWrite`、`apply_patch` 等）的技能、命令和子智能体 | Harness Forge：在正文后面附一段简短说明，写明这些工具在 DSH 里叫什么、哪些 DSH 没有 |
| `computer-use` | 启用了桌面能力的 Codex 电脑操作运行时；调用 `mcp__computer-use__…` 的技能 | 在 DSH 电脑操作上注册的提供者：DSH 自带的电脑操作（macOS 和 Windows，在“插件 → 内置插件配置”里开关），其次是 DSH 发布在 npm 上的实验性 Cua Driver 提供者（Linux） |
| `browser-control` | Codex 的 `browser`、`chrome`，以及只控制浏览器的 `unified-computer-use`；调用 Claude in Chrome 的技能 | 在 DSH 浏览器操作上注册的提供者（DSH 发布在 npm 上的实验性 Chrome DevTools、Playwright 或 Stagehand 提供者）；其次是已迁移的浏览器 MCP 服务；再其次是 **获取插件** 里的 chrome-devtools-mcp 插件 |
| `hosted-connector` | Codex 的应用连接器（`.app.json`：Notion、Slack、Linear 等） | 服务方官方文档写明的 MCP 服务，由你在 DSH 里添加（插件 → 连接器） |

提供者可以是 DSH 本身、Harness Forge、声明了这项能力的已安装适配器，或者可以从“获取插件”安装的插件。Harness Forge 只会推荐这样的插件或服务，绝不自行安装。提供者运行时，所有需要这项能力的部分都显示为由它提供。

有些部分 **只能在它自己的应用里使用**。Codex 的 `browser`、`chrome` 和 `unified-computer-use` 启动的是 Codex 应用的服务，它只接受来自该应用自己回合的调用（检查只有应用会设置的变量 `BROWSER_USE_ACCESS_*`）；在 DSH 里每个浏览器操作都会失败，提示 “Cannot verify browser access without the current turn”。这是 OpenAI 的访问控制，Harness Forge 不会去模仿它：它不启动这样的服务，这些部分显示 **只能在 Codex 应用里使用**，写明需要的能力，并推荐它的提供者。只调用这个服务的钩子会跳过这些调用，也不算作它能用的证据。识别可能出错，厂商也可能取消这项检查：打开这个服务对应部分的开关，就会照样启动它。之后它显示为部分可用，仍注明只能在应用里使用，应用的拒绝会让它显示为失败；关掉开关即恢复为不启动。这样的服务按严格规则判断：每次失败的调用都算数，同一个工具连续两次以同样的方式失败，它所在的部分就显示为失败，并引用服务自己的报错。

**用 AI 补上按能力进行。** 对需要某项能力的部分，任务会写明这项能力、它的约定、这里所有需要它的插件，以及适配器必须通过的检查；适配器是服务所有这些插件的一个包（`dsh-adapter-<能力>`）。如果已经有提供者，即使它已关闭或只是可以安装，Harness Forge 也会拒绝并说出它的名字：请启用或安装它，而不是再写一个。

## 流程

1. 在 **能力** 页里，点还没有提供者的能力旁边的 **用 AI 补上**，或在 **需要专门适配器的部分** 里点某个部分旁边的。Harness Forge 写好任务，新开一个创造模式的会话，把任务作为第一条消息发出，并直接打开这个对话。想先看看任务内容，可以点 **查看任务**。
2. **智能体先问一次。** 动手之前，它在一条消息里问几个简短的问题，每个都给出默认值：适配器源码放在哪里（默认 `~/dsh-adapters/dsh-adapter-<插件>-<部分>`，位于创造会话的工作目录下，与原插件分开），以及这个部分本身没定下来的事，例如状态行显示在哪里。回复“ok”即用默认值。它用你 DSH 界面的语言和你交流。
3. **之后自己完成。** 它读取原插件的文件，编写适配器（尽量复用原插件的代码），作为 **本地插件** 装进你当前的 profile 并启用。
4. **说完成之前先自检。** 它确认适配器加载无错误，实际试一遍任务里要求的效果，再调用 Harness Forge 的 `harness_verify_port` 工具。只有这个工具报告该部分已补上，它才报告完成，并附上看到的结果；否则继续修复再检查，或者说清楚卡在哪里。
5. 是否发布由你决定。你不要求就不发布；要发布，也只发布到你自己的 npm scope 下。

在 **工作区写入** 模式下，智能体可以直接写入 `~/dsh-adapters`，但插件管理器的操作仍需逐次批准；为该会话选择 **完全访问** 即可免除这些提示。

![“能力”页：可以添加的、已提供的，以及“用 AI 补上”](../assets/capabilities.zh.jpg)

移植会话存在期间，这个部分显示 **进行中** 和 **打开对话**。`harness_verify_port` 确认之后，它移到 **已由适配器补上**，显示 **已完成 — 已验证**。刷新页面后状态仍在。如果在验证之前删除了这个会话，这个部分会重新出现 **用 AI 补上**。

如果你的 profile 里没有创造模式，Harness Forge 会提示；可以点 **查看任务**，把任务复制到一个会话里自己处理。

不想再提供移植，就在 DSH 的 **插件** 页面关闭 **移植** 这一行。

## 如何检查

`harness_verify_port({ pluginId, componentId })`（检查能力时用 `harness_verify_port({ capability })`）是 Harness Forge 注册在 DSH 全局工具表里的工具，所有智能体都能看到，包括创造模式的预设 `cordis`。它重新读取已安装的适配器包，报告这些检查：

- **declared**：有已安装的包在 `harnessForge.ports` 里声明了这个部分（或按它命名），或在 `harnessForge.provides` 里声明了这项能力。需要某项能力、又没有任何包的 `ports` 写到它的部分，按它的能力检查；
- **enabled**：DSH 的插件管理器把这个包列为已启用、没有加载错误的 bundle；
- **loaded**：这个 bundle 的每个插件行都在运行，没有启动失败；
- **contract**（能力）：对正在运行的 DSH 做这项能力的检查。`computer-use`：有提供者向 DSH 的电脑操作注册（`ctx.computerUse.register`）；`browser-control`：有提供者向 DSH 的浏览器操作注册，或者注册了用于导航和截图的工具；`code-intelligence`：除了 Harness Forge 自己的 `LSP` 工具之外，还注册了名为 `LSP` 或 `lsp` 的工具；`status-line`：包里声明了 Client 插件（`cordis.client`）。`tool-names` 和 `hosted-connector` 不接受适配器；
- **paths**：适配器的 JavaScript 和 TypeScript 源码（注释和 `node_modules` 除外）没有把 DSH 主目录写死在代码里（`~/.dsh`、`/home/<用户>/.dsh`），也没有列出 `profiles` 目录。它只能发现常见的错误，不是全部：运行时从 `$DSH_HOME` 和当前 profile 拼出的路径可以通过。

全部通过才回答 `covered: true`，并把结果记下来供“能力”页显示。你也可以在任何会话里自己调用它。

## 任务里有什么

任务先是上面的工作流程（先问一次、完成、自检、报告），然后是这个部分的说明：

- **原插件**：名称、版本、来源、磁盘上的根目录、许可证；这个部分的入口和所有文件（绝对路径）、Harness Forge 读到的内容、清单摘录；
- **为什么 Harness Forge 运行不了它**：评估里这个部分的缺口；
- **最接近的 DSH 扩展点**：例如界面类用 Web 插槽，hook 类用工具与智能体生命周期事件，代码类用注册工具的 Host 插件；要求智能体先用 dsh-doc 核实；
- **DSH 的数据在哪里**：这个会话的 DSH 主目录（`$DSH_HOME`，默认 `~/.dsh`）和当前 profile 的名称与目录，供智能体自检，以及适配器在运行时如何找到它们（`profileContext`、`$DSH_PROFILE_DIR`、`$DSH_HOME`）；
- **数据访问规则**：会话和 profile 的数据用 DSH 的运行时服务和适配器拿到的上下文获取；确实需要文件路径时，运行时从 `$DSH_HOME` 和正在运行的 profile 解析，绝不写死主目录路径；绝不读取或遍历其他 profile；不读取 DSH 或其他工具的私有文件，除非这个部分确实需要；
- **要问你的问题**：源码放在哪里（含默认值），以及这个部分没定下来的选择；
- **验收标准**：在 DSH 会话里能看到原插件的效果；适配器调用原插件自己的代码；加载无错误，停用后它注册的东西全部撤销；`package.json` 声明 `harnessForge.ports`；README 写明恢复了什么、还有哪些不同；`harness_verify_port` 报告该部分已补上（包括 `paths` 检查）；适配器遵守数据访问规则；
- **约束**：包名 `dsh-adapter-<插件>-<部分>`，不带 scope，写在你同意的文件夹里；只作为本地插件装进当前 profile；发布可选，只在你要求时、发布到你自己的 scope；遵守原插件的许可证；适配器里不放任何令牌或会话数据。

## 适配器如何被识别

适配器在 `package.json` 里声明它补上的部分：

```json
{
  "name": "dsh-adapter-claude-hud-statusline",
  "harnessForge": { "ports": [{ "plugin": "claude-hud", "component": "statusline" }] }
}
```

提供能力的适配器改为声明这项能力，之后它会补上所有需要这项能力的插件的相应部分：

```json
{
  "name": "dsh-adapter-browser-control",
  "harnessForge": { "provides": ["browser-control"] }
}
```

名为 `dsh-adapter-…` 的包即使没有声明，也算补上了它名字对应的那个部分。DSH 的插件管理器把它列为已安装且已启用后（即上面的 **enabled** 检查），这个部分显示为通过适配器可用；在它真正运行之前不算已核对。只出现在 profile 的 `node_modules` 下的包不算，例如安装失败后留下的链接。

## 安装卡住时

这不是 Harness Forge 引起的。其他插件把带平台相关二进制的包（如 `rolldown`、`lightningcss`）装进 profile 之后，pnpm 11 在 DSH 的 profile 里可能装完却不退出。DSH 在它连续 10 分钟没有输出后结束它，并报告安装失败（“pnpm printed nothing for … and was terminated”）。

再装一次即可：智能体会再调用一次 `install_bundle`，第二次很快完成。如果期间停掉了 DSH，让任何会话再安装一次适配器目录，或在 DSH 停止时运行 `dsh plugin --profile <profile> add <适配器目录>`。
