import { describe, expect, it } from 'vitest'
import { mountRemote, type RemoteHost } from '../src/client/index.js'

/**
 * A client context as Cordis serves it to the browser half: a property it does not inject throws ("cannot get
 * property … without inject"), and `get` answers by service key. `version` decides the key the namespace is served
 * under and when: DSH 0.3 serves `remote.<namespace>` a task after `$mount` resolves and throws on `get` before.
 */
function host(version: '0.3' | '0.4'): RemoteHost {
  const namespace = { call: () => undefined }
  let served = false
  const target = {
    remote: {
      async $mount() {
        if (version === '0.4') served = true
        else setTimeout(() => { served = true }, 0)
        return async () => {}
      },
    },
    get(name: string): unknown {
      if (version === '0.4') return name === 'remote:harnessCompat' || name === 'remote.harnessCompat' ? namespace : undefined
      if (name !== 'remote.harnessCompat') return undefined
      if (!served) throw new Error(`cannot get property "${name}" without inject`)
      return namespace
    },
  }
  return new Proxy(target, {
    get(object, prop) {
      if (prop in object) return Reflect.get(object, prop)
      if (typeof prop === 'string') throw new Error(`cannot get property "${prop}" without inject`)
      return undefined
    },
  }) as RemoteHost
}

describe('the browser half\'s Remote namespace', () => {
  it('is read by its 0.4 key, and by the 0.3 key once 0.3 serves it, touching no property the context does not inject', async () => {
    for (const version of ['0.4', '0.3'] as const) await expect(mountRemote(host(version), {}), version).resolves.toHaveProperty('call')
  })
})
