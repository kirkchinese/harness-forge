/**
 * dsh-chat-import, recommended for session import: one quiet line with an Install button (asking first) that the
 * person can dismiss for good, or, once it runs, where its import is.
 * @module @kirkchinese/harness-forge/client
 */
import { useCallback, useEffect, useState } from 'react'
import { call } from './typert.js'
import { fill, messageOf, type TFn } from './shared.js'
import { Button, Empty, Icon, IconButton, Modal, useToast } from './ui.js'

export interface SessionImportStatus {
  readonly provider: 'harness-forge' | 'dsh-chat-import'
  readonly canInstall: boolean
  readonly command: string
}

/** Who imports sessions; `reload` reads it again. Undefined until known, or when the Host does not say. */
export function useSessionImport(): { status: SessionImportStatus | undefined; reload: () => Promise<SessionImportStatus | undefined> } {
  const [status, setStatus] = useState<SessionImportStatus | undefined>(undefined)
  const reload = useCallback(async (): Promise<SessionImportStatus | undefined> => {
    try {
      const value = await call<SessionImportStatus>('sessionImport')
      setStatus(value)
      return value
    } catch {
      return undefined
    }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { status, reload }
}

/** Where session import is while dsh-chat-import runs. */
export function ChatImportProvided({ t }: { t: TFn }): JSX.Element {
  return <Empty icon="chat" title={t('chatImportProvidedTitle')}>{t('chatImportProvided')}</Empty>
}

/** Where the line's dismissal is kept: in this browser, for every session. */
const DISMISSED = 'harness-forge.chat-import-dismissed'

function dismissed(): boolean {
  try {
    return globalThis.localStorage?.getItem(DISMISSED) === '1'
  } catch {
    return false
  }
}

/** The suggestion of dsh-chat-import: one line, its Install action asking first, and a way to hide it. */
export function ChatImportOffer({ t, status, reload }: { t: TFn; status: SessionImportStatus; reload: () => Promise<SessionImportStatus | undefined> }): JSX.Element | null {
  const say = useToast()
  const [hidden, setHidden] = useState(dismissed)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  if (hidden) return null

  const hide = (): void => {
    setHidden(true)
    try {
      globalThis.localStorage?.setItem(DISMISSED, '1')
    } catch {
      // Not kept: the line shows again next time.
    }
  }
  const install = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await call<{ application: string; running: boolean }>('installChatImport')
      if (result.application === 'restart-required') {
        say(t('chatImportRestart'))
        return
      }
      // The bundle loads right after the manager applies it; its service shows up a moment later.
      for (let attempt = 0; attempt < 20; attempt++) {
        if ((await reload())?.provider === 'dsh-chat-import') return
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      say(t('chatImportInstalledLater'))
    } catch (cause: unknown) {
      say(messageOf(cause), 'bad')
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <div className="hf-quiet" aria-label="dsh-chat-import" role="note">
      <Icon name="spark" />
      <span className="hf-quiet-text">
        {t('chatImportPitch')}
        {status.canInstall ? null : <span className="hf-faint"> {fill(t('chatImportCommand'), { command: status.command })}</span>}
      </span>
      {status.canInstall ? <Button variant="ghost" onClick={() => { setConfirming(true) }}>{t('chatImportInstall')}</Button> : null}
      <IconButton icon="close" label={t('chatImportDismiss')} onClick={hide} />
      {confirming ? (
        <Modal title={t('chatImportConfirm')} closeLabel={t('close')} busy={busy} onClose={() => { setConfirming(false) }} footer={
          <>
            <Button disabled={busy} onClick={() => { setConfirming(false) }}>{t('cancel')}</Button>
            <Button variant="primary" working={busy} onClick={() => { void install() }}>{t(busy ? 'chatImportInstalling' : 'chatImportInstall')}</Button>
          </>
        }>
          {t('chatImportConfirmText')}
        </Modal>
      ) : null}
    </div>
  )
}
