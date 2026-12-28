/**
 * Diagnostics: a one-line verdict, then what went wrong (with Retry where a part can be started again), the
 * environment Harness Forge runs in, and a report to copy into a bug report, without home folders or secrets.
 * @module @kirkchinese/harness-forge/client
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { call } from './typert.js'
import { displayText, HomeContext, usePath, useText } from './paths.js'
import { fill, messageOf, mountLabel, ROW_TITLE, type TFn } from './shared.js'
import { retryMessage, type RetryResult } from './retry.js'
import type { Store } from './store.js'
import type { Go } from './views.js'
import { Button, Callout, Icon, Skeleton, useToast } from './ui.js'

interface FailedMount {
  readonly pluginId: string
  readonly plugin?: string
  readonly kind: string
  readonly name: string
  readonly events?: readonly string[]
  readonly error: string
  readonly componentId?: string
  readonly retryable?: true
}

export interface Diagnostics {
  readonly faults: ReadonlyArray<{ readonly row: string; readonly at: string; readonly message: string }>
  readonly hookShell: { readonly bash: string | null; readonly powershell: string }
  readonly bun?: string | null
  readonly versions?: { readonly forge: string | null; readonly dsh: string | null; readonly node: string }
  readonly platform?: string
  readonly tools?: { readonly count: number; readonly tokens: number }
  readonly plugins?: readonly unknown[]
  readonly failedMounts: readonly FailedMount[]
  /** Harness Forge's own parts (`faults`) and the migrated parts (`failedMounts`), counted apart. */
  readonly summary?: { readonly ok: boolean; readonly faults: number; readonly failedMounts: number }
  /** How this computer reaches the network: an explicit proxy, or a fake-IP DNS proxy. */
  readonly network?: { readonly proxy: boolean; readonly fakeIpDns: boolean }
  readonly [key: string]: unknown
}

/** Where new issues are opened (package.json `bugs.url`). */
export const ISSUES_URL = 'https://github.com/kirkchinese/harness-forge/issues/new'
/** The longest report put into a new issue's address; a longer one is pasted by hand. */
const ISSUE_BODY_MAX = 6000

/** Product names; not translated. */
const PRODUCT = { forge: 'Harness Forge', dsh: 'DSH', node: 'Node.js' } as const

/** A home folder written out, on any system, for a report that may come from a computer whose home is not known. */
const ANY_HOME = /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^/\\\s'"`]+/gu
/** A value that may be secret, written as `name=value` or `name: value`. */
const SECRET = /\b([\w-]*(?:token|key|secret|password|passwd|authorization))(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&]+)/giu

/** A text for a public bug report: home folders as `~`, values that look secret hidden. */
export function publicText(text: string, home: string | undefined): string {
  return displayText(text, home).replace(ANY_HOME, '~').replace(SECRET, '$1$2…')
}

/** A value with the home folder shown as `~` in every string it holds, for the technical details. */
function withHomeShown(value: unknown, home: string | undefined): unknown {
  if (typeof value === 'string') return displayText(value, home)
  if (Array.isArray(value)) return value.map(item => withHomeShown(item, home))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withHomeShown(item, home)]))
  return value
}

/** How many things went wrong: Harness Forge's own parts, and migrated parts that failed to start. */
function problemsOf(value: Diagnostics): { readonly faults: number; readonly mounts: number } {
  return { faults: value.summary?.faults ?? value.faults.length, mounts: value.summary?.failedMounts ?? value.failedMounts.length }
}

/**
 * The diagnostics as Markdown for a bug report, in English (it is read by the maintainers): versions, environment
 * and what failed, with home folders and secrets left out.
 */
export function diagnosticsReport(value: Diagnostics, home: string | undefined): string {
  const clean = (text: string): string => publicText(text, home)
  const versions = value.versions
  const lines = [
    '### Harness Forge diagnostics',
    '',
    `- Harness Forge: ${versions?.forge ?? 'unknown'}`,
    `- DSH: ${versions?.dsh ?? 'unknown'}`,
    `- Node.js: ${versions?.node ?? 'unknown'}`,
    ...(value.platform !== undefined ? [`- Platform: ${value.platform}`] : []),
    `- Bash: ${value.hookShell.bash === null ? 'not found' : clean(value.hookShell.bash)}`,
    `- PowerShell: ${clean(value.hookShell.powershell)}`,
    ...(value.bun !== undefined ? [`- Bun: ${value.bun === null ? 'not found' : clean(value.bun)}`] : []),
    ...(value.network !== undefined ? [`- Network: ${value.network.fakeIpDns ? 'fake-IP DNS proxy' : value.network.proxy ? 'proxy' : 'direct'}`] : []),
    ...(value.tools !== undefined ? [`- Tools added: ${String(value.tools.count)} (~${String(value.tools.tokens)} tokens)`] : []),
    ...(value.plugins !== undefined ? [`- Migrated plugins: ${String(value.plugins.length)}`] : []),
  ]
  if (value.faults.length > 0) lines.push('', `#### Harness Forge parts that failed (${String(value.faults.length)})`, '', ...value.faults.map(fault => `- \`${fault.row}\`: ${clean(fault.message)}`))
  if (value.failedMounts.length > 0) lines.push('', `#### Migrated parts that failed to start (${String(value.failedMounts.length)})`, '', ...value.failedMounts.map(mount => `- ${mount.plugin ?? mount.pluginId} · ${mount.kind} ${mount.name}${mount.events !== undefined && mount.events.length > 0 ? ` (${mount.events.join(', ')})` : ''}: ${clean(mount.error)}`))
  if (value.faults.length === 0 && value.failedMounts.length === 0) lines.push('', 'Nothing failed.')
  return `${lines.join('\n')}\n`
}

/** A new issue's address, the report in its body when it fits. */
export function issueUrl(report: string, t: TFn): string {
  const body = report.length <= ISSUE_BODY_MAX ? `${report}\n` : `${t('diagIssuePaste')}\n`
  return `${ISSUES_URL}?${new URLSearchParams({ body }).toString()}`
}

export function DiagnosticsView({ t, store, go }: { t: TFn; store: Store; go: Go }): JSX.Element {
  const home = useContext(HomeContext)
  const say = useToast()
  const shown = usePath()
  const shownText = useText()
  const [value, setValue] = useState<Diagnostics | undefined>(undefined)
  const [checking, setChecking] = useState(false)
  const [retrying, setRetrying] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  const run = useCallback(async (): Promise<void> => {
    setChecking(true)
    try {
      setValue(await call<Diagnostics>('diagnostics'))
      setError(undefined)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally {
      setChecking(false)
    }
  }, [])
  useEffect(() => { void run() }, [run])

  const rowName = (row: string): string => (ROW_TITLE[row] !== undefined ? t(ROW_TITLE[row]) : row)
  // Mount a part that failed to start again, then read the diagnostics and the overview again.
  const retry = async (mount: FailedMount): Promise<void> => {
    if (mount.componentId === undefined) return
    setRetrying(mount.componentId)
    try {
      const result = await call<RetryResult>('retryPart', { pluginId: mount.pluginId, componentId: mount.componentId })
      say(retryMessage(result, mount.name, t), result.outcome?.status === 'failed' ? 'bad' : 'ok')
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setRetrying(undefined)
    }
    await run()
    void store.reload()
  }
  const copy = (report: string): void => {
    void navigator.clipboard.writeText(report).then(() => { say(t('diagCopied')) }, () => { say(t('copyFailed'), 'bad') })
  }

  const problems = value === undefined ? undefined : problemsOf(value)
  const report = value === undefined ? undefined : diagnosticsReport(value, home)
  const total = problems === undefined ? 0 : problems.faults + problems.mounts
  return (
    <>
      <h2 className="hf-view-title" tabIndex={-1}>{t('menuDiagnostics')}</h2>
      <p className="hf-view-lead">{t('diagnosticsLead')}</p>
      <div role="status" aria-live="polite">
        {error !== undefined ? <Callout tone="bad" title={t('diagFailed')} actions={<Button icon="refresh" working={checking} onClick={() => { void run() }}>{t('diagRun')}</Button>}>{shownText(error)}</Callout> : null}
        {problems !== undefined && error === undefined ? (
          <Callout tone={total === 0 ? 'ok' : 'bad'} title={total === 0 ? t('diagAllOk') : fill(t(total === 1 ? 'diagVerdictOne' : 'diagVerdict'), { n: total })} actions={<Button icon="refresh" working={checking} onClick={() => { void run() }}>{t(checking ? 'diagChecking' : 'diagRun')}</Button>}>
            {total === 0 ? null : [
              ...(problems.faults > 0 ? [fill(t('diagFaults'), { n: problems.faults })] : []),
              ...(problems.mounts > 0 ? [fill(t('diagFailedMounts'), { n: problems.mounts })] : []),
            ].join(' · ')}
          </Callout>
        ) : null}
      </div>
      {value === undefined && error === undefined ? <Skeleton rows={6} /> : null}

      {value !== undefined && total > 0 ? (
        <section>
          <div className="hf-section-line">{t('diagWrong')}</div>
          <div className="hf-panel">
            {value.faults.map((fault, index) => (
              <div key={`fault-${String(index)}`} className="hf-part-line">
                <Icon name="alert" />
                <div className="hf-line-main">
                  <div className="hf-line-title">{rowName(fault.row)}</div>
                  <div className="hf-line-text hf-mono">{shownText(fault.message)}</div>
                </div>
              </div>
            ))}
            {value.failedMounts.map((mount, index) => {
              const item = store.items.find(entry => entry.id === mount.pluginId)
              return (
                <div key={`mount-${String(index)}`} className="hf-part-line">
                  <Icon name="alert" />
                  <div className="hf-line-main">
                    <div className="hf-line-title">{mount.plugin ?? mount.pluginId}<span className="hf-faint">{mountLabel(mount, t)}</span></div>
                    {mount.error.length > 0 ? <div className="hf-line-text hf-mono">{shownText(mount.error)}</div> : null}
                  </div>
                  <div className="hf-actions">
                    {item !== undefined ? <Button variant="ghost" onClick={() => { go({ kind: 'item', id: item.id }) }}>{t('homeOpen')}</Button> : null}
                    {mount.retryable === true && mount.componentId !== undefined ? <Button working={retrying === mount.componentId} disabled={retrying !== undefined} onClick={() => { void retry(mount) }}>{t('retry')}</Button> : null}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {value !== undefined ? (
        <>
          <div className="hf-section-line">{t('diagEnvironment')}</div>
          <dl className="hf-panel hf-pairs">
            {(['forge', 'dsh', 'node'] as const).map(key => <div key={key} className="hf-pair"><dt>{PRODUCT[key]}</dt><dd>{value.versions?.[key] ?? t('diagUnknown')}</dd></div>)}
            <div className="hf-pair"><dt>{t('diagBash')}</dt><dd className={value.hookShell.bash === null ? undefined : 'hf-mono'}>{value.hookShell.bash === null ? t('diagMissing') : shown(value.hookShell.bash)}</dd></div>
            <div className="hf-pair"><dt>{t('diagPowershell')}</dt><dd className="hf-mono">{shown(value.hookShell.powershell)}</dd></div>
            {value.bun !== undefined ? <div className="hf-pair"><dt>{t('diagBun')}</dt><dd className={value.bun === null ? undefined : 'hf-mono'}>{value.bun === null ? t('diagBunMissing') : shown(value.bun)}</dd></div> : null}
            {value.network?.fakeIpDns === true ? <div className="hf-pair"><dt>{t('diagNetwork')}</dt><dd>{t('diagFakeIpDns')}</dd></div> : null}
            {value.tools !== undefined ? <div className="hf-pair"><dt>{t('diagTools')}</dt><dd>{fill(t('diagToolsValue'), { n: value.tools.count, tokens: value.tools.tokens })}</dd></div> : null}
          </dl>

          <div className="hf-section-line">{t('diagReport')}</div>
          <div className="hf-panel">
            <div className="hf-line">
              <div className="hf-line-main"><div className="hf-line-text">{t('diagReportText')}</div></div>
              <div className="hf-actions">
                <Button icon="copy" onClick={() => { copy(report!) }}>{t('diagCopy')}</Button>
                <a className="hf-button" href={issueUrl(report!, t)} target="_blank" rel="noreferrer"><Icon name="external" />{t('diagIssue')}</a>
              </div>
            </div>
          </div>
          <details className="hf-details">
            <summary>{t('diagDetails')}</summary>
            <pre className="hf-brief">{JSON.stringify(withHomeShown(value, home), null, 2)}</pre>
          </details>
        </>
      ) : null}
    </>
  )
}
