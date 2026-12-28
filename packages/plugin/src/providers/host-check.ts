/**
 * What this computer lacks for a provider, said in one plain sentence before the person installs it and, for computer
 * use, from the driver's own `health_report` once it is installed.
 *
 * Cua Driver 0.28.0 on Linux needs an X11 display (`DISPLAY`; a Wayland session works through XWayland, its native
 * Wayland backend is opt-in with `CUA_DRIVER_RS_ENABLE_WAYLAND=1`), the AT-SPI bus for the accessibility tree
 * (`at-spi2-core`), and the shared libraries its Linux build links: libX11, libXi, libxkbcommon (`ldd` of
 * `libcua_driver_sdk.so`; upstream: "On a minimal Debian or Ubuntu image, first run `sudo apt install libxi6
 * at-spi2-core`", https://github.com/trycua/cua/blob/main/docs/content/docs/cua-driver/quickstart.mdx, and
 * https://cua.ai/docs/cua-driver/concepts/platform-support). Seen in Docker with 0.28.0: without a display the driver
 * still loads, lists no windows, and every capture answers "$DISPLAY variable not set"; under pure Wayland its
 * `health_report` says "X11 is not reachable".
 * @module @kirkchinese/harness-forge
 */
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { delimiter, join } from 'node:path'
import type { Words } from './table.js'

/** Where Debian, Ubuntu, Fedora and Arch put shared libraries and the AT-SPI bus launcher. */
const LIBRARY_DIRS = ['/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/lib/x86_64-linux-gnu', '/lib/aarch64-linux-gnu', '/usr/lib64', '/usr/lib']
const LIBRARIES: ReadonlyArray<readonly [file: string, debian: string]> = [['libX11.so.6', 'libx11-6'], ['libXi.so.6', 'libxi6'], ['libxkbcommon.so.0', 'libxkbcommon0']]
const AT_SPI_LAUNCHERS = ['/usr/libexec/at-spi-bus-launcher', '/usr/lib/at-spi2-core/at-spi-bus-launcher', '/usr/lib/at-spi-bus-launcher', '/usr/libexec/at-spi2/at-spi-bus-launcher']

/** What a check reads, so tests can stand in for the machine. */
export interface HostFacts {
  readonly platform: NodeJS.Platform
  readonly env: Readonly<Record<string, string | undefined>>
  /** Whether DSH runs in Electron (its desktop app). */
  readonly electron?: boolean
  exists(path: string): boolean
}

export const realHost = (): HostFacts => ({ platform: process.platform, env: process.env, electron: process.versions.electron !== undefined, exists: existsSync })

/**
 * The sentences said about this computer, in the workbench's two languages; `{packages}` is a list of package names.
 * The Host's answers carry the English one (`missing`), and `problemWords` finds both again for the page.
 */
const PROBLEMS = {
  wayland: {
    en: 'DSH runs in a Wayland session without an X display, so Cua Driver can neither see nor operate windows: start DSH from a session with XWayland (DISPLAY set), or set CUA_DRIVER_RS_ENABLE_WAYLAND=1 for its experimental Wayland support.',
    zh: 'DSH 运行在没有 X 显示的 Wayland 会话里，Cua Driver 既看不到也操作不了窗口：请在带 XWayland 的会话里启动 DSH（设置了 DISPLAY），或者设置 CUA_DRIVER_RS_ENABLE_WAYLAND=1，用它还在试验中的 Wayland 支持。',
  },
  noDisplay: {
    en: 'DSH was started without a desktop (DISPLAY is not set), so Cua Driver has no screen to see or operate: start DSH from your desktop session.',
    zh: 'DSH 启动时没有桌面（没有设置 DISPLAY），Cua Driver 没有屏幕可看、可操作：请在你的桌面会话里启动 DSH。',
  },
  packages: {
    en: 'Cua Driver needs system packages this computer lacks: {packages} (Debian and Ubuntu names; install them with your package manager).',
    zh: 'Cua Driver 需要这台电脑缺少的系统软件包：{packages}（Debian 和 Ubuntu 的包名，用你的包管理器安装）。',
  },
  desktopApp: {
    en: 'In DSH\'s desktop app, DeepSeek\'s Chrome DevTools provider cannot start its server (it would start the app again): use DSH from the browser (dsh web), or the chrome-devtools-mcp plugin from Get plugins.',
    zh: '在 DSH 桌面应用里，DeepSeek 的 Chrome DevTools 提供方启动不了它的服务（会再启动一次这个应用）：请在浏览器里使用 DSH（dsh web），或者从“获取插件”安装 chrome-devtools-mcp 插件。',
  },
  noChrome: {
    en: 'No Chrome or Chromium was found on this computer: install one (for example the chromium package) before using browser control.',
    zh: '这台电脑上没有找到 Chrome 或 Chromium：使用浏览器控制之前，请先装一个（比如 chromium 软件包）。',
  },
} as const satisfies Readonly<Record<string, Words>>

const said = (words: Words, packages = ''): Words => ({ en: words.en.replace('{packages}', packages), zh: words.zh.replace('{packages}', packages) })

/**
 * A sentence of this module in both languages, found from its English (the Host's `missing`); undefined for one it
 * does not say, such as the driver's own `health_report`.
 */
export function problemWords(english: string): Words | undefined {
  for (const words of Object.values(PROBLEMS)) {
    const [before, after] = words.en.split('{packages}')
    if (after === undefined) {
      if (english === words.en) return words
    } else if (english.startsWith(before!) && english.endsWith(after) && english.length > before!.length + after.length) {
      return said(words, english.slice(before!.length, english.length - after.length))
    }
  }
  return undefined
}

/** Why Cua Driver cannot work here as DSH was started, in one sentence; undefined when nothing is known to be missing. */
export function desktopProblem(host: HostFacts): string | undefined {
  if (host.platform !== 'linux') return undefined
  const display = host.env['DISPLAY'] ?? ''
  const wayland = host.env['WAYLAND_DISPLAY'] ?? ''
  if (display === '' && wayland !== '' && host.env['CUA_DRIVER_RS_ENABLE_WAYLAND'] !== '1') return PROBLEMS.wayland.en
  if (display === '' && wayland === '') return PROBLEMS.noDisplay.en
  const missing = LIBRARIES.filter(([file]) => !LIBRARY_DIRS.some(dir => host.exists(join(dir, file)))).map(([, debian]) => debian)
  const atSpi = AT_SPI_LAUNCHERS.some(path => host.exists(path))
  if (!atSpi) missing.push('at-spi2-core')
  if (missing.length > 0) return said(PROBLEMS.packages, missing.join(', ')).en
  return undefined
}

/** The Chrome or Chromium on PATH that Chrome DevTools MCP can launch, on Linux; undefined when there is none. */
export function chromeExecutable(host: HostFacts): string | undefined {
  if (host.platform !== 'linux') return undefined
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
  const dirs = (host.env['PATH'] ?? '').split(delimiter).filter(dir => dir !== '')
  for (const name of names) {
    for (const dir of dirs) if (host.exists(join(dir, name))) return join(dir, name)
  }
  return ['/opt/google/chrome/chrome', '/snap/bin/chromium'].find(path => host.exists(path))
}

/**
 * Why browser control cannot work here, in one sentence. On macOS and Windows the upstream finds Chrome itself. In
 * DSH's desktop app the provider would start Chrome DevTools MCP with Electron's own executable as Node
 * (`command: process.execPath`, `-browser-use-chrome-devtools-mcp` src/index.ts) and no `ELECTRON_RUN_AS_NODE`,
 * which opens another app window instead.
 */
export function browserProblem(host: HostFacts): string | undefined {
  if (host.electron === true) return PROBLEMS.desktopApp.en
  if (host.platform !== 'linux' || chromeExecutable(host) !== undefined) return undefined
  return PROBLEMS.noChrome.en
}

/** One check of the driver's `health_report` (`structuredContent.checks`). */
interface HealthCheck {
  readonly name?: string
  readonly status?: string
  readonly message?: string
  readonly hint?: string
}

/** The first failing check of a `health_report`, as one sentence; undefined when none fails. */
export function healthProblem(report: unknown): string | undefined {
  const checks = (report as { checks?: unknown } | null)?.checks
  if (!Array.isArray(checks)) return undefined
  const failed = (checks as HealthCheck[]).find(check => check.status === 'fail')
  if (failed === undefined) return undefined
  return [failed.message, failed.hint].filter((part): part is string => typeof part === 'string' && part !== '').join(' ')
}

/**
 * Run the installed server's `--health` in its own process (the native library never loads into DSH) and answer its
 * first failing check; undefined when it passes or cannot tell.
 */
export function readDriverHealth(server: string, timeoutMs = 30_000): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [server, '--health'], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    let output = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => { output = (output + chunk.toString()).slice(-200_000) })
    child.on('error', () => resolve(undefined))
    child.on('close', () => {
      clearTimeout(timer)
      try {
        resolve(healthProblem(JSON.parse(output.trim().split('\n').at(-1) ?? 'null')))
      } catch {
        resolve(undefined)
      }
    })
  })
}
