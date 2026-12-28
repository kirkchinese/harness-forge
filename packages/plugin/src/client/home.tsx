/**
 * The overview: how much of what this computer has runs in DSH, what waits for the person, and each harness with a
 * button to migrate the rest of it.
 * @module @kirkchinese/harness-forge/client
 */
import { useState } from 'react'
import { usePath } from './paths.js'
import { capabilityName, fill, harnessName, isGap, joinAnd, itemName, kindLabel, type Harness, type Item, type MergeOffer, type TFn, type Workspace } from './shared.js'
import { takenByMigrateAll, type Store } from './store.js'
import type { Go } from './views.js'
import { capabilityToAdd } from './capabilities.js'
import { basisWords } from './plugin.js'
import { Badge, Button, Callout, Empty, Icon, Modal, Progress } from './ui.js'

/** A harness's initials in its colour. Product logos are their owners' marks, so none is drawn. */
export function HarnessTile({ source, size }: { source: string; size?: 'large' }): JSX.Element {
  const name = harnessName(source)
  const words = name.split(/[\s-]+/u)
  const initials = words.length > 1 ? `${words[0]![0] ?? ''}${words[1]![0] ?? ''}` : name.slice(0, 2)
  return <span className="hf-tile" data-source={source} data-size={size} title={name} aria-hidden>{initials.toUpperCase()}</span>
}

/** What a migrated item waits for the person with, most pressing first; nothing when it needs nothing. */
export function waitsFor(item: Item, t: TFn): { readonly text: string; readonly tone: 'warn' | 'bad' } | undefined {
  if (!item.installed) return undefined
  if (item.detached !== undefined) return { text: t('needsDetached'), tone: 'warn' }
  const failed = item.parts.filter(part => part.state === 'failed')
  if (failed.length > 0) return { text: fill(t(failed.length === 1 ? 'needsFailedOne' : 'needsFailed'), { n: failed.length, name: failed[0]!.name }), tone: 'bad' }
  if ((item.config?.unset.length ?? 0) > 0) return { text: fill(t('needsOptions'), { keys: item.config!.unset.join(', ') }), tone: 'warn' }
  if (item.parts.some(part => part.state === 'needs-settings')) return { text: fill(t('needsOwnSettings'), { harness: harnessName(item.source) }), tone: 'warn' }
  return undefined
}

function TrustCallout({ t, workspace, store }: { t: TFn; workspace: Workspace; store: Store }): JSX.Element {
  const shown = usePath()
  return (
    <Callout tone="warn" title={t('trustTitle')} actions={
      <>
        <Button disabled={store.busy !== undefined} onClick={() => { void store.decideTrust(workspace.workspace, false) }}>{t('trustNotNow')}</Button>
        <Button variant="primary" working={store.busy === workspace.workspace} disabled={store.busy !== undefined} onClick={() => { void store.decideTrust(workspace.workspace, true) }}>{t('trustButton')}</Button>
      </>
    }>
      {fill(t('trustLead'), { folder: shown(workspace.workspace) })}
      <div className="hf-faint">{workspace.waiting.map(part => `${kindLabel(part.kind, t)} ${part.name}`).join(' · ')}</div>
    </Callout>
  )
}

function HarnessLine({ t, harness, store, go }: { t: TFn; harness: Harness; store: Store; go: Go }): JSX.Element {
  const migrated = harness.items.filter(item => item.installed).length
  const rest = harness.items.filter(takenByMigrateAll)
  const left = harness.items.length - migrated - rest.length
  const facts = [
    fill(t('homeFound'), { n: harness.items.length }),
    ...(migrated > 0 ? [fill(t('homeInDsh'), { n: migrated })] : []),
    ...(left > 0 ? [fill(t('homeLeftOut'), { n: left, harness: harness.label })] : []),
  ]
  const first = harness.items.find(item => !item.installed) ?? harness.items[0]
  return (
    <div className="hf-line">
      <HarnessTile source={harness.source} />
      <div className="hf-line-main">
        <div className="hf-line-title">{harness.label}</div>
        <div className="hf-line-text">{facts.join(' · ')}</div>
      </div>
      <div className="hf-actions">
        {first !== undefined ? <Button variant="ghost" onClick={() => { go({ kind: 'item', id: first.id }) }}>{t('homeLook')}</Button> : null}
        {rest.length > 0
          ? <Button variant="primary" disabled={store.busy !== undefined} onClick={() => { void store.migrate(rest) }}>{fill(t('migrateAll'), { n: rest.length })}</Button>
          : <span className="hf-faint">{t('allMigrated')}</span>}
      </div>
    </div>
  )
}

/** A part key of `lost` (`skill:trace`) as the page names parts: "Skill trace". */
export function lostPart(key: string, t: TFn): string {
  const at = key.indexOf(':')
  return at < 0 ? key : `${kindLabel(key.slice(0, at), t)} ${key.slice(at + 1)}`
}

/** "Claude Code copy (1.2.0)" for the merge dialog's lines. */
const copyOf = (copy: { readonly source: string; readonly version?: string }): { harness: string; version: string } => ({ harness: harnessName(copy.source), version: copy.version ?? '?' })

/**
 * What merging keeps and removes, with the parts only a removed copy has. When the person keeps another copy than the
 * one offered, what each shares with it is not known, so the lines say only what goes.
 */
export function MergeDialog({ t, offer, store, onClose }: { t: TFn; offer: MergeOffer; store: Store; onClose: () => void }): JSX.Element {
  const copies = [offer.keep, ...offer.remove]
  const [keep, setKeep] = useState(offer.keep.id)
  const kept = copies.find(copy => copy.id === keep) ?? offer.keep
  const working = store.busy === offer.keep.id
  return (
    <Modal wide title={fill(t('mergeTitle'), { name: offer.name, count: copies.length })} closeLabel={t('close')} busy={working} onClose={onClose} footer={
      <>
        <Button disabled={working} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" working={working} onClick={() => { void store.merge(offer, keep).then((merged) => { if (merged) onClose() }) }}>{t('mergeButton')}</Button>
      </>
    }>
      <div className="hf-panel">
        {copies.map((copy) => {
          const removed = offer.remove.find(entry => entry.id === copy.id)
          const keeping = copy.id === keep
          return (
            <div key={copy.id} className="hf-line" data-copy={copy.id}>
              <HarnessTile source={copy.source} />
              <div className="hf-line-main">
                <div className="hf-line-title">{fill(t(keeping ? 'mergeKeeps' : 'mergeRemoves'), copyOf(copy))}{keeping ? <Badge tone="ok">{t('mergeKept')}</Badge> : null}</div>
                {!keeping && removed !== undefined && keep === offer.keep.id ? (
                  <>
                    <div className="hf-line-text">{fill(t('mergeShared'), { shared: removed.shared })}</div>
                    <div className="hf-line-text">{removed.lost.length > 0 ? fill(t('mergeLost'), { parts: removed.lost.map(key => lostPart(key, t)).join(t('listSeparator')) }) : t('mergeNothingLost')}</div>
                    {(removed.renamedServers ?? []).map(rename => <div key={rename.from} className="hf-line-text">{fill(t('copyRenamed'), { ...rename })}</div>)}
                  </>
                ) : null}
              </div>
              {keeping ? null : <div className="hf-actions"><Button variant="ghost" disabled={working} onClick={() => { setKeep(copy.id) }}>{t('mergeKeepThis')}</Button></div>}
            </div>
          )
        })}
      </div>
      <p className="hf-faint" style={{ margin: '10px 2px 0' }}>{t('mergeSmallPrint')}</p>
      {kept.id !== offer.keep.id ? <p className="hf-faint" style={{ margin: '6px 2px 0' }}>{fill(t('mergeOtherKept'), copyOf(kept))}</p> : null}
    </Modal>
  )
}

/** One plugin migrated more than once: why the copies are one, and Merge or Not now. */
function MergeCard({ t, offer, store }: { t: TFn; offer: MergeOffer; store: Store }): JSX.Element {
  const [open, setOpen] = useState(false)
  const copies = [offer.keep, ...offer.remove]
  return (
    <>
      <Callout tone="info" title={fill(t('mergeTitle'), { name: offer.name, count: copies.length })} actions={
        <>
          <Button disabled={store.busy !== undefined} onClick={() => { store.postponeMerge(offer) }}>{t('mergeNotNow')}</Button>
          <Button variant="primary" disabled={store.busy !== undefined} onClick={() => { setOpen(true) }}>{t('mergeButton')}</Button>
        </>
      }>
        {fill(t('mergeBody'), { harnesses: joinAnd([...new Set(copies.map(copy => harnessName(copy.source)))], t), reason: basisWords(offer.basis, t) })}
      </Callout>
      {open ? <MergeDialog t={t} offer={offer} store={store} onClose={() => { setOpen(false) }} /> : null}
    </>
  )
}

export function HomeView({ t, store, go }: { t: TFn; store: Store; go: Go }): JSX.Element {
  const found = (store.harnesses ?? []).filter(harness => harness.items.length > 0)
  const missing = (store.harnesses ?? []).filter(harness => harness.items.length === 0)
  const migrated = store.items.filter(item => item.installed)
  const waiting = migrated.flatMap((item) => {
    const why = waitsFor(item, t)
    return why === undefined ? [] : [{ item, why }]
  })
  const untrusted = store.workspaces.filter(item => !item.trusted && !item.dismissed && item.waiting.length > 0)
  const gaps = migrated.reduce((sum, item) => sum + item.parts.filter(isGap).length, 0)
  const all = store.items.filter(takenByMigrateAll)
  const clear = waiting.length + untrusted.length + store.signIns.length + store.merges.length === 0
  const addable = capabilityToAdd(store.capabilities)
  return (
    <>
      <h2 className="hf-view-title" tabIndex={-1}>{t(migrated.length === 0 ? 'homeTitleFirst' : 'homeTitle')}</h2>
      <p className="hf-view-lead">
        {migrated.length === 0
          ? store.items.length === 0 ? t('homeLeadNothing') : fill(t('homeLeadFirst'), { n: store.items.length })
          : fill(t(gaps > 0 ? 'homeLeadGaps' : 'homeLead'), { n: migrated.length, gaps })}
      </p>

      {store.migrating !== undefined ? (
        <div className="hf-panel">
          <div className="hf-line">
            <div className="hf-line-main">
              <div className="hf-line-title">{fill(t('migratingName'), { name: store.migrating.name })}</div>
              <div className="hf-line-text" style={{ marginBottom: 8 }}>{fill(t('migratingCount'), { done: store.migrating.done, total: store.migrating.total })}</div>
              <Progress done={store.migrating.done} total={store.migrating.total} label={t('migrating')} />
            </div>
            <div className="hf-actions"><Button onClick={store.stopMigrating}>{t('stop')}</Button></div>
          </div>
        </div>
      ) : null}
      {store.applying !== undefined ? <Callout tone="info">{fill(t('applying'), { done: store.applying.done, total: store.applying.total })}</Callout> : null}

      {clear ? null : (
        <>
          <div className="hf-section-line">{t('homeNeedsYou')}</div>
          {store.merges.map(offer => <MergeCard key={offer.name} t={t} offer={offer} store={store} />)}
          {untrusted.map(workspace => <TrustCallout key={workspace.workspace} t={t} workspace={workspace} store={store} />)}
          {store.signIns.map(server => (
            <Callout key={server} tone="warn" title={fill(t('signInServer'), { server })} actions={<Button working={store.busy === server} disabled={store.busy !== undefined} onClick={() => { void store.signIn(server) }}>{t('signIn')}</Button>}>{t('signInLead')}</Callout>
          ))}
          {waiting.map(({ item, why }) => (
            <Callout key={item.id} tone={why.tone} title={itemName(item, t)} actions={<Button onClick={() => { go({ kind: 'item', id: item.id }) }}>{t('homeOpen')}</Button>}>{why.text}</Callout>
          ))}
        </>
      )}

      {addable !== undefined ? (
        <div className="hf-quiet hf-cap-hint">
          <Icon name="spark" />
          <span className="hf-quiet-text">{fill(t(addable.plugins.length === 1 ? 'homeCapabilityOne' : 'homeCapability'), { capability: capabilityName(addable.id, t), n: addable.plugins.length })}</span>
          <Button variant="ghost" onClick={() => { go({ kind: 'capabilities' }) }}>{t('homeCapabilityOpen')}</Button>
        </div>
      ) : null}

      {found.length > 0 ? (
        <>
          <div className="hf-section-line">
            {t('homeOnThisComputer')}
            {found.length > 1 && all.length > 0 && migrated.length === 0 ? <Button disabled={store.busy !== undefined} onClick={() => { void store.migrate(all) }}>{fill(t('homeMigrateEverything'), { n: all.length })}</Button> : null}
          </div>
          <div className="hf-panel">{found.map(harness => <HarnessLine key={harness.source} t={t} harness={harness} store={store} go={go} />)}</div>
          {missing.length > 0 ? <p className="hf-faint" style={{ margin: '8px 14px 0' }}>{fill(t('homeNothingFrom'), { names: missing.map(harness => harness.label).join(t('listSeparator')) })}</p> : null}
        </>
      ) : (
        <Empty icon="puzzle" title={t('homeEmptyTitle')} actions={<Button variant="primary" icon="download" onClick={() => { go({ kind: 'get' }) }}>{t('navGet')}</Button>}>{t('homeEmptyText')}</Empty>
      )}

      <div className="hf-section-line">{t('homeMore')}</div>
      <div className="hf-panel">
        <button type="button" className="hf-line hf-line-button" onClick={() => { go({ kind: 'get' }) }}>
          <Icon name="download" /><span className="hf-line-main"><span className="hf-line-title">{t('navGet')}</span><span className="hf-line-text">{t('homeGetText')}</span></span><Icon name="chevron" />
        </button>
        <button type="button" className="hf-line hf-line-button" onClick={() => { go({ kind: 'sessions' }) }}>
          <Icon name="chat" /><span className="hf-line-main"><span className="hf-line-title">{t('menuSessions')}</span><span className="hf-line-text">{t('homeSessionsText')}</span></span><Icon name="chevron" />
        </button>
      </div>
    </>
  )
}
