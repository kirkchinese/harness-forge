/**
 * The page's building blocks: buttons, switches, menus, dialogs, notices and icons. DSH has components of its own
 * (`dsh-client-ui-primitives`), but their package layout and props change between the versions one build supports, so
 * these are small ones with the measures of DSH 0.4's Plugins page, coloured by DSH's theme tokens (`styles.ts`).
 * @module @kirkchinese/harness-forge/client
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

const ICONS = {
  home: <path d="M2.8 7.2 8 2.9l5.2 4.3V13H9.9V9.6H6.1V13H2.8z" />,
  search: <><circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3 3" /></>,
  refresh: <path d="M13 3v3.3H9.7M12.8 6.3A5.1 5.1 0 1 0 13 9" />,
  plus: <path d="M8 3.2v9.6M3.2 8h9.6" />,
  chevron: <path d="m6 3.6 4.4 4.4L6 12.4" />,
  back: <path d="M9.8 3.6 5.4 8l4.4 4.4" />,
  down: <path d="m3.6 6 4.4 4.4L12.4 6" />,
  up: <path d="M3.6 10 8 5.6l4.4 4.4" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  check: <path d="m3.4 8.4 3 3 6.2-6.9" />,
  alert: <><path d="M8 2.7 14 13H2z" /><path d="M8 6.7v2.8M8 11.2v.1" /></>,
  info: <><circle cx="8" cy="8" r="5.4" /><path d="M8 7.4v3.4M8 5.1v.1" /></>,
  external: <path d="M9.6 3H13v3.4M13 3 7.6 8.4M11.2 9.6V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5.8a1 1 0 0 1 1-1h2.4" />,
  copy: <><rect x="5.4" y="5.4" width="7.6" height="7.6" rx="1.4" /><path d="M10.6 5.2V4.4A1.4 1.4 0 0 0 9.2 3H4.4A1.4 1.4 0 0 0 3 4.4v4.8a1.4 1.4 0 0 0 1.4 1.4h.8" /></>,
  trash: <path d="M3 4.6h10M6.4 4.4V3h3.2v1.4M4.3 4.6 4.9 13h6.2l.6-8.4M6.8 7v3.6M9.2 7v3.6" />,
  folder: <path d="M2.6 4.4a1 1 0 0 1 1-1h2.7l1.3 1.5h4.8a1 1 0 0 1 1 1v5.7a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1z" />,
  download: <path d="M8 2.8v7M5.2 7.2 8 10l2.8-2.8M3 13h10" />,
  spark: <path d="M8 2.4 9.4 6.6 13.6 8 9.4 9.4 8 13.6 6.6 9.4 2.4 8l4.2-1.4z" />,
  gear: <><circle cx="8" cy="8" r="2" /><path d="M8 2.4v1.7M8 11.9v1.7M2.4 8h1.7M11.9 8h1.7M4 4l1.2 1.2M10.8 10.8 12 12M12 4l-1.2 1.2M5.2 10.8 4 12" /></>,
  pulse: <path d="M2 8.6h2.6L6.4 4l3 8 1.8-3.4H14" />,
  chat: <path d="M3 4.2a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5.4a1 1 0 0 1-1 1H8l-2.8 2.2v-2.2H4a1 1 0 0 1-1-1z" />,
  puzzle: <path d="M6.2 3.6a1.4 1.4 0 0 1 2.8 0v.8h2.6v2.7h.7a1.4 1.4 0 0 1 0 2.8h-.7v2.7H3.4V9.9h.8a1.4 1.4 0 0 0 0-2.8h-.8V4.4h2.8z" />,
  lock: <><rect x="3.8" y="7" width="8.4" height="6" rx="1.2" /><path d="M5.6 6.8V5.2a2.4 2.4 0 0 1 4.8 0v1.6" /></>,
  skill: <path d="M8 4.4C6.6 3.4 4.8 3 2.8 3v9c2 0 3.8.4 5.2 1.4 1.4-1 3.2-1.4 5.2-1.4V3c-2 0-3.8.4-5.2 1.4zM8 4.4v9" />,
  command: <path d="M10.4 2.8 5.6 13.2" />,
  agent: <><rect x="3" y="5.2" width="10" height="7.2" rx="2" /><path d="M8 5V2.8M6.2 8.4v.9M9.8 8.4v.9" /></>,
  hooks: <path d="M9.2 2.4 4 9h3.6l-.8 4.6L12 7H8.4z" />,
  mcp: <path d="M6 2.8v3M10 2.8v3M4.4 5.8h7.2v2a3.6 3.6 0 0 1-7.2 0zM8 11.4v2" />,
  code: <path d="M5.4 4.4 2.2 8l3.2 3.6M10.6 4.4 13.8 8l-3.2 3.6" />,
  ui: <><rect x="2.6" y="3.4" width="10.8" height="9.2" rx="1.4" /><path d="M2.6 6.2h10.8" /></>,
} as const

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }): JSX.Element {
  return <svg className="hf-icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[name]}</svg>
}

/** Three dots, the "more actions" sign. */
function Dots(): JSX.Element {
  return <svg className="hf-icon" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden><circle cx="3.6" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.4" cy="8" r="1.2" /></svg>
}

const KIND_ICON: Readonly<Record<string, IconName>> = { skill: 'skill', command: 'command', agent: 'agent', hooks: 'hooks', mcp: 'mcp', code: 'code', ui: 'ui', settings: 'gear', other: 'puzzle' }

export function KindIcon({ kind }: { kind: string }): JSX.Element {
  return <Icon name={KIND_ICON[kind] ?? 'puzzle'} />
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: 'default' | 'primary' | 'ghost' | 'danger'
  readonly icon?: IconName
  /** Shows a spinner and refuses clicks; the label stays, so the button keeps its width. */
  readonly working?: boolean
}

export function Button({ variant = 'default', icon, working = false, children, className, disabled, type = 'button', ...rest }: ButtonProps): JSX.Element {
  return (
    <button type={type} className={`hf-button${className !== undefined ? ` ${className}` : ''}`} data-variant={variant} disabled={disabled === true || working} aria-busy={working || undefined} {...rest}>
      {working ? <span className="hf-spinner" aria-hidden /> : icon !== undefined ? <Icon name={icon} /> : null}
      {children}
    </button>
  )
}

/** A button of an icon alone; `label` is its name and its tooltip. */
export function IconButton({ icon, label, ...rest }: Omit<ButtonProps, 'children' | 'icon'> & { readonly icon: IconName; readonly label: string }): JSX.Element {
  return <Button {...rest} variant={rest.variant ?? 'ghost'} className="hf-icon-button" aria-label={label} title={label} icon={icon} />
}

export function Switch({ checked, label, disabled = false, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }): JSX.Element {
  return <button type="button" className="hf-switch" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => { onChange(!checked) }} />
}

export function SearchField({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (value: string) => void }): JSX.Element {
  return (
    <div className="hf-search">
      <Icon name="search" />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(event) => { onChange(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Escape' && value.length > 0) { event.stopPropagation(); onChange('') } }} />
    </div>
  )
}

export type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'bad'

export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }): JSX.Element {
  return <span className="hf-badge" data-tone={tone} title={title}>{children}</span>
}

export function Dot({ tone, label }: { tone: Tone; label?: string }): JSX.Element {
  return <span className="hf-status-dot" data-tone={tone} {...(label !== undefined ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': true })} />
}

/**
 * Choices of which one is active, as DSH's segmented controls look; a tab list to assistive technology, which the
 * arrow keys move through (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/). A count may be a number or a text ("20+").
 */
export function Segmented<T extends string>({ value, options, label, onChange }: { value: T; options: ReadonlyArray<{ readonly value: T; readonly label: string; readonly count?: number | string | undefined }>; label: string; onChange: (value: T) => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const step = (by: number): void => {
    const index = (options.findIndex(option => option.value === value) + by + options.length) % options.length
    onChange(options[index]!.value)
    box.current?.querySelectorAll<HTMLElement>('[role=tab]')[index]?.focus()
  }
  return (
    <div ref={box} className="hf-segmented" role="tablist" aria-label={label} onKeyDown={(event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); step(event.key === 'ArrowRight' ? 1 : -1) }
    }}>
      {options.map(option => (
        <button key={option.value} type="button" role="tab" aria-selected={option.value === value} tabIndex={option.value === value ? 0 : -1} onClick={() => { onChange(option.value) }}>
          {option.label}{option.count !== undefined && option.count !== 0 ? <span className="hf-count">{option.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

const TONE_ICON: Readonly<Record<Tone, IconName>> = { neutral: 'info', info: 'info', ok: 'check', warn: 'alert', bad: 'alert' }

/** A message in the page, with what can be done about it at its end. */
export function Callout({ tone = 'neutral', title, children, actions, onClose, closeLabel }: { tone?: Tone; title?: string; children?: ReactNode; actions?: ReactNode; onClose?: () => void; closeLabel?: string }): JSX.Element {
  return (
    <div className="hf-callout" data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>
      <Icon name={TONE_ICON[tone]} />
      <div className="hf-callout-text">
        {title !== undefined ? <div className="hf-callout-title">{title}</div> : null}
        {children}
      </div>
      {actions !== undefined ? <div className="hf-actions">{actions}</div> : null}
      {onClose !== undefined ? <IconButton icon="close" label={closeLabel ?? ''} onClick={onClose} /> : null}
    </div>
  )
}

export function Empty({ icon = 'puzzle', title, children, actions }: { icon?: IconName; title: string; children?: ReactNode; actions?: ReactNode }): JSX.Element {
  return (
    <div className="hf-blank">
      <span className="hf-blank-icon"><Icon name={icon} size={22} /></span>
      <div className="hf-blank-title">{title}</div>
      {children !== undefined ? <div className="hf-blank-text">{children}</div> : null}
      {actions !== undefined ? <div className="hf-actions">{actions}</div> : null}
    </div>
  )
}

export function Progress({ done, total, label }: { done: number; total: number; label: string }): JSX.Element {
  return (
    <div className="hf-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <span style={{ width: `${String(total === 0 ? 0 : Math.round((done / total) * 100))}%` }} />
    </div>
  )
}

/** Grey lines where rows will be, so the page doesn't jump when they come. */
export function Skeleton({ rows = 6 }: { rows?: number }): JSX.Element {
  return <div className="hf-skeleton" aria-hidden>{Array.from({ length: rows }, (_, index) => <span key={index} style={{ width: `${String(88 - ((index * 17) % 40))}%` }} />)}</div>
}

export interface MenuItem {
  readonly label: string
  readonly icon?: IconName
  readonly danger?: boolean
  readonly disabled?: boolean
  /** A link opens in a new tab instead of running `onPick`. */
  readonly href?: string
  readonly onPick?: () => void
}

/** A menu behind a button. Arrow keys move, Escape and a click elsewhere close it, and focus returns to the button. */
export function Menu({ label, items, trigger }: { label: string; items: readonly MenuItem[]; trigger?: ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    box.current?.querySelector<HTMLElement>('[role=menuitem]:not([aria-disabled=true])')?.focus()
    const away = (event: Event): void => { if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => { document.removeEventListener('pointerdown', away) }
  }, [open])
  const close = (): void => { setOpen(false); button.current?.focus() }
  const move = (step: number): void => {
    const all = [...box.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []]
    all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus()
  }
  return (
    <div ref={box} className="hf-menu-box" onKeyDown={(event) => {
      if (!open) return
      if (event.key === 'Escape') { event.stopPropagation(); close() }
      if (event.key === 'ArrowDown') { event.preventDefault(); move(1) }
      if (event.key === 'ArrowUp') { event.preventDefault(); move(-1) }
      if (event.key === 'Tab') setOpen(false)
    }}>
      <button ref={button} type="button" className={`hf-button${trigger === undefined ? ' hf-icon-button' : ''}`} data-variant={trigger === undefined ? 'ghost' : 'default'} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={trigger === undefined ? label : undefined} onClick={() => { setOpen(value => !value) }}>{trigger ?? <Dots />}</button>
      {open ? (
        <div className="hf-menu-list" role="menu" aria-label={label}>
          {items.map(item => item.href !== undefined
            ? <a key={item.label} role="menuitem" tabIndex={-1} className="hf-menu-row" href={item.href} target="_blank" rel="noreferrer" onClick={close}>{item.icon !== undefined ? <Icon name={item.icon} /> : null}{item.label}</a>
            : <button key={item.label} type="button" role="menuitem" tabIndex={-1} className="hf-menu-row" data-danger={item.danger} aria-disabled={item.disabled} onClick={() => { if (item.disabled === true) return; close(); item.onPick?.() }}>{item.icon !== undefined ? <Icon name={item.icon} /> : null}{item.label}</button>)}
        </div>
      ) : null}
    </div>
  )
}

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/**
 * A dialog over the page. Focus moves into it, stays there and returns; Escape and the backdrop close it, unless it is
 * `busy`. It is drawn inside the page (not in a portal), so DSH's own dialogs stay above it.
 */
export function Modal({ title, children, footer, onClose, closeLabel, busy = false, wide = false }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; closeLabel: string; busy?: boolean; wide?: boolean }): JSX.Element {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => { before?.focus?.() }
  }, [])
  return (
    <div className="hf-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <div ref={panel} className="hf-modal" data-wide={wide} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() }
        if (event.key !== 'Tab') return
        const all = [...panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []]
        const first = all[0]
        const last = all[all.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }}>
        <div className="hf-modal-head">
          <h2 id={id}>{title}</h2>
          <IconButton icon="close" label={closeLabel} disabled={busy} onClick={onClose} />
        </div>
        <div className="hf-modal-body">{children}</div>
        {footer !== undefined ? <div className="hf-modal-foot">{footer}</div> : null}
      </div>
    </div>
  )
}

interface ToastEntry {
  readonly id: number
  readonly tone: Tone
  readonly text: string
}

export type Say = (text: string, tone?: Tone) => void

const ToastContext = createContext<Say>(() => undefined)

/** Say something at the foot of the page: done or failed. A failure stays until it is closed. */
export function useToast(): Say {
  return useContext(ToastContext)
}

/** How long a message that is not a failure stays. */
const TOAST_MS = 6000

export function Toasts({ children, closeLabel }: { children: ReactNode; closeLabel: string }): JSX.Element {
  const [entries, setEntries] = useState<readonly ToastEntry[]>([])
  const next = useRef(1)
  const drop = useCallback((id: number): void => { setEntries(current => current.filter(entry => entry.id !== id)) }, [])
  const say = useCallback<Say>((text, tone = 'ok') => {
    const id = next.current++
    // The same words twice are one message, shown again.
    setEntries(current => [...current.filter(entry => entry.text !== text), { id, tone, text }].slice(-3))
    if (tone !== 'bad') setTimeout(() => { drop(id) }, TOAST_MS)
  }, [drop])
  const value = useMemo(() => say, [say])
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="hf-toasts" aria-live="polite">
        {entries.map(entry => (
          <div key={entry.id} className="hf-toast" data-tone={entry.tone} role={entry.tone === 'bad' ? 'alert' : 'status'}>
            <Icon name={TONE_ICON[entry.tone]} /><span>{entry.text}</span><IconButton icon="close" label={closeLabel} onClick={() => { drop(entry.id) }} />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
