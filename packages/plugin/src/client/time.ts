/**
 * Times as the page says them: "3 days ago", in the interface language, with the exact time for a tooltip. Both come
 * from the browser's `Intl` (https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Intl/RelativeTimeFormat).
 * @module @kirkchinese/harness-forge/client
 */

/** The steps of a relative time, largest first: a time is said in the largest that fits once. */
const STEPS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 3600_000],
  ['month', 30 * 24 * 3600_000],
  ['week', 7 * 24 * 3600_000],
  ['day', 24 * 3600_000],
  ['hour', 3600_000],
  ['minute', 60_000],
]

/** `at` (milliseconds) as a time relative to `now`: "3 days ago", "yesterday", "just now". */
export function relativeTime(at: number, now: number, language: string | undefined): string {
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  const past = at - now
  for (const [unit, size] of STEPS) {
    if (Math.abs(past) >= size) return format.format(Math.round(past / size), unit)
  }
  return format.format(0, 'minute')
}

/** `at` (milliseconds) to the minute, as the person's language writes a date and a time. */
export function exactTime(at: number, language: string | undefined): string {
  return new Date(at).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })
}
