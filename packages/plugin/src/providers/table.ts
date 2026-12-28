/**
 * The capability providers Harness Forge installs in one step: DeepSeek's experimental providers, published on npm
 * one version per DSH release with exact peers (`@deepseek-ai/dsh-experimental-*`, 0.1.6-alpha.1 … 0.4.0-rc.1), that
 * DSH's Plugins page does not list because they are plain Cordis plugins, not bundles ("mount one explicitly", DSH
 * docs/subsystems/computer-use.md). Forge writes a small bundle around them for the running DSH version
 * (`bundle.ts`) and has DSH's plugin manager install it (`install.ts`).
 *
 * - **Computer use** goes through `-computer-use-cua-driver-mcp`, which speaks MCP to a child process, rather than
 *   `-cua-driver-native`, which loads the native library into DSH itself ("native crashes can terminate that process",
 *   its README): the child is a few lines of Forge's (`cua-server.ts`) around the same SDK at the version
 *   `-cua-driver-native` pins (`@trycua/cua-driver` 0.28.0 from 0.2.2-rc.3 to 0.4.0-rc.1). Linux only: DSH's own
 *   Computer Use covers macOS and Windows, and the Web composition mounts `ctx.computerUse` only there
 *   (`@deepseek-ai/dsh-web-app` cua.patch.yml: its registry injects `cuaEnabled`, from `@deepseek-ai/dsh-cua`, which
 *   is disabled off darwin and win32), so the bundle brings the registry too.
 * - **Browser control** goes through `-browser-use-chrome-devtools-mcp`: one Chrome DevTools MCP process and one
 *   isolated, headless browser per live Session, the same upstream server as the chrome-devtools-mcp plugin from Get
 *   plugins. `-playwright-mcp` needs Playwright's own browser download; `-stagehand-native` needs a separate OpenAI,
 *   Anthropic, Google, Groq or Cerebras key and refuses DeepSeek endpoints (their READMEs). `@deepseek-ai/dsh-browser-use`
 *   is not part of a DSH installation, so the bundle brings it.
 *
 * Neither provider asks before an action: their tools go through DSH's tool pipeline and its permission preset like
 * any tool, and nothing asks per application as DSH's built-in Computer Use does (`ctx.cuaAccess` belongs to
 * `@deepseek-ai/dsh-cua`, which these providers do not use).
 * @module @kirkchinese/harness-forge
 */

/** A provider Forge can install. */
export type InstallableId = 'cua-driver' | 'chrome-devtools'

/** Text in the workbench's two languages. */
export interface Words {
  readonly en: string
  readonly zh: string
}

export interface InstallableProvider {
  readonly id: InstallableId
  readonly capability: 'computer-use' | 'browser-control'
  /** `process.platform` values it runs on (also the bundle's `dsh.bundle.platforms`). */
  readonly platforms: readonly NodeJS.Platform[]
  /** The bundle Forge writes and DSH lists under Plugins. */
  readonly bundle: string
  /** The DSH service its registry provides and the provider registers with (`providerName`). */
  readonly seam: 'computerUse' | 'browserUse'
  /** The name the provider registers with the seam. */
  readonly registers: string
  /** The prefix of the model tools it brings. */
  readonly toolPrefix: string
  /** The official packages, all at the running DSH's exact version. */
  readonly packages: readonly string[]
  /** The product it runs: its name on the page, which names the capability beside it. */
  readonly product: string
  /** Its name where it stands alone: DSH's Plugins page and error messages. */
  readonly title: string
  /** What it can do. */
  readonly can: Words
  /** What the person agrees to by installing it. */
  readonly agrees: Words
}

const EXPERIMENTAL = '@deepseek-ai/dsh-experimental-'

export const INSTALLABLE_PROVIDERS: readonly InstallableProvider[] = [
  {
    id: 'cua-driver',
    capability: 'computer-use',
    platforms: ['linux'],
    bundle: 'harness-forge-computer-use',
    seam: 'computerUse',
    registers: 'cua-driver-mcp',
    toolPrefix: 'mcp__cua-driver-mcp__',
    packages: [
      '@deepseek-ai/dsh-computer-use',
      `${EXPERIMENTAL}computer-use-cua-driver-mcp`,
      // Not mounted: it carries the Cua Driver SDK at the version DeepSeek pins, which Forge's child process runs.
      `${EXPERIMENTAL}computer-use-cua-driver-native`,
    ],
    product: 'Cua Driver',
    title: 'Computer use (Cua Driver)',
    can: {
      en: 'Lets the model see and operate the windows of your X11 desktop: list apps and windows, read a window\'s accessibility tree, take screenshots, click, type, press keys, scroll and drag. It runs in a separate process, so a crash of the driver does not take DSH down.',
      zh: '让模型查看和操作你的 X11 桌面窗口：列出应用和窗口、读取窗口的无障碍树、截图、点击、输入、按键、滚动和拖动。驱动在单独的进程里运行，它崩溃不会拖垮 DSH。',
    },
    agrees: {
      en: 'Every session of this profile can read what is on your screen and send input to any window, in the background, without asking per app. Its calls only pass DSH\'s permission mode, like any tool. Its tools add about 4,500 tokens to every request of a session. Harness Forge installs DeepSeek\'s experimental packages from npm, at this DSH version, together with the Cua Driver library (trycua, MIT), which runs native code with your user\'s rights.',
      zh: '这个配置下的每个会话都能读取你屏幕上的内容，并在后台向任何窗口发送输入，不会按应用逐个询问。它的调用和其他工具一样，只经过 DSH 的权限模式。它的工具会让会话的每次请求增加约 4,500 个 token。Harness Forge 会从 npm 安装与当前 DSH 版本一致的 DeepSeek 实验性包，以及 Cua Driver 库（trycua，MIT 许可），该库以你的用户权限运行原生代码。',
    },
  },
  {
    id: 'chrome-devtools',
    capability: 'browser-control',
    platforms: ['linux', 'darwin', 'win32'],
    bundle: 'harness-forge-browser-control',
    seam: 'browserUse',
    registers: 'chrome-devtools-mcp',
    toolPrefix: 'mcp__chrome-devtools-mcp__',
    packages: [
      '@deepseek-ai/dsh-browser-use',
      `${EXPERIMENTAL}browser-use-chrome-devtools-mcp`,
    ],
    product: 'Chrome DevTools',
    title: 'Browser control (Chrome DevTools)',
    can: {
      en: 'Gives each session its own headless Chrome or Chromium, with a fresh profile: open pages, read and click them, fill forms, take screenshots, read the console and network requests.',
      zh: '给每个会话一个独立的无界面 Chrome 或 Chromium，使用全新的配置：打开网页、读取和点击页面、填写表单、截图、查看控制台和网络请求。',
    },
    agrees: {
      en: 'Every session of this profile can open any website in its own browser and act on it; it does not see your own browser, its logins or its tabs. Its calls only pass DSH\'s permission mode, like any tool. Its tools add about 7,000 tokens to every request of a session. Harness Forge installs DeepSeek\'s experimental packages from npm, at this DSH version, with Google\'s chrome-devtools-mcp (Apache-2.0), started with usage statistics off.',
      zh: '这个配置下的每个会话都能在自己的浏览器里打开任何网站并进行操作；它看不到你自己的浏览器、登录状态和标签页。它的调用和其他工具一样，只经过 DSH 的权限模式。它的工具会让会话的每次请求增加约 7,000 个 token。Harness Forge 会从 npm 安装与当前 DSH 版本一致的 DeepSeek 实验性包，以及 Google 的 chrome-devtools-mcp（Apache-2.0 许可），启动时关闭使用统计。',
    },
  },
]

export function installable(id: string): InstallableProvider | undefined {
  return INSTALLABLE_PROVIDERS.find(provider => provider.id === id)
}

/**
 * The rows for the table of what can be offered per capability (`capabilities/offers.ts`, line `capabilities`), in its
 * `ProviderOffer` shape, with an install kind of its own: Forge installs it in one step.
 */
export function providerOffers(): Array<{
  readonly capability: InstallableProvider['capability']
  readonly id: string
  readonly name: string
  readonly by: 'forge'
  readonly registers: string
  readonly install: { readonly kind: 'forge'; readonly provider: InstallableId }
  readonly platforms: readonly NodeJS.Platform[]
  readonly toolPrefix: string
}> {
  return INSTALLABLE_PROVIDERS.map(provider => ({
    capability: provider.capability,
    id: `harness-forge:${provider.id}`,
    name: provider.product,
    by: 'forge',
    registers: provider.registers,
    install: { kind: 'forge', provider: provider.id },
    platforms: provider.platforms,
    toolPrefix: provider.toolPrefix,
  }))
}
