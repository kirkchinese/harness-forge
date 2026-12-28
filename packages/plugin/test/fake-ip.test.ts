import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RemoteFetcher, SYSTEM_DEPS, type FetchDeps, type PinnedFetch, type Runner } from '../src/forge/remote/fetch.js'

const temporary: string[] = []
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-forge-fake-ip-'))
  temporary.push(root)
  return root
}
afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A resolver as mihomo's fake-IP DNS answers: every name with an address in 198.18.0.0/15; `mixed.test` half real. */
const FAKE: FetchDeps['lookup'] = async (host) => {
  if (host === 'mixed.test') return ['198.18.0.9', '93.184.216.34']
  if (host === 'lan.test') return ['10.0.0.5']
  const n = [...host].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 250
  return [`198.18.0.${String(n + 1)}`]
}

/** A git runner that records every call; `ls-remote` answers with one commit. */
function recordingGit(): { git: Runner; calls: Array<readonly string[]> } {
  const calls: Array<readonly string[]> = []
  return { calls, git: async (_command, args) => { calls.push(args); return args[0] === '--version' ? 'git version 2.43.0\n' : args.includes('ls-remote') ? `${'a'.repeat(40)}\tHEAD\n` : '' } }
}

function fetcherWith(deps: Partial<FetchDeps>): RemoteFetcher {
  return new RemoteFetcher(tempRoot(), { ...SYSTEM_DEPS, lookup: FAKE, ...deps })
}

describe('behind a fake-IP DNS proxy (198.18.0.0/15)', () => {
  it('lets a marketplace reach GitHub through it, and nothing else', async () => {
    const fetcher = fetcherWith({})
    const context = fetcher.context('marketplace')
    const [github] = await fetcher.addresses('github.com', context, true, new URL('https://github.com/a/b.git'))
    expect(github).toMatch(/^198\.18\./u)
    await expect(fetcher.addresses('example.org', context, true, new URL('https://example.org/x.git'))).rejects.toThrow(/fake-IP DNS proxy's address \(198\.18\.0\.0\/15 or 2001:2::\/48\).*not example\.org/u)
    await expect(fetcher.addresses('example.org', context, true)).rejects.toMatchObject({ suggestion: expect.stringMatching(/paste that source yourself, or add a DIRECT rule/u) })
    // GitHub only as itself: https on port 443.
    await expect(fetcher.addresses('github.com', context, true, new URL('http://github.com/a/b.git'))).rejects.toThrow(/fake-IP/u)
    // An address in the range written as such is no name the proxy routes: refused as before.
    await expect(fetcher.addresses('198.18.0.101', context, true)).rejects.toThrow(/may not send Harness Forge to 198\.18\.0\.101/u)
    // Fake and real answers together are not a fake-IP proxy's.
    await expect(fetcher.addresses('mixed.test', context, true)).rejects.toThrow(/may not send Harness Forge to mixed\.test \(198\.18\.0\.9\)/u)
    await expect(fetcher.addresses('lan.test', context, true)).rejects.toThrow(/local network/u)
    // What the person pasted is reached, unchecked.
    expect(await fetcher.addresses('example.org', fetcher.context('user'), false)).toHaveLength(1)
  })

  it('lets the person\'s own hosts through it on their say-so, not a marketplace\'s', async () => {
    const fetcher = fetcherWith({})
    const url = new URL('https://git.mine.example/x.git')
    expect(await fetcher.addresses('git.mine.example', fetcher.context('user', ['git.mine.example']), true, url)).toHaveLength(1)
    await expect(fetcher.addresses('git.mine.example', RemoteFetcher.as(fetcher.context('user', ['git.mine.example']), 'marketplace'), true, url)).rejects.toThrow(/fake-IP/u)
  })

  it('pins git to the proxy\'s address for GitHub, and refuses other hosts a marketplace names', async () => {
    const { git, calls } = recordingGit()
    const fetcher = fetcherWith({ git })
    const context = fetcher.context('marketplace')
    expect(await fetcher.latest({ kind: 'git', url: 'https://github.com/acme/tools.git' }, context)).toBe('a'.repeat(40))
    const [address] = await FAKE('github.com')
    expect(calls.at(-1)).toContain(`http.curloptResolve=github.com:443:${address!}`)
    expect(calls.at(-1)).toContain('http.followRedirects=false')
    const count = calls.length
    await expect(fetcher.latest({ kind: 'git', url: 'https://git.example.org/x.git' }, context)).rejects.toThrow(/fake-IP/u)
    expect(calls.length).toBe(count)
  })

  it('follows a redirect from api.github.com to codeload.github.com, each hop connecting to its own checked address', async () => {
    const hops: Array<{ url: string; address?: string }> = []
    const fetch: PinnedFetch = async (url, init) => {
      hops.push({ url, ...(init.address !== undefined ? { address: init.address } : {}) })
      if (url.startsWith('https://api.github.com/')) return new Response(null, { status: 302, headers: { location: 'https://codeload.github.com/acme/tools/tar.gz/main' } })
      if (url.startsWith('https://codeload.github.com/')) return new Response('archive', { status: 200 })
      return new Response(null, { status: 302, headers: { location: 'https://example.org/elsewhere' } })
    }
    const fetcher = fetcherWith({ fetch })
    for (const trust of ['marketplace', 'user'] as const) {
      hops.length = 0
      const bytes = await fetcher.download('https://api.github.com/repos/acme/tools/tarball/main', 1024, 10_000, fetcher.context(trust))
      expect(bytes.toString()).toBe('archive')
      expect(hops).toEqual([
        { url: 'https://api.github.com/repos/acme/tools/tarball/main', address: (await FAKE('api.github.com'))[0] },
        { url: 'https://codeload.github.com/acme/tools/tar.gz/main', address: (await FAKE('codeload.github.com'))[0] },
      ])
    }
    // A pasted download may redirect only where a fake-IP proxy is held to.
    await expect(fetcher.download('https://downloads.example.net/plugin.zip', 1024, 10_000, fetcher.context('user', ['downloads.example.net']))).rejects.toThrow(/fake-IP.*not example\.org/u)
  })

  it('tells Diagnostics when DNS answers with fake addresses', async () => {
    expect(await fetcherWith({}).network()).toMatchObject({ fakeIpDns: true })
    expect(await fetcherWith({ lookup: async () => ['140.82.112.3'] }).network()).toMatchObject({ fakeIpDns: false })
    expect(await fetcherWith({ lookup: async () => { throw new Error('offline') } }).network()).toMatchObject({ fakeIpDns: false })
  })
})

/** A resolver as a dual-stack fake-IP proxy answers: `v4` and `v6` give each name's IPv4 and IPv6 addresses. */
function dualStack(v4: (n: number) => string | undefined, v6: (n: number) => string | undefined): FetchDeps['lookup'] {
  return async (host) => {
    const n = [...host].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 250 + 1
    return [v4(n), v6(n)].filter((address): address is string => address !== undefined)
  }
}

describe('behind a fake-IP DNS proxy that answers over IPv6', () => {
  it('reaches GitHub through the benchmarking range 2001:2::/48 (sing-box\'s documented range), and nothing else', async () => {
    const fetcher = fetcherWith({ lookup: dualStack(() => undefined, n => `2001:2::${n.toString(16)}`) })
    const context = fetcher.context('marketplace')
    expect((await fetcher.addresses('github.com', context, true, new URL('https://github.com/a/b.git')))[0]).toMatch(/^2001:2::/u)
    await expect(fetcher.addresses('example.org', context, true, new URL('https://example.org/x.git'))).rejects.toThrow(/fake-IP DNS proxy's address .*2001:2::\/48.*not example\.org/u)
    expect(await fetcherWith({ lookup: dualStack(() => undefined, () => '2001:2::7') }).network()).toMatchObject({ fakeIpDns: true })
  })

  it('reaches GitHub by the IPv4 fake address when mihomo also answers from its default IPv6 range, never by that range', async () => {
    const fetcher = fetcherWith({ lookup: dualStack(n => `198.18.0.${String(n)}`, n => `fdfe:dcba:9876::${n.toString(16)}`) })
    const context = fetcher.context('marketplace')
    const addresses = await fetcher.addresses('github.com', context, true, new URL('https://github.com/a/b.git'))
    expect(addresses).toHaveLength(1)
    expect(addresses[0]).toMatch(/^198\.18\./u)
    await expect(fetcher.addresses('example.org', context, true, new URL('https://example.org/x.git'))).rejects.toThrow(/fake-IP.*not example\.org/u)
  })

  it('refuses mihomo\'s default IPv6 range alone, naming the proxy setting that fixes it', async () => {
    const fetcher = fetcherWith({ lookup: dualStack(() => undefined, n => `fdfe:dcba:9876::${n.toString(16)}`) })
    const refusal = fetcher.addresses('github.com', fetcher.context('marketplace'), true, new URL('https://github.com/a/b.git'))
    await expect(refusal).rejects.toThrow(/mihomo's default IPv6 fake-IP range \(fdfe:dcba:9876::\/64\)/u)
    await expect(refusal).rejects.toMatchObject({ suggestion: expect.stringMatching(/fake-ip-range6.*2001:2::\/48.*ipv6: false/u) })
  })

  it('still refuses a mixed answer and a real private IPv6 address', async () => {
    const context = (lookup: FetchDeps['lookup']) => { const fetcher = fetcherWith({ lookup }); return { fetcher, context: fetcher.context('marketplace') } }
    for (const answer of [['2001:2::5', '2606:4700::1'], ['fe80::1'], ['fd00::1'], ['198.18.0.5', 'fd00::1'], ['::ffff:198.18.0.5']]) {
      const { fetcher, context: marketplace } = context(async () => answer)
      await expect(fetcher.addresses('github.com', marketplace, true, new URL('https://github.com/a/b.git')), answer.join(' ')).rejects.toThrow(/may not send Harness Forge to github\.com/u)
    }
    // An address in the range written as such is no name the proxy routes.
    const { fetcher, context: marketplace } = context(FAKE)
    await expect(fetcher.addresses('2001:2::9', marketplace, true)).rejects.toThrow(/may not send Harness Forge to 2001:2::9/u)
  })
})
