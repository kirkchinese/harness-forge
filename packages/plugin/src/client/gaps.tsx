/**
 * The parts of the Capabilities page that need an adapter of their own: every part that can't fully run in DSH and
 * needs no capability DSH could provide, grouped by what it needs (with the plugins that need it) or by plugin. For
 * those an adapter could fill, "Fill with AI" starts a session in DSH's creation mode with the part's task
 * (`portGap`) and opens it; "View task" shows that task first (`portBrief`), in a dialog. While a port session exists
 * the part shows "In progress" with a link to it (`portSessions`); once `harness_verify_port` confirmed the adapter,
 * the covered part shows "Done — verified". Parts adapters already cover are listed apart. While the porter row is
 * off the button does not show, and the page says why.
 * @module @kirkchinese/harness-forge/client
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { call } from './typert.js'
import { fill, harnessName, isGap, itemName, kindLabel, messageOf, Reasons, STATE_LABEL, type Item, type Key, type Part, type TFn } from './shared.js'
import type { Go } from './views.js'
import { HarnessTile } from './home.js'
import { Badge, Button, Callout, KindIcon, Modal, Segmented, Skeleton, useToast, type Tone } from './ui.js'

export interface Gap {
  readonly item: Item
  readonly part: Part
}

/** A recorded port of one part (the Host's `portSessions`). */
export interface Port {
  readonly pluginId: string
  readonly componentId: string
  readonly state: 'in-progress' | 'verified'
  readonly sessionId?: string
  readonly verifiedAt?: string
  readonly adapter?: string
}

/** Whether the Host can port now: unknown until asked, else why not. */
export type Porting = 'unknown' | 'available' | { readonly unavailable: string }

/** How often the screen asks again while a port is in progress, in milliseconds. */
const POLL_MS = 5_000

export const keyOf = (pluginId: string, componentId: string): string => `${pluginId}/${componentId}`

/** Whether a part needs an adapter of its own: it can't fully run, and no capability DSH could provide stands in. */
export function needsOwnAdapter(part: Part): boolean {
  return isGap(part) && (part.capability === undefined || part.capability === 'tool-names')
}

/** Ask once, with a read-only task for `probe`, whether porting works now (its row may be off). */
export function usePorting(probe: { readonly pluginId: string; readonly componentId: string } | undefined): Porting {
  const [porting, setPorting] = useState<Porting>('unknown')
  useEffect(() => {
    if (porting !== 'unknown' || probe === undefined) return
    let live = true
    call('portBrief', { pluginId: probe.pluginId, componentId: probe.componentId })
      .then(() => { if (live) setPorting('available') })
      .catch((cause: unknown) => { if (live) setPorting({ unavailable: messageOf(cause) }) })
    return () => { live = false }
  }, [porting, probe?.pluginId, probe?.componentId])
  return porting
}

/**
 * The recorded ports, read again while one is in progress; a port newly verified reads the overview again (its part
 * moves to "Covered"). `started` records a port just begun.
 */
export function usePorts(reload: (() => void) | undefined): { readonly ports: ReadonlyMap<string, Port>; started(pluginId: string, componentId: string, sessionId: string): void } {
  const [ports, setPorts] = useState<ReadonlyMap<string, Port>>(new Map())
  const verified = useRef<string | undefined>(undefined)
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  const readPorts = useCallback(async (): Promise<void> => {
    try {
      const result = await call<{ ports: Port[] }>('portSessions')
      setPorts(new Map(result.ports.map(port => [keyOf(port.pluginId, port.componentId), port])))
      const done = result.ports.filter(port => port.state === 'verified').map(port => keyOf(port.pluginId, port.componentId)).sort().join('\n')
      if (verified.current !== undefined && done !== verified.current) reloadRef.current?.()
      verified.current = done
    } catch {
      // Without the record the page still offers porting; progress shows again on the next read.
    }
  }, [])
  useEffect(() => { void readPorts() }, [readPorts])
  const inProgress = [...ports.values()].some(port => port.state === 'in-progress')
  useEffect(() => {
    if (!inProgress) return
    const timer = setInterval(() => { void readPorts() }, POLL_MS)
    return () => { clearInterval(timer) }
  }, [inProgress, readPorts])
  return {
    ports,
    started: (pluginId, componentId, sessionId) => { setPorts(current => new Map([...current, [keyOf(pluginId, componentId), { pluginId, componentId, state: 'in-progress', sessionId }]])) },
  }
}

/**
 * What a gap needs that DSH lacks, which the page groups by: for now the code of its first reason, else its state.
 * The one place to change when parts carry the capability they wait for.
 */
export function gapNeed(part: Part): string {
  return part.reasons[0]?.code ?? part.state
}

/** The words for a need, by {@link gapNeed}; a need without words of its own is "Other". */
const NEED_TITLE: Readonly<Record<string, Key>> = {
  'events-never-raised': 'needEvents',
  'cannot-block': 'needBlocking',
  'handlers-inert': 'needHandlers',
  'output-style': 'needOutputStyle',
  'experimental-runtime': 'needRuntime',
  'no-equivalent-ui': 'needUi',
  'not-mapped': 'needNotMapped',
  'hosted-connector': 'needConnector',
  'unknown-transport': 'needTransport',
  'needs-chatgpt-sign-in': 'needChatgpt',
  'run-failed': 'needFailed',
  'setup-failed': 'needFailed',
  unreadable: 'needFiles',
  'folder-gone': 'needFiles',
  'host-only-tool': 'needTool',
}

export function needTitle(need: string, t: TFn): string {
  const key = NEED_TITLE[need] ?? (need in STATE_LABEL ? STATE_LABEL[need as keyof typeof STATE_LABEL] : undefined)
  return key !== undefined ? t(key) : t('needOther')
}

/** Gaps by what they need, the need most parts share first, with the plugins that have one. */
export function gapsByNeed(gaps: readonly Gap[], t: TFn): ReadonlyArray<{ readonly title: string; readonly gaps: readonly Gap[]; readonly items: readonly Item[] }> {
  const groups = new Map<string, Gap[]>()
  // Two needs worded alike (a part that failed to start or to run) are one group.
  for (const gap of gaps) {
    const title = needTitle(gapNeed(gap.part), t)
    groups.set(title, [...groups.get(title) ?? [], gap])
  }
  return [...groups].map(([title, list]) => ({ title, gaps: list, items: [...new Map(list.map(gap => [gap.item.id, gap.item])).values()] }))
    .sort((a, b) => b.gaps.length - a.gaps.length || a.title.localeCompare(b.title))
}

/** Gaps by plugin, the plugin with the most first. */
export function gapsByPlugin(gaps: readonly Gap[]): ReadonlyArray<{ readonly item: Item; readonly gaps: readonly Gap[] }> {
  const groups = new Map<string, { item: Item; gaps: Gap[] }>()
  for (const gap of gaps) {
    const group = groups.get(gap.item.id) ?? { item: gap.item, gaps: [] }
    group.gaps.push(gap)
    groups.set(gap.item.id, group)
  }
  return [...groups.values()].sort((a, b) => b.gaps.length - a.gaps.length || a.item.name.localeCompare(b.item.name))
}

/** A plugin's name, and for the person's own settings whose they are: "Your own settings (Claude Code)". */
function ownerName(item: Item, t: TFn): string {
  return item.own ? `${itemName(item, t)} (${harnessName(item.source)})` : itemName(item, t)
}

const STATE_TONE: Readonly<Record<string, Tone>> = { partial: 'warn', 'needs-port': 'info', unsupported: 'neutral', failed: 'bad' }

/** The task the AI is given for a gap, in a dialog. */
export function TaskPanel({ gap, t, language, onClose }: { gap: Gap; t: TFn; language: string | undefined; onClose: () => void }): JSX.Element {
  const [task, setTask] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    let live = true
    call<{ markdown: string }>('portBrief', { pluginId: gap.item.id, componentId: gap.part.id, ...(language !== undefined ? { language } : {}) })
      .then((result) => { if (live) setTask(result.markdown) })
      .catch((cause: unknown) => { if (live) setError(messageOf(cause)) })
    return () => { live = false }
  }, [gap.item.id, gap.part.id, language])

  return (
    <Modal wide title={fill(t('fillPreviewTitle'), { name: gap.part.name })} closeLabel={t('closeTaskLabel')} onClose={onClose} footer={<Button onClick={onClose}>{t('close')}</Button>}>
      {task === undefined && error === undefined ? <Skeleton rows={8} /> : null}
      {task !== undefined ? <pre className="hf-brief">{task}</pre> : null}
      {error !== undefined ? <Callout tone="bad">{error}</Callout> : null}
    </Modal>
  )
}

function GapRow({ gap, t, porting, port, language, openSession, onStarted, onView, context }: {
  gap: Gap
  t: TFn
  porting: Porting
  port: Port | undefined
  language: string | undefined
  openSession: (id: string) => void
  onStarted: (sessionId: string) => void
  onView: () => void
  /** What the row says beside the part's name: its plugin, or (grouped by plugin) what it needs. */
  context: string
}): JSX.Element {
  const say = useToast()
  const { item, part } = gap
  const [starting, setStarting] = useState(false)
  const session = port?.sessionId

  const start = async (): Promise<void> => {
    setStarting(true)
    try {
      const result = await call<{ sessionId: string }>('portGap', { pluginId: item.id, componentId: part.id, ...(language !== undefined ? { language } : {}) })
      onStarted(result.sessionId)
      openSession(result.sessionId)
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setStarting(false)
    }
  }

  const portable = part.portGap !== undefined && porting === 'available'
  return (
    <div className="hf-part-line" data-part={part.id}>
      <KindIcon kind={part.kind} />
      <div className="hf-line-main">
        <div className="hf-line-title">
          <span>{part.name}</span>
          <span className="hf-faint">{kindLabel(part.kind, t)} · {context}{item.installed ? '' : ` · ${t('notMigratedTag')}`}</span>
          <Badge tone={STATE_TONE[part.state] ?? 'neutral'}>{t(STATE_LABEL[part.state])}</Badge>
          {session !== undefined ? <Badge tone="info">{t('portInProgress')}</Badge> : null}
        </div>
        <Reasons part={part} t={t} />
      </div>
      <div className="hf-actions">
        {portable ? <Button variant="ghost" aria-label={`${t('viewTask')}: ${part.name}`} onClick={onView}>{t('viewTask')}</Button> : null}
        {session !== undefined
          ? <Button onClick={() => { openSession(session) }}>{t('openConversation')}</Button>
          : portable ? <Button variant="primary" icon="spark" working={starting} aria-label={`${t('fillWithAi')}: ${part.name}`} onClick={() => { void start() }}>{t(starting ? 'fillStarting' : 'fillWithAi')}</Button> : null}
      </div>
    </div>
  )
}

type Grouping = 'need' | 'plugin'

/**
 * The parts that need an adapter of their own, and those adapters already cover. `porting` and `ports` come from the
 * page, which asks once for every section.
 */
export function AdapterParts({ t, items, openSession, language, go, porting, ports, onStarted }: {
  t: TFn
  items: readonly Item[]
  openSession: (id: string) => void
  /** The interface language, which the creation agent is told to talk in. */
  language?: string | undefined
  go?: Go
  porting: Porting
  ports: ReadonlyMap<string, Port>
  onStarted: (pluginId: string, componentId: string, sessionId: string) => void
}): JSX.Element | null {
  const gaps: Gap[] = items.flatMap(item => item.parts.filter(needsOwnAdapter).map(part => ({ item, part })))
  const covered: Gap[] = items.flatMap(item => item.parts.filter(part => part.adapter !== undefined).map(part => ({ item, part })))
  const [grouping, setGrouping] = useState<Grouping>('need')
  const [viewing, setViewing] = useState<Gap | undefined>(undefined)
  if (gaps.length === 0 && covered.length === 0) return null

  const row = (gap: Gap, context: string): JSX.Element => {
    const key = keyOf(gap.item.id, gap.part.id)
    return <GapRow key={key} gap={gap} t={t} porting={porting} port={ports.get(key)} language={language} openSession={openSession} onStarted={(sessionId) => { onStarted(gap.item.id, gap.part.id, sessionId) }} onView={() => { setViewing(gap) }} context={context} />
  }
  const plugins = new Set(gaps.map(gap => gap.item.id)).size

  return (
    <>
      {gaps.length > 0 ? (
        <section>
          <div className="hf-section-line">
            <span>{t('adapterPartsTitle')}</span><span className="hf-count">{gaps.length}</span>
            <Segmented value={grouping} label={t('gapsGroupBy')} options={[{ value: 'need', label: t('gapsByNeed') }, { value: 'plugin', label: t('gapsByPlugin') }]} onChange={setGrouping} />
          </div>
          <p className="hf-faint hf-section-lead">{fill(t('adapterPartsLead'), { n: gaps.length, plugins })}</p>
          {grouping === 'need'
            ? gapsByNeed(gaps, t).map(group => (
              <div key={group.title} className="hf-group-block">
                <div className="hf-sub-line"><span>{group.title}</span><span className="hf-count">{group.gaps.length}</span></div>
                <p className="hf-faint hf-section-lead">{fill(t('gapsNeededBy'), { names: group.items.map(item => ownerName(item, t)).join(t('listSeparator')) })}</p>
                <div className="hf-panel">{group.gaps.map(gap => row(gap, ownerName(gap.item, t)))}</div>
              </div>
            ))
            : gapsByPlugin(gaps).map(group => (
              <div key={group.item.id} className="hf-group-block">
                <div className="hf-sub-line">
                  <HarnessTile source={group.item.source} />
                  {go !== undefined ? <button type="button" className="hf-link-button" onClick={() => { go({ kind: 'item', id: group.item.id }) }}>{ownerName(group.item, t)}</button> : <span>{ownerName(group.item, t)}</span>}
                  <span className="hf-count">{group.gaps.length}</span>
                </div>
                <div className="hf-panel">{group.gaps.map(gap => row(gap, needTitle(gapNeed(gap.part), t)))}</div>
              </div>
            ))}
        </section>
      ) : null}
      {covered.length > 0 ? (
        <section>
          <div className="hf-section-line"><span>{t('coveredTitle')}</span><span className="hf-count">{covered.length}</span></div>
          <p className="hf-faint hf-section-lead">{t('coveredLead')}</p>
          <div className="hf-panel">
            {covered.map(({ item, part }) => {
              const port = ports.get(keyOf(item.id, part.id))
              const session = port?.sessionId
              return (
                <div key={`${item.id}/${part.id}`} className="hf-part-line" data-part={part.id}>
                  <KindIcon kind={part.kind} />
                  <div className="hf-line-main">
                    <div className="hf-line-title">
                      <span>{part.name}</span><span className="hf-faint">{kindLabel(part.kind, t)} · {itemName(item, t)}</span>
                      {port !== undefined ? <Badge tone={port.state === 'verified' ? 'ok' : 'info'}>{t(port.state === 'verified' ? 'portVerified' : 'portInProgress')}</Badge> : null}
                    </div>
                    <div className="hf-line-text">{fill(t('coveredBy'), { name: part.adapter ?? '' })}</div>
                  </div>
                  {session !== undefined ? <div className="hf-actions"><Button onClick={() => { openSession(session) }}>{t('openConversation')}</Button></div> : null}
                </div>
              )
            })}
          </div>
        </section>
      ) : null}
      {viewing !== undefined ? <TaskPanel gap={viewing} t={t} language={language} onClose={() => { setViewing(undefined) }} /> : null}
    </>
  )
}
