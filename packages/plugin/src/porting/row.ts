/**
 * The porter row: porting a plugin part Harness Forge cannot run, or providing a capability plugins need. It writes
 * the brief and hands it to DSH's own creation mode, which authors, tests and installs the adapter. With the row off,
 * the workbench offers no porting.
 * @module @kirkchinese/harness-forge/porter
 */
import type { Context } from '@deepseek-ai/cordis'
import type { CapabilityPort, Disposer, PorterApi } from '../forge/contract.js'
import { FORGE_SERVICE, type HarnessForge } from '../forge/service.js'
import { briefFor, briefTitle, portRuntime, startCreatorSession, taskFor } from './port-gap.js'
import { CAPABILITY_PORT, PortSessions } from './port-sessions.js'
import { capabilityBrief, capabilityPackageName, capabilityTitle } from './capability-brief.js'
import { capabilityPrompt } from './prompt.js'
import { rowEffect } from '../forge/row.js'

export const name = 'harness-forge-porter'
export const inject = [FORGE_SERVICE]

/** The porter row. */
export function apply(ctx: Context): void {
  rowEffect(ctx, 'porter', forge => startPorter(ctx, forge))
}

/** Start the porter row on the shared service. Returns its teardown. */
export function startPorter(ctx: Context, forge: HarnessForge): Disposer {
  const sessions = new PortSessions(forge.statePath)
  const capabilityBriefOf = (port: CapabilityPort): string => capabilityBrief({ capability: port.capability, needs: port.needs, runtime: portRuntime(ctx) })
  const capabilityTask = (port: CapabilityPort, language?: string): string => capabilityPrompt({
    capability: port.capability,
    title: capabilityTitle(port.capability),
    packageName: capabilityPackageName(port.capability),
    brief: capabilityBriefOf(port),
    ...(language !== undefined ? { language } : {}),
  })
  const api: PorterApi = {
    // Read for each brief: the facts are the profile and home of the session that asks.
    brief: (plugin, gaps, componentId) => briefFor(plugin, gaps, componentId, portRuntime(ctx)),
    task: (plugin, gaps, componentId, language) => taskFor(plugin, gaps, componentId, language, portRuntime(ctx)),
    port: async (plugin, gaps, componentId, location, language) => {
      const runtime = portRuntime(ctx)
      const task = taskFor(plugin, gaps, componentId, language, runtime)
      const started = await startCreatorSession(ctx, task, location, briefTitle(briefFor(plugin, gaps, componentId, runtime)))
      sessions.started(plugin.id, componentId, started.sessionId)
      return started
    },
    capabilityTask,
    portCapability: async (port, location, language) => {
      const started = await startCreatorSession(ctx, capabilityTask(port, language), location, briefTitle(capabilityBriefOf(port)))
      sessions.started(CAPABILITY_PORT, port.capability, started.sessionId)
      return started
    },
  }
  return forge.provide('porter', api)
}
