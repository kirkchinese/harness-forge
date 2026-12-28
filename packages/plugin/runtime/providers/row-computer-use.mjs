/**
 * The row of Harness Forge's computer-use bundle: DSH's computer-use registry (`@deepseek-ai/dsh-computer-use`) unless
 * the profile already provides `ctx.computerUse`, then DeepSeek's `-computer-use-cua-driver-mcp` provider over
 * `server.mjs`, a Cua Driver MCP server in its own process. Written by Harness Forge for one DSH version
 * (`engines.dsh`), so another DSH refuses to load it instead of running it against packages of another release.
 * @module harness-forge-computer-use
 */
import { fileURLToPath } from 'node:url'
import ComputerUseRegistry from '@deepseek-ai/dsh-computer-use'
import * as CuaDriverMcp from '@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp'

export const name = 'harness-forge-computer-use'

/**
 * `tools`: `core` (what a session usually needs) or `all` (the driver's whole catalog).
 */
export function apply(ctx, config = {}) {
  if (ctx.get('computerUse') === undefined) ctx.plugin(ComputerUseRegistry)
  const server = fileURLToPath(new URL('./server.mjs', import.meta.url))
  const args = [server, '--tools', config.tools === 'all' ? 'all' : 'core']
  // In DSH's desktop app `process.execPath` is Electron, which starts another app window unless ELECTRON_RUN_AS_NODE
  // is set (https://www.electronjs.org/docs/latest/api/environment-variables#electron_run_as_node); the provider
  // takes no `env`, so `env` sets it (the bundle is Linux only).
  const command = process.versions.electron === undefined ? { command: process.execPath, args } : { command: 'env', args: ['ELECTRON_RUN_AS_NODE=1', process.execPath, ...args] }
  ctx.plugin({
    name: 'harness-forge-computer-use-provider',
    inject: ['computerUse', 'tools'],
    // The apply returns nothing: with the provider's fiber as its result, sessions never saw the provider's tools
    // (DSH 0.4.0-rc.1, in Docker).
    apply: async (inner) => {
      await inner.plugin(CuaDriverMcp, {
        ...command,
        reconnect: {},
      })
    },
  })
}
