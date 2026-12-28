/**
 * The `hosted-connector` capability: a Codex plugin's `.app.json` names connectors (`apps.<service>.id`) that OpenAI
 * hosts and signs the person in to inside ChatGPT and Codex; nothing local can stand in for them. Where the service
 * documents an official remote MCP server of its own, that server is the replacement: the person adds it in DSH
 * (Plugins → Connectors, or any MCP configuration) and signs in there. Harness Forge only offers it and never adds a
 * server by itself.
 *
 * Each entry is the service's own documentation, read 2026-12-27; a service missing here documents none, or none
 * this table has checked. The keys are the names `.app.json` gives the services in OpenAI's curated plugins
 * (https://github.com/openai/plugins, `plugins/<name>/.app.json`).
 * @module @kirkchinese/harness-forge
 */
import { readFileSync } from 'node:fs'
import { absolutePath, type ForeignComponent, type ForeignPlugin } from '@kirkchinese/harness-forge-core'

/** A service's official remote MCP server. */
export interface OfficialServer {
  /** The service's name as people know it. */
  readonly label: string
  /** The server's URL, as its documentation gives it. */
  readonly url: string
  /** Where the service documents it. */
  readonly docs: string
}

/** By the service key of `.app.json`. */
export const OFFICIAL_SERVERS: Readonly<Record<string, OfficialServer>> = {
  'atlassian-rovo': { label: 'Atlassian Rovo', url: 'https://mcp.atlassian.com/v2/mcp', docs: 'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/' },
  box: { label: 'Box', url: 'https://mcp.box.com', docs: 'https://developer.box.com/guides/box-mcp/remote/' },
  clickup: { label: 'ClickUp', url: 'https://mcp.clickup.com/mcp', docs: 'https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server' },
  figma: { label: 'Figma', url: 'https://mcp.figma.com/mcp', docs: 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/' },
  github: { label: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', docs: 'https://github.com/github/github-mcp-server' },
  hubspot: { label: 'HubSpot', url: 'https://mcp.hubspot.com', docs: 'https://developers.hubspot.com/mcp' },
  linear: { label: 'Linear', url: 'https://mcp.linear.app/mcp', docs: 'https://linear.app/docs/mcp' },
  notion: { label: 'Notion', url: 'https://mcp.notion.com/mcp', docs: 'https://developers.notion.com/docs/get-started-with-mcp' },
  posthog: { label: 'PostHog', url: 'https://mcp.posthog.com/mcp', docs: 'https://posthog.com/docs/model-context-protocol' },
  sentry: { label: 'Sentry', url: 'https://mcp.sentry.dev/mcp', docs: 'https://docs.sentry.io/product/sentry-mcp/' },
  slack: { label: 'Slack', url: 'https://mcp.slack.com/mcp', docs: 'https://docs.slack.dev/ai/slack-mcp-server/' },
  stripe: { label: 'Stripe', url: 'https://mcp.stripe.com', docs: 'https://docs.stripe.com/mcp' },
  supabase: { label: 'Supabase', url: 'https://mcp.supabase.com/mcp', docs: 'https://supabase.com/docs/guides/getting-started/mcp' },
  vercel: { label: 'Vercel', url: 'https://mcp.vercel.com', docs: 'https://vercel.com/docs/mcp/vercel-mcp' },
}

/** The services a connector part's `.app.json` names (`{ "apps": { "<service>": { "id": … } } }`); none when unreadable. */
export function connectorServices(plugin: Pick<ForeignPlugin, 'root'>, component: ForeignComponent): string[] {
  if (component.kind !== 'other' || component.originalKind !== 'app-connector' || component.path === undefined) return []
  try {
    const raw = JSON.parse(readFileSync(absolutePath(plugin.root, component.path), 'utf8')) as { apps?: unknown }
    return typeof raw.apps === 'object' && raw.apps !== null && !Array.isArray(raw.apps) ? Object.keys(raw.apps) : []
  } catch {
    return []
  }
}

/** The official server that replaces one service's connector, if the service documents one. */
export function officialServer(service: string): (OfficialServer & { readonly service: string }) | undefined {
  return Object.hasOwn(OFFICIAL_SERVERS, service) ? { service, ...OFFICIAL_SERVERS[service]! } : undefined
}

/** Whether two server URLs are the same server: the same origin and path, a trailing `/` aside. */
export function sameServer(a: string, b: string): boolean {
  try {
    const left = new URL(a)
    const right = new URL(b)
    return left.origin === right.origin && left.pathname.replace(/\/+$/u, '') === right.pathname.replace(/\/+$/u, '')
  } catch {
    return false
  }
}
