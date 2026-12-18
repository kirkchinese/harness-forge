/**
 * Gemini CLI extensions: https://geminicli.com/docs/extensions/reference/#extension-format
 * @module @kirkchinese/harness-forge-core
 */
import { join } from 'node:path'
import { scanPlugin } from '../../manifest.js'
import { isFile } from '../../paths.js'
import type { Dialect } from '../types.js'

export const geminiCliDialect: Dialect = {
  id: 'gemini-cli',
  label: 'Gemini CLI',
  markers: [{ tier: 'manifest', test: directory => isFile(join(directory, 'gemini-extension.json')) }],
  scan: (root, options) => scanPlugin(root, { source: 'gemini-cli', ...options }).plugin,
}
