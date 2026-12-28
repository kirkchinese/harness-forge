/**
 * `pnpm live`: the live matrix (`live-matrix.ts`), or with `--upgrade-from <version>` the upgrade matrix
 * (`upgrade-matrix.ts`). One entry for both, since the second builds on the first.
 * @module @kirkchinese/harness-forge-testkit
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { killContainers, main } from './live-matrix.ts'
import { runUpgrade } from './upgrade-matrix.ts'

const { values } = parseArgs({
  options: {
    'upgrade-from': { type: 'string' }, 'dsh-to': { type: 'string' }, dsh: { type: 'string' }, phase: { type: 'string', multiple: true }, root: { type: 'string' },
  },
  strict: false,
})
try {
  if (typeof values['upgrade-from'] === 'string') {
    await runUpgrade({
      from: values['upgrade-from'],
      root: typeof values.root === 'string' ? values.root : join(homedir(), '.cache/hf-upg/world'),
      dsh: typeof values.dsh === 'string' ? values.dsh : undefined,
      dshTo: typeof values['dsh-to'] === 'string' ? values['dsh-to'] : undefined,
      phases: values.phase as string[] | undefined,
    })
  } else {
    await main()
  }
} catch (error: unknown) {
  console.error(error)
  process.exitCode = 1
} finally {
  killContainers()
}
