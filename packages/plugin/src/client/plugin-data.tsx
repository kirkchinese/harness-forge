/**
 * An installed plugin's data directory, for the Remove dialog: how much it holds, and the option to delete it.
 * @module @kirkchinese/harness-forge/client
 */
import { fill, type TFn } from './shared.js'

/** An installed plugin's data directory, as `pluginData` answers. */
export interface PluginData {
  readonly exists: boolean
  readonly bytes: number
  readonly partial: boolean
}

/**
 * A data directory's size for the Remove dialog: whole kilobytes below a megabyte (any byte rounds up to one), else
 * megabytes to one decimal; nothing is "empty", never a kilobyte.
 */
export function dataSize(bytes: number, partial: boolean, t: TFn): string {
  if (bytes === 0 && !partial) return t('sizeEmpty')
  const size = bytes < 1024 * 1024 ? fill(t('sizeKb'), { n: bytes === 0 ? 0 : Math.max(1, Math.ceil(bytes / 1024)) }) : fill(t('sizeMb'), { n: (bytes / (1024 * 1024)).toFixed(1) })
  return partial ? fill(t('sizeMore'), { size }) : size
}

/**
 * The Remove dialog's option to delete the plugin's data, as `pluginData` answers: none for a folder that is missing
 * or holds nothing, which the removal deletes anyway.
 */
export function dataOption(data: PluginData | undefined, t: TFn): string | undefined {
  if (data?.exists !== true || (data.bytes === 0 && !data.partial)) return undefined
  return fill(t('removeDeleteData'), { size: dataSize(data.bytes, data.partial, t) })
}
