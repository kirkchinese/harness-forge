/**
 * Import sessions: the conversations of each harness, a tab per harness, grouped by the project folder they ran in,
 * newest first; one or several imported at once, with a line that says how far it is and a Stop button. While
 * dsh-chat-import runs, it imports instead, and the page says where.
 * @module @kirkchinese/harness-forge/client
 */
import { useEffect, useRef, useState } from 'react'
import { call, CallError } from './typert.js'
import { usePath } from './paths.js'
import { fill, harnessName, messageOf, type Source, type TFn } from './shared.js'
import { ChatImportOffer, ChatImportProvided, useSessionImport } from './chat-import.js'
import { exactTime, relativeTime } from './time.js'
import { Badge, Button, Callout, Empty, Icon, Progress, SearchField, Segmented, Skeleton, useToast } from './ui.js'

export interface SessionView {
  readonly source: Source
  /** Where the session is: its file, or the database it shares with every other OpenCode session. */
  readonly path: string
  /** The session in its harness; with `source`, what tells the rows apart. */
  readonly sourceId: string
  readonly title?: string
  readonly cwd?: string
  readonly createdAt?: number
  readonly updatedAt?: number
  readonly archived?: boolean
  /** The transcript's size in bytes, when known. */
  readonly bytes?: number
  /** Above the import ceiling `limit` (bytes): it cannot be imported. */
  readonly tooLarge?: boolean
  readonly limit?: number
  /** The DSH session that already holds it. */
  readonly importedId?: string
  /** A DSH session that may hold it (nothing tells); "Import as new" writes `newId`. */
  readonly maybeImportedId?: string
  readonly newId?: string
}

/** A row's key: a source's sessions can share a path (OpenCode's one database), never a source id. */
export function rowKey(session: SessionView): string {
  return `${session.source}\u0000${session.sourceId}`
}

/** What one row of the list shows, given the imports done on this page (by row key) and the row being imported. */
export interface SessionRowState {
  readonly key: string
  readonly title: string
  /** The DSH session that holds it: "Open session". */
  readonly openId?: string
  /** A DSH session that may hold it: "Open existing" and "Import as new". */
  readonly maybeId?: string
  readonly importing: boolean
  /** Why it cannot be imported, for its size. */
  readonly tooLarge?: string
}

export function sessionRowState(t: TFn, session: SessionView, imported: Readonly<Record<string, string>>, busy: string | undefined): SessionRowState {
  const key = rowKey(session)
  const openId = imported[key] ?? session.importedId
  const maybeId = openId === undefined ? session.maybeImportedId : undefined
  return {
    key,
    title: session.title ?? t('sessionUntitled'),
    ...(openId !== undefined ? { openId } : {}),
    ...(maybeId !== undefined ? { maybeId } : {}),
    importing: busy === key,
    ...(session.tooLarge === true ? { tooLarge: tooLargeText(t, session.bytes, session.limit ?? 0) } : {}),
  }
}

/** Whether a row can be imported as it is, so it can be chosen for an import of several. */
function importable(state: SessionRowState): boolean {
  return state.openId === undefined && state.maybeId === undefined && state.tooLarge === undefined
}

/** Decimal megabytes, as the server's own messages say them. */
function megabytes(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

/** Why a session cannot be imported for its size, in the person's language; `size` is unknown for a compressed one cut off while decoding. */
function tooLargeText(t: TFn, size: number | undefined, limit: number): string {
  return size !== undefined
    ? fill(t('sessionTooLarge'), { size: megabytes(size), limit: megabytes(limit) })
    : fill(t('sessionTooLargeDecoded'), { limit: megabytes(limit) })
}

/** Why an import failed, in the person's language when the server said it with a code. */
export function importErrorText(t: TFn, cause: unknown): string {
  if (cause instanceof CallError && cause.code === 'harness-forge/session-too-large') {
    const { size, limit } = cause.details ?? {}
    if (typeof limit === 'number') return tooLargeText(t, typeof size === 'number' ? size : undefined, limit)
  }
  if (cause instanceof CallError && cause.code === 'harness-forge/session-maybe-imported') return t('sessionMaybeImported')
  return messageOf(cause)
}

/** When a session was last used. */
function usedAt(session: SessionView): number | undefined {
  return session.updatedAt ?? session.createdAt
}

/** Sessions by the folder they ran in (`''` when unknown), the folder used last first, each newest first. */
export function sessionGroups(sessions: readonly SessionView[]): ReadonlyArray<{ readonly folder: string; readonly sessions: readonly SessionView[] }> {
  const groups = new Map<string, SessionView[]>()
  for (const session of sessions) {
    const folder = session.cwd ?? ''
    groups.set(folder, [...groups.get(folder) ?? [], session])
  }
  const newest = (list: readonly SessionView[]): number => Math.max(...list.map(session => usedAt(session) ?? 0))
  return [...groups].map(([folder, list]) => ({ folder, sessions: [...list].sort((a, b) => (usedAt(b) ?? 0) - (usedAt(a) ?? 0)) }))
    .sort((a, b) => (a.folder === '' ? 1 : 0) - (b.folder === '' ? 1 : 0) || newest(b.sessions) - newest(a.sessions))
}

/** The sessions a search finds, by title or folder. */
export function searchSessions(sessions: readonly SessionView[], text: string): SessionView[] {
  const needle = text.trim().toLowerCase()
  return needle.length === 0 ? [...sessions] : sessions.filter(session => `${session.title ?? ''} ${session.cwd ?? ''}`.toLowerCase().includes(needle))
}

/** One session to import: its title, when it was used, and what can be done with it. */
export function SessionRow({ t, session, state, busy, language, now, chosen, onChoose, onOpen, onImport }: {
  t: TFn
  session: SessionView
  state: SessionRowState
  busy: boolean
  language: string | undefined
  now: number
  chosen: boolean
  onChoose: (chosen: boolean) => void
  onOpen: (id: string) => void
  /** `targetId`: import it as a new session under that id. */
  onImport: (targetId?: string) => void
}): JSX.Element {
  const shown = usePath()
  const { title, openId: id, maybeId: maybe, importing, tooLarge: sizeText } = state
  const used = usedAt(session)
  const choose = importable(state)
  return (
    <div className="hf-line hf-session" data-imported={id !== undefined}>
      {choose
        ? <input type="checkbox" className="hf-choose" checked={chosen} disabled={busy} aria-label={fill(t('sessionChoose'), { title })} onChange={(event) => { onChoose(event.target.checked) }} />
        : <span className="hf-choose" aria-hidden>{id !== undefined ? <Icon name="check" /> : null}</span>}
      <div className="hf-line-main">
        <div className="hf-line-title"><span className="hf-ellipsis">{title}</span></div>
        <div className="hf-line-text">
          {used !== undefined ? <time dateTime={new Date(used).toISOString()} title={exactTime(used, language)}>{relativeTime(used, now, language)}</time> : null}
          {session.archived === true ? <> · {t('sessionArchived')}</> : null}
          {session.cwd === undefined ? <> · <span className="hf-mono">{shown(session.path)}</span></> : null}
        </div>
        {sizeText !== undefined && id === undefined ? <div className="hf-reason">{sizeText}</div> : null}
        {maybe !== undefined ? <div className="hf-reason">{t('sessionMaybeImported')}</div> : null}
      </div>
      <div className="hf-actions">
        {id !== undefined ? <><Badge tone="ok">{t('sessionImported')}</Badge><Button onClick={() => { onOpen(id) }}>{t('openSession')}</Button></> : null}
        {maybe !== undefined ? <><Button variant="ghost" onClick={() => { onOpen(maybe) }}>{t('sessionOpenExisting')}</Button><Button working={importing} disabled={busy} onClick={() => { onImport(session.newId) }}>{t('sessionImportAsNew')}</Button></> : null}
        {choose ? <Button working={importing} disabled={busy} aria-label={`${t('sessionImport')} ${title}`} onClick={() => { onImport() }}>{t(importing ? 'sessionImporting' : 'sessionImport')}</Button> : null}
      </div>
    </div>
  )
}

/** The harnesses whose sessions Harness Forge imports (`sourceOf` in workbench/remote.ts). */
const SOURCES = ['claude-code', 'codex', 'opencode'] as const

interface Listing {
  readonly sessions: readonly SessionView[]
  readonly next?: number
  readonly error?: string
}

/** An import of several under way. */
interface Batch {
  readonly done: number
  readonly total: number
  readonly title: string
}

export function SessionsView({ t, openSession, language }: { t: TFn; openSession: (id: string) => void; language: string | undefined }): JSX.Element {
  const { status, reload } = useSessionImport()
  return (
    <>
      <h2 className="hf-view-title" tabIndex={-1}>{t('menuSessions')}</h2>
      {status?.provider === 'dsh-chat-import' ? <ChatImportProvided t={t} /> : (
        <>
          <p className="hf-view-lead">{t('sessionsLead')}</p>
          {status !== undefined ? <ChatImportOffer t={t} status={status} reload={reload} /> : null}
          <ForgeSessions t={t} openSession={openSession} language={language} />
        </>
      )}
    </>
  )
}

/** Harness Forge's own import, while dsh-chat-import is not there. */
function ForgeSessions({ t, openSession, language }: { t: TFn; openSession: (id: string) => void; language: string | undefined }): JSX.Element {
  const say = useToast()
  const shown = usePath()
  const [source, setSource] = useState<Source>('claude-code')
  const [lists, setLists] = useState<Readonly<Record<string, Listing>>>({})
  const [more, setMore] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [imported, setImported] = useState<Record<string, string>>({})
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [batch, setBatch] = useState<Batch | undefined>(undefined)
  const stop = useRef(false)

  // Every harness's first page at once: the tabs say how many each has before one is opened.
  useEffect(() => {
    let live = true
    for (const value of SOURCES) {
      call<{ sessions: SessionView[]; next?: number }>('sessions', { source: value })
        .then((result) => { if (live) setLists(current => ({ ...current, [value]: result })) })
        .catch((cause: unknown) => { if (live) setLists(current => ({ ...current, [value]: { sessions: [], error: messageOf(cause) } })) })
    }
    return () => { live = false }
  }, [])
  useEffect(() => { setChosen(new Set()) }, [source])

  const list = lists[source]
  const showMore = async (): Promise<void> => {
    if (list?.next === undefined) return
    setMore(true)
    try {
      const result = await call<{ sessions: SessionView[]; next?: number }>('sessions', { source, cursor: list.next })
      setLists(current => ({ ...current, [source]: { sessions: [...current[source]?.sessions ?? [], ...result.sessions], ...(result.next !== undefined ? { next: result.next } : {}) } }))
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setMore(false)
    }
  }

  /**
   * Open a session an import stored. DSH is asked to know it again first (workspace, live) and to take it out of
   * its archive: an archived session opens as an empty new-session page, so one that stays archived is not opened.
   */
  const openOne = async (id: string): Promise<void> => {
    try {
      const opened = await call<{ unarchived: boolean; archived: boolean }>('openImported', { id })
      if (opened.archived) {
        say(t('sessionStillArchived'), 'bad')
        return
      }
      if (opened.unarchived) say(t('sessionUnarchived'))
      openSession(id)
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    }
  }

  /** Import one session; `targetId` imports it as a new session under that id. Throws what refused it. */
  const importSession = async (session: SessionView, targetId?: string): Promise<void> => {
    const key = rowKey(session)
    setBusy(key)
    try {
      const result = await call<{ id: string }>('importSession', { path: session.path, source: session.source, sourceId: session.sourceId, ...(targetId !== undefined ? { targetId } : {}) })
      setImported(current => ({ ...current, [key]: result.id }))
      setChosen(current => new Set([...current].filter(value => value !== key)))
    } finally {
      setBusy(undefined)
    }
  }
  const importOne = async (session: SessionView, targetId?: string): Promise<void> => {
    try {
      await importSession(session, targetId)
      say(fill(t('sessionImportedOne'), { title: session.title ?? t('sessionUntitled') }))
    } catch (cause: unknown) {
      say(importErrorText(t, cause), 'bad')
    }
  }
  const importChosen = async (sessions: readonly SessionView[]): Promise<void> => {
    stop.current = false
    const failed: string[] = []
    let done = 0
    for (const session of sessions) {
      if (stop.current) break
      const title = session.title ?? t('sessionUntitled')
      setBatch({ done: done + failed.length, total: sessions.length, title })
      try {
        await importSession(session)
        done++
      } catch (cause: unknown) {
        failed.push(`${title}: ${importErrorText(t, cause)}`)
      }
    }
    setBatch(undefined)
    if (done > 0) say(fill(t(stop.current ? 'sessionsImportedStopped' : 'sessionsImported'), { n: done, total: sessions.length }))
    if (failed.length > 0) say([fill(t('sessionsImportFailed'), { n: failed.length }), ...failed].join('\n'), 'bad')
  }

  const found = searchSessions(list?.sessions ?? [], text)
  const states = new Map(found.map(session => [rowKey(session), sessionRowState(t, session, imported, busy)]))
  const open = found.filter(session => importable(states.get(rowKey(session))!))
  const picked = open.filter(session => chosen.has(rowKey(session)))
  const working = busy !== undefined || batch !== undefined
  const now = Date.now()
  const count = (value: string): string | number | undefined => {
    const listing = lists[value]
    return listing === undefined ? undefined : listing.next !== undefined ? `${String(listing.sessions.length)}+` : listing.sessions.length
  }

  return (
    <>
      <Segmented value={source} label={t('sessionsFrom')} options={SOURCES.map(value => ({ value, label: harnessName(value), count: count(value) }))} onChange={setSource} />
      <div className="hf-toolbar">
        <SearchField value={text} placeholder={t('sessionsSearch')} onChange={setText} />
        {open.length > 0 ? (
          <label className="hf-check hf-faint">
            <input type="checkbox" checked={picked.length === open.length} ref={(element) => { if (element !== null) element.indeterminate = picked.length > 0 && picked.length < open.length }} disabled={working} onChange={(event) => { setChosen(event.target.checked ? new Set(open.map(rowKey)) : new Set()) }} />
            {t('sessionsChooseAll')}
          </label>
        ) : null}
        {picked.length > 0 && batch === undefined ? <Button variant="primary" icon="download" disabled={working} onClick={() => { void importChosen(picked) }}>{fill(t('sessionsImportChosen'), { n: picked.length })}</Button> : null}
      </div>
      <div role="status" aria-live="polite">
        {batch !== undefined ? (
          <div className="hf-panel hf-batch">
            <div className="hf-line">
              <div className="hf-line-main">
                <div className="hf-line-title"><span className="hf-ellipsis">{fill(t('sessionsImporting'), { title: batch.title })}</span></div>
                <div className="hf-line-text">{fill(t('migratingCount'), { done: batch.done, total: batch.total })}</div>
                <Progress done={batch.done} total={batch.total} label={t('sessionImporting')} />
              </div>
              <div className="hf-actions"><Button onClick={() => { stop.current = true }}>{t('stop')}</Button></div>
            </div>
          </div>
        ) : null}
      </div>

      {list?.error !== undefined ? <Callout tone="bad">{list.error}</Callout> : null}
      {list === undefined ? <Skeleton rows={6} /> : list.sessions.length === 0 && list.error === undefined
        ? <Empty icon="chat" title={fill(t('sessionsEmptyFrom'), { harness: harnessName(source) })}>{t('sessionsEmpty')}</Empty>
        : found.length === 0 && text.trim().length > 0 ? <Empty icon="search" title={fill(t('navNoMatch'), { text: text.trim() })} /> : null}
      {sessionGroups(found).map(group => (
        <section key={group.folder}>
          <div className="hf-section-line">
            <Icon name="folder" />
            <span className={group.folder === '' ? undefined : 'hf-mono hf-ellipsis'} title={group.folder === '' ? undefined : shown(group.folder)}>{group.folder === '' ? t('sessionsNoFolder') : shown(group.folder)}</span>
            <span className="hf-count">{group.sessions.length}</span>
          </div>
          <div className="hf-panel">
            {group.sessions.map((session) => {
              const state = states.get(rowKey(session))!
              return <SessionRow key={state.key} t={t} session={session} state={state} busy={working} language={language} now={now} chosen={chosen.has(state.key)} onChoose={(value) => { setChosen(current => value ? new Set([...current, state.key]) : new Set([...current].filter(key => key !== state.key))) }} onOpen={(id) => { void openOne(id) }} onImport={(targetId) => { void importOne(session, targetId) }} />
            })}
          </div>
        </section>
      ))}
      {list?.next !== undefined ? <div className="hf-more"><Button working={more} onClick={() => { void showMore() }}>{t(more ? 'sessionsLoading' : 'sessionsMore')}</Button></div> : null}
    </>
  )
}
