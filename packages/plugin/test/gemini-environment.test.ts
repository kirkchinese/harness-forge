import { sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpComponent } from '@kirkchinese/harness-forge-core'
import { mcpClientConfig } from '../src/mcp/mount.js'
import { expandGeminiEnvironment, geminiLoaderVariable, redactedEnvironment } from '../src/shared/gemini-environment.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

/** A GitHub token's shape, under a name that says nothing. */
const GITHUB_TOKEN_VALUE = `ghp_${'a'.repeat(36)}`

describe('the environment a Gemini CLI server reads', () => {
  it('leaves out what Gemini CLI treats as sensitive, by name and by value', () => {
    const kept = redactedEnvironment({
      PATH: '/bin', HOME: '/home/u', LOG_LEVEL: 'debug',
      MY_TOKEN: 'abc', API_KEY: 'k', DATABASE_URL: 'postgres://db', NOTES: GITHUB_TOKEN_VALUE,
      GEMINI_CLI_IDE_PORT: '1', GIT_CONFIG_COUNT: '1',
    })
    expect(Object.keys(kept).sort()).toEqual(['GEMINI_CLI_IDE_PORT', 'GIT_CONFIG_COUNT', 'HOME', 'LOG_LEVEL', 'PATH'])
  })

  it('keeps only the variables always allowed in a GitHub Actions run', () => {
    expect(Object.keys(redactedEnvironment({ GITHUB_SHA: 'abc', HOME: '/home/u', LOG_LEVEL: 'debug' }))).toEqual(['HOME'])
  })

  it('expands $NAME and ${NAME}, an unset one as empty text, and %NAME% only on Windows', () => {
    const env = { A: 'x', B: 'y' }
    expect(expandGeminiEnvironment('$A-${B}-$UNSET-${UNSET}', env, 'linux')).toBe('x-y--')
    expect(expandGeminiEnvironment('%A% $1 $ ${user_config.k}', env, 'linux')).toBe('%A% $1 $ ${user_config.k}')
    expect(expandGeminiEnvironment('%A%;%UNSET%', env, 'win32')).toBe('x;')
  })

  it('drops the variables that change how a program loads, whatever their case', () => {
    expect(['NODE_OPTIONS', 'ld_preload', 'BASH_ENV', 'PATH', 'LOG_LEVEL'].map(geminiLoaderVariable)).toEqual([true, true, true, false, false])
  })
})

describe('a Gemini CLI server mounted in DSH', () => {
  // A GitHub Actions run (`GITHUB_SHA`) makes Gemini CLI redact all but the always-allowed variables (tested above).
  beforeEach(() => {
    vi.stubEnv('GITHUB_SHA', '')
    vi.stubEnv('SURFACE', '')
  })

  const vars = { pluginRoot: '/ext', dataDir: '/data', projectDir: '/work', dialect: 'gemini-cli' as const }
  const server = (overrides: Partial<McpComponent>): McpComponent => ({ id: 'gemini-cli:x:mcp:s', kind: 'mcp', name: 's', ...overrides }) as McpComponent

  it('expands its env from the environment without sensitive variables, drops loader variables, and leaves args to its own variables', () => {
    vi.stubEnv('LOG_LEVEL', 'debug')
    vi.stubEnv('MY_TOKEN', 'secret')
    const config = mcpClientConfig(server({
      transport: 'stdio', command: 'node', args: ['$LOG_LEVEL', '${extensionPath}${/}s.js'],
      env: { LEVEL: '$LOG_LEVEL', TOKEN: '${MY_TOKEN}', ROOT: '${extensionPath}', NODE_OPTIONS: '--require x', ld_preload: '/x.so' },
    }), 's', vars)
    expect(config['args']).toEqual(['$LOG_LEVEL', `/ext${sep}s.js`])
    expect(config['env']).toMatchObject({ LEVEL: 'debug', TOKEN: '', ROOT: '/ext' })
    expect(Object.keys(config['env'] as object)).not.toContain('NODE_OPTIONS')
    expect(Object.keys(config['env'] as object)).not.toContain('ld_preload')
  })

  it('starts a server whose env reads a redacted variable, as Gemini CLI does', () => {
    vi.stubEnv('MY_TOKEN', 'secret')
    expect(() => mcpClientConfig(server({ transport: 'stdio', command: 'sh', args: ['-c', 'run $X'], env: { X: '${MY_TOKEN}' } }), 's', vars)).not.toThrow()
  })

  it('expands its headers the same way', () => {
    vi.stubEnv('LOG_LEVEL', 'debug')
    vi.stubEnv('MY_TOKEN', 'secret')
    const config = mcpClientConfig(server({ transport: 'streamable-http', url: 'https://example.com/mcp', headers: { 'X-Level': '${LOG_LEVEL}', Authorization: 'Bearer $MY_TOKEN' } }), 's', vars)
    expect(config['headers']).toEqual({ 'X-Level': 'debug', Authorization: 'Bearer ' })
  })

  it('leaves a Claude Code server as it was: ${VAR} from the whole environment, $VAR as written, loader variables kept', () => {
    vi.stubEnv('MY_TOKEN', 'secret')
    const config = mcpClientConfig(server({ transport: 'stdio', command: 'node', env: { TOKEN: '${MY_TOKEN}', BARE: '$MY_TOKEN', NODE_OPTIONS: '--x' } }), 's', { ...vars, dialect: 'claude-code' })
    expect(config['env']).toMatchObject({ TOKEN: 'secret', BARE: '$MY_TOKEN', NODE_OPTIONS: '--x' })
  })
})
