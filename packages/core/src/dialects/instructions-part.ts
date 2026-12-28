/**
 * Text a harness adds to every session (`InstructionsComponent`), as each dialect finds it: one part per file (and a
 * Kimi Code plugin's inline `systemPrompt` with its `systemPromptPath`), named `instructions-<file>`. The context row
 * adds it to DSH's system prompt (see `instructions.ts`).
 * @module @kirkchinese/harness-forge-core
 */
import { relative } from 'node:path'
import { childId, kebabCase } from '../naming.js'
import { isFile, readText, toPosix } from '../paths.js'
import type { InstructionsComponent } from '../types.js'

/** The text a part adds, as read now: its inline text, then its file's (without frontmatter). Its imports are not followed. */
export function instructionsText(component: InstructionsComponent): string {
  const file = component.file === undefined ? undefined : readText(component.file)
  const body = file === undefined ? '' : component.frontmatter === true ? stripFrontmatter(file) : file
  return [component.text?.trim() ?? '', body.trim()].filter(part => part.length > 0).join('\n\n')
}

/** One text to add, as a dialect describes it. */
export interface InstructionsSpec {
  /** The part's name after `instructions-`; the file's name by default. */
  readonly name?: string
  readonly file?: string
  readonly text?: string
  /** Where the inline text is declared, relative to the root (`kimi.plugin.json#systemPrompt`). */
  readonly textPath?: string
  readonly label: string
  readonly description: string
  readonly imports?: true
  readonly frontmatter?: true
  readonly maxBytes?: number
}

/** A Markdown file's text without the YAML frontmatter it starts with. */
export function stripFrontmatter(text: string): string {
  const match = /^\uFEFF?---[ \t]*\r?\n(?:[^]*?\r?\n)?---[ \t]*(?:\r?\n|$)/u.exec(text)
  return match === null ? text : text.slice(match[0].length)
}

/**
 * The part for one text, or undefined when there is nothing to add (no file, an empty one, an empty inline text).
 * @param used - names taken already in this plugin; the new one is added.
 */
export function instructionsPart(pluginId: string, root: string, spec: InstructionsSpec, used: Set<string>): InstructionsComponent | undefined {
  const fileText = spec.file !== undefined && isFile(spec.file) ? readText(spec.file) : undefined
  const body = fileText === undefined ? '' : spec.frontmatter === true ? stripFrontmatter(fileText) : fileText
  const inline = spec.text ?? ''
  if (body.trim().length === 0 && inline.trim().length === 0) return undefined
  const path = spec.file !== undefined && fileText !== undefined ? toPosix(relative(root, spec.file)) : spec.textPath
  const base = `instructions-${kebabCase((spec.name ?? path ?? 'text').replace(/\.(?:md|mdc|markdown|txt)$/iu, '').replace(/\.instructions$/iu, '')) || 'text'}`
  let name = base
  for (let index = 2; used.has(name); index++) name = `${base}-${String(index)}`
  used.add(name)
  return {
    id: childId(pluginId, 'other', name),
    kind: 'other',
    originalKind: 'instructions',
    name,
    ...(path !== undefined ? { path } : {}),
    description: spec.description,
    ...(fileText !== undefined ? { file: spec.file! } : {}),
    ...(inline.trim().length > 0 ? { text: inline, ...(spec.textPath !== undefined ? { declaredIn: spec.textPath } : {}) } : {}),
    label: spec.label,
    ...(spec.imports === true ? { imports: true } : {}),
    ...(spec.frontmatter === true ? { frontmatter: true } : {}),
    ...(spec.maxBytes !== undefined ? { maxBytes: spec.maxBytes } : {}),
    chars: [...[inline.trim(), body.trim()].filter(part => part.length > 0).join('\n\n')].length,
  }
}
