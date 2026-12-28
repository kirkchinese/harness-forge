/**
 * What the page says about a plugin and its parts besides their state: who made it and what it is for, and for each
 * part what it does, how a person uses it, and what it runs. Read from what the scan already holds; nothing is invented.
 * @module @kirkchinese/harness-forge
 */
import { basename } from 'node:path'
import { isInstructions, isPlainObject, kebabCase, type ForeignComponent, type ForeignPlugin } from '@kirkchinese/harness-forge-core'

export interface ItemDetails {
  readonly description?: string
  readonly author?: string
  readonly homepage?: string
  readonly repository?: string
  readonly license?: string
  /** What the scan noted while reading it: problems first, then plain notes. */
  readonly scanNotes?: readonly { readonly message: string; readonly problem: boolean }[]
}

export interface PartDetails {
  readonly description?: string
  /** What a person types to use it: `/commit`. */
  readonly use?: string
  /** What it runs or when: a hook's events, a server's command or address; what text it adds to the system prompt. */
  readonly detail?: string
}

/** Longest description sent to the page; a skill's can run to a page of trigger words. */
const DESCRIPTION_LIMIT = 600

export function itemDetails(plugin: ForeignPlugin): ItemDetails {
  const author = authorName(plugin.manifest['author'])
  const web = (value: string | undefined): string | undefined => (value !== undefined && /^https?:\/\//u.test(value) ? value : undefined)
  const homepage = web(plugin.homepage)
  const repository = web(plugin.repository)
  const notes = [...plugin.warnings].map(warning => ({ message: warning.message, problem: warning.severity !== 'info' })).sort((a, b) => Number(b.problem) - Number(a.problem))
  return {
    ...(text(plugin.description) !== undefined ? { description: text(plugin.description)! } : {}),
    ...(author !== undefined ? { author } : {}),
    ...(homepage !== undefined ? { homepage } : {}),
    ...(repository !== undefined && repository !== homepage ? { repository } : {}),
    ...(text(plugin.license) !== undefined ? { license: text(plugin.license)! } : {}),
    ...(notes.length > 0 ? { scanNotes: notes } : {}),
  }
}

export function partDetails(component: ForeignComponent): PartDetails {
  const description = text(component.description)
  const use = usage(component)
  const detail = runs(component)
  return {
    // A generated description ("stdio MCP server") says less than what the server runs.
    ...(description !== undefined && !(component.kind === 'mcp' && description.endsWith(' MCP server')) ? { description } : {}),
    ...(use !== undefined ? { use } : {}),
    ...(detail !== undefined ? { detail } : {}),
  }
}

/** Commands are registered under their kebab-case name; a skill the person may invoke is typed as `/name` too. */
function usage(component: ForeignComponent): string | undefined {
  if (component.kind === 'command') return `/${kebabCase(component.name)}`
  if (component.kind === 'skill' && component.frontmatter.userInvocable) return `/${component.name}`
  return undefined
}

function runs(component: ForeignComponent): string | undefined {
  if (component.kind === 'hooks') return component.events.length > 0 ? component.events.join(', ') : undefined
  // The file and how much it adds to every session's system prompt.
  if (isInstructions(component)) return `${component.path ?? component.declaredIn ?? component.name} · ${String(component.chars)} characters`
  if (component.kind !== 'mcp') return undefined
  if (component.url !== undefined) return component.url
  if (component.command === undefined) return undefined
  const line = [basename(component.command), ...component.args ?? []].join(' ')
  return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

/** `author` is a name, `Name <mail>`, or `{ name, … }`; only the name is shown. */
function authorName(value: unknown): string | undefined {
  const name = typeof value === 'string' ? value.replace(/\s*[<(].*$/su, '') : isPlainObject(value) ? value['name'] : undefined
  return typeof name === 'string' ? text(name) : undefined
}

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  if (trimmed === undefined || trimmed.length === 0) return undefined
  return trimmed.length > DESCRIPTION_LIMIT ? `${trimmed.slice(0, DESCRIPTION_LIMIT - 1)}…` : trimmed
}
