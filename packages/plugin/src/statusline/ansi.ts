/**
 * A status line command's output as styled text, read the way a terminal reads it and nothing more: "each `echo` or
 * `print` statement displays as a separate row", colours are "ANSI escape codes like `\033[32m`", and links are
 * OSC 8 sequences (https://code.claude.com/docs/en/statusline.md, "What your script can output"). SGR colour and
 * weight become a style on each run of text; every other escape sequence (cursor movement, OSC 8 links, titles) is
 * dropped whole, keeping a link's text, and every other control or bidirectional-override character goes, so what a
 * script prints can only ever be text. The browser draws the runs as text with a style, never as markup.
 * @module @kirkchinese/harness-forge/statusline
 */

/** A colour: one of the 16 ANSI colours (0–7, 8–15 bright) or an RGB triple (256-colour and true colour). */
export type AnsiColor = { readonly ansi: number } | { readonly rgb: readonly [number, number, number] }

/** The style of one run of text; absent fields are the terminal's default. */
export interface AnsiStyle {
  readonly fg?: AnsiColor
  readonly bg?: AnsiColor
  readonly bold?: true
  readonly dim?: true
  readonly italic?: true
  readonly underline?: true
  readonly inverse?: true
  readonly strike?: true
}

/** One run of text with one style. */
export interface AnsiSegment {
  readonly text: string
  readonly style?: AnsiStyle
}

/** One displayed row. */
export type AnsiLine = readonly AnsiSegment[]

/** What is kept of an output, at most. */
export interface AnsiLimits {
  readonly maxLines: number
  /** Characters of text per row; a longer row is cut with `…`. */
  readonly maxColumns: number
}

export const DEFAULT_LIMITS: AnsiLimits = { maxLines: 20, maxColumns: 1000 }

/** Escape sequences a terminal reads as one unit: CSI, OSC (ended by BEL or ST), and two-character ESC sequences. */
const SEQUENCE = /\x1b\[([0-?]*)([ -/]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[ -/]*[0-~]?/gu
/** C0 and C1 controls other than tab, and the bidirectional controls that can reorder what is shown. */
const CONTROL = /[\x00-\x08\x0a-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/** The xterm 256-colour palette above the 16 ANSI colours, as RGB. */
function paletteColor(index: number): AnsiColor | undefined {
  if (!Number.isInteger(index) || index < 0 || index > 255) return undefined
  if (index < 16) return { ansi: index }
  if (index < 232) {
    const value = index - 16
    const level = (step: number): number => (step === 0 ? 0 : 55 + step * 40)
    return { rgb: [level(Math.floor(value / 36)), level(Math.floor(value / 6) % 6), level(value % 6)] }
  }
  const gray = 8 + (index - 232) * 10
  return { rgb: [gray, gray, gray] }
}

/** An extended colour (`38;5;n`, `38;2;r;g;b`) starting at `at`; returns the colour and the parameters it used. */
function extendedColor(params: readonly number[], at: number): { color?: AnsiColor; used: number } {
  const mode = params[at + 1]
  if (mode === 5) return { ...(paletteColor(params[at + 2] ?? -1) !== undefined ? { color: paletteColor(params[at + 2]!)! } : {}), used: 3 }
  if (mode === 2) {
    const [r, g, b] = [params[at + 2], params[at + 3], params[at + 4]]
    const valid = [r, g, b].every(value => value !== undefined && Number.isInteger(value) && value >= 0 && value <= 255)
    return { ...(valid ? { color: { rgb: [r!, g!, b!] as const } } : {}), used: 5 }
  }
  return { used: 1 }
}

type MutableStyle = { -readonly [K in keyof AnsiStyle]?: AnsiStyle[K] }

/** Apply one SGR parameter list to a style. */
function applySgr(style: MutableStyle, raw: string): MutableStyle {
  // `38:2::r:g:b` (ITU sub-parameters) reads like `38;2;r;g;b`; an empty colour space id is dropped.
  const params = raw.length === 0 ? [0] : raw.replace(/:(?=:)/gu, '').split(/[;:]/u).map(value => (value === '' ? 0 : Number(value)))
  let next: MutableStyle = { ...style }
  for (let index = 0; index < params.length; index++) {
    const code = params[index]!
    if (code === 0) next = {}
    else if (code === 1) next.bold = true
    else if (code === 2) next.dim = true
    else if (code === 3) next.italic = true
    else if (code === 4) next.underline = true
    else if (code === 7) next.inverse = true
    else if (code === 9) next.strike = true
    else if (code === 21 || code === 22) { delete next.bold; delete next.dim }
    else if (code === 23) delete next.italic
    else if (code === 24) delete next.underline
    else if (code === 27) delete next.inverse
    else if (code === 29) delete next.strike
    else if (code >= 30 && code <= 37) next.fg = { ansi: code - 30 }
    else if (code === 39) delete next.fg
    else if (code >= 40 && code <= 47) next.bg = { ansi: code - 40 }
    else if (code === 49) delete next.bg
    else if (code >= 90 && code <= 97) next.fg = { ansi: code - 90 + 8 }
    else if (code >= 100 && code <= 107) next.bg = { ansi: code - 100 + 8 }
    else if (code === 38 || code === 48) {
      const { color, used } = extendedColor(params, index)
      if (color !== undefined) next[code === 38 ? 'fg' : 'bg'] = color
      index += used - 1
    }
  }
  return next
}

function frozen(style: MutableStyle): AnsiStyle | undefined {
  return Object.keys(style).length === 0 ? undefined : { ...style }
}

function sameStyle(a: AnsiStyle | undefined, b: AnsiStyle | undefined): boolean {
  return JSON.stringify(a ?? {}) === JSON.stringify(b ?? {})
}

/** One row of output as runs of styled text, within `maxColumns` characters. */
function parseLine(line: string, start: MutableStyle, maxColumns: number): { segments: AnsiSegment[]; style: MutableStyle } {
  const segments: AnsiSegment[] = []
  let style = start
  let columns = 0
  let cut = false
  const push = (raw: string): void => {
    if (cut) return
    let text = raw.replace(/\t/gu, ' ').replace(CONTROL, '')
    if (text.length === 0) return
    const chars = [...text]
    if (columns + chars.length > maxColumns) {
      text = `${chars.slice(0, Math.max(0, maxColumns - columns - 1)).join('')}…`
      cut = true
    }
    columns += [...text].length
    const current = frozen(style)
    const last = segments.at(-1)
    if (last !== undefined && sameStyle(last.style, current)) segments[segments.length - 1] = { ...last, text: last.text + text }
    else segments.push(current === undefined ? { text } : { text, style: current })
  }
  let index = 0
  for (const match of line.matchAll(SEQUENCE)) {
    push(line.slice(index, match.index))
    index = match.index + match[0].length
    // Only SGR (`ESC [ … m`, no intermediate bytes) changes how text looks.
    if (match[3] === 'm' && match[2] === '' && /^[\d;:]*$/u.test(match[1] ?? '')) style = applySgr(style, match[1] ?? '')
  }
  push(line.slice(index))
  return { segments, style }
}

/**
 * The rows of a status line command's output. A carriage return ends nothing (it is dropped, so `\r\n` is one
 * break); a style carries over to the next row as in a terminal; the trailing break of the last row is no row.
 */
export function parseAnsi(output: string, limits: AnsiLimits = DEFAULT_LIMITS): AnsiLine[] {
  const rows = output.replace(/\r/gu, '').split('\n')
  while (rows.length > 0 && rows.at(-1) === '') rows.pop()
  const lines: AnsiLine[] = []
  let style: MutableStyle = {}
  for (const row of rows.slice(0, limits.maxLines)) {
    const parsed = parseLine(row, style, limits.maxColumns)
    style = parsed.style
    lines.push(parsed.segments)
  }
  return lines
}

/** The plain text of a row, as a person reads it. */
export function lineText(line: AnsiLine): string {
  return line.map(segment => segment.text).join('')
}
