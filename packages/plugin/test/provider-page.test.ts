/**
 * What the Host tells the page about a provider Harness Forge installs (0.7): which one is being installed or
 * removed, in the overview and in its status, so a page opened meanwhile says so; what the computer lacks in both
 * languages; and the running DSH's version, for the packages DSH's Plugins page installs from npm.
 */
import { describe, expect, it, vi } from 'vitest'
import { browserProblem, desktopProblem, problemWords, type HostFacts } from '../src/providers/host-check.js'

const installs: Array<() => void> = []
vi.mock('../src/providers/install.js', async (original) => ({
  ...await original<typeof import('../src/providers/install.js')>(),
  runningDshVersion: () => '0.4.0-rc.1',
  providerHost: () => ({}),
  providerStatus: async () => ({ id: 'chrome-devtools', state: 'absent', running: false, canInstall: true, missing: 'No Chrome or Chromium was found on this computer: install one (for example the chromium package) before using browser control.' }),
  installProvider: () => new Promise((resolve) => { installs.push(() => { resolve({ application: 'restart-required', status: {} }) }) }),
}))
const { HarnessRemoteService } = await import('../src/workbench/remote.js')

function remote(): InstanceType<typeof HarnessRemoteService> {
  const service = Object.create(HarnessRemoteService.prototype) as InstanceType<typeof HarnessRemoteService>
  Object.defineProperty(service, 'forge', { value: { ctx: {}, dataRoot: '/data', follow: async () => undefined, applying: () => undefined, projects: { workspaces: async () => [] } } })
  Object.defineProperty(service, 'workbench', { value: { overview: async () => ({ harnesses: [], fetched: [], capabilities: [] }) } })
  return service
}

describe('a provider being installed', () => {
  it('is named in the overview and in its status until the installation ends', async () => {
    const service = remote()
    const installing = service.installCapability({ provider: 'chrome-devtools', agreed: true })
    await vi.waitFor(() => { expect(installs).toHaveLength(1) })
    expect(await service.overview()).toMatchObject({ dshVersion: '0.4.0-rc.1', providerChanging: { provider: 'chrome-devtools', doing: 'installing' } })
    expect(await service.providerStatus({ provider: 'chrome-devtools' })).toMatchObject({ busy: 'installing', bundle: 'harness-forge-browser-control' })
    expect(await service.providerStatus({ provider: 'cua-driver' })).not.toHaveProperty('busy')
    // DSH may build the service anew while it applies the change: the new one says so too.
    expect(await remote().overview()).toMatchObject({ providerChanging: { provider: 'chrome-devtools' } })
    installs[0]!()
    expect(await installing).toMatchObject({ application: 'restart-required' })
    expect(await service.overview()).not.toHaveProperty('providerChanging')
    expect(await service.providerStatus({ provider: 'chrome-devtools' })).not.toHaveProperty('busy')
  })

  it('says what the computer lacks in both languages', async () => {
    expect(await remote().providerStatus({ provider: 'chrome-devtools' })).toMatchObject({ missingWords: { zh: '这台电脑上没有找到 Chrome 或 Chromium：使用浏览器控制之前，请先装一个（比如 chromium 软件包）。' } })
  })
})

describe('what the computer lacks, in both languages', () => {
  const linux = (overrides: Partial<HostFacts> = {}): HostFacts => ({ platform: 'linux', env: { DISPLAY: ':0', PATH: '/usr/bin' }, exists: () => true, ...overrides })

  it('finds every sentence Harness Forge says again from its English, with the packages it names', () => {
    const sentences = [
      desktopProblem(linux({ env: {} })),
      desktopProblem(linux({ env: { WAYLAND_DISPLAY: 'wayland-0' } })),
      desktopProblem(linux({ exists: path => !path.endsWith('libXi.so.6') && !path.includes('at-spi') })),
      browserProblem(linux({ exists: () => false })),
      browserProblem(linux({ electron: true })),
    ]
    for (const sentence of sentences) {
      expect(sentence).toBeDefined()
      const words = problemWords(sentence!)
      expect(words?.en).toBe(sentence)
      expect(words?.zh).toMatch(/[\u4e00-\u9fff]/u)
    }
    expect(problemWords(sentences[2]!)?.zh).toBe('Cua Driver 需要这台电脑缺少的系统软件包：libxi6, at-spi2-core（Debian 和 Ubuntu 的包名，用你的包管理器安装）。')
  })

  it('leaves a sentence it does not say, such as the driver\'s own, to the Host\'s English', () => {
    expect(problemWords('X11 is not reachable')).toBeUndefined()
  })
})
