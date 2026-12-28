/**
 * Settings: the folders Harness Forge looks in for plugins, with what it found in each; what it adds to new sessions
 * (CLAUDE.md and Codex's AGENTS.md, each with its switch); the status line under the message box; and the folders
 * trusted here. Every change is saved at once and said in a toast.
 * @module @kirkchinese/harness-forge/client
 */
import { useCallback, useEffect, useState } from 'react'
import { call } from './typert.js'
import { usePath, useText } from './paths.js'
import { fill, messageOf, type TFn } from './shared.js'
import { STATUS_SURFACE } from './statusline.js'
import { Badge, Button, Callout, Icon, IconButton, Skeleton, Switch, useToast } from './ui.js'

interface Settings {
  readonly discoveryRoots: readonly string[]
  readonly autoDiscover: boolean
}

/** What `discover` answers, as far as Settings reads it. */
interface Discovery {
  readonly settings: Settings
  readonly plugins: ReadonlyArray<{ readonly root: string }>
  readonly marketplaces: ReadonlyArray<{ readonly root: string }>
  readonly missingRoots: readonly string[]
  readonly warnings?: ReadonlyArray<{ readonly message: string }>
  /** The folders Harness Forge looks in by itself. */
  readonly defaultRoots?: readonly string[]
}

/** Whether `path` is `folder` or inside it, with either separator. */
export function isInside(path: string, folder: string): boolean {
  const base = folder.replace(/[\\/]+$/u, '')
  return path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}\\`)
}

const trimmed = (folder: string): string => folder.replace(/[\\/]+$/u, '')

/**
 * The folders to list, and the ones put behind "N more folders": a folder Harness Forge looks in by itself that is
 * not on this computer (with every harness it knows there can be nine) is not worth a row; one the person added is.
 */
export function folderRows(roots: readonly string[], discovery: Pick<Discovery, 'missingRoots' | 'defaultRoots'>): { readonly shown: readonly string[]; readonly absent: readonly string[] } {
  const defaults = new Set((discovery.defaultRoots ?? []).map(trimmed))
  const absent = roots.filter(root => discovery.missingRoots.includes(root) && defaults.has(trimmed(root)))
  return { shown: roots.filter(root => !absent.includes(root)), absent }
}

/** What a folder holds, in words: its plugins and marketplaces, nothing, or that it is not there. */
export function folderFindings(t: TFn, folder: string, discovery: Pick<Discovery, 'plugins' | 'marketplaces' | 'missingRoots'>): { readonly text: string; readonly missing: boolean } {
  if (discovery.missingRoots.includes(folder)) return { text: t('folderMissing'), missing: true }
  const plugins = discovery.plugins.filter(plugin => isInside(plugin.root, folder)).length
  const markets = discovery.marketplaces.filter(market => isInside(market.root, folder)).length
  const words = [
    ...(plugins > 0 ? [fill(t(plugins === 1 ? 'folderPluginsOne' : 'folderPlugins'), { n: plugins })] : []),
    ...(markets > 0 ? [fill(t(markets === 1 ? 'folderMarketsOne' : 'folderMarkets'), { n: markets })] : []),
  ]
  return { text: words.length === 0 ? t('folderNothing') : words.join(' · '), missing: false }
}

function FoldersPanel({ t, onSaved }: { t: TFn; onSaved: () => void }): JSX.Element {
  const say = useToast()
  const shown = usePath()
  const shownText = useText()
  const [discovery, setDiscovery] = useState<Discovery | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const [path, setPath] = useState('')
  const [saving, setSaving] = useState(false)
  const [showAbsent, setShowAbsent] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try {
      setDiscovery(await call<Discovery>('discover'))
      setError(undefined)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const save = async (change: Partial<Settings>, message: string): Promise<boolean> => {
    setSaving(true)
    try {
      await call('saveSettings', change)
      say(message)
      await load()
      onSaved()
      return true
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
      return false
    } finally {
      setSaving(false)
    }
  }
  const roots = discovery?.settings.discoveryRoots ?? []
  const add = async (): Promise<void> => {
    const folder = path.trim()
    if (folder.length === 0) return
    if (await save({ discoveryRoots: [...roots, folder] }, fill(t('folderAdded'), { folder }))) {
      setPath('')
      setAdding(false)
    }
  }

  return (
    <section>
      <div className="hf-section-line">{t('discoveryRoots')}</div>
      <p className="hf-faint hf-section-lead">{t('discoveryRootsHint')}</p>
      {error !== undefined ? <Callout tone="bad" actions={<Button onClick={() => { void load() }}>{t('retry')}</Button>}>{error}</Callout> : null}
      {discovery === undefined && error === undefined ? <Skeleton rows={3} /> : discovery === undefined ? null : (
        <div className="hf-panel">
          {(() => {
            const { shown: listed, absent } = folderRows(roots, discovery)
            const line = (root: string): JSX.Element => {
              const found = folderFindings(t, root, discovery)
              return (
                <div key={root} className="hf-line" data-missing={found.missing}>
                  <Icon name="folder" />
                  <div className="hf-line-main">
                    <div className="hf-line-title"><span className="hf-mono">{shown(root)}</span></div>
                    <div className={found.missing ? 'hf-faint' : 'hf-line-text'}>{found.text}</div>
                  </div>
                  <IconButton icon="trash" label={fill(t('folderRemove'), { folder: shown(root) })} disabled={saving || roots.length === 1} onClick={() => { void save({ discoveryRoots: roots.filter(value => value !== root) }, fill(t('folderRemoved'), { folder: shown(root) })) }} />
                </div>
              )
            }
            return (
              <>
                {listed.map(line)}
                {absent.length > 0 ? (
                  <button type="button" className="hf-line hf-line-button" aria-expanded={showAbsent} onClick={() => { setShowAbsent(value => !value) }}>
                    <Icon name={showAbsent ? 'up' : 'down'} />
                    <span className="hf-line-main"><span className="hf-line-text">{fill(t(absent.length === 1 ? 'folderMoreOne' : 'folderMore'), { n: absent.length })}</span></span>
                  </button>
                ) : null}
                {showAbsent ? absent.map(line) : null}
              </>
            )
          })()}
          {adding ? (
            <form className="hf-line" onSubmit={(event) => { event.preventDefault(); void add() }}>
              <Icon name="plus" />
              <input className="hf-input hf-mono" value={path} autoFocus spellCheck={false} placeholder="~/projects/plugins" aria-label={t('folderAddLabel')} onChange={(event) => { setPath(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setAdding(false) } }} />
              <Button type="submit" variant="primary" working={saving} disabled={path.trim().length === 0}>{t('manualAdd')}</Button>
              <Button variant="ghost" disabled={saving} onClick={() => { setAdding(false); setPath('') }}>{t('cancel')}</Button>
            </form>
          ) : (
            <button type="button" className="hf-line hf-line-button" onClick={() => { setAdding(true) }}>
              <Icon name="plus" /><span className="hf-line-main"><span className="hf-line-title">{t('folderAdd')}</span></span>
            </button>
          )}
          <div className="hf-line">
            <div className="hf-line-main"><div className="hf-line-title">{t('autoDiscover')}</div><div className="hf-line-text">{t('autoDiscoverHint')}</div></div>
            <Switch checked={discovery.settings.autoDiscover} label={t('autoDiscover')} disabled={saving} onChange={(next) => { void save({ autoDiscover: next }, t(next ? 'autoDiscoverOn' : 'autoDiscoverOff')) }} />
          </div>
        </div>
      )}
      {(discovery?.warnings ?? []).length > 0 ? <Callout tone="warn" title={t('discoverySkippedTitle')}>{discovery!.warnings!.map(warning => <div key={warning.message}>{shownText(warning.message)}</div>)}</Callout> : null}
    </section>
  )
}

interface ContextFile {
  readonly path: string
  readonly bytes: number
}

interface InstructionSourceStatus {
  readonly enabled: boolean
  readonly files: readonly ContextFile[]
}

interface CodexInstructionStatus extends InstructionSourceStatus {
  readonly mountedByImport: boolean
  readonly file?: ContextFile
}

export interface ContextStatus {
  readonly active: boolean
  readonly yieldingTo?: string
  readonly files: readonly ContextFile[]
  /** Files DSH loads itself, so Harness Forge does not add them again. */
  readonly hostFiles?: readonly ContextFile[]
  readonly claude?: InstructionSourceStatus
  readonly codex?: CodexInstructionStatus
  /** Set when reading stopped at a limit: why, and where. */
  readonly stopped?: string
  /** The text other harnesses add to every session (GEMINI.md, Kimi's system prompt, Cursor rules…), each a part of its plugin. */
  readonly added?: ReadonlyArray<ContextFile & { readonly partId: string }>
}

/** The files the plugins and other agents add: no switch here, each is a part switched on its plugin's page. */
function AddedRow({ t, added }: { t: TFn; added: readonly ContextFile[] }): JSX.Element | null {
  if (added.length === 0) return null
  return (
    <div className="hf-line">
      <div className="hf-line-main">
        <div className="hf-line-title">{t('contextAddedTitle')}</div>
        <div className="hf-line-text">{t('contextAddedHint')}</div>
        <Files label={t('contextActive')} files={added} />
      </div>
    </div>
  )
}

/** Files under a line: which ones, as `~/…`. */
function Files({ label, files }: { label: string; files: readonly ContextFile[] }): JSX.Element | null {
  const shown = usePath()
  if (files.length === 0) return null
  return <div className="hf-files"><span className="hf-faint">{label}</span>{files.map(file => <div key={file.path} className="hf-mono">{shown(file.path)}</div>)}</div>
}

/** CLAUDE.md and Codex's AGENTS.md as rows, each with its own switch and the files it adds. */
export function InstructionRows({ t, status, busy = false, onToggle }: { t: TFn; status: ContextStatus; busy?: boolean; onToggle: (next: { readonly claude: boolean; readonly codex: boolean }) => void }): JSX.Element {
  const shown = usePath()
  const hostFiles = status.hostFiles ?? []
  const added = status.added ?? []
  if (status.yieldingTo !== undefined) return <div className="hf-panel"><div className="hf-line"><div className="hf-line-text">{fill(t('contextYielding'), { name: status.yieldingTo })}</div></div></div>
  if (!status.active) return <div className="hf-panel"><div className="hf-line"><div className="hf-line-text">{t('contextOff')}</div></div></div>
  if (status.claude === undefined || status.codex === undefined) {
    return (
      <div className="hf-panel">
        <div className="hf-line">
          <div className="hf-line-main">
            {status.files.length === added.length && hostFiles.length === 0 ? <div className="hf-line-text">{t('contextNone')}</div> : null}
            <Files label={t('contextActive')} files={status.files.filter(file => !added.some(entry => entry.path === file.path))} />
            <Files label={t('contextHost')} files={hostFiles} />
          </div>
        </div>
        <AddedRow t={t} added={added} />
      </div>
    )
  }
  const { claude, codex } = status
  return (
    <div className="hf-panel">
      <div className="hf-line">
        <div className="hf-line-main">
          <div className="hf-line-title">{t('contextClaudeSwitch')}</div>
          <div className="hf-line-text">{t('contextClaudeHint')}</div>
          {!claude.enabled ? <div className="hf-reason">{t('contextClaudeOff')}</div> : claude.files.length === 0 && hostFiles.length === 0 ? <div className="hf-reason">{t('contextClaudeNone')}</div> : null}
          {claude.enabled ? <><Files label={t('contextActive')} files={claude.files} /><Files label={t('contextHost')} files={hostFiles} /></> : null}
        </div>
        <Switch checked={claude.enabled} label={t('contextClaudeSwitch')} disabled={busy} onChange={(next) => { onToggle({ claude: next, codex: codex.enabled }) }} />
      </div>
      <div className="hf-line">
        <div className="hf-line-main">
          <div className="hf-line-title">{t('contextCodexSwitch')}</div>
          <div className="hf-line-text">{t('contextCodexHint')}</div>
          {!codex.enabled
            ? <div className="hf-reason">{t(codex.mountedByImport ? 'contextCodexOffImported' : 'contextCodexOff')}</div>
            : codex.mountedByImport
              ? <div className="hf-files"><span className="hf-faint">{t('contextCodexImported')}</span>{codex.file !== undefined ? <div className="hf-mono">{shown(codex.file.path)}</div> : null}</div>
              : codex.files.length > 0 ? <Files label={t('contextActive')} files={codex.files} /> : <div className="hf-reason">{t('contextCodexNone')}</div>}
        </div>
        <Switch checked={codex.enabled} label={t('contextCodexSwitch')} disabled={busy} onChange={(next) => { onToggle({ claude: claude.enabled, codex: next }) }} />
      </div>
      <AddedRow t={t} added={added} />
    </div>
  )
}

function InstructionsPanel({ t }: { t: TFn }): JSX.Element | null {
  const say = useToast()
  const [status, setStatus] = useState<ContextStatus | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const load = useCallback(async (): Promise<void> => {
    try {
      setStatus(await call<ContextStatus>('contextStatus'))
      setError(undefined)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const toggle = async (instructions: { readonly claude: boolean; readonly codex: boolean }): Promise<void> => {
    setBusy(true)
    try {
      await call('saveSettings', { instructions })
      say(t('savedForNewSessions'))
      await load()
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="hf-section-line">{t('contextTitle')}</div>
      <p className="hf-faint hf-section-lead">{t('contextLead')}</p>
      {error !== undefined ? <Callout tone="bad">{error}</Callout> : null}
      {status?.stopped !== undefined ? <Callout tone="warn">{status.stopped}</Callout> : null}
      {status === undefined ? (error === undefined ? <Skeleton rows={2} /> : null) : <InstructionRows t={t} status={status} busy={busy} onToggle={(next) => { void toggle(next) }} />}
    </section>
  )
}

/** What the status line row answers here (`StatusSnapshot` in statusline/service.ts). */
export interface StatusLineState {
  readonly state: 'none' | 'off' | 'adapter' | 'shown'
  readonly source?: { readonly name: string; readonly origin: 'settings' | 'plugin'; readonly command: string }
  /** The adapter that draws the line instead. */
  readonly adapter?: string
}

/** The status line's row: what draws it now, with its switch while Harness Forge can draw it. */
export function StatusLineRow({ t, enabled, line, busy = false, onToggle }: { t: TFn; enabled: boolean; line: StatusLineState | undefined; busy?: boolean; onToggle: (next: boolean) => void }): JSX.Element {
  if (line === undefined) return <div className="hf-panel"><div className="hf-line"><div className="hf-line-text">{t('statusLineRowOff')}</div></div></div>
  const { source } = line
  return (
    <div className="hf-panel">
      <div className="hf-line">
        <div className="hf-line-main">
          <div className="hf-line-title">{t('statusLineToggle')}</div>
          <div className="hf-line-text">
            {source !== undefined
              ? <>{fill(t('statusLineCommandFrom'), { name: source.origin === 'settings' ? t('statusLineFromSettings') : source.name })} <span className="hf-mono">{source.command}</span></>
              : line.state === 'adapter' ? fill(t('statusLineByAdapter'), { name: line.adapter ?? '' }) : t(line.state === 'off' ? 'statusLineOff' : 'statusLineNone')}
          </div>
        </div>
        {line.state === 'adapter' ? null : <Switch checked={enabled} label={t('statusLineToggle')} disabled={busy} onChange={onToggle} />}
      </div>
    </div>
  )
}

function StatusLinePanel({ t }: { t: TFn }): JSX.Element {
  const say = useToast()
  const [state, setState] = useState<{ readonly enabled: boolean; readonly line: StatusLineState | undefined } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const load = useCallback(async (): Promise<void> => {
    try {
      const { statusLine } = await call<{ statusLine?: boolean }>('settings')
      // No answer: the status line row is switched off in DSH.
      const line = await call<StatusLineState>('adapterRead', { adapter: STATUS_SURFACE, session: '' }).catch(() => undefined)
      setState({ enabled: statusLine !== false, line })
      setError(undefined)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const toggle = async (statusLine: boolean): Promise<void> => {
    setBusy(true)
    try {
      await call('saveSettings', { statusLine })
      await load()
      say(t(statusLine ? 'statusLineSwitchedOn' : 'statusLineSwitchedOff'))
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="hf-section-line">{t('statusLineTitle')}</div>
      <p className="hf-faint hf-section-lead">{t('statusLineLead')}</p>
      {error !== undefined ? <Callout tone="bad">{error}</Callout> : null}
      {state === undefined ? (error === undefined ? <Skeleton rows={1} /> : null) : <StatusLineRow t={t} {...state} busy={busy} onToggle={(next) => { void toggle(next) }} />}
    </section>
  )
}

interface TrustRecord {
  readonly workspace: string
  readonly trusted: boolean
  readonly sources: readonly string[]
  readonly dismissed: boolean
  readonly trustedAt?: string
  readonly dismissedAt?: string
}

/** Product names; not translated. */
const TRUST_SOURCE: Readonly<Record<string, string>> = { 'claude-code': 'Claude Code', codex: 'Codex', forge: 'Harness Forge' }

/** The workspaces trusted here or dismissed with "Not now", each reversible. */
function TrustPanel({ t, onChanged }: { t: TFn; onChanged: () => void }): JSX.Element {
  const say = useToast()
  const shown = usePath()
  const [records, setRecords] = useState<readonly TrustRecord[] | undefined>(undefined)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  /** The last decision whose withdrawal failed for some parts: they are still live, and deciding again retries. */
  const [stillLive, setStillLive] = useState<{ readonly workspace: string; readonly trusted: boolean; readonly parts: readonly string[] } | undefined>(undefined)

  const load = useCallback(async (): Promise<void> => {
    try {
      setRecords((await call<{ workspaces: TrustRecord[] }>('trustDecisions')).workspaces)
      setError(undefined)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const decide = async (workspace: string, trusted: boolean): Promise<void> => {
    setBusy(workspace)
    setStillLive(undefined)
    try {
      const result = await call<{ stillLive: ReadonlyArray<{ readonly componentId: string; readonly reason: string }> }>('trustWorkspace', { cwd: workspace, trusted })
      if (result.stillLive.length > 0) setStillLive({ workspace, trusted, parts: result.stillLive.map(part => `${part.componentId}: ${part.reason}`) })
      else say(fill(t(trusted ? 'trustGranted' : 'trustRevoked'), { folder: shown(workspace) }))
      await load()
      onChanged()
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <section aria-label={t('trustSettingsTitle')}>
      <div className="hf-section-line">{t('trustSettingsTitle')}</div>
      <p className="hf-faint hf-section-lead">{t('trustSettingsLead')}</p>
      {error !== undefined ? <Callout tone="bad">{error}</Callout> : null}
      {stillLive !== undefined ? <Callout tone="bad" actions={<Button disabled={busy !== undefined} onClick={() => { void decide(stillLive.workspace, stillLive.trusted) }}>{t('trustRetry')}</Button>}>{fill(t('trustStillLive'), { list: stillLive.parts.join('; ') })}</Callout> : null}
      {records === undefined ? (error === undefined ? <Skeleton rows={2} /> : null) : (
        <div className="hf-panel">
          {records.length === 0 ? <div className="hf-line"><div className="hf-line-text">{t('trustSettingsNone')}</div></div> : records.map((record) => {
            const others = record.sources.filter(source => source !== 'forge').map(source => TRUST_SOURCE[source] ?? source)
            return (
              <div key={record.workspace} className="hf-line">
                <Icon name={record.trusted ? 'lock' : 'folder'} />
                <div className="hf-line-main">
                  <div className="hf-line-title"><span className="hf-mono">{shown(record.workspace)}</span></div>
                  <div className="hf-line-text">
                    {record.trusted ? t('trustStateTrusted') : record.dismissed ? t('trustStateDismissed') : t('trustStateUndecided')}
                    {others.length > 0 ? ` · ${fill(t('trustAlsoBy'), { list: others.join(', ') })}` : ''}
                  </div>
                </div>
                {record.sources.includes('forge')
                  ? <div className="hf-actions"><Button working={busy === record.workspace} disabled={busy !== undefined} onClick={() => { void decide(record.workspace, false) }}>{t('trustRevoke')}</Button></div>
                  : record.trusted ? null : <div className="hf-actions"><Button working={busy === record.workspace} disabled={busy !== undefined} onClick={() => { void decide(record.workspace, true) }}>{t('trustButton')}</Button></div>}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

export function SettingsView({ t, onSaved }: { t: TFn; onSaved: () => void }): JSX.Element {
  return (
    <>
      <h2 className="hf-view-title" tabIndex={-1}>{t('menuSettings')}</h2>
      <p className="hf-view-lead">{t('settingsLead')}</p>
      <FoldersPanel t={t} onSaved={onSaved} />
      <InstructionsPanel t={t} />
      <StatusLinePanel t={t} />
      <TrustPanel t={t} onChanged={onSaved} />
    </>
  )
}
