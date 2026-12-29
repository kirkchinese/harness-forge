# 兼容性

[English](compatibility.md) · 中文

Harness Forge 不给整个插件打“支持 / 不支持”的标签，而是看插件的每个部分（一个技能、一条命令、一个智能体、一份 hook 配置、一个 MCP 服务、一段代码、一个界面……），报告它在 DSH 里实际怎样。

## 一个部分怎么判定

迁移前，状态是根据插件文件做的预计；迁移后，状态来自实际发生的事：

| 记录 | 何时写下 |
|---|---|
| 已挂载 | 已在 DSH 里设置好，还没运行过 |
| 已验证 | 在 DSH 里运行过：hook 被执行、工具被调用、技能被加载、命令被派发、智能体跑过 |
| 失败 | 设置时出错，或某次运行失败；保留错误原文 |
| 运行观察 | 之后每次运行的成功或失败，按信号记录（每个信号保留最近一次） |

工作台把这些记录和文件里发现的缺口合成为每个部分的一个状态：

| 状态 | 含义 |
|---|---|
| 可用 | 已设置好，没有已知缺口；在 DSH 里实际运行过之后标为已核对 |
| 部分可用 | 已设置好，但它用到的某些东西 DSH 里没有（例如 DSH 不触发的事件），或部分运行失败 |
| 需要适配器 | DSH 没有对应功能，但适配器可以补上：**用 AI 补上**（[移植](porting.zh.md)） |
| 无法使用 | DSH 没有对应功能，本地也无法替代 |
| 出错 | 设置失败，或每次运行都失败 |
| 需要你的设置 | 它的 hook 调用（或某个 skill 声明需要）你在该工具里自己配置的 MCP 服务，而这些设置还没迁移（或那个服务在设置里关掉了）。迁移这些设置后它就能用，不必重新迁移插件 |
| 需要配置 | 它用到了一个必填但还没有值的插件选项（`userConfig`）。用**配置**填上之后就会启动（见[插件选项](#插件选项userconfig)） |
| 未启用 | 负责这类部分的行已关闭 |

由已安装的适配器提供的部分显示为可用，但在它真正运行之前不算已核对。

工具调用返回错误，并不说明它的 MCP 服务（或 OpenCode 插件）坏了：可能是模型传错了参数、文件不存在、没装 Chrome。这个部分仍显示为可用，只低调地备注“`<tool>` 上一次调用失败：”和错误原文，直到这个工具下次正常返回。只有同一个工具连续两次以同样的报错失败才算数：如果这个服务的其他工具正常返回过，部分显示为部分可用，并引用服务自己的报错；一个都没有，就显示为出错。参数错误（JSON-RPC `-32602`、“Invalid arguments”、“Input validation error”、DSH 的 `INVALID_ARGS`）是模型的失误，从不算数。诊断里只列出算数的失败。

### skill 需要什么

有的 skill 依赖只有原工具的宿主才有的工具。Harness Forge 用两种方式检查：

- **skill 声明的依赖。** Codex 的 skill 可以在 `agents/openai.yaml` 的 `dependencies.tools` 里列出要用的工具（[Codex skills](https://developers.openai.com/codex/skills)，“Optional metadata”）。Codex 只处理 `type: mcp` 的条目，Harness Forge 也一样。每个声明的服务按名字或 `url`/`command` 查找：先找插件自己的 MCP 服务，再找你在该工具里自己的设置。在你的设置里但设置还没迁移，skill 显示 **需要你的设置**；谁都没有提供，skill 显示 **部分可用**：它仍然可用，只是缺少那个服务。
- **skill 正文让模型调用的工具**，只在它什么都没声明时才看。Harness Forge 只认这几种写法：*call*、*invoke* 后面用反引号括起的名字，反引号括起的名字后面跟 *tool*，以及 `mcp__server__tool` 形式的名字。代码块不看，也不看任何工具都不会用的名字，比如驼峰式函数名、文件名和 shell 命令。DSH 自己的工具（用任何一个工具对它的叫法）以及插件或你的设置带来的 MCP 服务的工具都算有。Claude Code 的[工具参考](https://code.claude.com/docs/en/tools-reference)写明只在 claude.ai 或云端会话里才有的工具（`Artifact`、`SendUserFile`、`RemoteTrigger`、技能和插件目录类工具等），会让 skill 显示 **部分可用**：“它需要 Claude Code 的 `<tool>`，DSH 没有这个工具”。其他名字，以及只有某个宿主运行时才带的 npm 作用域里的包（`@oai/…`），只在 skill 上加一条备注“它提到了 DSH 可能没有的工具”，状态不变。Codex 和 ChatGPT 应用没有公开它们宿主的工具清单，所以提到这类工具的 skill（比如 OpenAI Presentations skill 里的 `create_spaces_artifact`）只得到这条备注。

Claude Code 的 `allowed-tools` 不算依赖：它列的是 skill 不用询问就能用的工具（[skills](https://code.claude.com/docs/en/skills#frontmatter-reference)），并不说明 skill 需要它们。

## 按类型

| 类型 | 能做到什么 |
|---|---|
| 技能 | 从原安装位置直接提供。加载时展开 `${CLAUDE_SKILL_DIR}`、`${CLAUDE_PLUGIN_ROOT}` 和 `` !`command` ``；调用时 `allowed-tools`、`model`、`effort`、`context: fork` 生效；frontmatter 里的 hook 由钩子行执行 |
| 命令 | `/<插件>-<命令>`（你自己的命令保留原名）。`$ARGUMENTS`、`$0`/`$1`、命名参数、`${CLAUDE_PLUGIN_ROOT}`、`!` 命令和 `@文件` 按 Claude Code 的规则处理，出于安全的差别见下文《命令与 skill：参数、`!` 和 `@文件`》。Codex 提示词、OpenCode 命令和 Gemini CLI 的 TOML 命令（`{{args}}`、`!{…}`、`@{…}`）也作为命令 |
| 输出风格 | 加到系统提示里，用 `/output-style` 选择。DSH 保留自己的编码指令，`keep-coding-instructions: false` 无法去掉它们 |
| 智能体 | 成为 DSH 智能体预设，通过一个委派工具提供，带提示词、工具列表、`model`、`skills`、`mcpServers`、`maxTurns`、`memory`、`isolation: worktree` 和 `initialPrompt`。Gemini CLI 智能体的工具列表写的是 Gemini CLI 的工具名，会按 DSH 的工具来读 |
| 指令 | 其他 harness 给每个会话加的文字（Gemini CLI 的 `GEMINI.md`、Kimi Code 的 `systemPrompt`、总是生效的 Cursor 规则、你自己的 Copilot CLI 和 OpenCode 指令）：和 Claude Code 的指令文件一起加进系统提示词，同样的文字只加一次（见下文《指令文件》） |
| Hook | 一个 broker 执行 Claude Code 和 Codex 的插件、设置以及技能/智能体/命令 frontmatter 里的 hook。工具名双向转换，匹配器看到的是 `Bash`、`Edit`、`Write`……；`if`、`async`、`updatedInput`、Stop 续写和 `PermissionRequest` 都可用 |
| MCP 服务 | stdio（经 DSH 的 MCP 客户端，装有能力目录时经能力目录）、Streamable HTTP 和 SSE，支持 OAuth 登录（`/harness login <server>` 或工作台）。Claude Code 插件的服务保留工具名 `mcp__plugin_<插件>_<服务>__<工具>`；Codex 和通用格式的服务保留自己的名字 |
| 设置 | Claude Code 的 `settings.json` 和 Codex 配置：环境变量传给 hook、MCP 服务和 shell 命令；权限规则约束工具调用；`disableAllHooks` 和 `outputStyle` 生效 |
| Claude Code mods | 打包后加载进每个会话的引擎，通过兼容层调用宿主 API |
| OpenCode 插件 | 每个在自己的 Bun 进程里，按 OpenCode 的方式加载；它的 `client` 连接一个由 DSH 会话支撑、与 OpenCode 兼容的服务（见下表） |
| 会话 | Claude Code、Codex（包括压缩的 `.jsonl.zst` rollout）、OpenCode 的会话导入为可以立即打开、接着聊的 DSH 会话；装有 [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) 时交给它导入 |

### Hook 事件

在这些事件上运行 hook：`SessionStart`、`UserPromptSubmit`、`UserPromptExpansion`、`PreToolUse`、`PermissionRequest`、`PostToolUse`、`PostToolUseFailure`、`Notification`、`SubagentStart`、`SubagentStop`、`Stop`、`StopFailure`、`PreCompact`、`PostCompact`、`SessionEnd`、`PostToolBatch`、`CwdChanged`、`FileChanged` 和 `Interrupt`（Claude Code 的 `Interrupt` hook 在你停止当前回合时运行，`source` 为 `user`，`reason` 为 `stop`），以及 Codex 的 `PreModelRequest` 和 `PostModelRequest`。

`PreCompact` 的 hook 在 DSH 已经开始压缩之后才看到它：会运行，但不能阻止压缩；Codex 的 `PostCompact` hook 也不能用 `continue: false` 结束回合。（`PostCompact`、`Notification`、`StopFailure` 的 hook 在 Claude Code 里同样不能决定任何事。）其他事件上的 hook 不会运行。

处理器类型 `command`、`http`、`mcp_tool`、`prompt`、`agent` 会在 Claude Code 运行它们的事件上执行；其他类型会报告出来，不执行。插件自己的 hook `matcher` 是插件选定的正则表达式，只用于宿主选定的短名字（工具、事件和代理名），而插件本身就是你安装并信任的代码。

在 DSH 的 `ptc` 代理预设下，模型通过 `run_code` 程序调用工具。程序调用的每个工具都是一次独立的工具调用：`PreToolUse` 和 `PostToolUse` hook 会以它平常的名字（`Bash`、`Read`……）看到它，也可以拦下它；程序本身则以 `run_code` 这个名字出现在 hook 里。程序自己发起的 Node 调用（读写文件、`child_process`、网络）不是工具调用，hook 看不到，限制这些是 DSH 沙箱的事。也正因如此，带工具清单（`tools`、`disallowedTools`、`permissionMode: plan`）的代理即使在默认预设是 `ptc` 时，也运行在 DSH 的原生工具注册表上，每个工具直接提供给它。

`mcp_tool` hook 按名字调用 MCP 服务：先找插件自己的，再找你在该工具里自己配置的（Codex 的 `~/.codex/config.toml` `[mcp_servers]`，Claude Code 的用户级 MCP 服务）。如果插件的 hook 调用的是你设置里的服务，就需要把这些设置也迁移过来。OpenAI 随 Codex 附带的 `browser` 和 `chrome` 插件就是这样：它们只有 hook，调用的 `node_repl` 是 ChatGPT 应用写进你 `config.toml` 的服务。在迁移 Codex 的 **你自己的设置** 之前，这个部分显示 **需要你的设置**，它的调用会被跳过（日志里只记一次），不会每轮都报错。插件和你的设置都没有提供的服务显示为无法使用，适配器也补不上。

Claude Code 的 command hook 可以在配置里写 `async: true` 在后台运行（[Run hooks in the background](https://code.claude.com/docs/en/hooks.md)）。有些插件还会在 stdout 的第一行打印 `{"async": true, "asyncTimeout": 180000}`，例如 Anthropic 的 `security-guidance`（[`ensure_agent_sdk.py`](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/security-guidance/hooks/ensure_agent_sdk.py)），它的注释说 Claude Code 会把第一行其他 JSON 当作响应。Claude Code 公开的 hook 参考没有描述这一行。Harness Forge 对 Claude Code 的 command hook，把恰好是这个标记的第一个非空行（`async: true`，可带数字类型的 `asyncTimeout`，不能有其他字段）当作异步运行，这一行一结束就把 hook 转到后台：事件不再等 hook 退出就继续，hook 则一直运行，直到它自己结束、超时，或 Harness Forge 停止（DSH 退出，或 Harness Forge 重新加载），和配置了 `async: true` 的 hook 一样；只关闭它所在的会话不会结束它。从这时起，hook 不能阻止或决定任何事，这与 Claude Code 对异步 hook 的说明一致：标记之后的退出码 2 不会阻止任何操作，而是显示为一条说明这一点的 hook 错误。它的响应是后面第一行其他 JSON 对象，只有该响应里的 `additionalContext` 和 `systemMessage` 会在模型的下一次请求时送达；纯文本和其他行都被忽略。它能运行的时间是 `asyncTimeout`（毫秒），从标记出现时算起，最多 600 秒（Claude Code 对 command hook 的默认超时），hook 自己的 `timeout` 更长时以它为上限；没有 `asyncTimeout` 时沿用 hook 自己的超时，同样从标记出现时算起。Claude Code 没有为配置了 `async: true` 的 hook 写明时限；Harness Forge 给标记形式保留时限，是因为 security-guidance 的 `asyncTimeout`（为一项限时 120 秒的工作写了 180000）看得出是 hook 要求的时间。失败时会阻止操作的 hook（`onFailure: "block"`，或 Windows 上没有 Git Bash 时 shell 形式的 `PreToolUse`/`PermissionRequest` hook）不会转到后台：它的配置要求失败必须阻止，所以 Harness Forge 会等它结束，这时只有它以 0 退出，标记才算数。标记不在第一个非空行就不算标记；hook 退出前第一行始终没有以换行结束，也不算。这时 stdout 里有多个 JSON 值仍是错误 “stdout holds several JSON values”。

command hook 从文件而不是管道读取输入。这个文件放在 Harness Forge 数据文件夹中的私有文件夹里，hook 一启动就删除；删不掉的会在工作台中报告。在 Linux 和 macOS 上只有你能读它（文件权限 0600，文件夹 0700，且不能经由符号链接到达）。Windows 没有这类权限位：那里的文件依赖数据文件夹从你的用户文件夹继承的访问规则，通常只有你、管理员和系统能读。这不等于“仅所有者可读”：Harness Forge 在 Windows 上不会另设访问规则。如果无法创建这个私有文件（例如文件夹不是私有的或不可写），输入改走管道。要在 Harness Forge 检查之后、hook 启动之前替换这个文件或其文件夹，需要对你自己的数据文件夹有写权限，这本身就意味着已控制你的账户。指令文件在 macOS 和 Windows 上有类似的残余风险：这两个系统没有 `/proc`，求指令文件的真实路径和确认它指向已打开的文件是两个独立步骤，若这台电脑上另一个程序恰在两步之间把某个上级文件夹换成链接，就可能让读取转向别处；Harness Forge 接受这一点，因为改为拒绝会让这两个系统上的指令文件都无法加载（在 Linux 上，真实路径取自已打开的文件本身）。

### OpenCode 插件的 hook

| OpenCode | 在 DSH 里何时触发 |
|---|---|
| `tool` | 每项注册为一个 DSH 工具，参数用插件自己的 schema 校验 |
| `chat.message` | 提示进入会话之前 |
| `chat.params` | 发出模型请求时（温度、输出 token） |
| `tool.execute.before` / `.after` | 工具调用前后，使用 OpenCode 的工具名和参数 |
| `permission.ask` | 审批请求时 |
| `shell.env` | shell 工具的环境变量 |
| `command.execute.before` | OpenCode 命令的提示提交之前 |
| `experimental.chat.system.transform` | 组装系统提示时 |
| `config` | 插件添加的命令成为 DSH 命令 |
| `event` | 会话、消息、片段、权限、命令、文件和压缩事件 |

### MCP 服务的设置

Codex 的服务按同一套规则读取，无论来自 `config.toml` 的 `[mcp_servers.<name>]`，还是 Codex 插件的 `.mcp.json`、`mcp.json` 或清单里的 `mcpServers`：

| Codex 设置 | 在 DSH 里 |
|---|---|
| `command`、`args`、`env`、`cwd`、`url`、`type = "http"` | 遵守；`cwd` 相对插件目录（Codex 的插件加载器同样如此），`type = "http"` 即 Streamable HTTP；没有 `cwd` 的服务器在工作区运行（见「本地 MCP 服务器在哪里运行」） |
| `env_vars`、`bearer_token_env_var`、`http_headers`、`env_http_headers` | 遵守：所列变量从 DSH 的环境传过去 |
| `enabled = false` | 不启动该服务，它的部分显示“disabled in the plugin”（或“in config.toml”）。所有插件的服务都这样处理，包括 Claude Code 的 |
| `auth = "chatgpt"` | 不启动：它需要 ChatGPT 登录，DSH 提供不了。作为缺口报告 |
| `enabled_tools`、`disabled_tools` | 遵守。经能力目录和远程服务时，被过滤的工具不列出；直接挂载的 stdio 服务仍会列出它们，但调用会被拒绝 |
| `default_tools_approval_mode`、`tools.<tool>.approval_mode` | `prompt` 和 Codex 一样，每次调用前先问你。`writes` 每次调用都先问，因为事先不知道哪些工具只读。`auto` 和 `approve` 交给 DSH 自己的审批 |
| `startup_timeout_sec`、`tool_timeout_sec` | 在 DSH 能计时的地方遵守；未设置时，启动限时 120 秒，一次调用限时 10 分钟。远程服务的启动不计时 |
| `omit_tools_from`、`tools.<tool>.output_token_limit` | 忽略：`omit_tools_from` 所指的 Codex 工具界面 DSH 都没有，工具输出也由 DSH 自己限制 |

Codex 给插件服务提供两个变量：`CODEX_HOME`，即你的 Codex 目录（`$CODEX_HOME`，否则是 `~/.codex`）；`CODEX_MCP_NODE_PATH`，即 Codex 自带的 Node.js，在 DSH 里换成运行 DSH 的 Node.js。只有服务的设置用到时才提供。服务的命令或参数用到一个谁都没设置的变量时，不会启动；它的部分显示“needs NAME, which DSH does not provide”，而不是以空程序启动失败。

与 Claude Code 一样，服务的 `command`、`args`、`env`、`url` 和 `headers` 里的 `${VAR}`、`${VAR:-default}` 会按原文替换成变量值，所以展开到 `sh -c '… ${VAR} …'` 这类 shell 脚本参数里的值会成为脚本的一部分：这些值来自插件作者和你自己的环境，Harness Forge 保留这一含义，不对它们加引号。

服务在 DSH 里的名字从不含 `__`，所以工具名 `mcp__<服务>__<工具>` 只属于一个服务：含 `__` 的名字（如 `app__reports`）会把它合并成 `_` 并追加一个短哈希（`app_reports_4880b6d7`），与名为 `app_reports` 的服务区分开。

启动失败的服务在 MCP 这一行重新启动时再试一次，不会因为 Harness Forge 的其他部分各自启动而反复重试；也可以在插件页或**诊断**里对这个部分点**重试**，不用重启 DSH。重试和启动时走同一条路径，所以你关掉的部分、关着的行、未信任的工作区仍然会拦住它。

本地服务没能启动时，它的部分会写明原因。启动前，Harness Forge 先检查程序能否找到、工作目录是否存在、命令或参数里路径变量指向的每个文件夹是否存在。如果启动后才失败（DSH 的 MCP 客户端和能力目录都只留下 “Connection closed”），Harness Forge 会把同一条命令单独再启动一次，最多 5 秒，并补上它的退出码或信号，以及它写到 stderr 的最后 12 行（最多 4 KB），网址里的凭据会去掉。例如：`failed in the capability catalog: discovery failed: Connection closed; started again on its own, it exited with code 254; its last stderr lines: npm error code ENOENT …`。只有宿主启动服务之后连接关闭了，才会再启动：DSH 的 MCP 客户端报出 MCP SDK 的错误码 `CONNECTION_CLOSED`，或能力目录的消息恰好是 `discovery failed: Connection closed`。其他情况都不会再启动：程序无法启动不会（启动前的检查已经指出程序缺失或不能执行），“Connection closed” 只是别的消息的一部分不会，宿主自身的错误（比如能力目录写不了它的状态文件）也不会。Harness Forge 运行期间，同一部件的每种配置最多再启动一次，每点一次“重试”多允许一次。在 Windows 上，这次额外启动用 `taskkill /T /F` 结束，它通过父进程找到程序启动的子进程；如果启动器（例如 `npx.cmd`）已经先退出，它留下的进程就找不到了，可能继续运行。Node 不借助原生模块无法使用 Windows Job Object，所以 Harness Forge 只把失败的 `taskkill` 作为进程警告报告出来，无法阻止这种情况。

### 插件变量与数据文件夹

每个部分得到的是它所属工具文档写明的变量，统一来自 `packages/plugin/src/shared/plugin-environment.ts` 里的一张表：

| 工具与部分 | `${NAME}` 在哪里替换 | 变量 | 放进进程环境的变量 |
|---|---|---|---|
| Claude Code 的 hook 命令 | `command`、exec 形式的 `args` | `CLAUDE_PLUGIN_ROOT`、`CLAUDE_PLUGIN_DATA`、`CLAUDE_PROJECT_DIR`（shell 形式的命令从环境里读）；exec 形式里还有 `${user_config.KEY}` | 这三个，以及每个选项的 `CLAUDE_PLUGIN_OPTION_<KEY>` |
| Claude Code 的本地 MCP 服务 | `command`、`args`、`env`（以及 `cwd`） | 这三个和 `${user_config.KEY}`，其余 `${VAR}`、`${VAR:-default}` 从设置的 `env` 和 DSH 的环境里取 | 这三个，在服务自己的 `env` 之后设置 |
| Claude Code 的远程 MCP 服务 | `url`、`headers` | 同本地服务 | — |
| 技能、命令、智能体的正文；`allowed-tools` 规则 | Markdown 正文；规则 | 这三个、`CLAUDE_SKILL_DIR`，正文里还有 `CLAUDE_SESSION_ID`；技能和智能体正文里还有 `${user_config.KEY}`（只替换非敏感值） | `` !`命令` `` 行得到这三个；正文运行的其他东西都得不到 |
| Codex 的 hook 命令 | `command` | `PLUGIN_ROOT`、`PLUGIN_DATA`、`CLAUDE_PLUGIN_ROOT`、`CLAUDE_PLUGIN_DATA` | 这四个 |
| Codex 的 MCP 服务 | `command`、`args`、`env`、`cwd` | 这四个、环境里的 `${VAR}`，以及没有别处设置时的 `CODEX_HOME`、`CODEX_MCP_NODE_PATH` | 这四个 |
| Agent Plugins 的 MCP 服务 | 只在 `args`、`env`、`cwd` | `PLUGIN_ROOT`、`PLUGIN_DATA`；其他一律不展开 | 这两个，在服务自己的 `env` 之后设置 |
| OpenCode 插件、mod | — | 无：OpenCode 插件以参数拿到项目和文件夹，mod 读 `$.plugin.root` | — |

### 本地 MCP 服务器在哪里运行

没有设置 `cwd` 的 stdio 服务器，和它所属的工具一样：

| 工具 | 没有 `cwd` 时 | 依据 |
|---|---|---|
| Claude Code | 工作区 | 文档没有写（只说服务器可以用 `CLAUDE_PROJECT_DIR` 找到项目）；实测 Claude Code 2.1.318 会在启动它的目录里启动插件的和你自己的服务器：用一个会记下自己所在目录的服务器跑 `claude mcp list` 就能看到 |
| Agent Plugins、Copilot CLI、Cursor | 插件目录 | [Agent Plugins §9.1](https://agent-plugins.org/specification#91-subprocess-environment)（"省略 `cwd` 的 stdio 服务器以插件根目录为工作目录"）。Copilot CLI 和 Cursor 装的就是 Agent Plugins 包，自己没有另写默认值 |
| Codex | 工作区 | 启动器的 `fallback_cwd` 是会话的 `cwd`（[`stdio_server_launcher.rs`](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/stdio_server_launcher.rs)、[`session/mcp.rs`](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/mcp.rs)）；文档没有写 |
| Gemini CLI | 工作区 | 配置里的 `cwd` 原样交给传输层，没写就是 Gemini CLI 自己所在的目录；扩展参考里的例子写 `"cwd": "${extensionPath}"` 才在扩展目录运行（[扩展参考](https://geminicli.com/docs/extensions/reference/)） |
| OpenCode | 工作区 | `cwd` 未设置时 `resolveCwd` 返回工作区目录（[`packages/core/src/mcp/stdio.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/mcp/stdio.ts)） |
| Kimi Code | 插件目录 | 文档没有写（它的 `cwd` 只说是“子进程的工作目录”）；在有出处之前 Harness Forge 保持用插件目录 |

「工作区」：项目自己的资产（项目的 `opencode.json`、`.mcp.json` 等）指项目目录，其余指启动 DSH 的目录——服务器只挂载一次、所有会话共用，没有自己的会话目录。它和 `${CLAUDE_PROJECT_DIR}`、Gemini CLI 的 `${workspacePath}` 是同一个目录。

启动 DSH 的目录只有在 Harness Forge 信任它时才会用上（见[工作区信任](#工作区信任)）。它可能是你从没信任过的检出目录，而在那里启动的服务器会在 DSH 的沙箱之外运行这个检出里的代码：`python -m server` 会导入检出目录里的 `server` 包，`npx pkg` 会运行检出目录自己装的 `pkg`。不受信任时，服务器在你的主目录里运行；不放在插件目录，是因为 `npx` 在那里找不到要运行的包本身。项目自己的资产仍在它的项目里运行，因为它们本来就要等项目被信任。服务器启动后一直留在启动时的目录，直到下次启动：之后再信任这个文件夹，要等服务器重新启动才生效（把它关掉再打开，或重启 DSH）。

Claude Code 把 `${CLAUDE_PLUGIN_DATA}` 放在 `~/.claude/plugins/data/<id>/`。Harness Forge 从不使用那个文件夹：每个插件在本配置的 Harness Forge 数据文件夹里有自己的一份，`<配置>/.harness-forge/data/<id>`，其中 `<id>` 是插件 id，字母、数字、`_`、`-` 以外的字符都换成 `-`（如 `claude-code-chrome-devtools-mcp`）。在拿到它的服务、hook 或 `!` 行启动之前，以及正文第一次提到它时，这个文件夹会被创建，在 Linux 和 macOS 上只有你能读。更新（通过“获取插件”或跟随原工具）不改变插件 id，所以数据保留。**移除**会删除它，和 Claude Code 卸载插件时一样；确认框会显示它的大小，**删除它的数据**默认勾选，取消勾选就保留文件夹（`/harness remove <id> --keep-data` 效果相同）。

### 插件进程从什么环境启动

插件的 hook、命令和技能里的 `!` 行、MCP 服务（以及为说明失败原因而再启动的那一次）、OpenCode 插件、mod 的 `$.process.run` 和 Codex 的 `notify` 程序，都从 DSH 给它启动的每个进程的环境开始（DSH `dsh-subprocess` 的 `scrubbedParentEnv`）：即 DSH 的环境，去掉名字含 `KEY`、`PASSWORD`、`SECRET` 或 `TOKEN`（不分大小写）的变量，以及所有 `DSH_*` 变量。`PATH`、`HOME`、语言区域和代理变量照常传递。显式给部件的内容再设置在它之上：上表里的变量、`CLAUDE_PLUGIN_OPTION_<KEY>`、设置里的 `env`，以及 MCP 服务自己的 `env`。所以需要凭据的插件要点名：`env` 为 `{"GITHUB_TOKEN": "${GITHUB_TOKEN}"}` 的 MCP 服务能拿到你的 `GITHUB_TOKEN`，在 `allowedEnvVars` 里列出它的 HTTP hook 也一样。这与 Claude Code 不同：那里 hook 和 `!` 行继承完整环境；没有在设置的 `env` 里设置就读取 `$GITHUB_TOKEN` 的 hook 脚本，在这里读到的是空值。mod 的 `$.env.set` 只改变该 mod 在本会话余下时间里通过 `$.env.get` 和 `$.process.run` 看到的环境，不会改动 DSH 自己的环境，也不影响其他会话；`$.env.get` 读不到上面那些凭据形状的变量和 `DSH_*` 变量，除非 mod 自己设置过。

### 插件选项（`userConfig`）

Claude Code 插件可以声明需要你填写的选项，比如项目 ID 或密码（[`userConfig`](https://code.claude.com/docs/en/plugins/manifest-reference.md#user-configuration)）。在插件页上点**配置**按钮，会打开按声明生成的表单：每个选项的标题、说明、类型、默认值，以及是否必填。通过“获取插件”安装一个声明了选项的插件后，会直接打开同一个表单。敏感选项用掩码输入框，填写后不再显示：表单只说明有没有设置，留空就保留原值。

- **值用在哪里**：和 Claude Code 一样，`${user_config.KEY}` 会替换成对应的值。替换位置包括本地 MCP 服务的 `command`、`args`、`env`，远程服务的 `url`、`headers`，以及 exec 形式 hook 的 `command`、`args`。hook 进程还会以 `CLAUDE_PLUGIN_OPTION_<KEY>`（键名转大写）拿到每个选项。shell 形式的 hook 命令如果引用 `${user_config.*}`，会报错而不运行，和 Claude Code v2.1.207 起的做法相同（[hooks 参考](https://code.claude.com/docs/en/hooks.md)）。扫描时就会找出这样的处理器（看它的 `command` 和 Windows 命令），部件显示为“部分可用”并列出这些引用，同一部件的其他处理器照常运行。同样的引用写在 exec 形式（带 `args`）里则会被替换。没有值的选项替换成空文本，不会原样留下引用。技能和智能体的正文里也会替换，和 Claude Code 文档一致（只替换非敏感值，敏感值在那里变成占位符）：敏感选项显示为 `[sensitive option KEY]`，绝不显示它的值；没有值的选项显示为 `[option KEY is not set]`；保存新值后正文随之更新。Claude Code 只为技能和智能体正文写了这条，所以命令正文里的 `${user_config.KEY}` 原样保留。没有声明选项的插件，正文里的引用也原样保留。
- **需要配置**：服务或 hook 用到了没有值的必填选项，或者远程服务的 URL 用到了没有值的选项，它就不会启动。这个部分会显示**需要配置**，并列出缺少的选项。保存表单后，相关部分会重新启动，不用重启 DSH。
- **保存在哪里**：非敏感的值放在 `<配置>/.harness-forge/data/user-config/options.json`。敏感的值放进 DSH 的凭据存储，每个插件一条记录；配置里没有凭据存储时，放在同目录的 `secrets.json`。在 Linux 和 macOS 上，这两个文件都只有你能读。敏感值只交给用到它的进程，不会出现在诊断、总览、错误信息和台账里：Harness Forge 会把它换成 `[sensitive value]`，出错的服务写进 stderr 的内容也一样处理。短于 4 个字符的值不会被替换：替换它会把所有包含它的普通词或数字（如 `1`、`on`）一起抹掉，而这么短的值也算不上真正的密钥；需要从输出里藏起来的值请用更长的。
- **生命周期**：更新时保留这些值，并丢掉新版本不再声明的选项。更新改变了某个选项是否敏感时，值会跟着走：变成敏感的，会移进密钥存储；不再敏感的，会被删除，并在表单里明文重新询问；密钥绝不会被移到明文存储里。**移除**插件时会删除它们，即使你选择保留数据也会删除，因为 Claude Code 卸载插件时会删除插件的选项和密钥。

### 权限规则

权限规则和 hook 的 `if` 条件按 [Claude Code 文档](https://code.claude.com/docs/en/permissions) 的方式匹配。shell 规则只与命令本身的词比较，重定向（`> out`、`2>&1`、`<<< x`）不算在内，所以针对 `Bash(git status)` 的 deny 或 ask 规则同样会匹配 `git status > out` 和 `>out git status`。PowerShell 命令也按同样方式读取，不区分大小写；规则和命令两侧的 PowerShell 默认别名都按其 cmdlet 读取（所以 `PowerShell(Remove-Item *)` 也匹配 `rm`、`del` 和 `ri`；deny、ask 规则和 hook 条件在所有平台上识别全部别名，allow 规则只认当前平台上 PowerShell 确实定义的别名，因此在 Linux 和 macOS 上不会批准原生的 `rm` 或 `ls`）；并识别 PowerShell 自己的重定向：`>`、`>>`，流 `1>`–`6>` 与 `1>>`–`6>>`，`*>` 与 `*>>`，合并 `2>&1`…`*>&1`（不算文件），以及 `<`（PowerShell 7 保留此运算符，拒绝运行）。allow 规则批准的是命令本身，不包括它写到哪里，这一点与 [Claude Code](https://code.claude.com/docs/en/permissions#redirections) 相同：命令通过重定向写入的文件需要针对该文件的 `Edit` allow 规则，从工作目录之外读取的文件需要 `Read` allow 规则。各 shell 的空设备（bash 的 `/dev/null`、PowerShell 的 `$null`、Windows 上的 `NUL`）和 `2>&1` 这类描述符复制不需要任何规则。目标含 `~`、通配符或展开时，一律不批准。重定向读写的每个文件，都按对它的 `Read` 或 `Edit` 调用套用同样的 deny、ask、allow 规则，取最严格的结果：任何一处 deny 就拒绝整条命令，否则任何一处 ask 就询问，否则只有命令本身和每个文件都被允许时才允许。符号链接既按写出的路径、也按它实际指向的位置检查：deny 或 ask 规则匹配其中任一个即生效；allow（以及读取工作目录内文件的豁免）则要求两者都满足，所以项目里的链接无法打开项目外的文件。文件规则使用 gitignore 模式：`x` 这样的裸文件名匹配工作目录下任意深度，`./x`、`sub/x` 和 `/x` 只匹配其锚定的位置。

## 本机能找到什么

- **Claude Code。** 插件来自 `~/.claude/plugins/installed_plugins.json`，每个插件取一份安装：最新的用户范围（user scope）安装。为某个项目做的安装（`--scope project`、`--scope local`）在 Claude Code 里只在那个项目的会话中加载，所以不出现在插件列表和 **全部迁移** 中；想在所有地方用，可以手动添加（**获取插件 › 添加这台电脑上的插件文件夹**）。插件是否开启按 Claude Code 自己的 `enabledPlugins` 优先级判断，[以提到它的最高来源为准](https://code.claude.com/docs/en/plugins/loading#find-where-a-plugin-is-enabled)：先是你的 `~/.claude/settings.json`，再是系统文件夹里的托管设置文件（`managed-settings.json` 和 `managed-settings.d/*.json`）。这份列表不属于某个项目，所以项目设置不参与。MDM 和服务器下发的策略读不到。
- **Codex。** `config.toml` 中 `[plugins]` 列出的插件；`enabled = false` 表示已关闭。
- **OpenCode。** 每个配置文件夹一份清单，[与 OpenCode 加载插件的方式一致](https://opencode.ai/docs/plugins/)：`plugins/`（或 V1 的 `plugin/`）下直接放着的 `.ts`、`.js`、`.mjs` 文件和插件包文件夹，以及 `opencode.json(c)` 里的 `plugins`（或 V1 的 `plugin`）条目。本地条目是相对配置文件解析出的文件夹；npm 条目从 OpenCode 安装它的位置读取，即配置文件夹的 `node_modules` 或缓存 `~/.cache/opencode/node_modules`，那里没有安装的会跳过。`~/.config/opencode` 下的插件文件算作你自己的内容（**OpenCode → user**），每个插件包各算一个插件。更深的文件夹不会搜索。[开关插件的条目](https://opencode.ai/docs/plugins/#control)（`-<id>`、`*`、`<前缀>.*`、后面再写一次 id）按顺序生效，先全局配置、后项目配置，按插件 `Plugin.define({ id })` 声明的 id 匹配。这个 id 从源码中读取，不运行代码：注释、字符串和模板字符串里的不算，而且必须是唯一一处声明里的普通字符串。其中的转义（`\u002e`、`\x2e`、`\n`）按 JavaScript 的规则解码。被 OpenCode 关掉的插件显示为关闭，**全部迁移** 不会带上它。插件的 id 可能没有声明、声明了不止一次、是算出来的，或者用了模块里 JavaScript 不接受的转义写法（比如旧式八进制 `\1`）。这时如果有 `*`、`-*` 以外的条目可能开关它，就无法判断 OpenCode 是否运行它：它显示为“可能已关闭”并说明原因，**全部迁移** 也不会带上它，但你仍可以单独迁移。你自己的插件文件只有全部被关掉时才整体显示为关闭，否则只保留 OpenCode 一定会运行的那几个文件。解析不了的条目（比如带主机名的 `file://` 地址）会跳过，并在 **设置** 页面列出；其他插件照常列出。
- 在原工具里关掉的插件仍会列出，标为已关闭，并且不随 **全部迁移** 一起迁移。

## 插件文件怎么读

每个插件只按一个工具的布局读取，即它迁移自的那个工具，规则完全依照该工具的文档；其他工具读的文件不碰。

- **Claude Code**（[清单参考](https://code.claude.com/docs/en/plugins/manifest-reference#how-each-key-combines-with-its-default-location)）：读 `.claude-plugin/plugin.json`。`commands`、`agents`、`outputStyles`、`workflows`、`experimental.themes`、`experimental.monitors` 会替换各自的默认文件夹，并给出与 Claude Code 相同的提示 `Default <folder>/ folder is ignored because the manifest sets "<key>"`。`skills` 是在 `skills/` 之外追加；列出的文件夹里若直接有 `SKILL.md`，它本身就是一个 skill，否则读它下面各个 `<名称>/SKILL.md`。`skills/README.md` 这类散放的 Markdown 文件从不算 skill；`skills` 路径直接指向 `SKILL.md` 文件时，按 Claude Code 的报错 `path is a file; skills entries must be directories containing SKILL.md` 拒绝；同一个 skill 从两处读到只算一次。两个不同的 skill 同名时保留先读到的，不会自己造出带后缀的名字。`hooks`、`mcpServers`、`lspServers` 分别与 `hooks/hooks.json`、`.mcp.json`、`.lsp.json` 合并：先读默认文件，同名时后声明的替换先声明的。不带点的 `mcp.json` 从不读取。
- **Claude Code 市场条目**本身也是清单（[条目字段如何与 plugin.json 合并](https://code.claude.com/docs/en/plugins/manifest-reference#how-entry-fields-combine-with-plugin-json)、[strict 模式](https://code.claude.com/docs/en/plugins/marketplace-reference#strict-mode)）。没有 `plugin.json` 时条目就是清单，其中的 `hooks` 只接受内联对象。有 `plugin.json` 且 `strict` 未设或为 `true` 时，条目的 `commands`、`agents`、`skills`、`outputStyles`、`themes` 追加到它后面，条目的 `hooks` 按事件替换清单里同一事件的 matcher，条目的 `mcpServers`、`lspServers`、`userConfig`、`channels` 不生效。`"strict": false` 时，只要条目声明了这六个字段中的任何一个，就与 `plugin.json` 冲突，插件不会安装：`Plugin <name> has conflicting manifests`。来源是市场根目录、又列出了 `skills` 的条目，只加载列出的那几个，不读 `skills/` 里的其他 skill：`anthropics/skills` 的 `document-skills` 和 `example-skills` 是两个插件，各有各的 skill。凡是从市场来的插件都会用到条目：**获取插件**把条目记在自己的副本里；发现会从 Claude Code 自己的缓存（`~/.claude/plugins/cache/<市场>/<插件>/<版本>`）所属市场里读出条目；跟随、更新和下次启动都会带着条目重读副本。你直接指定的文件夹按原样读，因为 Claude Code 对这种文件夹也不读 `marketplace.json`。
- **Codex**（[构建插件](https://developers.openai.com/plugins/build/plugins)；文档没写的地方以 Codex 的插件加载代码为准）：优先读根目录的 portable `plugin.json`，skill 在 `skills/`，MCP 服务在 `mcp.json`，hook 来自 `extensions.com.openai` 或 `.codex-plugin/plugin.json`。没有它时读 `.codex-plugin/plugin.json`，其中的 `skills`、`hooks`、`mcpServers` 分别替换 `skills/`、`hooks/hooks.json`、`.mcp.json`。
- **Agent Plugins**（[加载与发现](https://agent-plugins.org/client-implementers/loading-and-discovery)）：只读 `skills/` 和 `mcp.json`。
- **OpenCode**（[配置](https://opencode.ai/docs/config/)）：MCP 服务读 `opencode.json(c)` 里的 `mcp`。
- **Gemini CLI**（[扩展格式](https://geminicli.com/docs/extensions/reference/#extension-format)）。从扩展根目录的 `gemini-extension.json` 读取 `mcpServers`，从 `skills/<name>/SKILL.md` 读取技能。仓库同时带有多种清单时，在 `preload` 中写 `gemini-cli:<路径>` 可指定读取这份清单。[MCP 服务](https://geminicli.com/docs/tools/mcp-server/)用 `command` 表示 stdio，`httpUrl` 表示 Streamable HTTP，`url` 表示 SSE。MCP 字段中的 [`${extensionPath}`、`${workspacePath}` 和 `${/}`](https://geminicli.com/docs/extensions/reference/#variables) 分别展开为扩展目录、工作区和系统路径分隔符。服务器的 `env` 和 `headers` 里，`$NAME` 和 `${NAME}`（Windows 上还有 `%NAME%`）随后从环境变量读取，[与 Gemini CLI 一致](https://geminicli.com/docs/tools/mcp-server/#environment-variable-expansion)：它视为敏感的变量不读（名字含 `TOKEN`、`KEY`、`SECRET`、`AUTH` 等，或值看起来像凭据），未设置的为空。`env` 里会改变程序加载方式的变量（如 `NODE_OPTIONS`、`LD_PRELOAD`）会被丢弃。服务器的 `includeTools` 和 `excludeTools` 限定 DSH 提供它的哪些工具，`excludeTools` 优先。`commands/` 里的 [TOML 命令](https://geminicli.com/docs/cli/custom-commands/)成为命令，子文件夹让 `git/commit.toml` 成为 Gemini CLI 里叫 `git:commit` 的命令：`prompt` 是正文，`description` 是说明；`{{args}}` 是命令后面输入的文字，正文里没有它时，和 Gemini CLI 一样把输入的整条命令附在后面。`!{…}` 在会话目录里运行，替换成它的输出（失败时再加一行 `[Shell command exited with code N]`），遵守 Claude Code `!` 命令的规则：其中的 `{{args}}` 作为一个词交给 shell（Gemini CLI 是转义后放进去），而且只能放在明确是参数的位置；不受信任的工作区里什么都不运行。`@{…}` 替换成文件内容，范围和这条命令的 `@文件` 能附上的相同；文件夹、图片和 PDF 不注入。文件或命令带进来的文字不会再被当作注入来读。和 Claude Code 的 `!` 命令一样，DSH 运行 shell 注入前不会询问。`agents/*.md` 里的[子智能体](https://geminicli.com/docs/core/subagents/)成为智能体；它们的 `tools` 写的是 Gemini CLI 的工具名（`run_shell_command`、`read_file`、`write_file`、`replace`、`glob`、`grep_search`、`web_fetch`、`google_web_search` 等），按 DSH 的对应工具来读，`*`、`mcp_*` 和 `mcp_<server>_*` 按 Gemini CLI 的含义来读；[远程子智能体](https://geminicli.com/docs/core/remote-agents/)（`kind: remote`）列为缺口，因为 DSH 不支持它用的 Agent2Agent 协议。上下文文件（`contextFileName`，一个或多个名字，否则默认的 `GEMINI.md`）加进每个会话的系统提示词，其中的 `@file.md` 导入只能来自扩展目录内部。钩子、策略、主题、扩展设置、工具排除规则、计划存储目录和仓库迁移列为缺口，DSH 不会启用这些部分。
- **Cursor**（[插件参考](https://cursor.com/docs/reference/plugins)；cursor.com/docs 现在由 docs.grok.com 提供）。读取 `.cursor-plugin/plugin.json`，其中的 `skills`、`agents`、`commands`、`mcpServers` 会[替换](https://cursor.com/docs/reference/plugins#grok-build-plugin-component-discovery)默认的 `skills/`、`agents/`、`commands/` 和 `mcp.json`。智能体是 `.md`、`.mdc`、`.markdown` 文件，命令另外还可以是 `.txt`。只有在没有 `skills/` 也没有 `skills` 字段时，根目录的 `SKILL.md` 才算作唯一的技能。只有 Agent Plugins `plugin.json` 的插件按 Agent Plugin 读取，但使用 Cursor 的变量。stdio 服务的 `command`、`args`、`env`、`cwd` 中，`${CURSOR_PLUGIN_ROOT}` 和 `${CLAUDE_PLUGIN_ROOT}` 是插件目录；这些字段以及远程服务的 `url`、`headers` 中，[`${env:NAME}`、`${userHome}`、`${workspaceFolder}`、`${workspaceFolderBasename}`、`${pathSeparator}` 和 `${/}`](https://cursor.com/docs/mcp#config-interpolation) 会展开，未设置的 `${env:NAME}` 为空（Cursor 文档没写这一点）。`envFile` 不读取，会有一条备注说明。`rules/`（或 `rules` 指定的路径）里带 `alwaysApply: true` 的[规则](https://cursor.com/docs/reference/plugins#rules-format)去掉 frontmatter 后加进每个会话的系统提示词。按文件模式、按需或由模型决定是否生效的规则、钩子（`hooks/hooks.json`）以及值在 Cursor 控制台里设置的 `variables` 都列为缺口。
- **GitHub Copilot CLI**（[插件参考](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference)）。旧格式清单依次在 `.plugin/plugin.json`、`plugin.json`、`.github/plugin/plugin.json`、`.claude-plugin/plugin.json` 查找；判断一个文件夹是不是 Copilot CLI 插件看的是 `.github/plugin/plugin.json` 这个文件，而不是 `.github` 文件夹。技能来自 `skills/`，智能体来自 `agents/*.agent.md`（和 Copilot CLI 一样按文件名命名），命令只来自 `commands` 指定的路径，MCP 服务来自 `.mcp.json` 和 `.github/mcp.json` 或 `mcpServers` 字段；每个字段都替换对应的默认位置。根目录带 Agent Plugins schema 的 `plugin.json` 优先：这时技能和 `mcp.json` 只在固定位置，智能体和命令在 `com.github.copilot/` 里（智能体是 `.agent.md` 或 `.md` 文件，GitHub 的 `awesome-copilot` 市场就以后者发布）。`"type": "local"` 是 stdio；服务的 `tools` 只要不是 `*`，DSH 就只提供其中列出的工具。stdio 服务可以用 `${PLUGIN_ROOT}`、`${PLUGIN_DATA}` 及其别名 `${CLAUDE_PLUGIN_DATA}`、`${COPILOT_PLUGIN_DATA}`，`${VAR}` 和 `${VAR:-default}` 从环境变量读取；不带花括号的 `$VAR` 不展开。钩子、规则、LSP 服务和 `extensions` 列为缺口；Agent Plugins 包里 `com.github.copilot/extensions/` 下的每个文件夹也是缺口，每个 Copilot CLI 扩展一项。
- **Kimi Code**（[插件](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html)）。读取 `kimi.plugin.json`，没有时读 `.kimi-plugin/plugin.json`。技能来自 `skills` 指定的路径，没有这个字段时来自根目录的 `SKILL.md`；智能体来自 `agents/` 或 `agents` 指定的路径；命令只来自 `commands` 指定的路径，文件夹会递归读取；MCP 服务来自清单里的 `mcpServers`。有 `url` 而没有 `transport` 的服务是 Streamable HTTP，`"transport": "sse"` 是 SSE；`enabledTools`、`disabledTools`、`startupTimeoutMs`、`toolTimeoutMs` 都会保留，`bearerTokenEnvVar` 会在连接时把该变量的值作为 `Authorization: Bearer` 发送。Kimi Code 不在 MCP 字段里展开变量，DSH 也不展开；技能里的 `${KIMI_SKILL_DIR}` 暂不展开。[`systemPrompt` 和 `systemPromptPath`](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html#system-prompt-instructions) 合成一个部件，加进每个会话的系统提示词，内联文字在前；任何一项超过 32 KB 就不加，和 Kimi Code 一样。钩子、`sessionStart` 和 `skillInstructions` 列为缺口。有些仓库带的 `.kimi-code-plugin/plugin.json` 不是 Kimi Code 会读取的文件，只会在“其他工具的清单”备注里提到。
- 纯 Agent Skills 文件夹在 MCP 文件上没有哪个工具定过规则：先读 `.mcp.json`，再读 `mcp.json`，同名时后者替换前者。
- 根目录有 `SKILL.md` 的文件夹本身就是一个 skill，这是 [Agent Skills 规范](https://agentskills.io/specification#directory-structure)的定义（“a directory containing, at minimum, a `SKILL.md` file”）。只有一个 skill 的仓库（比如 `op7418/Humanizer-zh`）就是这样。它按 skill frontmatter 的 `name` 命名，没有就用文件夹名。按规范，它的其他文件夹都是这个 skill 自己的文件（“any additional files or directories”），所以里面的 `skills/` 不会当成更多 skill 读；被这样略过的 skill 文件夹会在插件上用一条备注列出。带清单或 `skills/` 文件夹的 Claude Code 插件仍按它自己的布局读，那里 `skills/` 优先于根目录的 `SKILL.md`。
- 来源本身是插件市场而不是插件（有 `marketplace.json`，没有插件部件）时，Claude Code 同样什么都不加载（[排障](https://code.claude.com/docs/en/plugins/troubleshooting#--plugin-dir-at-a-marketplace-root-doesnt-load-the-plugins-under-plugins)）。**获取插件**会提示“`<来源>` 是一个插件市场，不是插件。”，并给出 **打开它** 按钮，按市场打开它。
- `url` 为空或缺失的远程 MCP 服务，是给以后再配置的连接器（比如在 Claude 应用里配置）留的占位；Claude Code 把它显示为 `not configured`，也不会去连接（[MCP](https://code.claude.com/docs/en/mcp#connection-failures-and-unconfigured-servers)）。Harness Forge 同样不启动它，并在该部分上写明原因。
- 里面没有任何插件部件的文件夹不是插件。发现会略过它，并在 **设置** 页写明原因；**获取插件** 和安装都会拒绝它：“在 `<来源>` 没有找到插件的任何部分。应为插件清单、技能文件夹或 SKILL.md。”读到了清单、但除此之外什么都没有的插件是空插件，作者发布时就是这样（Cursor 的好几个插件只有清单和图标）；**获取插件** 会这样说明：“插件 `<名称>` 是空的：它有清单，但没有技能、命令、智能体、MCP 服务、钩子或其他部分，没有可以安装的内容。”工具自己安装的插件仍会列出，因为部件可能来自你的设置，比如状态行。

同一个服务名只算一个 MCP 服务，不会出现两份。插件若还带着其他工具的清单，会附一条提示列出它们（`also has manifests for Codex, Cursor, …; using the Claude Code one`）。旧版 Harness Forge 迁移过的插件，会在下次启动时重新读取：新读法不再产生的部分（比如同一服务的第二份 `arxiv-86f4883c`）从账本中移除并在插件上注明，其余 id 不变，你关掉的部分仍保持关闭。

## 账本

Harness Forge 安装过的内容记录在配置档的 `.harness-forge/state.json` 里。其中有部分读不出来时，先把原文件原样保留为旁边的 `state.json.unreadable-<时间>`（不会被覆盖），再修复缺少可补全字段（安装时间）的记录，其余有效记录照常保留。读不出的记录会被略过，**诊断** 里会显示一条故障，写明这些记录和保留副本的位置。由更新版本的 Harness Forge 写下的账本不会被读取，也绝不会被覆盖：Harness Forge 以空的安装列表启动，所有安装都会被拒绝，故障信息会提示你升级。

## 状态行

![claude-hud 的状态行显示在 DSH 输入框下方，由 Harness Forge 按你 Claude Code 的 statusLine 绘制](../assets/statusline.zh.webp)

Claude Code 的[状态行](https://code.claude.com/docs/en/statusline)由 **Harness Forge 状态行** 行运行，显示在你正在查看的对话的输入框下方，默认只显示一行（点 **+N** 展开其余各行）。它来自你迁移的 Claude Code 设置（`~/.claude/settings.json` 里的 `statusLine`）；没有迁移设置时，来自你设置里 `statusLine` 运行的那个已迁移插件，比如完成 `/hud` 设置后的 claude-hud。同一时间只有一条状态行生效，你自己的设置优先。可以在 **设置 → 状态行** 里关掉。

- **有适配器时也只有一条。** 已启用的适配器带来了这个状态行部分（`harnessForge.ports`），或提供 `status-line` 能力（`harnessForge.provides`）时，Harness Forge 不再显示状态行：这个部分显示为由该适配器提供，设置里会说明移除适配器后 Harness Forge 会自己显示。

- **什么时候运行。** 与 Claude Code 一致：对话显示出来时运行一次，之后每次模型回复、每次压缩完成后再运行，300 毫秒防抖；`command` 改了会立即运行；`refreshInterval` 会按秒数定时再运行；新的一次运行会取消还没结束的上一次。只有浏览器正在显示这个对话时才运行。修改 `settings.json` 后两秒内生效。
- **它拿到什么。** 命令在会话目录中经 bash 运行（Windows 上没有 Git Bash 时用 PowerShell），带上你导入设置里的 `env`，以及按显示宽度算出的 `COLUMNS` 和 `LINES`。stdin 里是 DSH 能填的文档字段：`session_id`、`session_name`（只在你或模型起过名字时才有；DSH 取首句几个词生成的标题不算，正如 Claude Code 不填它的默认名称）、`cwd`、`workspace.current_dir`、`workspace.project_dir`、`workspace.added_dirs`（总是空的：DSH 会话只有一个目录）、`workspace.git_worktree` 和 `workspace.repo`（从 `.git` 读出）、`model.id` 和 `model.display_name`（DSH 的模型及它在 DSH 模型目录里的名字）、`context_window.*` 和 `exceeds_200k_tokens`（来自上一次回复的用量和模型的上下文窗口；DSH 没有自动压缩窗口，所以 `used_percentage` 按整个窗口计算）、`effort.level`（会话设定的，否则取模型适配器默认发送的）、`output_style.name`、`transcript_path`（Harness Forge 为 hook 保存的 Claude Code 格式记录，hook 行开启时才有）、`agent.name`（会话以导入的智能体运行时），以及 `version`——这是 **DSH 的**版本，不是 Claude Code 版本。
- **不填的字段（DSH 没有这些值）：** `cost.*`、`rate_limits.*`、`prompt_cache`、`prompt_id`、`fast_mode`、`thinking.enabled`、`vim.mode`、`pr.*` 和 `worktree.*`。脚本会读到它们不存在，Claude Code 文档本来就说明这些字段可能不存在。
- **显示什么。** 输出的每一行；ANSI 颜色、粗体、暗淡、斜体、下划线和删除线，颜色会和主题的文字色混合，为深色终端写的状态行在浅色和深色主题下都看得清；以及 `padding`。链接（OSC 8）只显示文字，其他转义序列和控制字符一律去掉：输出只当文字绘制，从不当作标记。最多 20 行，每行 1000 个字符。
- **DSH 还没加载的会话**（从列表里打开、还没继续的）在它运行之前不显示状态行，这不算失败。
- **失败时。** 只有退出码为 0 才显示输出；退出码非 0 或没有输出时这一行为空。失败只提示一次（按失败类型和命令计），直到下一次成功运行。一次运行超过 15 秒会被停止，保留上一次的输出。状态行出什么问题都不会拖住会话。
- **不运行的情况：** 项目 `.claude/settings.json` 里的 `statusLine`、`hideVimModeIndicator`（DSH 没有 vim 模式），以及导入设置里设了 `disableAllHooks` 时的任何 `statusLine`（这时 Claude Code 只运行托管设置里的状态行，而 DSH 没有托管设置）。

## 代码智能（LSP 服务）

Claude Code 插件的 [LSP 服务](https://code.claude.com/docs/en/plugins/manifest-reference#lspservers)（`.lsp.json` 或 `lspServers`）由 **Harness Forge 代码智能** 行运行，规则与 Claude Code 相同：

- **只在受信任的文件夹里运行。** 语言服务会运行它打开的项目里的代码（rust-analyzer 会运行构建脚本和过程宏，其他服务会加载项目的插件），而且不在 DSH 的沙箱里。所以它和项目 hook、shell 命令一样，只在 Harness Forge 信任的文件夹里启动：Claude Code 或 Codex 信任的文件夹，或者你在 Harness Forge 里信任过的文件夹。在其他文件夹里不启动服务，编辑后也没有问题报告，`LSP` 工具会回答这个文件夹不受信任、去哪里信任它，总览页上这个文件夹的 **信任此文件夹？** 提示会列出在等待的服务。信任之后，同一个会话的下一次请求就生效；撤销信任会停掉它的服务。服务所在文件夹以外的文件，也只有来自受信任的文件夹才会交给它，因为服务会加载它打开的文件所属的项目（gopls 加载它的 module，tsserver 读取离它最近的 `tsconfig.json`）；其他文件，工具会给出同样的回答。DSH 的任何权限模式下都是这样，完全访问也不例外。
- **用到时才启动。** 第一次用到它负责的文件类型时启动，每个工作区根目录一个（取它的 `workspaceFolder`，否则取会话目录）。`command`、`args`、`env` 和 `workspaceFolder` 里的 `${CLAUDE_PLUGIN_ROOT}`、`${CLAUDE_PLUGIN_DATA}`、`${CLAUDE_PROJECT_DIR}` 和 `${user_config.KEY}` 会被替换，这三个路径也会导出给它。10 分钟没有请求、插件被移除或关闭、DSH 退出时，服务会停止（发送 `shutdown` 和 `exit`，超过 `shutdownTimeout` 后结束进程，DSH 退出时最多等 5 秒）。`startupTimeout`、`requestTimeout`、`restartOnCrash` 和 `maxRestarts` 按文档工作；`socket` 和 Claude Code 一样也走 stdio。同一个扩展名由最先声明的服务负责。
- **服务程序。** 和 Claude Code 一样，服务程序要你自己安装。程序不在 `PATH` 上时，这个部分会显示错误，并给出插件 README 里的安装命令，例如“typescript-language-server is not installed: it was not found on PATH. typescript-lsp says to install it with: npm install -g typescript-language-server typescript”；装好之后下次用到就会启动。
- **`LSP` 工具。** 只要声明了任何服务，模型就有一个 `LSP` 工具，支持文档列出的操作：`goToDefinition`、`findReferences`、`hover`、`documentSymbol`、`workspaceSymbol`、`goToImplementation`、`prepareCallHierarchy`、`incomingCalls`、`outgoingCalls`，以及列出文件错误和警告的 `diagnostics`。行号和列号从 1 开始；回答最多列 100 项、16000 个字符。Claude Code 没有公开它这个工具的输入格式，所以这些参数名是 Harness Forge 自己定的。它是只读的，和其他工具一样经过权限规则和 hook（`Read(…)` 规则按它的 `filePath` 生效，Claude Code 对 `LSP` 也是这样）；已经有别的工具叫 `LSP` 时不提供。停止这一轮时，调用会立刻结束；服务正在回答的请求会收到 `$/cancelRequest`；正在启动的服务会继续启动，留给下一次调用。
- **编辑后的诊断。** `write`、`edit`、`apply_patch` 或 `str_replace_editor` 改了某个服务负责的文件后（除非它的 `diagnostics` 为 `false`），模型只会收到这次编辑新引入的错误和警告（Claude Code 的模型收到的是“服务报告的错误和警告”；提示和信息级别的内容，比如未使用的名字，不会给出），开头是“Found N new diagnostic issues in M files”。服务在 4 秒内回答时随编辑结果一起给出，否则随下一次请求给出。每条消息最多 500 个字符，整份报告最多 50 个问题、16000 个字符，超出的部分会注明省略了多少：服务的消息常常引用项目里的源码。
- **差异。** 一个无效的条目只让它自己这个部分失败，而 Claude Code 会跳过整个文件。消息格式错误、过大，或在 stdout 输出协议以外的内容，都会断开服务，与 Claude Code 一致。服务启动后的 20 秒内，请求会等它报告的启动工作（`$/progress`，比如 typescript-language-server 加载项目）完成再发，免得第一次回答只依据当前打开的文件。

## 已知缺口

以下是工作台给出的原因，都来自插件文件或运行时实际发生的事。

| 原因 | 含义 |
|---|---|
| 没有对应界面 | 主题、工作流、监视器、MCP 应用等界面在 DSH 里没有直接位置；适配器可以重建：**用 AI 补上**。状态行由 Harness Forge 的状态行行运行（见“状态行”） |
| 事件不会触发 | hook 配置监听了 DSH 不触发的事件，这些 hook 不会运行；适配器有时可以借 DSH 自己的事件触发它们 |
| 无法拦截 | `PreCompact` 的 hook，以及 Codex 的 `PostCompact` hook，在事后运行，不能阻止压缩或结束回合 |
| 处理器不执行 | broker 不执行的 hook 处理器类型 |
| 未映射 | 插件的 `bin/` 可执行文件（Claude Code 会把它加到 `PATH`），以及项目 `opencode.json` 里按 npm 包名引用的 OpenCode 插件（它们不在项目文件夹里）：列出但不运行。LSP 服务会运行（见“代码智能”） |
| 托管连接器 | Codex 应用连接器由 OpenAI 托管，只能登录 ChatGPT 或 Codex 后使用，本地无法替代 |
| 实验性运行时 | Claude Code mods 和 OpenCode 插件通过兼容层调用宿主 API，超出已支持部分的调用会失败；代码成功运行过之后不再显示这条。只为 OpenCode V2（`Plugin.define` 加 `setup(ctx)`）写的插件暂时加载不了，它的部分会说明 |
| 未知传输 | 既没有命令也没有 URL 的 MCP 服务标为无法使用，不启动。OpenCode 本地服务的 `command` 数组按“可执行文件加参数”读取 |
| 未声明的选项 | MCP 服务用 `${user_config.KEY}` 引用了 `userConfig` 和它的 channel 都没有声明的选项时，标为无法使用，不启动；Claude Code 会把它报为错误。Claude Code 的文档没有说明 hook 用了这样的选项时会怎样，所以由 Harness Forge 决定：`command` 或 `args` 用了这类选项的 hook 处理器不启动（启动失败，并写明是哪个选项，与 shell 形式的 `${user_config.*}` 一样），同一文件里的其他处理器照常运行。这个部件显示为“部分可用”，并列出这些选项。插件的其他部分照常工作 |
| `plugin.json` 里的 `statusLine` | 只提示、不迁移：Claude Code 不从那里读取。插件安装脚本写进你设置里的状态行会迁移 |
| 需要 ChatGPT 登录 | `auth = "chatgpt"` 的 Codex MCP 服务使用你的 ChatGPT 会话；DSH 没有，所以不启动 |
| 输出风格 | 见上文“输出风格” |
| 设置失败 / 运行失败 | 记录下的错误原文 |

没有声明许可证的插件可以在本地使用。评估里仍会记下这一点，因为发布由它派生的东西（例如适配器）需要先决定许可证。

远程 MCP 服务和调用外部程序的 hook 需要网络或本机上有那些程序；缺少时这个部分以对应错误失败。

DSH 0.3 内置的 Chat 预设只提供 `web_search` 和 `web_fetch`（`dsh-web-app` 的 `presets/chat.patch.yml` 里，`@deepseek-ai/dsh-tool-registry-native` 一行设了 `allow: [web_search, web_fetch]`），所以迁移来的插件的工具和 Harness Forge 自己的工具在 Chat 里不会提供；需要它们时请换用别的预设。

## 从网络获取的插件

**获取插件** 按工具能获取的内容如下。插件都走与本地插件相同的安装路径，所以上面各表同样适用于它的各个部分。

| 工具 | 插件市场 | 市场条目里的插件来源 | 直接粘贴 |
| --- | --- | --- | --- |
| Claude Code | git 仓库中的 `.claude-plugin/marketplace.json`（`owner/repo`、git 地址、`@ref`/`#ref`），或 `marketplace.json` 的网址 | 相对路径（包括 `metadata.pluginRoot` 下的纯名称）、`github`、`url` 和 `git-subdir`（仅 HTTPS，可带 `ref` 或 40 位完整 `sha`，也可写作 `URL#sha`）、`npm`（来自 npm 官方仓库或你配置的仓库）、`archive`（HTTPS 上的 zip，按 `sha256` 校验）；`command` 会列出但不安装 | 插件仓库或其中的子目录 |
| Codex | git 仓库中的 `.agents/plugins/marketplace.json` | `local`、`url`、`git-subdir`、`npm` | 插件仓库（`.codex-plugin/plugin.json`） |
| Cursor | git 仓库中的 `.cursor-plugin/marketplace.json`（[多插件仓库](https://cursor.com/docs/reference/plugins)） | 从仓库根目录算起的路径（`"teaching"`、`"third_party/gmail"` 或 `{ "path": … }`），设置了 `metadata.pluginRoot` 时接在它后面；`github` 和 `url` 与 Claude Code 相同 | 插件仓库（`.cursor-plugin/plugin.json`） |
| Copilot CLI | git 仓库中的 `.github/plugin/marketplace.json`（[`marketplace.json`](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#marketplacejson)） | 从仓库根目录算起的路径（`"plugins/x"` 就是 `"./plugins/x"`），不带 `./` 的路径接在 `metadata.pluginRoot` 后面；`github` 和 `url`，可带 `ref`、`sha` 和 `path` | 插件仓库 |
| Kimi Code | Kimi Code 自己格式的目录文件或网址（[自定义市场 JSON](https://www.kimi.com/code/docs/kimi-code-cli/customization/plugins.html)：条目用 `id` 命名） | 文件旁边的文件夹、zip 网址（也可以是相对于网上目录文件的地址）、GitHub 仓库网址（`/tree/<ref>/<path>`、`/releases/tag/<tag>`、`/commit/<sha>`）、GitLab 的 `/-/tree/<ref>/<path>` 网址、带 `#<ref>:<path>` 的 git 地址。`clients` 不含 `cli` 或 `platforms` 不含本机系统的条目会列出原因，不能安装 | 插件仓库（`kimi.plugin.json`） |
| Agent Skills | （无） | 无 | 一个技能文件夹仓库，或只有一个 skill 的仓库（根目录有 `SKILL.md`） |
| OpenCode | （OpenCode 没有插件市场） | 无 | npm 包（`name`、`name@version`、`@scope/name`） |

一个仓库可以同时有几个工具的市场文件。Harness Forge 把它们当作一个市场来读：所有文件的条目按名称合在一起。两个文件列出同一个名称时，按上表的顺序（Claude Code、Codex、Cursor、Copilot CLI）排在前面的文件为准，所以从 Claude Code 或 Codex 市场装过的插件仍然是同一个插件。每个条目按它所在文件的工具来读：`.cursor-plugin/marketplace.json` 里的条目作为 Cursor 插件安装，不属于市场本身工具的条目旁边会标出它的工具。相对路径不会离开仓库；`github` 或 `url` 来源的 `path` 是插件在那个仓库里的文件夹，和 `git-subdir` 一样检查。Kimi Code 自己的目录不在默认列表里：它的文档给出的地址（`${baseURL}/plugins/marketplace`，来自登录后的服务）需要登录 Kimi，官方插件也需要 Kimi 登录或浏览器扩展；粘贴目录的网址即可打开。

按 Claude Code 的规则，市场条目本身也是一份清单：插件没有 `plugin.json` 时，条目就是清单；有的话，条目里的 `skills`、`commands`、`agents` 和 `hooks` 会加进去，除非条目写了 `"strict": false`。Harness Forge 把合并后的清单写进它自己的插件副本里，所以像 `anthropics/skills` 这种在条目里按路径列出技能的市场，安装后得到的正是条目指定的那些技能。

OpenCode 的 npm 插件在 Bun 运行时中运行，与磁盘上找到的 OpenCode 代码插件相同。确认之前，npm 完全不会运行。Harness Forge 自己从 npm 配置的仓库读取这个包：仓库地址取 `npm_config_registry` 或 `~/.npmrc` 中的 `registry=` 一行，都没有时用 npm 官方仓库。版本只能是确切的版本号或 `latest` 这样的标签，不能是版本范围。它从仓库自己的地址下载该版本的压缩包，并按仓库给出的 sha512 校验值核对。不读取按作用域配置的仓库，也不使用仓库登录凭据。确认界面会显示仓库地址，以及插件声明了多少个依赖。这些依赖在你确认后，像 OpenCode 安装插件那样，用 `npm install --ignore-scripts` 从该仓库安装。插件若直接或间接依赖 git 仓库、网址或本地目录，会被拒绝安装。确认之后，npm 会按它自己的配置解析依赖，过程中可能访问其他主机，例如你的 npm 设置或仓库重定向所指的主机。Harness Forge 检查的是解析结果中记录的包：每个包都必须是来自该仓库、带完整性校验值的压缩包。无论你的 npm 设置如何，Harness Forge 都要求 npm 以第 3 版 lockfile 记录结果；无法这样读取的结果会被拒绝，而不是照装。

### 确认之前来源能做什么

你确认之前，取回的内容一概不会运行：插件和插件市场的钩子、脚本、git 设置、安装步骤都不会。安装的就是你在确认界面看到的内容：如果下载的文件在你看过之后发生变化，或者更新时的版本与“检查更新”找到的不一致，Harness Forge 会拒绝安装。如果“检查更新”比对过的已安装副本之后变了（例如中间又装了另一个更新），这次更新也会被拒绝，需要重新检查。来自这台电脑上已有插件市场或文件夹的插件同样会被复制：打开确认界面时复制一份，你确认的和最终安装的都是这份副本，期间即使原工具刷新了它的插件市场也不受影响，原文件夹保持原样。

- **插件市场只能指向公网 HTTPS 来源。** 其中的 git 条目必须是公网地址上的 `https://` 地址，并且不跟随重定向。`archive` 通过 HTTPS 下载。`npm` 条目只能指定 npm 官方仓库或你配置的仓库。插件市场不能让 Harness Forge 访问这台电脑、你的局域网，也不能让它使用 `ssh`、`file:` 或其他 git 传输方式。你自己粘贴的来源可以是任意主机，可用 `https`、`http`、`ssh`、`git` 或 `file`；但任何重定向，即使来自你粘贴的地址，也必须指向公网地址。
- **不使用代理时，每个连接都发往检查过的地址。** Harness Forge 自己的下载（插件市场文件、GitHub 压缩包、npm 元数据和压缩包）都连接到它检查过的地址。对插件市场里的 git 地址，git 同样只连接到检查过的地址，这需要 git 2.37 或更新版本。没有满足条件的 git 时，GitHub 上的来源改为下载压缩包，其他主机则拒绝获取。
- **使用代理时，只访问已知的主机。** Harness Forge 使用 `HTTPS_PROXY`、`HTTP_PROXY` 或 `ALL_PROXY` 中设置的代理（`http://` 或 `https://` 代理，需要时可带用户名和密码），并跳过 `NO_PROXY` 中的主机，与 git 和 npm 的做法相同。主机名由代理解析，Harness Forge 无法知道它实际指向哪里。因此通过代理时，它只访问 `github.com`, `codeload.github.com`, `api.github.com`, `raw.githubusercontent.com`, `objects.githubusercontent.com`, `registry.npmjs.org`、你配置的 npm 仓库，以及你自己粘贴的来源所在的主机。插件市场条目或重定向如果指向其他主机，会被拒绝，并给出主机名。要从这样的主机安装，请自己粘贴那个来源；如果能直接访问该主机，也可以把它加入 `NO_PROXY`。这依赖于你的代理：主机名由代理解析、连接也由代理建立，所以对上面这些主机，Harness Forge 信任代理的结果。即使经过代理，证书仍按主机名校验。git 使用 Harness Forge 选定的路线（经代理或直连），不自行读取代理变量（代理密码通过环境变量交给 git，这需要 git 2.31 或更新版本），也不跟随 HTTP 重定向；仓库搬迁后，需要粘贴它的新地址。
- **在 fake-IP DNS 代理后面，同样只访问已知的主机。** mihomo（Clash Meta）、sing-box、Surge 等代理在 TUN 模式下启用 fake-IP DNS 时，会把每个主机名都解析成 `198.18.0.0/15` 里的地址。这个网段留作网络设备基准测试用（[RFC 2544](https://www.rfc-editor.org/rfc/rfc2544#appendix-C.2.2)），从不出现在互联网上。代理按分配这个地址时的主机名去连接，所以和显式代理一样，Harness Forge 无法知道主机名实际指向哪里。当一个主机的所有地址都在这个网段时，Harness Forge 只访问上面列出的主机、你配置的 npm 仓库，以及你粘贴的来源所在的主机；git 和下载仍然连接到检查过的地址。插件市场条目或重定向指向其他主机时会被拒绝，提示里会说明是 fake-IP DNS。要从这样的主机安装，请自己粘贴来源，或者在代理里给它加一条 DIRECT 规则（配合 `fake-ip-filter`），让它解析到真实地址。IPv6 方面，基准测试网段 `2001:2::/48`（[RFC 5180](https://www.rfc-editor.org/rfc/rfc5180#section-8)，也是 [sing-box 文档](https://sing-box.sagernet.org/configuration/dns/server/fakeip/)给 `inet6_range` 写的网段）按同样的方式识别。其他 IPv6 fake-IP 网段都是本地网络地址（唯一本地地址，`fc00::/7`），Harness Forge 无法把它们和真实的局域网区分开：mihomo 默认的 `fake-ip-range6` 是 `fdfe:dcba:9876::1/64`（[mihomo DNS 配置](https://wiki.metacubex.one/en/config/dns/)），Surge 用的是 `fd00:6152::` 下的一个前缀（[Surge 手册](https://manual.nssurge.com/dns/advanced.html)）。mihomo 对一个主机同时给出 `198.18.0.0/15` 地址和默认 IPv6 网段里的地址时，Harness Forge 只用 IPv4 地址，绝不连接那个 IPv6 地址；一个主机只有 mihomo 默认网段里的地址时会被拒绝，提示会建议把 mihomo 的 `fake-ip-range6` 改成 `2001:2::/48` 里的网段，或者设置 `ipv6: false`。其他唯一本地地址的回答（包括 Surge 的）会像其他本地地址一样被拒绝：请在代理里关闭 IPv6 fake-IP，或者自己粘贴来源。同时有假地址和真实地址的主机、直接写成这个网段地址的来源，以及其他本地地址，仍然会被拒绝。`github.com` 的解析结果像这类代理给出的回答时，**诊断**页会显示“检测到 fake-IP DNS 代理”。
- **链接只能留在插件内部。** 插件只由普通文件和目录组成，安装的副本里不含任何链接。链接的目标完全解析后仍在插件内部的，会按它指向的文件或目录复制进来（目录按同样的规则复制），并计入同样的大小和文件数上限。Claude Code 只拒绝“指向插件外部的符号链接”（[插件加载](https://code.claude.com/docs/en/plugins/loading.md#paths-that-escape-the-plugin-directory)）。对插件市场里以相对路径给出的插件，“内部”指插件市场内部：和 Claude Code 一样，指向同一插件市场其他位置的链接会复制其内容（[用符号链接共享文件](https://code.claude.com/docs/en/plugins/host-marketplace.md#share-files-within-a-marketplace-with-symlinks)）。来自独立仓库、仓库子目录或你粘贴的文件夹的插件，链接必须留在它自己的目录里。确认页和总览的警告会列出每个没有复制的链接及原因：指向外部、指向网络共享、构成循环、指向包含它自己的目录，或者指向不存在的目标。git 仓库里的链接从 git 自己的树中读取，而不是从磁盘读取，所以 Windows（git 常把链接写成一个保存目标路径的小文本文件）和 Linux、macOS 得到的副本相同。含有硬链接或设备文件的压缩包不会被解压；含有链接的 zip 或 npm 包也不会。插件目录本身是链接或要经过链接才能到达时，不会复制。
- **git 不使用你的 git 配置运行。** 它不读取你的全局和系统设置、钩子、模板、凭据助手和 `GIT_*` 环境变量，也不获取子模块或 LFS 文件。因此不支持通过 HTTPS 访问私有仓库；以 `ssh` 地址（`git@host:owner/repo.git`）粘贴的私有仓库可以使用你自己的 SSH 密钥。
- **有上限。** 每个操作最多 10 分钟。下载、克隆或安装写入的内容一旦超过大小上限就会立即停止，即使服务器无视部分克隆的请求也是如此。固定的提交单独获取；如果服务器不允许这样做，Harness Forge 会报告出来，而不是下载整个历史。

## 工作区信任

项目会带来它自己的部分：Claude Code 的 `.claude/` 和 `.mcp.json`，Codex 的 `.codex/`。其中一些会在会话开始时就在你的电脑上运行代码或访问网络，因此与 Claude Code 一样，要等你信任该工作区后才启用：

- 钩子（`.claude/settings.json`、`settings.local.json`、`.codex/hooks.json`）；
- `.mcp.json` 和 `.codex/config.toml` 中的 MCP 服务器；
- 含有 `` !`命令` `` 或 ```` ```! ```` 行、frontmatter `hooks` 或 `allowed-tools` 的命令和 skill；
- 带 frontmatter `hooks` 或 `mcpServers` 的 agent；
- 设置文件中授予权限的部分：`permissions.allow`、`env` 和 `disableAllHooks: false`。限制从不等待：即使同一文件还有 `allow` 规则或 `env`，它的 `permissions.deny`、`permissions.ask` 规则和 `disableAllHooks: true` 也会立即生效。

普通的 skill、agent 和命令会立即加载。你自己为该文件夹添加的 MCP 服务器（`claude mcp add --scope local`）属于你，不用等待。

工作区是仓库根目录（worktree 取主检出目录），没有仓库时是工作目录。满足以下任一条件即视为已信任：

- 你在 Claude Code 中接受过它的信任对话框：`~/.claude.json` 里的 `projects["<工作区>"].hasTrustDialogAccepted`。在仓库之外，已信任的上级文件夹也覆盖它，但主目录只覆盖它自己；
- Codex 将它标为可信：`~/.codex/config.toml` 中的 `[projects."<工作区>"] trust_level = "trusted"`；
- 你在 Harness Forge 中信任了它。工作区未受信任且含有上述部分时，总览会显示 **信任此文件夹？** 提示，并列出等待中的部分。**信任此文件夹** 会把选择保存到当前 DSH profile（账本旁的 `.harness-forge/trust.json`），并在该工作区已打开的会话中挂载等待中的部分。**暂不** 会永久隐藏该工作区的提示：它以 `dismissed` 保存在同一文件中，之后再信任即可结束该状态。**设置 › 信任设置** 列出你信任过或选择“暂不”的工作区，并提供 **信任此文件夹** 和 **撤销信任**；撤销会从该工作区已打开的会话中撤下会运行代码的部分（它的 `deny` 和 `ask` 规则保留），提示也会重新出现。同样的功能也可以通过 Remote 方法 `harnessCompat.workspaceTrust({ cwd })`、`harnessCompat.trustWorkspace({ cwd, trusted })`（返回 `{ decision, stillLive }`：未能撤下的部分仍在运行，再次调用即重试）、`harnessCompat.trustDecisions()` 和 `harnessCompat.dismissTrust({ cwd, dismissed })` 使用。

与 Claude Code 一样，项目 `.mcp.json` 的服务器还需要批准：任何设置文件里的 `disabledMcpjsonServers` 都会拒绝它。工作区只由 Claude Code 的信任覆盖时，还需要 `enabledMcpjsonServers` 或 `enableAllProjectMcpServers`。这些批准来自 `~/.claude.json` 或你的 `~/.claude/settings.json`，项目自己的设置要等文件夹受信任后才算数。在 Harness Forge 中信任文件夹即批准其服务器。未挂载的服务器不会启动，因此它的环境变量不会被展开到命令、请求头或 URL 中。

## 命令与 skill：参数、`!` 和 `@文件`

shell 行（`` !`…` ``、```` ```! ````）和 `@文件` 引用是在命令或 skill 的原文中找出的，此时还没有填入任何参数。命令输出不会再被扫描。有三点与 Claude Code 有意不同：

- **shell 行里的参数只是数据。** Claude Code 把参数文本直接粘进命令，所以像 `"; rm -rf ~"` 这样的参数会变成 shell 语法。Harness Forge 从不把值写进命令文本。每个值（参数，或 `${CLAUDE_PLUGIN_ROOT}` 之类的路径变量）都放进环境变量 `HF_ARG_0`、`HF_ARG_1`……，只有在能确定引用仍是普通数据的位置，占位符才会换成对它的引用。bash 中是不加引号处（`"${HF_ARG_0}"`）或普通双引号内（`${HF_ARG_0}`）；PowerShell 中是引号之外或普通双引号内（`${env:HF_ARG_0}`）。占位符出现在其他任何位置，这一行 shell 都不会执行，原处显示一条 `[Harness Forge: this shell command was not run: …]` 说明。“其他位置”包括单引号、`$'…'`、here-document、PowerShell here-string、反引号、`$(…)`、`${…}`、算术表达式（`((…))`、`let`、`$[…]`）、`[[ … ]]` 和注释。引用还必须是简单命令的参数，否则这一行同样不执行：占位符不能是命令本身（行首，或 `;`、`&`、`&&`、`||`、`|`、`(`、`{`、`if`、`then`、`do`、`else`、`!` 等之后的第一个词），不能是赋值的一部分（`X=$1 cmd`），也不能是会执行、求值或把它当作名字的命令的参数：bash 中的 `eval`、`exec`、`source`、`.`、`command`、`builtin`、`trap`、`declare`/`export`/`read`/`unset` 以及其他所有内建命令，只有 `echo`、`printf`（在固定的格式之后、且无 `-v`）、`cd`、`pushd`、`pwd`、`true`、`false`、`:` 和 `test`/`[`（紧跟 `-f`、`=` 等运算符之后，`-v` 除外）例外；用来运行所给命令、代码、包、容器、任务或文件的程序：包装器如 `env`、`sudo`、`doas`、`su`、`runuser`、`nohup`、`nice`、`ionice`、`taskset`、`cpulimit`、`timeout`、`time`、`chronic`、`stdbuf`、`setsid`、`chroot`、`flock`、`strace`；监视器 `watch`、`watchexec`、`entr`、`nodemon`；`xargs`、`parallel` 和 `ssh`；`awk` 和 `sed`；包运行器 `npx`、`pnpx`、`bunx`、`uvx`、`corepack`、`tsx`、`ts-node`；构建与任务运行器 `make`、`just`、`task`（值可能选定 makefile、目标或配方展开的变量），以及构建工具和工具版本管理器，如 `mvn`、`gradle`、`cmake`、`dotnet`、`tox`、`nx`、`mise`、`asdf`、`nvm`、`pyenv`；解释器和 shell，如 `sh`/`bash`、`python`、`perl`、`node`（作为脚本解释器时见下文）；以及 `find … -exec`。包管理器和容器工具只在白名单中的子命令里接受值，这些子命令只列出或描述信息，不运行任何包、生命周期或构建脚本、项目任务、容器或插件：`npm view`/`info`/`show`/`v`/`search`/`find`/`s`/`se`/`ls`/`list`/`la`/`ll`/`outdated`/`explain`/`why`；`pnpm list`/`ls`/`ll`/`la`/`why`/`outdated`；`yarn info`/`why`；`uv pip show`/`list`/`freeze`/`tree`；`pip`（`pip3`、`pip3.12` 等）`show`/`list`/`freeze`/`check`；`pipx list`；`poetry show`/`search`；`cargo search`/`tree`/`info`；`go doc`/`list`/`version`；`gem list`/`search`/`info`/`contents`/`dependency`；`bundle list`/`info`；`composer show`/`info`/`search`/`depends`/`why`/`prohibits`/`why-not`/`outdated`/`licenses`；`docker`、`podman` 和 `nerdctl` 的 `ps`/`images`/`logs`/`inspect`/`top`/`port`/`stats`/`history`/`version`/`info`/`search`，以及 `container`、`image`、`volume`、`network` 下列出和查看的子命令；`kubectl get`/`describe`/`logs`/`explain`/`version`/`api-resources`/`api-versions`/`top`/`config view`；`conda`、`mamba`、`micromamba` 的 `list`/`search`/`info`；`apt show`/`search`/`list`/`policy`；`apt-cache show`/`search`/`policy`/`depends`/`rdepends`/`showpkg`；`dnf` 和 `yum` 的 `info`/`list`/`search`。`bun`、`brew`（描述一个 formula 时会运行它的代码）、`pdm`、`hatch`、`rye`、`pixi`、`apt-get`、`pacman`、`apk`、`zypper` 完全不接受值。`npm docs`、`bugs`、`repo`、`help` 不在名单中，因为它们会用浏览器打开包自己指定的地址。子命令必须是紧跟程序的固定词，值必须是其后的操作数：不能是选项或选项的一部分（`--pkg=$1`），不能紧跟在选项之后（`--userconfig "$1"`、`--python "$1"`、`--kubeconfig "$1"` 会选定要运行的代码），并且除非前面有 `--`，值本身不能以 `-` 开头（这样的行不执行，并附说明）。其他任何子命令（`install`、`add`、`ci`、`run`、`exec`、`test`、`build`、`x`、`dlx`、脚本名……）、缺失或动态的子命令、或子命令之前有选项时，整行都不接受值：`npm install; echo "$1"` 同样不执行；PowerShell 中的 `&`、`.`、`Invoke-Expression`/`iex`、`Invoke-Command`、`Start-Process`、`Start-Job`、`Add-Type`、`ForEach-Object`，以及跟在 `-Command`/`-c`/`-EncodedCommand`/`-ScriptBlock` 参数之后的任何命令。宿主设置的路径变量（`${CLAUDE_PLUGIN_ROOT}`、`${CLAUDE_PLUGIN_DATA}`、`${CLAUDE_SKILL_DIR}`、`${CLAUDE_PROJECT_DIR}`）不是你或模型的输入，所以它们还可以作为命令名（PowerShell 中在 `&` 之后）或解释器要运行的脚本。脚本解释器只能按其文档中的脚本形式接收值，即 `<解释器> [选项] <脚本> [参数]`：解释器在脚本之后不再解析选项，之后的每个词都作为参数交给脚本。脚本必须是固定的词或宿主路径变量，值必须在它之后。只认以下形式：`node`，除 `--no-warnings`、`--no-deprecation`、`--enable-source-maps`、`--trace-warnings`、`--trace-uncaught` 外不带选项（不能是 `node inspect`）；`python`、`python3`、`python3.12` 等或 `pypy`，除 `-B`、`-E`、`-I`、`-P`、`-q`、`-s`、`-S`、`-u` 外不带选项；`bash`、`sh`、`zsh`、`perl`、`ruby` 完全不带选项（因此 perl 和 ruby 中会把脚本参数当作开关的 `-s` 不会出现）；以及 bash 的 `source`/`.` 加固定文件。所以 `` !`node "${CLAUDE_PLUGIN_ROOT}/scripts/tool.mjs" status "$ARGUMENTS"` `` 可以执行。值出现在脚本位置或脚本之前、跟在 `-`、`--`、`-e`、`-c`、`-m` 或任何其他选项之后，或出现在由其他解释器、脚本宿主或 shell 运行的行中任何位置，都会被拒绝：`bun`、`deno`、`irb`、`php`、`lua`、`luajit`、`Rscript`、`R`、`osascript`、`tclsh`、`wish`、`jshell`、`jrunscript`、`groovy`、`java`、`awk` 及其同类、`dash`、`ksh`、`mksh`、`fish`、`csh`、`tcsh`、`ash`、`busybox`、`pwsh`、`powershell`、`cmd`、`wscript`、`cscript`、`mshta`，以及会启动 shell 或运行所给命令的 Windows 程序（`wsl`、`wt`、`runas`、`rundll32`、`regsvr32`、`forfiles`、`msiexec`）。无论怎么写都会被识别：带路径、任意大小写、带版本号（`python3.12`、`nodejs22`、`bash5`）、版本号后带后缀（`python3-dbg`）、带 Windows 扩展名（`node.cmd`、`C:\tools\node.exe`），或是 Windows 变体（`py`、`pyw`、`pythonw`、`javaw`、`rubyw`）。名字只是开头相像的程序（`pyright`、`rm`、`shuf`）仍是普通程序。定义了函数或别名的行也不执行；带值的行里若有程序从流中读取代码，也不执行：管道的某一级、`>(…)` 进程替换或输入被重定向的程序，是没有固定脚本的解释器或 shell（`echo "$1" | sh`、`| bash -s`、`| python3 -`），是从标准输入读程序文件的 `sed`/`awk`，是上面列出的任何运行器（`| xargs sh -c`、`| ssh host`），是运行时才确定的程序（`| $SHELL`），或 PowerShell 中的 `Invoke-Expression` 及上面列出的其他运行器（`ForEach-Object`、`Where-Object` 除外）；或者解释器、`source`/`.` 的脚本是进程替换（`bash <(…)`、`source <(…)`）。作为数据读取的进程替换（`diff <(echo "$1") x`）和接到固定脚本的管道（`| python3 tool.py`）不受影响。做这些整行检查时，包装器按它所运行的命令计算：bash 的 `command [-p]`、`builtin`、`exec [-cl] [-a name]`，以及带文档所列选项的 `env`、`nice`、`nohup`、`timeout`、`stdbuf`、`time`、`setsid`；所以 `| command sh`、`| timeout 5 sh` 会被拒绝，`| nice wc -l` 不受影响。带其他选项的包装器（`env -S`、`command -v`）、其他包装器（`sudo`、`doas` 等）以及运行时才确定的程序，都按会读取代码、会运行包管理器处理。程序收到的仍是一个普通参数，所以以 `-` 开头的值可能被当作选项。因此写了 `'$1'` 的命令在 Claude Code 中能用，在这里不行，请改写为 `"$1"`。值也不会经由文件进入代码：命令或技能的任一 shell 行带有参数时，只要其中某行在另一行或另一条命令可能写入文件之后运行文件，它的所有 shell 行都不执行，并分别显示说明 “a value could reach code through a file written earlier in this command”（`echo "$1" > x.sh; bash x.sh`、`printf %s "$1" | tee x.py >/dev/null && python3 x.py`，或在一行写入、在之后某行运行）。“写入”指重定向输出到文件（`/dev/null` 和 `2>&1` 除外），或 `tee`、`cp`、`mv`、`ln`、`install`、`rsync`、`unzip`、`patch`、`wget`、`dd of=`、`sed -i`、`perl -i`、`curl -o`/`-O`、`tar -x`（PowerShell 中为除合并、`$null` 和 `NUL` 之外的上述所有重定向，以及 `Out-File`、`Set-Content`、`Add-Content`、`Tee-Object`、`Copy-Item`、`Move-Item`、`Rename-Item`、`New-Item`、`Expand-Archive`、`Invoke-WebRequest`、`Invoke-RestMethod -OutFile`、`Start-BitsTransfer` 和会写文件的 `Export-*` cmdlet，含其别名）。“运行文件”指解释器或 shell、`source`/`.`/`eval`、以路径（`./x`、`dir/x`）或运行时才确定的程序、运行器、`find -exec`，以及 `$(…)`、反引号或 `<(…)` 替换。在管道、循环、`if`/`case`、命令组或子 shell 内以及后台运行时，先后顺序视为未知，因此运行算作发生在写入之后。单条命令写出自己的输出（`node x.js "$1" > out.txt`）不受影响。这些规则无法穷尽所有程序：未列出的程序仍可能把参数当作指令（例如 `git --upload-pack=…`），或以上述列表之外的方式写入文件；而由同一命令的另一次运行、或由其他命令或技能写入、之后才被运行的文件，超出了单个正文所能检查的范围。当技能或命令的参数可能由模型决定时，只迁移那些你愿意用模型给出的值来运行其 shell 行的插件。
- **`@文件` 只在已知位置内生效。** 命令或 skill 原文中的引用只附加该模板能触及位置内的文件（先解析符号链接）。项目的命令或 skill 只能触及工作区；已安装插件的能触及插件自己的目录和工作区；只有你自己的命令和 skill（在 `~/.claude` 中，或你配置的目录中）还能触及 `~/.claude`。其他位置不会附加，并有一条 `[Harness Forge: @… was not attached …]` 说明。你在参数里输入的 `@路径` 只是普通文本；你自己的附件由 DSH 处理。
- **信任按实际要执行的内容检查。** 项目的命令或 skill 每次渲染时，都会读取它当前的内容，并重新检查工作区是否受信任。工作区未受信任（或已撤销信任）时，它的 shell 行一律不执行，加载后才加进去的也一样，原处会有一条说明。

## 模型

智能体、技能或命令里的 `model:` 可以写 Claude 别名（`haiku`、`sonnet`、`opus` 或 `claude-…` id）。模型名看不出哪个 DSH 模型更强，所以没有 `modelAliases` 配置（[快速开始](quickstart.zh.md#配置)）时使用会话的模型。技能的 `model` 或 `effort` 只用于它运行的那一轮，结束后换回原来的模型。

## 指令文件

DSH 自带的指令加载器已经读取从仓库根到工作目录每一层的 `AGENTS.md`、`CLAUDE.md` 及其 `.local.md`，所以 Harness Forge 不重复添加。**指令文件** 行只把 DSH 不读的部分加进系统提示：

- `~/.claude/CLAUDE.md`，以及从仓库根（最近的 `.git`）到工作目录每一层的 `.claude/CLAUDE.md`。没有仓库时：工作目录在主目录里就读到主目录为止，否则只读工作目录；
- 这些文件以及 DSH 加载的 `CLAUDE.md` / `CLAUDE.local.md` 里的 `@path` 导入：相对于导入它的文件、`~/` 开头或绝对路径；最多 5 层；每个文件只导入一次；代码块和行内代码里的不算。项目文件（所有 `CLAUDE.md`、`.claude/CLAUDE.md` 和 `CLAUDE.local.md`）里的导入只能指向工作区内：仓库根目录，没有仓库时为工作目录，先解析符号链接再判断。文件仍会向上*查找*到主目录，但工作目录之上找到的文件也不能从那里导入，克隆来的仓库因此无法把 `~/.ssh/id_rsa` 或其他项目的文件拉进提示。例外是你在 Claude Code 里批准过外部导入的工作区（`~/.claude.json` 中的 `hasClaudeMdExternalIncludesApproved`）：与 Claude Code 一样，它的导入可以指向任何位置，包括 `~/.claude`。你自己的 `~/.claude/CLAUDE.md` 可以导入任何位置。项目指令文件本身若是指向工作区之外的符号链接，则完全不读取；
- Codex 的 `~/.codex/AGENTS.override.md`（没有则 `AGENTS.md`），除非你的 Codex 设置已经迁移并带上了它。
- 其他 harness 给每个会话加的文字，作为它所属插件或你自己设置的一个部件，各有开关：Gemini CLI 扩展的上下文文件和你的 `~/.gemini/GEMINI.md`（或 `context.fileName` 给的名字）；Kimi Code 插件的 `systemPrompt` 和 `systemPromptPath`，以及你的 `~/.kimi-code/AGENTS.md`；Cursor 插件里 `alwaysApply: true` 的规则；你的 Copilot CLI `copilot-instructions.md`，以及对所有文件生效（没有 `applyTo`，或为 `**`）的 `instructions/*.instructions.md`；你的 OpenCode `~/.config/opencode/AGENTS.md`，以及配置的 `instructions` 里用 `~/` 或绝对路径写的文件。插件的文字在插件迁移后加入，你自己的在你那个 harness 的设置迁移后加入；每个部件的详情写明它加了多少字符，标题写明文件和它属于谁。Gemini CLI 的文件会跟随 `@file.md` 导入：插件的只能来自它自己的目录，你自己的可以来自任何地方。只对部分文件生效的 Copilot CLI 指令、不总是生效的 Cursor 规则、指向项目文件或 URL 的 OpenCode 条目仍列为缺口。

同样的文字只加一次。一个文件的文字（不计换行符差别和首尾空白）如果和 DSH 自己加载的文件（它的 `AGENTS.md`，以及项目里的 `AGENTS.md`、`CLAUDE.md` 和 `.local.md` 文件）或在它之前加入的文件相同，就不再加入，部件会写明由哪个文件提供。它们排在 Codex 的文件之后、Claude Code 的文件之前，因为范围更宽。

总量上限 65536 字节：先去掉最宽泛的文件，再截断最具体的那个，并写明。读取本身也有上限，因为无论工作区是否受信任都会读取：一次加载最多读取共 4 MiB（每个文件最多 1 MiB，二进制文件读到的字节同样计入），最多尝试 256 个路径（不存在的导入同样计入），最多列出 32 个未使用的文件。达到上限即停止，不再访问任何文件，提示和工作台中会有说明，写明停在哪里。每个文件只打开一次：是否位于允许位置的检查针对已打开文件的真实路径，内容也从同一个已打开的文件读取，因此检查之后换上的链接不会被跟随。装有 [Recollect](https://github.com/kirkchinese/DSH-Recollect) 时，这一行把 Claude Code 和 Codex 的文件交给它，只添加其他 harness 的文字。关闭这一行即停止添加指令文件。
