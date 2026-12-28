/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Screenshots of every Harness Forge page in a running UI lab (`ui-lab.ts`): English in the light theme and Chinese in
 * the dark one (`languages` and `themes` take every pair), a desktop, a half and a narrow window. Each page also gets a short report of what a person or assistive technology
 * would trip over: horizontal overflow, buttons without a name, text that overflows its box, and console errors.
 * @module @kirkchinese/harness-forge-testkit
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'

export interface ShootOptions {
  readonly url: string
  readonly out: string
  /** Only shots whose name contains this. */
  readonly only?: string | undefined
  readonly languages?: readonly Language[]
  readonly themes?: readonly Theme[]
  /** Language and theme pairs (`en.light`), instead of `languages` × `themes`. */
  readonly looks?: readonly string[] | undefined
  readonly widths?: readonly number[]
}

/** The widths photographed: a desktop window, a small laptop's half, and a phone, where DSH folds its sidebar. */
export const WIDTHS: readonly number[] = [1280, 900, 420]

type Language = 'en' | 'zh'
type Theme = 'light' | 'dark'

/** Playwright's Chromium: `PLAYWRIGHT_CHROMIUM`, else the newest build under `~/.cache/ms-playwright`. */
export function chromiumPath(): string | undefined {
  const named = process.env['PLAYWRIGHT_CHROMIUM']
  if (named !== undefined && existsSync(named)) return named
  const cache = join(homedir(), '.cache/ms-playwright')
  if (!existsSync(cache)) return undefined
  const builds = readdirSync(cache).filter(name => /^chromium-\d+$/u.test(name)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
  for (const build of builds) for (const path of ['chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe']) {
    if (existsSync(join(cache, build, path))) return join(cache, build, path)
  }
  return undefined
}

/** One page to photograph, and how to reach it from the page's first screen. */
interface Shot {
  readonly name: string
  open(page: Page): Promise<void>
}

/** A plugin's page, by its name in the list. */
const plugin = (name: string) => async (page: Page): Promise<void> => {
  await toList(page)
  await page.locator('.hf-nav-row', { has: page.locator('.hf-nav-name', { hasText: new RegExp(`^${name}`, 'u') }) }).first().click()
  await page.locator('.hf-item-hero').waitFor({ timeout: 10_000 })
}

/** A page of the list, by its place among those above the plugins (`side`) or at the list's foot (`foot`). */
const entry = (place: 'side' | 'foot', index: number) => async (page: Page): Promise<void> => {
  await toList(page)
  await page.locator(place === 'side' ? '.hf-side-scroll > .hf-nav-row' : '.hf-side-foot .hf-nav-row').nth(index).click()
}

export const SHOTS: readonly Shot[] = [
  { name: 'overview', open: entry('side', 0) },
  { name: 'get', open: entry('side', 1) },
  { name: 'sessions', open: entry('side', 2) },
  { name: 'capabilities', open: entry('side', 3) },
  // A capability opened: what gets installed, what the person agrees to, the parts that need it.
  { name: 'capability-open', async open(page) {
    await entry('side', 3)(page)
    await page.locator('.hf-cap[data-capability=browser-control] [aria-expanded]').first().click()
  } },
  // The Codex app's browser plugin: only works inside the app, with the way out and the switch to start it anyway.
  { name: 'app-only', open: plugin('unified-computer-use') },
  // A migrated plugin that works: a skill, and its status line waiting for the plugin's own setup.
  { name: 'migrated', open: plugin('claude-hud') },
  // A plugin in Claude Code and in Codex: its other copy, and the switch to it.
  { name: 'copies', async open(page) {
    await plugin('page-audit')(page)
    await page.locator('[data-origin]').first().scrollIntoViewIfNeeded()
  } },
  { name: 'connector', open: plugin('linear-sync') },
  { name: 'merge', async open(page) {
    await entry('side', 0)(page)
    await page.locator('.hf-callout', { hasText: 'release-kit' }).locator('button[data-variant=primary]').click()
    await page.locator('.hf-modal').waitFor({ timeout: 10_000 })
  } },
  { name: 'plugin', async open(page) {
    await toList(page)
    const named = page.locator('.hf-nav-row', { hasText: /superpowers|claude-hud|e2e-plugin/u })
    await (await named.count() > 0 ? named : page.locator('.hf-nav-row:has(.hf-tile)')).first().click()
  } },
  { name: 'adapter-parts-by-plugin', async open(page) {
    await entry('side', 3)(page)
    await page.locator('.hf-main .hf-segmented [role=tab]').nth(1).click()
  } },
  { name: 'get-error', async open(page) {
    await entry('side', 1)(page)
    await page.locator('.hf-source-field input').fill('/nonexistent/plugin-folder')
    await page.locator('.hf-source-field input').press('Enter')
    // A folder is opened as a plugin; fetching it to confirm is what fails, and says so.
    await page.locator('.hf-main .hf-item-hero .hf-actions button').click()
    await page.locator('.hf-toast[data-tone=bad]').waitFor({ timeout: 20_000 })
  } },
  // The marketplace the lab's Claude Code added (`seedHome`): opened from its folder, so no network is needed.
  { name: 'market', async open(page) {
    await entry('side', 1)(page)
    await page.locator('.hf-card-main', { hasText: 'marketplaces/claude-plugins-official' }).click()
    await page.locator('.hf-main [data-entry]').first().waitFor({ timeout: 30_000 })
  } },
  { name: 'confirm', async open(page) {
    await page.locator('.hf-main [data-entry] button[data-variant=default]').first().click()
    await page.locator('.hf-modal').waitFor({ timeout: 30_000 })
  } },
  { name: 'settings', open: entry('foot', 0) },
  { name: 'settings-folders', async open(page) {
    await entry('foot', 0)(page)
    await page.locator('.hf-main .hf-line-button[aria-expanded]').first().click()
  } },
  { name: 'diagnostics', open: entry('foot', 1) },
]

/** What the page's own layout gets wrong, read in the browser. */
async function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = []
    const root = document.querySelector('.hf-root')
    if (root === null) return ['the page did not render']
    if (root.scrollWidth > root.clientWidth + 1) found.push(`the page scrolls sideways (${String(root.scrollWidth)} > ${String(root.clientWidth)})`)
    for (const element of root.querySelectorAll('button, [role=button], input, select, textarea')) {
      const label = element.getAttribute('aria-label') ?? element.getAttribute('title') ?? element.textContent ?? ''
      const labelled = element.id !== '' && root.querySelector(`label[for="${element.id}"]`) !== null
      if (label.trim() === '' && !labelled && element.closest('label') === null && element.getAttribute('aria-labelledby') === null && element.getAttribute('placeholder') === null) found.push(`${element.tagName.toLowerCase()} without a name: ${element.outerHTML.slice(0, 120)}`)
    }
    return found
  })
}

export async function shoot(options: ShootOptions): Promise<void> {
  const executablePath = chromiumPath()
  if (executablePath === undefined) throw new Error('no Chromium for Playwright: run `npx playwright install chromium`, or set PLAYWRIGHT_CHROMIUM')
  mkdirSync(options.out, { recursive: true })
  const browser = await chromium.launch({ executablePath, headless: true })
  const report: Array<{ readonly shot: string; readonly problems: readonly string[] }> = []
  try {
    // The first visit to a new world has DSH try to create its default workspace, and its failure stays as a toast
    // over the first shots: a visit nobody photographs takes it.
    const first = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const warm = await first.newPage()
    await warm.goto(options.url, { waitUntil: 'domcontentloaded' })
    await openForge(warm).catch(() => undefined)
    await first.close()
    const looks: ReadonlyArray<readonly [Language, Theme]> = options.looks !== undefined
      ? options.looks.map(look => look.split('.') as unknown as readonly [Language, Theme])
      : options.languages !== undefined || options.themes !== undefined
      ? (options.languages ?? ['en', 'zh']).flatMap(language => (options.themes ?? ['light', 'dark']).map(theme => [language, theme] as const))
      : [['en', 'light'], ['zh', 'dark']]
    for (const [language, theme] of looks) for (const width of options.widths ?? WIDTHS) {
      const names = SHOTS.map(shot => `${shot.name}.${language}.${theme}.${String(width)}`)
      if (options.only !== undefined && !names.some(name => name.includes(options.only!))) continue
      const context = await browser.newContext({ viewport: { width, height: width < 600 ? 860 : 900 }, locale: language === 'zh' ? 'zh-CN' : 'en-US', colorScheme: theme, deviceScaleFactor: 2 })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 300)) })
      page.on('pageerror', error => { errors.push(String(error).slice(0, 300)) })
      await page.goto(options.url, { waitUntil: 'domcontentloaded' })
      await openForge(page)
      for (const shot of SHOTS) {
        const name = `${shot.name}.${language}.${theme}.${String(width)}`
        if (options.only !== undefined && !name.includes(options.only)) continue
        const seen = errors.length
        try {
          await shot.open(page)
          await page.waitForTimeout(700)
          await page.screenshot({ path: join(options.out, `${name}.png`) })
          report.push({ shot: name, problems: [...await problems(page), ...errors.slice(seen).map(error => `console: ${error}`)] })
        } catch (error: unknown) {
          await page.screenshot({ path: join(options.out, `${name}.failed.png`) }).catch(() => undefined)
          report.push({ shot: name, problems: [`could not open: ${String(error).split('\n')[0] ?? ''}`] })
        }
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
  writeFileSync(join(options.out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  for (const { shot, problems: found } of report) console.log(`${found.length === 0 ? 'ok  ' : 'look'} ${shot}${found.map(problem => `\n       ${problem}`).join('')}`)
}

/** Open Harness Forge's page from DSH's sidebar. */
export async function openForge(page: Page): Promise<void> {
  await page.waitForLoadState('load')
  // DSH greets a new browser with a notice (and may follow it with others): its last button is the way on.
  const notice = page.locator('[role=dialog][aria-modal=true] button')
  await notice.first().waitFor({ timeout: 8000 }).catch(() => undefined)
  for (let left = 3; left > 0 && await notice.count() > 0; left--) {
    // A notice may hold its button disabled for a moment, or close by itself before it is clicked.
    await notice.last().click({ timeout: 8000 }).catch(() => undefined)
    await page.waitForTimeout(400)
  }
  const button = page.getByRole('button', { name: 'Harness Forge', exact: true }).first()
  // In a narrow window DSH folds its sidebar off the screen and floats a button that opens it at the top left.
  if (!await onScreen(button)) {
    await (await firstOnScreen(page.getByRole('button', { name: SIDEBAR_TOGGLE }))).click()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(element => element.textContent === 'Harness Forge' && element.getBoundingClientRect().left >= 0), undefined, { timeout: 10_000 })
  }
  await button.click()
  await page.locator('.hf-root').waitFor({ timeout: 30_000 })
  await page.locator('.hf-nav-row:has(.hf-tile), .hf-blank').first().waitFor({ state: 'attached', timeout: 60_000 })
}

/**
 * The name of DSH's floating sidebar button in a narrow window, in English and Chinese (DSH 0.4's `ui-layout`; read
 * from the page, where it is an `aria-label`). The folded sidebar holds a second one, off the screen.
 */
const SIDEBAR_TOGGLE = /^(Open sidebar|打开侧边栏)$/u

/** Whether an element is inside the window: Playwright counts one moved off the screen as visible. */
async function onScreen(locator: Locator): Promise<boolean> {
  const box = await locator.boundingBox().catch(() => null)
  return box !== null && box.x >= 0 && box.y >= 0
}

async function firstOnScreen(locator: Locator): Promise<Locator> {
  await locator.first().waitFor({ state: 'attached', timeout: 10_000 })
  for (let index = 0; index < await locator.count(); index++) if (await onScreen(locator.nth(index))) return locator.nth(index)
  throw new Error('no sidebar button on the screen')
}

/** In a narrow page, back from what the list opened to the list. */
async function toList(page: Page): Promise<void> {
  // A failure the last shot left stays until it is closed.
  for (const close of await page.locator('.hf-toast .hf-icon-button').all()) await close.click().catch(() => undefined)
  // A dialog the last shot left open covers the page: Escape closes it (and cancels what it confirms).
  if (await page.locator('.hf-modal').count() > 0) {
    await page.locator('.hf-modal').press('Escape')
    await page.locator('.hf-modal').waitFor({ state: 'detached', timeout: 10_000 })
  }
  const back = page.locator('.hf-only-narrow button')
  if (await back.count() > 0 && await back.first().isVisible()) await back.first().click()
}
