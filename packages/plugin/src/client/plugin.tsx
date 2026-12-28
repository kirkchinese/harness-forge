/**
 * One plugin (or the person's own settings of a harness): what it is, whether it works in DSH and why not, each part
 * with what it does and how to use it, and what can be done with it.
 * @module @kirkchinese/harness-forge/client
 */
import { useEffect, useState } from 'react'
import { call } from './typert.js'
import { usePath, useText } from './paths.js'
import { ConfigureForm } from './configure.js'
import { canRetry } from './retry.js'
import { dataOption, type PluginData } from './plugin-data.js'
import { fill, harnessName, isGap, itemName, kindLabel, messageOf, Reasons, ROW_TITLE, sessionStartNote, STATE_LABEL, verdictOf, type Basis, type DataLeft, type Item, type Key, type Origin, type Part, type PartState, type ServerRename, type TFn } from './shared.js'
import type { Store } from './store.js'
import type { Go } from './views.js'
import { HarnessTile } from './home.js'
import { UpdateCallout } from './market.js'
import { CapabilityLine, ServiceLine } from './capabilities.js'
import { Badge, Button, Callout, Icon, KindIcon, Menu, Modal, Switch, useToast, type MenuItem, type Tone } from './ui.js'

/** The order kinds are listed in: what a person uses first, then what works in the background. */
const KINDS = ['skill', 'command', 'agent', 'mcp', 'hooks', 'code', 'ui', 'settings'] as const

const KINDS_LABEL: Readonly<Record<string, Key>> = { skill: 'kindsSkill', command: 'kindsCommand', agent: 'kindsAgent', mcp: 'kindsMcp', hooks: 'kindsHooks', code: 'kindsCode', ui: 'kindsUi', settings: 'kindsSettings', other: 'kindsOther' }

const STATE_TONE: Readonly<Record<PartState, Tone>> = { works: 'ok', partial: 'warn', 'needs-port': 'info', unsupported: 'neutral', failed: 'bad', inactive: 'neutral', off: 'neutral', provided: 'neutral', 'needs-settings': 'warn', 'needs-configuration': 'warn' }

/** The key of the words for why a plugin's id cannot be told. */
const PLUGIN_ID_PROBLEM: Readonly<Record<NonNullable<Item['enabledUnknown']>, Key>> = { missing: 'pluginIdMissing', ambiguous: 'pluginIdAmbiguous', dynamic: 'pluginIdDynamic', escape: 'pluginIdEscape' }

const DETACHED_TEXT: Record<NonNullable<Item['detached']>['reason'], Key> = { uninstalled: 'detachedUninstalled', 'switched-off': 'detachedSwitchedOff', 'never-installed': 'detachedNeverInstalled', misread: 'detachedMisread' }

/** Parts by kind, in {@link KINDS} order; kinds the page has no word for come last, together. */
export function partsByKind(parts: readonly Part[]): ReadonlyArray<{ readonly kind: string; readonly parts: readonly Part[] }> {
  const known = new Set<string>(KINDS)
  return [
    ...KINDS.map(kind => ({ kind: kind as string, parts: parts.filter(part => part.kind === kind) })),
    { kind: 'other', parts: parts.filter(part => !known.has(part.kind)) },
  ].filter(group => group.parts.length > 0)
}

/** The harness an `app-only` part's server is bound to, when the part has that reason. */
function appOnly(part: Part): string | undefined {
  const reason = part.reasons.find(value => value.code === 'app-only')
  return reason === undefined ? undefined : harnessName(reason.harness ?? '')
}

/** The chip beside a part's name: where it only works, that its capability's provider stands in for it, or its state. */
function PartChip({ t, part }: { t: TFn; part: Part }): JSX.Element | null {
  const app = appOnly(part)
  if (app !== undefined && part.startAnyway !== true) return <Badge>{fill(t('appOnlyChip'), { harness: app })}</Badge>
  // Nobody saw this part itself run: its capability's provider does the work.
  if (part.state === 'works' && part.capability !== undefined && part.capability !== 'tool-names' && part.provider?.status === 'active') return <Badge tone="ok">{t('stateProvided')}</Badge>
  return part.state !== 'works' && part.state !== 'off' ? <Badge tone={STATE_TONE[part.state]}>{t(STATE_LABEL[part.state])}</Badge> : null
}

function PartLine({ t, item, part, store, go, fill: startFill }: { t: TFn; item: Item; part: Part; store: Store; go: Go; fill?: ((part: Part) => void) | undefined }): JSX.Element {
  const row = part.reasons.find(reason => reason.code === 'row-off')?.detail
  const rowTitle = row !== undefined && ROW_TITLE[row] !== undefined ? t(ROW_TITLE[row]) : row
  const on = part.state !== 'off'
  // A server bound to its app is left out until the person starts it anyway; that switch takes the place of on and off.
  const anyway = part.startAnyway !== undefined && on && item.installed
  const switchable = item.installed && part.state !== 'provided' && !anyway
  return (
    <div className="hf-part-line" data-off={!on} data-part={part.id}>
      <KindIcon kind={part.kind} />
      <div className="hf-line-main">
        <div className="hf-line-title">
          <span>{part.name}</span>
          {part.use !== undefined && part.use !== `/${part.name}` ? <span className="hf-use">{part.use}</span> : null}
          <PartChip t={t} part={part} />
        </div>
        {part.description !== undefined && part.description !== part.name ? <div className="hf-line-text hf-clamp" title={part.description}>{part.description}</div> : null}
        {part.detail !== undefined ? <div className="hf-faint hf-mono">{part.detail}</div> : null}
        {part.state === 'inactive' && row !== undefined
          ? <div className="hf-reason">{fill(t('partInactiveRow'), { row: rowTitle ?? '' })} {fill(t('partInactiveHint'), { row: rowTitle ?? '' })}</div>
          : part.state === 'off' ? null : <Reasons part={part} t={t} installed={item.installed} />}
        {on ? <CapabilityLine t={t} part={part} installed={item.installed} store={store} go={go} fill={startFill !== undefined && part.portGap !== undefined ? () => { startFill(part) } : undefined} /> : null}
        {on && (part.replacements ?? []).length > 0 ? <div className="hf-services">{part.replacements!.map(replacement => <ServiceLine key={replacement.service} t={t} replacement={replacement} />)}</div> : null}
        {anyway ? (
          <div className="hf-anyway">
            <span>{t('appOnlyStartAnyway')}</span>
            <Switch checked={part.startAnyway === true} label={fill(t('appOnlyStartAnywayLabel'), { name: part.name })} disabled={store.busy !== undefined || item.detached !== undefined} onChange={(next) => { void store.toggle(item, [part], next) }} />
          </div>
        ) : null}
        {anyway && part.startAnyway === true ? <div className="hf-reason hf-warn-text">{t('appOnlyStartedAnyway')}</div> : null}
      </div>
      {canRetry(part) && item.detached === undefined ? <div className="hf-actions"><Button disabled={store.busy !== undefined} onClick={() => { void store.retry(item, part) }}>{t('retry')}</Button></div> : null}
      {switchable ? <Switch checked={on} label={fill(t('switchLabel'), { name: part.name })} disabled={store.busy !== undefined || item.detached !== undefined} onChange={(next) => { void store.toggle(item, [part], next) }} /> : null}
    </div>
  )
}

const BASIS: Readonly<Record<Basis, Key>> = { repository: 'basisRepository', marketplace: 'basisMarketplace', content: 'basisContent', parts: 'basisParts' }

/** Why copies count as one plugin, in a few words: "same name and same repository". */
export function basisWords(basis: Basis, t: TFn): string {
  return t(BASIS[basis])
}

/** "Claude Code · 1.2.0 · 3 of 4 parts work here": a part that only partly works counts half, and is rounded down. */
export function originLine(origin: Origin, t: TFn): string {
  return [harnessName(origin.source), ...(origin.version !== undefined ? [origin.version] : []), fill(t('copyWorks'), { works: Math.floor(origin.works), parts: origin.parts })].join(' · ')
}

/** Whether the copy used was the person's choice: another copy would run more of it. */
export function chosenByPerson(origins: readonly Origin[]): boolean {
  const chosen = origins.find(origin => origin.chosen)
  return chosen !== undefined && origins.some(origin => origin.works > chosen.works)
}

/** The same plugin in other harnesses: why they are one, which copy is used, and the others to switch to. */
function OtherCopies({ t, item, store, go }: { t: TFn; item: Item; store: Store; go: Go }): JSX.Element | null {
  const [confirming, setConfirming] = useState<Origin | undefined>(undefined)
  const origins = item.origins ?? []
  const chosen = origins.find(origin => origin.chosen)
  if (origins.length < 2 || chosen === undefined) return null
  const harness = harnessName(chosen.source)
  const using = chosenByPerson(origins)
    ? fill(t('copyUsingChosen'), { harness })
    : fill(t(chosen.version !== undefined ? 'copyUsing' : 'copyUsingNoVersion'), { harness, version: chosen.version ?? '' })
  // The plugin is listed under the id of the copy's harness afterwards: the page follows it there.
  const use = async (origin: Origin): Promise<void> => {
    const now = await store.chooseOrigin(item, origin)
    setConfirming(undefined)
    if (now !== undefined && now !== item.id) go({ kind: 'item', id: now })
  }
  const choose = (origin: Origin): void => {
    if (item.installed) setConfirming(origin)
    else void use(origin)
  }
  return (
    <section>
      <div className="hf-section-line"><span>{t('copiesTitle')}</span><span className="hf-count">{origins.length}</span></div>
      <p className="hf-faint hf-section-lead">{chosen.basis !== undefined ? `${fill(t('copyWhy'), { reason: basisWords(chosen.basis, t) })} ` : ''}{using}</p>
      <div className="hf-panel">
        {origins.map(origin => (
          <div key={`${origin.source}:${origin.root}`} className="hf-line" data-origin={origin.source}>
            <HarnessTile source={origin.source} />
            <div className="hf-line-main">
              <div className="hf-line-title"><span>{originLine(origin, t)}</span>{origin.chosen ? <Badge tone="ok">{t('copyInUse')}</Badge> : null}</div>
              {(origin.renamedServers ?? []).map(rename => <div key={rename.from} className="hf-line-text">{fill(t('copyRenamedShort'), { ...rename })}</div>)}
            </div>
            {origin.chosen ? null : <div className="hf-actions"><Button working={store.busy === item.id} disabled={store.busy !== undefined} onClick={() => { choose(origin) }}>{t('copyUse')}</Button></div>}
          </div>
        ))}
      </div>
      {confirming !== undefined ? (
        <Modal title={fill(t('copySwitchTitle'), { harness: harnessName(confirming.source) })} closeLabel={t('close')} busy={store.busy === item.id} onClose={() => { setConfirming(undefined) }} footer={
          <>
            <Button disabled={store.busy === item.id} onClick={() => { setConfirming(undefined) }}>{t('cancel')}</Button>
            <Button variant="primary" working={store.busy === item.id} onClick={() => { void use(confirming) }}>{t('copyUse')}</Button>
          </>
        }>
          <p className="hf-modal-p">{t('copySwitchText')}</p>
          <RenamedServers t={t} renames={confirming.renamedServers} />
        </Modal>
      ) : null}
    </section>
  )
}

/** The MCP servers a switch or a merge names otherwise, said before the person confirms: what calls the old names stops finding them. */
export function RenamedServers({ t, renames }: { t: TFn; renames: readonly ServerRename[] | undefined }): JSX.Element | null {
  if (renames === undefined || renames.length === 0) return null
  return <>{renames.map(rename => <p key={rename.from} className="hf-modal-p">{fill(t('copyRenamed'), { ...rename })}</p>)}</>
}

/** The data folders a switch or a merge left behind, kept on the page until closed: a path does not fit a toast. */
export function DataLeftNote({ t, left, onClose }: { t: TFn; left: readonly DataLeft[]; onClose: () => void }): JSX.Element | null {
  const shown = usePath()
  if (left.length === 0) return null
  return (
    <Callout tone="info" onClose={onClose} closeLabel={t('close')}>
      {left.map(entry => <div key={entry.path}>{fill(t('dataLeft'), { harness: harnessName(entry.source), path: shown(entry.path) })}</div>)}
    </Callout>
  )
}

/** Remove, with the choice to keep the plugin's data; the data starts marked for deletion, as Claude Code deletes it. */
function RemoveDialog({ t, item, store, onClose, onRemoved }: { t: TFn; item: Item; store: Store; onClose: () => void; onRemoved: () => void }): JSX.Element {
  const [option, setOption] = useState<string | undefined>(undefined)
  const [deleteData, setDeleteData] = useState(true)
  useEffect(() => {
    let live = true
    call<PluginData>('pluginData', { id: item.id }).then((data) => { if (live) setOption(dataOption(data, t)) }, () => undefined)
    return () => { live = false }
  }, [item.id, t])
  const working = store.busy === item.id
  return (
    <Modal title={fill(t('removeTitle'), { name: itemName(item, t) })} closeLabel={t('close')} onClose={onClose} busy={working} footer={
      <>
        <Button disabled={working} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="danger" working={working} onClick={() => { void store.remove(item, option !== undefined && !deleteData).then((removed) => { if (removed) onRemoved() }) }}>{t('remove')}</Button>
      </>
    }>
      <p style={{ margin: '0 0 8px' }}>{t(item.fetched === true ? 'removeTextFetched' : 'removeText')}</p>
      {option !== undefined ? (
        <label className="hf-check" title={t('removeDeleteDataHint')}>
          <input type="checkbox" checked={deleteData} disabled={working} onChange={(event) => { setDeleteData(event.target.checked) }} />{option}
        </label>
      ) : null}
    </Modal>
  )
}

/** The verdict as a sentence, with the shares behind it. */
function Verdict({ t, item }: { t: TFn; item: Item }): JSX.Element {
  const { verdict, works, total } = verdictOf(item)
  const counted = item.parts.filter(part => part.state !== 'off' && part.state !== 'inactive' && part.state !== 'provided')
  const partial = counted.filter(part => part.state === 'partial').length
  const width = (n: number): string => `${String(total === 0 ? 0 : (n / total) * 100)}%`
  const sentence = verdict === 'works' ? fill(t(total === 1 ? 'itemWorksOne' : 'itemWorks'), { n: total }) : verdict === 'none' ? t('itemWorksNone') : fill(t('itemWorksSome'), { works, total })
  return (
    <div className="hf-panel" style={{ marginTop: 20 }}>
      <div className="hf-line">
        <div className="hf-line-main">
          <div className="hf-line-title">{sentence}</div>
          {verdict === 'works' ? null : <div className="hf-bar-chart" aria-hidden><span style={{ width: width(works), background: 'var(--hf-ok)' }} /><span style={{ width: width(partial), background: 'var(--hf-warn)' }} /></div>}
          <div className="hf-line-text">
            {item.installed
              ? t('itemInDsh')
              : item.enabledUnknown !== undefined
                ? fill(t('enabledUnknownNote'), { harness: harnessName(item.source), why: t(PLUGIN_ID_PROBLEM[item.enabledUnknown]) })
                : fill(t(item.enabled === false ? 'disabledInNote' : 'itemNotYet'), { harness: harnessName(item.source) })}
          </div>
        </div>
      </div>
    </div>
  )
}

export function PluginView({ t, store, item, go, openSession, language }: { t: TFn; store: Store; item: Item; go: Go; openSession?: (id: string) => void; language?: string | undefined }): JSX.Element {
  const shown = usePath()
  const words = useText()
  const say = useToast()
  const [removing, setRemoving] = useState(false)
  const [configuring, setConfiguring] = useState(false)
  useEffect(() => { setRemoving(false); setConfiguring(false) }, [item.id])
  const working = store.busy === item.id
  const gaps = item.parts.filter(isGap)
  const note = item.installed ? sessionStartNote([item], t) : undefined
  // The person's own settings of the same harness, when this plugin's parts need them and they are not migrated yet.
  const settings = item.parts.some(part => part.state === 'needs-settings') ? store.items.find(other => other.own && other.source === item.source && !other.installed) : undefined
  const more: MenuItem[] = [
    ...(item.homepage !== undefined ? [{ label: t('itemHomepage'), icon: 'external' as const, href: item.homepage }] : []),
    ...(item.repository !== undefined ? [{ label: t('itemRepository'), icon: 'external' as const, href: item.repository }] : []),
    { label: t('itemCopyPath'), icon: 'copy', onPick: () => { void navigator.clipboard.writeText(item.root).then(() => { say(t('copied')) }, () => { say(t('copyFailed'), 'bad') }) } },
    ...(item.installed ? [{ label: t('remove'), icon: 'trash' as const, danger: true, disabled: store.busy !== undefined, onPick: () => { setRemoving(true) } }] : []),
  ]
  // AI writes the provider a part's capability lacks, once for every plugin that needs it, in a session it opens.
  const startFill = openSession === undefined ? undefined : (part: Part): void => {
    call<{ sessionId: string }>('portGap', { pluginId: item.id, componentId: part.id, ...(language !== undefined ? { language } : {}) })
      .then((result) => { openSession(result.sessionId) }, (cause: unknown) => { say(messageOf(cause), 'bad') })
  }
  const others = (item.origins ?? []).filter(origin => !origin.chosen)
  const facts = [harnessName(item.source), ...(item.version !== undefined ? [item.version] : []), ...(item.author !== undefined ? [fill(t('itemBy'), { author: item.author })] : []), ...(item.license !== undefined ? [item.license] : [])]
  return (
    <>
      <div className="hf-item-hero">
        <HarnessTile source={item.source} size="large" />
        <div>
          <h2 className="hf-view-title" tabIndex={-1}>{itemName(item, t)}</h2>
          <div className="hf-meta">
            {facts.map((fact, index) => <span key={fact} className={index === 0 && others.length > 0 ? 'hf-with-copies' : undefined}>{fact}{index === 0 && others.length > 0 ? <span className="hf-copies">{others.map(origin => <HarnessTile key={`${origin.source}:${origin.root}`} source={origin.source} />)}</span> : null}</span>)}
          </div>
          {others.length > 0 ? <div className="hf-faint hf-also">{fill(t('copyAlsoIn'), { harnesses: [...new Set(others.map(origin => harnessName(origin.source)))].join(t('listSeparator')) })}</div> : null}
        </div>
        <div className="hf-actions">
          {item.config !== undefined && item.installed && item.detached === undefined ? <Button icon="gear" onClick={() => { setConfiguring(value => !value) }}>{t('configure')}</Button> : null}
          {item.installed ? null : <Button variant="primary" working={working} disabled={store.busy !== undefined} onClick={() => { void store.migrate([item]) }}>{t(working ? 'migrating' : 'migrate')}</Button>}
          <Menu label={fill(t('itemMore'), { name: itemName(item, t) })} items={more} />
        </div>
      </div>
      {item.description !== undefined ? <p className="hf-lede">{item.description}</p> : item.own ? <p className="hf-lede">{fill(t('itemOwnText'), { folder: shown(item.root), harness: harnessName(item.source) })}</p> : null}

      {configuring ? <ConfigureForm pluginId={item.id} name={itemName(item, t)} t={t} onClose={() => { setConfiguring(false) }} onSaved={(unset) => { setConfiguring(false); void store.configured(item, unset) }} /> : null}
      <Verdict t={t} item={item} />

      {item.detached !== undefined ? (
        <Callout tone="warn" title={t('detachedLabel')} actions={
          <>
            {item.detached.folderGone ? null : <Button disabled={store.busy !== undefined} onClick={() => { void store.keep(item) }}>{t('keep')}</Button>}
            <Button variant="danger" disabled={store.busy !== undefined} onClick={() => { setRemoving(true) }}>{t('remove')}</Button>
          </>
        }>
          {fill(t(DETACHED_TEXT[item.detached.reason]), { harness: harnessName(item.detached.harness) })}{' '}{fill(t(item.detached.folderGone ? 'detachedFolderGone' : 'detachedChoose'), { harness: harnessName(item.detached.harness) })}
        </Callout>
      ) : null}
      {(item.config?.unset.length ?? 0) > 0 && item.installed ? <Callout tone="warn" actions={<Button onClick={() => { setConfiguring(true) }}>{t('configure')}</Button>}>{fill(t('needsOptions'), { keys: item.config!.unset.join(', ') })}</Callout> : null}
      {settings !== undefined ? <Callout tone="warn" actions={<Button working={store.busy === settings.id} disabled={store.busy !== undefined} onClick={() => { void store.migrate([settings]) }}>{fill(t('migrateOwnSettings'), { harness: harnessName(item.source) })}</Button>}>{fill(t('needsOwnSettings'), { harness: harnessName(item.source) })}</Callout> : null}
      {item.fetched === true ? <UpdateCallout t={t} store={store} item={item} /> : null}
      {note !== undefined ? <Callout>{note}</Callout> : null}
      {gaps.length > 0 ? <Callout tone="info" actions={<Button onClick={() => { go({ kind: 'capabilities' }) }}>{t('itemSeeGaps')}</Button>}>{fill(t(gaps.length === 1 ? 'itemGapsOne' : 'itemGaps'), { n: gaps.length })}</Callout> : null}
      {(item.alike ?? []).map(other => <div key={`${other.source}:${other.root}`} className="hf-quiet hf-alike"><Icon name="info" /><span className="hf-quiet-text">{fill(t('alikeLine'), { name: other.name, harness: harnessName(other.source) })}</span></div>)}

      {partsByKind(item.parts).map((group) => {
        const switchable = group.parts.filter(part => part.state !== 'provided' && part.startAnyway === undefined)
        const anyOn = switchable.some(part => part.state !== 'off')
        return (
          <section key={group.kind}>
            <div className="hf-section-line">
              <span>{t(KINDS_LABEL[group.kind] ?? 'kindsOther')}</span><span className="hf-count">{group.parts.length}</span>
              {item.installed && item.detached === undefined && switchable.length > 2 ? <Button variant="ghost" disabled={store.busy !== undefined} onClick={() => { void store.toggle(item, switchable.filter(part => (part.state !== 'off') === anyOn), !anyOn) }}>{t(anyOn ? 'allOff' : 'allOn')}</Button> : null}
            </div>
            <div className="hf-panel">{group.parts.map(part => <PartLine key={part.id} t={t} item={item} part={part} store={store} go={go} fill={startFill} />)}</div>
          </section>
        )
      })}
      {item.parts.length === 0 ? <p className="hf-faint">{t('itemNoParts')}</p> : null}
      <OtherCopies t={t} item={item} store={store} go={go} />

      <div className="hf-section-line">{t('itemDetails')}</div>
      <dl className="hf-panel hf-pairs">
        <dt>{t('itemFolder')}</dt><dd className="hf-mono">{shown(item.root)}</dd>
        {item.updated !== undefined ? <><dt>{t('itemUpdated')}</dt><dd>{fill(t('updatedBy'), { harness: harnessName(item.updated.harness), from: item.updated.from ?? '?', to: item.updated.to ?? '?' })}</dd></> : null}
        {item.scanNotes !== undefined ? <><dt>{t('itemNotes')}</dt><dd>{item.scanNotes.map(entry => <div key={entry.message} className={entry.problem ? undefined : 'hf-faint'}>{words(entry.message)}</div>)}</dd></> : null}
      </dl>
      {removing ? <RemoveDialog t={t} item={item} store={store} onClose={() => { setRemoving(false) }} onRemoved={() => { setRemoving(false); if (item.fetched === true) go({ kind: 'home' }) }} /> : null}
    </>
  )
}

/** A word for the kind of a part found by the list's search, with its name: "Command commit". */
export function partFound(part: Part, t: TFn): string {
  return `${kindLabel(part.kind, t)} ${part.name}`
}
