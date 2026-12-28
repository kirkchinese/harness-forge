/**
 * The page: a bar, the list of plugins and pages on the left, and what it opens on the right, as DSH 0.4's own
 * Plugins page is laid out. In a narrow page the two take turns.
 * @module @kirkchinese/harness-forge/client
 */
import { useEffect, useRef, useState } from 'react'
import { CSS } from './styles.js'
import { HomeContext } from './paths.js'
import { fill, harnessName, itemName, type Item, type Part, type TFn } from './shared.js'
import { useStore, type Store } from './store.js'
import { HarnessTile, HomeView, waitsFor } from './home.js'
import { DataLeftNote, partFound, PluginView } from './plugin.js'
import { GetPluginsView } from './market.js'
import { addableCapabilities, CapabilitiesView, useChangeAfterReload } from './capabilities.js'
import { SessionsView } from './sessions.js'
import { SettingsView } from './settings.js'
import { DiagnosticsView } from './diagnostics.js'
import { rememberedView, rememberView, type Go, type View } from './views.js'
import { Button, Callout, Dot, Empty, Icon, IconButton, SearchField, Skeleton, Toasts, type IconName } from './ui.js'

export interface PageProps {
  readonly t: TFn
  openSession(id: string): void
  /** The interface language (`en`, `zh`, …), which a port session's agent is told to talk in. */
  readonly language: string | undefined
}

export function HarnessPage(props: PageProps): JSX.Element {
  return (
    <Toasts closeLabel={props.t('close')}>
      <Page {...props} />
    </Toasts>
  )
}

/** The items a search finds, by their own name first, else by the first of their parts that matches. */
export function searchItems(items: readonly Item[], text: string, t: TFn): ReadonlyArray<{ readonly item: Item; readonly part?: Part }> {
  const needle = text.trim().toLowerCase()
  if (needle.length === 0) return items.map(item => ({ item }))
  const named: Array<{ item: Item }> = []
  const inside: Array<{ item: Item; part: Part }> = []
  for (const item of items) {
    if (`${itemName(item, t)} ${harnessName(item.source)} ${item.author ?? ''}`.toLowerCase().includes(needle)) named.push({ item })
    else {
      const part = item.parts.find(value => value.name.toLowerCase().includes(needle))
      if (part !== undefined) inside.push({ item, part })
    }
  }
  return [...named, ...inside]
}

function ItemEntry({ t, found, view, go }: { t: TFn; found: { readonly item: Item; readonly part?: Part }; view: View; go: Go }): JSX.Element {
  const { item, part } = found
  const why = waitsFor(item, t)
  const sub = part !== undefined ? partFound(part, t) : item.own ? harnessName(item.source) : undefined
  return (
    <button type="button" className="hf-nav-row" data-dim={!item.installed} aria-current={view.kind === 'item' && view.id === item.id ? 'page' : undefined} onClick={() => { go({ kind: 'item', id: item.id }) }}>
      <HarnessTile source={item.source} />
      <span className="hf-nav-name">{itemName(item, t)}{sub !== undefined ? <span className="hf-nav-sub">{sub}</span> : null}</span>
      {why !== undefined ? <Dot tone={why.tone} label={why.text} /> : null}
    </button>
  )
}

function Side({ t, store, view, go }: { t: TFn; store: Store; view: View; go: Go }): JSX.Element {
  const [text, setText] = useState('')
  const addable = addableCapabilities(store.capabilities).length
  const found = searchItems(store.items, text, t)
  const inside = found.filter(({ item }) => item.installed)
  const outside = found.filter(({ item }) => !item.installed)
  const page = (kind: Exclude<View['kind'], 'item'>, icon: IconName, label: string, count = 0): JSX.Element => (
    <button key={kind} type="button" className="hf-nav-row" aria-current={view.kind === kind ? 'page' : undefined} onClick={() => { go({ kind }) }}>
      <Icon name={icon} /><span className="hf-nav-name">{label}</span>{count > 0 ? <span className="hf-count">{count}</span> : null}
    </button>
  )
  const group = (label: string, list: typeof found): JSX.Element | null => list.length === 0 ? null : (
    <>
      <div className="hf-group">{label}<span className="hf-count">{list.length}</span></div>
      {list.map(entry => <ItemEntry key={entry.item.id} t={t} found={entry} view={view} go={go} />)}
    </>
  )
  return (
    <nav className="hf-side" aria-label={t('navList')}>
      <div className="hf-side-top"><SearchField value={text} placeholder={t('navSearch')} onChange={setText} /></div>
      <div className="hf-side-scroll">
        {text.trim().length > 0 ? null : <>{page('home', 'home', t('navOverview'))}{page('get', 'download', t('navGet'))}{page('sessions', 'chat', t('menuSessions'))}{page('capabilities', 'spark', t('navCapabilities'), addable)}</>}
        {store.harnesses === undefined && store.error === undefined ? <Skeleton /> : null}
        {group(t('navInDsh'), inside)}
        {group(t('navNotMigrated'), outside)}
        {text.trim().length > 0 && found.length === 0 ? <p className="hf-faint" style={{ margin: '12px 8px' }}>{fill(t('navNoMatch'), { text: text.trim() })}</p> : null}
      </div>
      <div className="hf-side-foot">{page('settings', 'gear', t('menuSettings'))}{page('diagnostics', 'pulse', t('menuDiagnostics'))}</div>
    </nav>
  )
}

function Page({ t, openSession, language }: PageProps): JSX.Element {
  const store = useStore(t)
  const root = useRef<HTMLDivElement>(null)
  useChangeAfterReload(store, t, root)
  const [view, setView] = useState<View>(() => rememberedView() ?? { kind: 'home' })
  /** In a narrow page: whether what the list opened is shown instead of the list. */
  const [open, setOpen] = useState(true)
  /** Counts the times a view was opened: opening one again (Get plugins from a marketplace) starts it afresh. */
  const [visit, setVisit] = useState(0)
  const main = useRef<HTMLElement>(null)
  const first = useRef(true)
  useEffect(() => {
    rememberView(view)
    main.current?.scrollTo({ top: 0 })
    // A view the person opened takes the focus to its title, so a screen reader reads where it is; the first does not
    // take it from DSH.
    if (first.current) first.current = false
    else setTimeout(() => { main.current?.querySelector<HTMLElement>('.hf-view-title')?.focus({ preventScroll: true }) }, 0)
  }, [view])
  const go: Go = (next) => { setView(next); setOpen(true); setVisit(value => value + 1) }
  const item = view.kind === 'item' ? store.items.find(value => value.id === view.id) : undefined

  if (store.off) return <div className="hf-root"><style>{CSS}</style><Empty icon="alert" title={t('title')}>{t('workbenchOff')}</Empty></div>

  const refresh = (): void => { void store.reload() }
  return (
    <HomeContext.Provider value={store.home}>
      <div ref={root} className="hf-root" data-pane={open ? 'detail' : 'list'}>
        <style>{CSS}</style>
        <header className="hf-bar">
          {open ? <span className="hf-only-narrow"><IconButton icon="back" label={t('backToList')} onClick={() => { setOpen(false) }} /></span> : null}
          <h1>{t('title')}</h1>
          <div className="hf-bar-end">
            <Button icon="refresh" working={store.loading} aria-label={t('refresh')} title={t('refresh')} onClick={refresh}><span className="hf-bar-label">{t('refresh')}</span></Button>
            <Button variant="primary" icon="plus" aria-label={t('navGet')} title={t('navGet')} onClick={() => { go({ kind: 'get' }) }}><span className="hf-bar-label">{t('navGet')}</span></Button>
          </div>
        </header>
        <div className="hf-body">
          <Side t={t} store={store} view={view} go={go} />
          <main ref={main} className="hf-main" tabIndex={-1}>
            <div key={visit} className="hf-content">
              {store.error !== undefined ? <Callout tone="bad" actions={<Button onClick={refresh}>{t('retry')}</Button>}>{store.error}</Callout> : null}
              <DataLeftNote t={t} left={store.dataLeft} onClose={store.closeDataLeft} />
              {view.kind === 'home' || (view.kind === 'item' && item === undefined && store.harnesses !== undefined) ? (store.harnesses === undefined ? <Skeleton rows={9} /> : <HomeView t={t} store={store} go={go} />) : null}
              {view.kind === 'item' && item === undefined && store.harnesses === undefined ? <Skeleton rows={9} /> : null}
              {item !== undefined ? <PluginView t={t} store={store} item={item} go={go} openSession={openSession} language={language} /> : null}
              {view.kind === 'get' ? <GetPluginsView t={t} store={store} go={go} input={view.input} /> : null}
              {view.kind === 'capabilities' ? <CapabilitiesView t={t} store={store} go={go} openSession={openSession} language={language} /> : null}
              {view.kind === 'sessions' ? <SessionsView t={t} openSession={openSession} language={language} /> : null}
              {view.kind === 'settings' ? <SettingsView t={t} onSaved={refresh} /> : null}
              {view.kind === 'diagnostics' ? <DiagnosticsView t={t} store={store} go={go} /> : null}
            </div>
          </main>
        </div>
      </div>
    </HomeContext.Provider>
  )
}
