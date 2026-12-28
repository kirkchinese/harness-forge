/**
 * Get plugins: one field for a repository, a URL, a marketplace or an npm package; the marketplaces as cards (the
 * default ones, those the person's harnesses added, those they added here); an opened marketplace with a search and
 * its categories; and what was installed from the internet, with its updates. Installing or updating is confirmed in
 * a dialog that says what the plugin contains and what of it runs code.
 * @module @kirkchinese/harness-forge/client
 */
import { useEffect, useRef, useState } from 'react'
import { call, CallError } from './typert.js'
import { codeNotice, type CodePart } from './code-notice.js'
import { usePath, useText } from './paths.js'
import { ConfigureForm } from './configure.js'
import { fill, harnessName, kindLabel, messageOf, Reasons, type Item, type Part, type TFn } from './shared.js'
import type { Store } from './store.js'
import type { Go } from './views.js'
import { HarnessTile } from './home.js'
import { Badge, Button, Callout, Empty, Icon, IconButton, KindIcon, Modal, SearchField, Skeleton, useToast } from './ui.js'

interface MarketEntry {
  readonly name: string
  readonly description?: string
  readonly version?: string
  readonly category?: string
  readonly from: string
  readonly unsupported?: string
  /** The installed plugin's id, when this entry is installed. */
  readonly installed?: string
  /** The harness of the marketplace file listing it; a repository may have several files (absent before 0.7). */
  readonly harness?: string
}

/** A marketplace or a single plugin, as `remoteOpen` answers. */
export interface SourceView {
  readonly kind: 'marketplace' | 'plugin'
  readonly input: string
  readonly name: string
  readonly description?: string
  readonly owner?: string
  readonly harness: string
  readonly source: string
  readonly page?: string
  readonly revision?: string
  readonly entries: readonly MarketEntry[]
  readonly warnings: readonly string[]
}

/** What `remotePrepare` and `remotePrepareUpdate` answer: what a plugin contains, to confirm before it is installed. */
export interface Confirmation {
  readonly token: string
  readonly name: string
  readonly version?: string
  readonly harness: string
  readonly source: string
  readonly page?: string
  readonly revision: string
  readonly registry?: string
  readonly dependencies?: number
  readonly parts: ReadonlyArray<{ readonly kind: string; readonly name: string; readonly gap?: string; readonly reasons?: Part['reasons']; readonly notes?: Part['notes']; readonly change?: 'new' | 'changed' }>
  /** The parts that would run code, and whether each runs in DSH once installed. */
  readonly codeParts: readonly CodePart[]
  /** It has a gap an adapter could fill. */
  readonly adaptable: boolean
  readonly works: number
  readonly total: number
  readonly pluginId: string
  readonly alreadyInstalled: boolean
  readonly update?: { readonly from: string; readonly to: string; readonly removed: readonly string[] }
}

interface RemoteInstall {
  readonly pluginId: string
  readonly name: string
  readonly source: string
  readonly page?: string
  readonly revision: string
  /** Taken from a marketplace's folder on this computer: that marketplace's name. */
  readonly localMarketplace?: string
}

interface Sources {
  readonly defaults: ReadonlyArray<{ readonly id: string; readonly input: string; readonly harness: string }>
  readonly added: ReadonlyArray<{ readonly input: string; readonly name: string; readonly harness: string }>
  /** Marketplaces the harnesses on this computer added: their plugins are offers, installed one at a time. */
  readonly local?: ReadonlyArray<{ readonly input: string; readonly name: string; readonly harness: string }>
  readonly installs: readonly RemoteInstall[]
  readonly git: boolean
}

/** Entries of an opened marketplace listed at once; "Show more" lists as many again. */
export const ENTRIES_SHOWN = 40

/** Why Get plugins refused a source, in the person's language when the server said it with a code. */
export function remoteErrorText(t: TFn, cause: unknown): string {
  if (cause instanceof CallError && cause.code === 'harness-forge/no-parts' && typeof cause.details?.['plugin'] === 'string') return fill(t('emptyPlugin'), { name: cause.details['plugin'] })
  if (cause instanceof CallError && cause.code === 'harness-forge/no-parts' && typeof cause.details?.['source'] === 'string') return fill(t('noPartsFound'), { source: cause.details['source'] })
  if (cause instanceof CallError && cause.code === 'harness-forge/source-is-marketplace' && typeof cause.details?.['source'] === 'string') return fill(t('sourceIsMarketplace'), { source: cause.details['source'] })
  return messageOf(cause)
}

/** What opens a refused source as a marketplace, when the server said it is one and how to open it. */
export function marketplaceToOpen(cause: unknown): string | undefined {
  return cause instanceof CallError && cause.code === 'harness-forge/source-is-marketplace' && typeof cause.details?.['open'] === 'string' ? cause.details['open'] : undefined
}

/** What a source's page says it is under its name: a plugin or its harness, and its owner unless the owner is that harness (Cursor's own marketplace). */
export function sourceFacts(t: TFn, view: SourceView): string[] {
  const kind = view.kind === 'plugin' ? t('marketPlugin') : harnessName(view.harness)
  return [kind, ...(view.owner !== undefined && view.owner.toLowerCase() !== kind.toLowerCase() ? [view.owner] : [])]
}

/** A marketplace's entries a search and a category leave: by name, description or category. */
export function matchingEntries(entries: readonly MarketEntry[], text: string, category: string | undefined): MarketEntry[] {
  const needle = text.trim().toLowerCase()
  return entries.filter(entry => (category === undefined || entry.category === category) && (needle.length === 0 || `${entry.name} ${entry.description ?? ''} ${entry.category ?? ''}`.toLowerCase().includes(needle)))
}

/** A marketplace's categories, the most used first, with how many entries each has. */
export function categoriesOf(entries: readonly MarketEntry[]): ReadonlyArray<readonly [string, number]> {
  const counts = new Map<string, number>()
  for (const entry of entries) if (entry.category !== undefined && entry.category.length > 0) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/**
 * The migrated plugin an entry of a marketplace on this computer is: one of the harness that added it, of the same
 * name. A marketplace from the internet has none; what was installed from it is marked by the Host (`installed`).
 */
export function migratedEntry(entry: MarketEntry, view: SourceView, items: readonly Item[]): Item | undefined {
  return items.find(item => item.installed && !item.own && item.fetched !== true && item.source === (entry.harness ?? view.harness) && item.name === entry.name)
}

/** The confirmation's code warning: the lines about code that runs once installed carry `hf-runs`. */
function CodeNotice({ t, plan }: { t: TFn; plan: Confirmation }): JSX.Element {
  const shownText = useText()
  const lines = codeNotice(plan, t)
  const runs = lines.some(line => line.runs)
  return (
    <Callout tone={runs ? 'warn' : 'neutral'}>
      {lines.map((line, index) => <div key={index} className={[index === 0 ? 'hf-callout-title' : '', line.runs ? 'hf-runs' : ''].filter(name => name.length > 0).join(' ') || undefined}>{shownText(line.text)}</div>)}
      {plan.alreadyInstalled ? <div>{t('confirmReinstall')}</div> : null}
    </Callout>
  )
}

/** What a plugin contains and where it comes from, to confirm before it is installed or updated. */
export function ConfirmInstall({ t, plan, busy, error, onConfirm, onCancel }: { t: TFn; plan: Confirmation; busy: boolean; error?: string | undefined; onConfirm: () => void; onCancel: () => void }): JSX.Element {
  const update = plan.update !== undefined
  const shown = usePath()
  const shownText = useText()
  return (
    <Modal wide title={fill(t(update ? 'confirmUpdateTitle' : 'confirmTitle'), { name: plan.name })} closeLabel={t('close')} busy={busy} onClose={onCancel} footer={
      <>
        <Button disabled={busy} onClick={onCancel}>{t('confirmCancel')}</Button>
        <Button variant="primary" working={busy} onClick={onConfirm}>{t(busy ? (update ? 'remoteUpdating' : 'installing') : (update ? 'confirmUpdate' : 'confirmInstall'))}</Button>
      </>
    }>
      <dl className="hf-panel hf-pairs">
        <dt>{t('confirmSource')}</dt>
        <dd>{plan.page !== undefined ? <a href={plan.page} target="_blank" rel="noreferrer">{shown(plan.source)}</a> : shown(plan.source)}</dd>
        {plan.registry !== undefined ? <><dt>{t('confirmRegistry')}</dt><dd className="hf-mono">{plan.registry}</dd></> : null}
        <dt>{t(update ? 'confirmUpdateRevision' : 'confirmRevision')}</dt>
        <dd>
          {plan.update !== undefined ? <><span className="hf-mono">{plan.update.from}</span>{' → '}</> : null}
          <span className="hf-mono">{plan.revision}</span>{plan.version !== undefined ? ` · ${plan.version}` : ''}
        </dd>
        <dt>{t('confirmHarness')}</dt>
        <dd>{harnessName(plan.harness)}</dd>
      </dl>
      <div className="hf-section-line">{t('confirmParts')}<span className="hf-faint">{fill(t('confirmWorks'), { works: plan.works, total: plan.total })}</span></div>
      <div className="hf-panel">
        {plan.parts.map(part => (
          <div key={`${part.kind}:${part.name}`} className="hf-part-line">
            <KindIcon kind={part.kind} />
            <div className="hf-line-main">
              <div className="hf-line-title">
                <span>{part.name}</span><span className="hf-faint">{kindLabel(part.kind, t)}</span>
                {part.change !== undefined ? <Badge tone="info">{t(part.change === 'new' ? 'partNew' : 'partChanged')}</Badge> : null}
              </div>
              {part.reasons !== undefined ? <Reasons part={{ reasons: part.reasons }} t={t} /> : part.gap !== undefined ? <div className="hf-reason">{shownText(part.gap)}</div> : null}
              {part.notes !== undefined ? <Reasons part={{ reasons: [], notes: part.notes }} t={t} /> : null}
            </div>
          </div>
        ))}
      </div>
      {plan.update !== undefined && plan.update.removed.length > 0 ? <p className="hf-faint">{fill(t('confirmRemoved'), { names: plan.update.removed.join(t('listSeparator')) })}</p> : null}
      {plan.dependencies !== undefined && plan.dependencies > 0 && plan.registry !== undefined ? <p className="hf-faint">{fill(t('confirmDependencies'), { n: plan.dependencies, registry: plan.registry })}</p> : null}
      <CodeNotice t={t} plan={plan} />
      {error !== undefined ? <Callout tone="bad">{shownText(error)}</Callout> : null}
    </Modal>
  )
}

export interface Installer {
  /** What is being fetched to confirm: an entry's name, a plugin id, or `source`. */
  readonly preparing: string | undefined
  /** Fetch a plugin and ask to confirm it; `key` marks the button that asked. */
  prepare(key: string, input: string, entry?: string): Promise<void>
  /** Fetch the revision a check found and ask to confirm the update. */
  prepareUpdate(pluginId: string, token: string): Promise<void>
  /** The confirmation and the options form that follow; render them once. */
  readonly dialogs: JSX.Element
}

/**
 * Installing and updating from the internet: fetch, confirm in a dialog, install, say so, and ask for the plugin's
 * options when it declares some. A confirmation left open when the page goes is cancelled with what it fetched.
 */
export function useInstaller(t: TFn, store: Store, onInstalled?: () => void): Installer {
  const say = useToast()
  const [plan, setPlan] = useState<Confirmation | undefined>(undefined)
  const [preparing, setPreparing] = useState<string | undefined>(undefined)
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [configuring, setConfiguring] = useState<{ readonly id: string; readonly name: string } | undefined>(undefined)
  const open = useRef<string | undefined>(undefined)
  open.current = plan?.token
  useEffect(() => () => { if (open.current !== undefined) void call('remoteCancel', { token: open.current }).catch(() => undefined) }, [])

  const ask = async (key: string, fetch: () => Promise<Confirmation>): Promise<void> => {
    setPreparing(key)
    try {
      const next = await fetch()
      setError(undefined)
      setPlan(next)
    } catch (cause: unknown) {
      say(remoteErrorText(t, cause), 'bad')
    } finally {
      setPreparing(undefined)
    }
  }
  const cancel = (): void => {
    if (plan !== undefined) void call('remoteCancel', { token: plan.token }).catch(() => undefined)
    setPlan(undefined)
  }
  const confirm = async (): Promise<void> => {
    if (plan === undefined) return
    setInstalling(true)
    setError(undefined)
    try {
      const report = await call<{ plugin?: { id?: string; name?: string; userConfig?: number }; revision?: string; updated?: boolean }>('remoteInstall', { token: plan.token })
      setPlan(undefined)
      if (report.updated === true) {
        say(fill(t('remoteUpdated'), { name: plan.name, revision: report.revision ?? plan.revision }))
        store.updated(plan.pluginId)
      } else {
        say(fill(t('installedName'), { name: report.plugin?.name ?? plan.name }))
        // A plugin that declares options gets its form right after the install.
        if (report.plugin?.id !== undefined && (report.plugin.userConfig ?? 0) > 0) setConfiguring({ id: report.plugin.id, name: report.plugin.name ?? plan.name })
      }
      await store.reload()
      onInstalled?.()
    } catch (cause: unknown) {
      setError(remoteErrorText(t, cause))
    } finally {
      setInstalling(false)
    }
  }

  return {
    preparing,
    prepare: (key, input, entry) => ask(key, () => call<Confirmation>('remotePrepare', { input, ...(entry !== undefined ? { entry } : {}) })),
    prepareUpdate: (pluginId, token) => ask(pluginId, () => call<Confirmation>('remotePrepareUpdate', { pluginId, token })),
    dialogs: (
      <>
        {plan !== undefined ? <ConfirmInstall t={t} plan={plan} busy={installing} error={error} onConfirm={() => { void confirm() }} onCancel={cancel} /> : null}
        {configuring !== undefined ? <ConfigureForm pluginId={configuring.id} name={configuring.name} lead={fill(t('configureAfterInstall'), { name: configuring.name })} t={t} onClose={() => { setConfiguring(undefined) }} onSaved={(unset) => { setConfiguring(undefined); void store.reload(); say(fill(t(unset.length > 0 ? 'configureStillUnset' : 'configureSaved'), { name: configuring.name, keys: unset.join(', ') })) }} /> : null}
      </>
    ),
  }
}

/** On a plugin's page: the update the last check found, confirmed like an install. */
export function UpdateCallout({ t, store, item }: { t: TFn; store: Store; item: Item }): JSX.Element | null {
  const installer = useInstaller(t, store)
  const status = store.updates.get(item.id)
  if (status?.update !== true || status.token === undefined || status.latest === undefined) return status?.error !== undefined ? <Callout tone="warn" title={t('updateCheckFailed')}>{status.error}</Callout> : null
  const token = status.token
  return (
    <>
      <Callout tone="info" title={fill(t('updateAvailable'), { latest: status.latest })} actions={<Button variant="primary" working={installer.preparing === item.id} disabled={installer.preparing !== undefined} onClick={() => { void installer.prepareUpdate(item.id, token) }}>{t('confirmUpdate')}</Button>}>{t('updateText')}</Callout>
      {installer.dialogs}
    </>
  )
}

interface Marketplace {
  readonly input: string
  readonly name: string
  readonly harness: string
  readonly removable: boolean
}

function MarketplaceCard({ t, market, busy, onOpen, onForget }: { t: TFn; market: Marketplace; busy: boolean; onOpen: () => void; onForget: () => void }): JSX.Element {
  const shown = usePath()
  return (
    <div className="hf-card">
      <button type="button" className="hf-card-main" disabled={busy} onClick={onOpen}>
        <HarnessTile source={market.harness} />
        <span className="hf-line-main">
          <span className="hf-line-title"><span className="hf-nav-name">{market.name}</span></span>
          <span className="hf-line-text hf-ellipsis" title={shown(market.input)}>{harnessName(market.harness)} · {shown(market.input)}</span>
        </span>
        <Icon name="chevron" />
      </button>
      {market.removable ? <IconButton icon="trash" label={fill(t('marketForget'), { name: market.name })} disabled={busy} onClick={onForget} /> : null}
    </div>
  )
}

function EntryRow({ t, entry, store, installer, view, go }: { t: TFn; entry: MarketEntry; store: Store; installer: Installer; view: SourceView; go: Go }): JSX.Element {
  const shown = usePath()
  const shownText = useText()
  const update = entry.installed !== undefined ? store.updates.get(entry.installed) : undefined
  // Installed from here, or migrated from the harness that added this marketplace: the same plugin by name.
  const installed = entry.installed !== undefined ? store.items.find(value => value.id === entry.installed) : migratedEntry(entry, view, store.items)
  const busy = installer.preparing !== undefined
  return (
    <div className="hf-line" data-entry={entry.name}>
      <div className="hf-line-main">
        <div className="hf-line-title">
          <span>{entry.name}</span>
          {entry.version !== undefined ? <span className="hf-faint">{entry.version}</span> : null}
          {entry.installed !== undefined ? <Badge tone="ok">{t('marketInstalledTag')}</Badge> : installed !== undefined ? <Badge tone="ok">{t('navInDsh')}</Badge> : null}
          {entry.category !== undefined ? <Badge>{entry.category}</Badge> : null}
          {entry.harness !== undefined && entry.harness !== view.harness ? <Badge>{harnessName(entry.harness)}</Badge> : null}
        </div>
        <div className="hf-line-text hf-clamp" title={entry.description}>{entry.description ?? fill(t('marketFrom'), { from: shown(entry.from) })}</div>
        {entry.unsupported !== undefined ? <div className="hf-reason">{fill(t('marketUnsupported'), { reason: shownText(entry.unsupported) })}</div> : null}
      </div>
      <div className="hf-actions">
        {update?.update === true && update.token !== undefined && update.latest !== undefined
          ? <Button variant="primary" working={installer.preparing === entry.installed} disabled={busy} onClick={() => { void installer.prepareUpdate(entry.installed!, update.token!) }}>{fill(t('remoteUpdate'), { latest: update.latest })}</Button>
          : null}
        {installed !== undefined ? <Button variant="ghost" onClick={() => { go({ kind: 'item', id: installed.id }) }}>{t('homeOpen')}</Button> : null}
        <Button variant={entry.installed !== undefined ? 'ghost' : 'default'} working={installer.preparing === entry.name} disabled={busy || entry.unsupported !== undefined} title={fill(t('marketFrom'), { from: shown(entry.from) })} aria-label={`${t(entry.installed !== undefined ? 'marketReinstall' : 'install')} ${entry.name}`} onClick={() => { void installer.prepare(entry.name, view.input, entry.name) }}>
          {t(entry.installed !== undefined ? 'marketReinstall' : 'install')}
        </Button>
      </div>
    </div>
  )
}

/** An opened marketplace or plugin: a way back, what it is, and its plugins to search and install. */
function OpenedSource({ t, view, store, installer, go, onBack }: { t: TFn; view: SourceView; store: Store; installer: Installer; go: Go; onBack: () => void }): JSX.Element {
  const shown = usePath()
  const title = useRef<HTMLHeadingElement>(null)
  const [text, setText] = useState('')
  const [category, setCategory] = useState<string | undefined>(undefined)
  const [count, setCount] = useState(ENTRIES_SHOWN)
  useEffect(() => { setText(''); setCategory(undefined); setCount(ENTRIES_SHOWN); title.current?.focus({ preventScroll: true }) }, [view.input])
  useEffect(() => { setCount(ENTRIES_SHOWN) }, [text, category])
  const categories = categoriesOf(view.entries)
  const matching = matchingEntries(view.entries, text, category)
  const installed = view.entries.filter(entry => entry.installed !== undefined).length
  const facts = sourceFacts(t, view)
  return (
    <>
      <nav className="hf-crumbs" aria-label={t('breadcrumb')}>
        <button type="button" onClick={onBack}><Icon name="back" />{t('navGet')}</button>
        <Icon name="chevron" size={12} />
        <span aria-current="page">{view.name}</span>
      </nav>
      <div className="hf-item-hero">
        <HarnessTile source={view.harness} size="large" />
        <div>
          <h2 ref={title} className="hf-view-title" tabIndex={-1}>{view.name}</h2>
          <div className="hf-meta">
            {facts.map(fact => <span key={fact}>{fact}</span>)}
            <span>{view.page !== undefined ? <a href={view.page} target="_blank" rel="noreferrer">{shown(view.source)}</a> : <span className="hf-mono">{shown(view.source)}</span>}</span>
            {view.revision !== undefined ? <span className="hf-mono">{view.revision.length === 40 ? view.revision.slice(0, 12) : view.revision}</span> : null}
          </div>
        </div>
        {view.kind === 'plugin' ? <div className="hf-actions"><Button variant="primary" icon="download" working={installer.preparing === 'source'} disabled={installer.preparing !== undefined} onClick={() => { void installer.prepare('source', view.input) }}>{t('install')}</Button></div> : null}
      </div>
      {view.description !== undefined ? <p className="hf-lede">{view.description}</p> : null}
      {view.warnings.map(warning => <Callout key={warning} tone="warn">{warning}</Callout>)}

      {view.kind === 'marketplace' ? (
        view.entries.length === 0 ? <Empty icon="puzzle" title={t('marketEmpty')} /> : (
          <>
            <div className="hf-toolbar">
              <SearchField value={text} placeholder={fill(t('marketFilter'), { n: view.entries.length })} onChange={setText} />
              <span className="hf-faint" aria-live="polite">{text.trim().length > 0 || category !== undefined ? fill(t('marketMatching'), { n: matching.length }) : installed > 0 ? fill(t('marketCountInstalled'), { n: view.entries.length, installed }) : fill(t('marketCount'), { n: view.entries.length })}</span>
            </div>
            {categories.length > 1 ? (
              <div className="hf-chips" role="group" aria-label={t('marketCategories')}>
                <button type="button" className="hf-chip" aria-pressed={category === undefined} onClick={() => { setCategory(undefined) }}>{t('marketAll')}<span className="hf-count">{view.entries.length}</span></button>
                {categories.map(([name, n]) => <button key={name} type="button" className="hf-chip" aria-pressed={category === name} onClick={() => { setCategory(value => value === name ? undefined : name) }}>{name}<span className="hf-count">{n}</span></button>)}
              </div>
            ) : null}
            {matching.length === 0
              ? <Empty icon="search" title={fill(t('navNoMatch'), { text: text.trim() || (category ?? '') })} />
              : <div className="hf-panel">{matching.slice(0, count).map(entry => <EntryRow key={entry.name} t={t} entry={entry} store={store} installer={installer} view={view} go={go} />)}</div>}
            {matching.length > count ? <div className="hf-more"><Button onClick={() => { setCount(value => value + ENTRIES_SHOWN) }}>{fill(t('marketShowMore'), { n: Math.min(ENTRIES_SHOWN, matching.length - count), left: matching.length - count })}</Button></div> : null}
          </>
        )
      ) : null}
    </>
  )
}

/** Plugins installed from the internet, with "Check for updates". */
function Installed({ t, installs, store, installer, go }: { t: TFn; installs: readonly RemoteInstall[]; store: Store; installer: Installer; go: Go }): JSX.Element {
  const shown = usePath()
  const shownText = useText()
  return (
    <section>
      <div className="hf-section-line">
        <span>{t('remoteInstalled')}</span><span className="hf-count">{installs.length}</span>
        <Button icon="refresh" working={store.checking} onClick={() => { void store.checkUpdates() }}>{t(store.checking ? 'remoteChecking' : 'remoteCheck')}</Button>
      </div>
      <div className="hf-panel">
        {installs.map((install) => {
          const status = store.updates.get(install.pluginId)
          const item = store.items.find(value => value.id === install.pluginId)
          return (
            <div key={install.pluginId} className="hf-line">
              <div className="hf-line-main">
                <div className="hf-line-title">
                  <span>{install.name}</span>
                  <span className="hf-faint hf-mono">{install.revision.length === 40 ? install.revision.slice(0, 12) : install.revision}</span>
                  {status !== undefined && !status.update && status.error === undefined ? <Badge tone="ok">{t('remoteUpToDate')}</Badge> : null}
                </div>
                <div className="hf-line-text hf-ellipsis" title={shown(install.source)}>
                  {install.localMarketplace !== undefined
                    ? fill(t('remoteLocalMarketplace'), { name: install.localMarketplace })
                    : install.page !== undefined ? <a href={install.page} target="_blank" rel="noreferrer">{shown(install.source)}</a> : shown(install.source)}
                </div>
                {status?.error !== undefined ? <div className="hf-reason">{shownText(status.error)}</div> : null}
              </div>
              <div className="hf-actions">
                {status?.update === true && status.latest !== undefined && status.token !== undefined
                  ? <Button variant="primary" working={installer.preparing === install.pluginId} disabled={installer.preparing !== undefined} onClick={() => { void installer.prepareUpdate(install.pluginId, status.token!) }}>{fill(t('remoteUpdate'), { latest: status.latest })}</Button>
                  : null}
                {item !== undefined ? <Button variant="ghost" onClick={() => { go({ kind: 'item', id: item.id }) }}>{t('homeOpen')}</Button> : null}
              </div>
            </div>
          )
        })}
      </div>
      <p className="hf-faint hf-under">{t('remoteRemoveHint')}</p>
    </section>
  )
}

/** A plugin folder on this computer, migrated where it is (`installPlugin`). */
function AddFolder({ t, store, onClose }: { t: TFn; store: Store; onClose: () => void }): JSX.Element {
  const say = useToast()
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const add = async (): Promise<void> => {
    if (path.trim().length === 0) {
      setError(t('pathRequired'))
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const report = await call<{ plugin?: { name?: string } }>('installPlugin', { path: path.trim() })
      say(fill(t('installedName'), { name: report.plugin?.name ?? path.trim() }))
      onClose()
      await store.reload()
    } catch (cause: unknown) {
      setError(messageOf(cause))
      setBusy(false)
    }
  }
  return (
    <Modal title={t('manualToggle')} closeLabel={t('close')} busy={busy} onClose={onClose} footer={
      <>
        <Button disabled={busy} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" type="submit" form="hf-add-folder" working={busy}>{t(busy ? 'installing' : 'manualAdd')}</Button>
      </>
    }>
      <form id="hf-add-folder" className="hf-field" onSubmit={(event) => { event.preventDefault(); void add() }}>
        <label className="hf-field-label" htmlFor="hf-add-folder-path">{t('manualPath')}</label>
        <div className="hf-field-hint">{t('manualLead')}</div>
        <input id="hf-add-folder-path" className="hf-input hf-mono" value={path} autoFocus spellCheck={false} placeholder="~/plugins/my-plugin" onChange={(event) => { setPath(event.target.value) }} />
      </form>
      {error !== undefined ? <Callout tone="bad">{error}</Callout> : null}
    </Modal>
  )
}

export function GetPluginsView({ t, store, go, input: given }: { t: TFn; store: Store; go: Go; input?: string | undefined }): JSX.Element {
  const say = useToast()
  const shownText = useText()
  // Another page sent the person here for one plugin (a capability's provider): its input is filled in.
  const [input, setInput] = useState(given ?? '')
  const [sources, setSources] = useState<Sources | undefined>(undefined)
  const [sourcesError, setSourcesError] = useState<string | undefined>(undefined)
  const [view, setView] = useState<SourceView | undefined>(undefined)
  /** What is being opened: a marketplace's input, or `field`. */
  const [opening, setOpening] = useState<string | undefined>(undefined)
  const [refused, setRefused] = useState<{ readonly text: string; readonly open?: string | undefined } | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)

  const readSources = async (): Promise<void> => {
    try {
      setSources(await call<Sources>('remoteSources'))
      setSourcesError(undefined)
    } catch (cause: unknown) {
      setSourcesError(messageOf(cause))
    }
  }
  useEffect(() => { void readSources() }, [])

  // An install changes what the opened marketplace marks installed, and what was installed from the internet.
  const installer = useInstaller(t, store, () => {
    void readSources()
    if (view !== undefined) void call<SourceView>('remoteOpen', { input: view.input }).then(setView, () => undefined)
  })

  const open = async (value: string, key: string): Promise<void> => {
    if (value.trim().length === 0) {
      setRefused({ text: t('pathRequired') })
      return
    }
    setOpening(key)
    setRefused(undefined)
    try {
      setView(await call<SourceView>('remoteOpen', { input: value.trim() }))
      if (key === 'field') setInput('')
      void readSources()
    } catch (cause: unknown) {
      setRefused({ text: remoteErrorText(t, cause), open: marketplaceToOpen(cause) })
    } finally {
      setOpening(undefined)
    }
  }
  const forget = async (market: Marketplace): Promise<void> => {
    try {
      await call('remoteForget', { input: market.input })
      say(fill(t('marketForgotten'), { name: market.name }))
      await readSources()
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    }
  }
  const back = (): void => {
    setView(undefined)
    setTimeout(() => { title.current?.focus({ preventScroll: true }) }, 0)
  }

  if (view !== undefined) return <><OpenedSource t={t} view={view} store={store} installer={installer} go={go} onBack={back} />{installer.dialogs}</>

  const groups: ReadonlyArray<readonly [string, readonly Marketplace[]]> = [
    [t('marketRecommended'), (sources?.defaults ?? []).map(item => ({ input: item.input, name: item.id, harness: item.harness, removable: false }))],
    [t('marketFromHarnesses'), (sources?.local ?? []).map(item => ({ ...item, removable: false }))],
    [t('marketAdded'), (sources?.added ?? []).map(item => ({ ...item, removable: true }))],
  ]
  return (
    <>
      <h2 ref={title} className="hf-view-title" tabIndex={-1}>{t('navGet')}</h2>
      <p className="hf-view-lead">{t('marketLead')}</p>
      <form className="hf-source-field" onSubmit={(event) => { event.preventDefault(); void open(input, 'field') }}>
        <div className="hf-search">
          <Icon name="download" />
          <input value={input} spellCheck={false} placeholder={t('marketPath')} aria-label={t('marketFieldLabel')} aria-describedby="hf-source-hint" onChange={(event) => { setInput(event.target.value) }} />
        </div>
        <Button variant="primary" type="submit" working={opening === 'field'} disabled={opening !== undefined}>{t(opening === 'field' ? 'marketOpening' : 'marketOpen')}</Button>
      </form>
      <p id="hf-source-hint" className="hf-faint hf-under">{t('marketExamples')}{sources !== undefined && !sources.git ? ` ${t('marketNoGit')}` : ''}</p>
      {refused !== undefined ? <Callout tone="bad" actions={refused.open !== undefined ? <Button onClick={() => { void open(refused.open!, refused.open!) }}>{t('sourceIsMarketplaceOpen')}</Button> : undefined}>{shownText(refused.text)}</Callout> : null}
      {sourcesError !== undefined ? <Callout tone="bad" actions={<Button onClick={() => { void readSources() }}>{t('retry')}</Button>}>{sourcesError}</Callout> : null}

      {sources === undefined && sourcesError === undefined ? <Skeleton rows={4} /> : groups.map(([label, markets]) => markets.length === 0 ? null : (
        <section key={label}>
          <div className="hf-section-line">{label}<span className="hf-count">{markets.length}</span></div>
          <div className="hf-cards">
            {markets.map(market => <MarketplaceCard key={market.input} t={t} market={market} busy={opening !== undefined} onOpen={() => { void open(market.input, market.input) }} onForget={() => { void forget(market) }} />)}
          </div>
        </section>
      ))}
      {opening !== undefined && opening !== 'field' ? <p className="hf-faint" role="status">{t('marketOpening')}</p> : null}

      {sources !== undefined && sources.installs.length > 0 ? <Installed t={t} installs={sources.installs} store={store} installer={installer} go={go} /> : null}

      <div className="hf-section-line">{t('marketMoreWays')}</div>
      <div className="hf-panel">
        <button type="button" className="hf-line hf-line-button" onClick={() => { setAdding(true) }}>
          <Icon name="folder" /><span className="hf-line-main"><span className="hf-line-title">{t('manualToggle')}</span><span className="hf-line-text">{t('manualLead')}</span></span><Icon name="chevron" />
        </button>
      </div>
      {adding ? <AddFolder t={t} store={store} onClose={() => { setAdding(false) }} /> : null}
      {installer.dialogs}
    </>
  )
}
