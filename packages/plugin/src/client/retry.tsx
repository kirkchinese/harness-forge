/**
 * Retry: mounting a migrated part that failed to start again, without restarting DSH (`retryPart`).
 * @module @kirkchinese/harness-forge/client
 */
import { fill, type Part, type TFn } from './shared.js'

/** Whether a part failed to start, so Retry mounts it again without restarting DSH. */
export function canRetry(part: Pick<Part, 'state' | 'reasons'>): boolean {
  return part.state === 'failed' && part.reasons.some(reason => reason.code === 'setup-failed')
}

/** What `retryPart` answers: the part's outcome after. */
export interface RetryResult {
  readonly outcome: { readonly status: string; readonly message?: string } | null
}

/** What a retry tells the person: started, or why it still does not. */
export function retryMessage(result: RetryResult, name: string, t: TFn): string {
  return result.outcome?.status === 'failed'
    ? fill(t('retryFailed'), { name, reason: result.outcome.message ?? '' })
    : fill(t('retryWorked'), { name })
}
