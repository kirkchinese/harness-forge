/**
 * The Configure form of a plugin's `userConfig` options, generated from what
 * the plugin declares: each option's title, its description beneath it
 * ("Each option appears in a dialog with its `title` as the label and its
 * `description` beneath it", https://code.claude.com/docs/en/plugins/components.md),
 * its type, default and whether it is required. A sensitive option is a
 * masked field that never shows its value: it says whether one is set, and
 * an empty field keeps it. Saving mounts the parts that use the options
 * again (`configurePlugin`). It opens as a dialog over the page.
 * @module @kirkchinese/harness-forge/client
 */
import { useEffect, useState } from 'react'
import { call } from './typert.js'
import { fill, messageOf, type TFn } from './shared.js'
import { Button, Callout, Modal, Skeleton } from './ui.js'

/** One option as `pluginConfig` answers. */
export interface ConfigOption {
  readonly key: string
  readonly type: 'string' | 'number' | 'boolean' | 'directory' | 'file'
  readonly title: string
  readonly description: string
  readonly required: boolean
  readonly sensitive: boolean
  readonly default?: string | number | boolean | readonly string[]
  readonly options?: readonly string[]
  readonly multiple?: boolean
  readonly min?: number
  readonly max?: number
  readonly set: boolean
  readonly value?: string | number | boolean | readonly string[]
}

/** What the form holds per option: text as typed, a box ticked, or choices picked. */
type Draft = string | boolean | readonly string[]

function draftOf(option: ConfigOption): Draft {
  const value = option.sensitive ? undefined : option.value
  if (option.type === 'boolean') return value === true || (value === undefined && option.default === true)
  if (option.multiple === true) return Array.isArray(value) ? value : []
  return value === undefined ? '' : String(value)
}

/**
 * The values to send: every option whose field changed, a sensitive one only when something was typed (or it was
 * cleared), a list typed one per line.
 */
export function changedValues(options: readonly ConfigOption[], initial: Readonly<Record<string, Draft>>, drafts: Readonly<Record<string, Draft>>, cleared: ReadonlySet<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const option of options) {
    if (cleared.has(option.key)) {
      out[option.key] = null
      continue
    }
    const draft = drafts[option.key]
    if (draft === undefined || JSON.stringify(draft) === JSON.stringify(initial[option.key])) continue
    if (option.sensitive && draft === '') continue
    out[option.key] = draft === '' ? null : draft
  }
  return out
}

/**
 * The form of one installed plugin, in a dialog; `onSaved` runs after a save, with the required options still unset.
 * `lead` replaces the words above the fields (after an install, why the form opened).
 */
export function ConfigureForm({ pluginId, name, t, lead, onSaved, onClose }: { pluginId: string; name: string; t: TFn; lead?: string; onSaved: (unset: readonly string[]) => void; onClose: () => void }): JSX.Element {
  const [options, setOptions] = useState<readonly ConfigOption[] | undefined>(undefined)
  const [initial, setInitial] = useState<Record<string, Draft>>({})
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    let live = true
    call<{ options: ConfigOption[] }>('pluginConfig', { id: pluginId }).then((result) => {
      if (!live) return
      const start = Object.fromEntries(result.options.map(option => [option.key, draftOf(option)]))
      setOptions(result.options)
      setInitial(start)
      setDrafts(start)
    }, (cause: unknown) => { if (live) setError(messageOf(cause)) })
    return () => { live = false }
  }, [pluginId])

  const save = async (): Promise<void> => {
    if (options === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const result = await call<{ unset: string[] }>('configurePlugin', { id: pluginId, values: changedValues(options, initial, drafts, cleared) })
      onSaved(result.unset)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const set = (key: string, value: Draft): void => { setDrafts(previous => ({ ...previous, [key]: value })) }
  const formId = `hf-configure-${pluginId}`

  return (
    <Modal wide title={fill(t('configureTitle'), { name })} closeLabel={t('close')} busy={busy} onClose={onClose} footer={
      <>
        <Button disabled={busy} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="primary" type="submit" form={formId} working={busy} disabled={options === undefined}>{t('configureSave')}</Button>
      </>
    }>
      <p style={{ margin: '0 0 14px' }}>{lead ?? t('configureLead')}</p>
      {options === undefined && error === undefined ? <Skeleton rows={3} /> : null}
      <form id={formId} onSubmit={(event) => { event.preventDefault(); void save() }}>
        {(options ?? []).map((option) => {
          const id = `hf-option-${pluginId}-${option.key}`
          const draft = drafts[option.key]
          const placeholder = option.sensitive
            ? (option.set && !cleared.has(option.key) ? t('configureSecretSet') : t('configureSecretUnset'))
            : option.default !== undefined ? fill(t('configureDefault'), { value: String(option.default) }) : ''
          return (
            <div key={option.key} className="hf-field">
              <label className="hf-field-label" htmlFor={id}>
                {option.title}{option.required ? <span aria-label={t('configureRequired')} title={t('configureRequired')}> *</span> : null}
                <span className="hf-faint hf-mono">{option.key}</span>
              </label>
              {option.description.length > 0 ? <div className="hf-field-hint">{option.description}</div> : null}
              {option.type === 'boolean' ? (
                <input id={id} type="checkbox" checked={draft === true} onChange={(event) => { set(option.key, event.target.checked) }} />
              ) : option.options !== undefined && option.multiple === true ? (
                <div id={id} role="group" aria-label={option.title} className="hf-actions">
                  {option.options.map(choice => (
                    <label key={choice} className="hf-check">
                      <input type="checkbox" checked={(draft as readonly string[]).includes(choice)} onChange={(event) => { set(option.key, event.target.checked ? [...draft as readonly string[], choice] : (draft as readonly string[]).filter(item => item !== choice)) }} />{choice}
                    </label>
                  ))}
                </div>
              ) : option.options !== undefined ? (
                <select id={id} className="hf-input" value={draft as string} onChange={(event) => { set(option.key, event.target.value) }}>
                  <option value="">{placeholder}</option>
                  {option.options.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                </select>
              ) : option.multiple === true ? (
                <textarea id={id} className="hf-input" rows={3} value={(draft as readonly string[]).join('\n')} placeholder={t('configureOnePerLine')} onChange={(event) => { set(option.key, event.target.value.split('\n').map(line => line.trim()).filter(line => line.length > 0)) }} />
              ) : (
                <span className="hf-field-row">
                  <input
                    id={id}
                    className="hf-input"
                    type={option.sensitive ? 'password' : option.type === 'number' ? 'number' : 'text'}
                    autoComplete={option.sensitive ? 'new-password' : 'off'}
                    value={draft as string}
                    placeholder={placeholder}
                    {...(option.min !== undefined ? { min: option.min } : {})}
                    {...(option.max !== undefined ? { max: option.max } : {})}
                    onChange={(event) => {
                      set(option.key, event.target.value)
                      if (cleared.has(option.key)) setCleared(previous => new Set([...previous].filter(key => key !== option.key)))
                    }}
                  />
                  {option.sensitive && option.set && !option.required && !cleared.has(option.key)
                    ? <Button onClick={() => { setCleared(previous => new Set([...previous, option.key])); set(option.key, '') }}>{t('configureClear')}</Button>
                    : null}
                </span>
              )}
            </div>
          )
        })}
      </form>
      {error !== undefined ? <Callout tone="bad">{error}</Callout> : null}
    </Modal>
  )
}
