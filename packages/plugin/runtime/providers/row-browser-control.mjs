/**
 * The row of Harness Forge's browser-control bundle: DSH's browser-use registry (`@deepseek-ai/dsh-browser-use`)
 * unless the profile already provides `ctx.browserUse`, then DeepSeek's `-browser-use-chrome-devtools-mcp` provider,
 * which starts one Chrome DevTools MCP process and one isolated browser per live Session. Written by Harness Forge
 * for one DSH version (`engines.dsh`), so another DSH refuses to load it instead of running it against packages of
 * another release.
 * @module harness-forge-browser-control
 */
import BrowserUseRegistry from '@deepseek-ai/dsh-browser-use'
import * as ChromeDevtoolsMcp from '@deepseek-ai/dsh-experimental-browser-use-chrome-devtools-mcp'

export const name = 'harness-forge-browser-control'

/** `headless` (default true) and `executablePath` (Chrome or Chromium; the upstream's discovery when absent). */
export function apply(ctx, config = {}) {
  if (ctx.get('browserUse') === undefined) ctx.plugin(BrowserUseRegistry)
  ctx.plugin({
    name: 'harness-forge-browser-control-provider',
    inject: ['browserUse'],
    // The apply returns nothing: with the provider's fiber as its result, sessions never saw the provider's tools
    // (DSH 0.4.0-rc.1, in Docker).
    apply: async (inner) => {
      await inner.plugin(ChromeDevtoolsMcp, {
        mode: 'launch',
        headless: config.headless !== false,
        ...typeof config.executablePath === 'string' && config.executablePath !== '' ? { executablePath: config.executablePath } : {},
      })
    },
  })
}
