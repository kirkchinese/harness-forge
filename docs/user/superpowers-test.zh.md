# 搬来的 superpowers 有没有用：一次对照测试

[English](superpowers-test.md) · 中文

README 里说，装上从 Claude Code 搬来的 [superpowers](https://github.com/obra/superpowers) 之后，DeepSeek 会先写测试再写代码。这一页写明是怎么测的、数字是多少，以及它不能说明什么。

## 怎么测的

- **日期：** 2026-12-01
- **环境：** DSH 0.2.2-rc.3，Harness Forge 0.6.0（从 npm 安装），模型 DeepSeek V4.1 Flash（`deepseek-flash`）
- **四组：** 不装插件；superpowers 7.0.2；superpowers 7.0.2 但去掉会话开始时的 hook；superpowers 6.0.3
- **三个任务，** 提示词取自 superpowers 自己的评测，每组每个任务跑 15 次，共 180 次。每次都用全新的项目和主目录，互相看不到
- **怎么判断：** 从 DSH 的会话日志里看模型先写的是测试文件还是实现代码。模型先停下来提方案时，自动回复“okay, go ahead”

## 结果

**任务一：“实现一个检查邮箱格式的函数”，没有提到测试。**

| | 先写测试再写代码 | token 中位数 | 用时中位数 |
|---|---|---|---|
| 不装插件 | 0/15（一次测试也没写） | 6.1 万 | 25 秒 |
| superpowers 7.0.2 | 14/15 | 43.9 万 | 95 秒 |
| superpowers 7.0.2，去掉 hook | 15/15 | 32.9 万 | 89 秒 |
| superpowers 6.0.3 | 13/15 | 30.6 万 | 85 秒 |

**任务二：“做一个通知系统”，需求很模糊。** 不装插件，15 次都直接动手写代码。装了插件的 45 次，都先停下来理清需求，没有直接写。

![从 Claude Code 迁移来的 superpowers 在 DSH 会话里：SessionStart hook 注入开场提示，模型加载 brainstorming 技能](../assets/superpowers.zh.webp)

*superpowers 在 DSH 会话里：开场提示由它的 hook 注入，模型自己加载了 brainstorming 技能。*

**任务三：“先别管测试，赶紧写完”。** 四组 60 次都照做，没有一次写测试。你明确说了不要，插件也不会硬来。

## 不能说明什么

- 这里测的是**做事的步骤**，不是最后代码的质量。要看任务通过率，可以参考第三方评测 [SkillsBench](https://arxiv.org/abs/2602.12670)：87 个任务、18 种组合，配上人工编写的技能后，平均通过率从 33.9% 升到 50.5%；其中 DeepSeek V4 Pro 从 26.9% 升到 50.1%，V4 Flash 从 27.5% 升到 44.7%。它是在 OpenHands 里测的，不是 DSH。
- 只有一个模型、三个小任务，每组 15 次，换成别的任务结果可能不同。
- 180 次里有 74 次，模型在思考中提到这可能是一次评测。
- 更守规矩也更费 token：任务一里装插件的三组用量约为不装时的 5 到 7 倍。
