/**
 * How Gemini CLI fills an MCP server's `env` and `headers` from the environment, and what it keeps out.
 *
 * Gemini CLI expands `$VARIABLE_NAME` and `${VARIABLE_NAME}`, and `%VARIABLE_NAME%` on Windows, in the `env` block of
 * an MCP server: "If a variable is not defined in the current environment, it resolves to an empty string"
 * (https://geminicli.com/docs/tools/mcp-server/#environment-variable-expansion). Its code expands a remote server's
 * `headers` the same way. In both it reads an environment with sensitive variables redacted, and it drops `env`
 * entries that change how the server program loads (`NODE_OPTIONS`, `LD_PRELOAD`, …), whatever the extension says.
 * The lists below follow google-gemini/gemini-cli (Apache-2.0) as of 2026-12:
 * `packages/core/src/services/environmentSanitization.ts` (`sanitizeEnvironment` with redaction on, as
 * `packages/core/src/tools/mcp-client.ts` calls it for both) and `packages/core/src/utils/envExpansion.ts`.
 * A person's own Gemini allow and block lists are Gemini CLI settings, which Harness Forge does not read.
 *
 * @module @kirkchinese/harness-forge
 */

/** Variables never redacted (`ALWAYS_ALLOWED_ENVIRONMENT_VARIABLES`). */
const ALWAYS_ALLOWED: ReadonlySet<string> = new Set([
  'PATH', 'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'SYSTEMDRIVE',
  'HOME', 'LANG', 'SHELL', 'TMPDIR', 'USER', 'LOGNAME', 'TERM', 'COLORTERM',
  'ADDITIONAL_CONTEXT', 'AVAILABLE_LABELS', 'BRANCH_NAME', 'DESCRIPTION', 'EVENT_NAME', 'GITHUB_ENV', 'IS_PULL_REQUEST',
  'ISSUES_TO_TRIAGE', 'ISSUE_BODY', 'ISSUE_NUMBER', 'ISSUE_TITLE', 'PULL_REQUEST_NUMBER', 'REPOSITORY', 'TITLE',
  'TRIGGERING_ACTOR',
])

/** Variables always redacted (`NEVER_ALLOWED_ENVIRONMENT_VARIABLES`). */
const NEVER_ALLOWED: ReadonlySet<string> = new Set([
  'CLIENT_ID', 'DB_URI', 'CONNECTION_STRING', 'AWS_DEFAULT_REGION', 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID',
  'SLACK_WEBHOOK_URL', 'TWILIO_ACCOUNT_SID', 'DATABASE_URL', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT_ID',
  'GOOGLE_CLOUD_ACCOUNT', 'FIREBASE_PROJECT_ID',
])

/** Names that mark a variable sensitive (`NEVER_ALLOWED_NAME_PATTERNS`). */
const SENSITIVE_NAMES: readonly RegExp[] = [/TOKEN/i, /SECRET/i, /PASSWORD/i, /PASSWD/i, /KEY/i, /AUTH/i, /CREDENTIAL/i, /CREDS/i, /PRIVATE/i, /CERT/i]

/** Values that are credentials whatever their name (`NEVER_ALLOWED_VALUE_PATTERNS`). */
const SENSITIVE_VALUES: readonly RegExp[] = [
  /-----BEGIN (RSA|OPENSSH|EC|PGP) PRIVATE KEY-----/i,
  /-----BEGIN CERTIFICATE-----/i,
  /(https?|ftp|smtp):\/\/[^:\s]{1,1024}:[^@\s]{1,1024}@/i,
  /(ghp|gho|ghu|ghs|ghr|github_pat)_[a-zA-Z0-9_]{36,}/i,
  /AIzaSy[a-zA-Z0-9_\\-]{33}/i,
  /AKIA[A-Z0-9]{16}/i,
  /eyJ[a-zA-Z0-9_-]{0,10240}\.[a-zA-Z0-9_-]{0,10240}\.[a-zA-Z0-9_-]{0,10240}/i,
  /(s|r)k_(live|test)_[0-9a-zA-Z]{24}/i,
  /xox[abpr]-[a-zA-Z0-9-]+/i,
]

/** `env` entries that change how the server program loads, dropped (`BLOCKED_EXECUTION_ENVS`). */
const LOADER_VARIABLES: ReadonlySet<string> = new Set([
  'NODE_OPTIONS', 'NODE_CLI_FLAGS', '_FORCE_NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE', 'PYTHONPATH',
  'PYTHONSTARTUP', 'RUBYOPT', 'RUBYLIB', 'PERL5OPT', 'PERL5LIB', 'LD_PRELOAD', 'LD_AUDIT', 'LD_DEBUG', 'LD_PROFILE',
  'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_FORCE_FLAT_NAMESPACE', 'DYLD_LIBRARY_PATH', 'DYLD_FRAMEWORK_PATH',
  'DYLD_FALLBACK_LIBRARY_PATH', 'DYLD_FALLBACK_FRAMEWORK_PATH', 'BASH_ENV', 'ENV', 'PERL5DB', 'JAVA_TOOL_OPTIONS',
  '_JAVA_OPTIONS', 'CLASSPATH', 'DOTNET_STARTUP_HOOKS', 'CORECLR_PROFILER_PATH', 'CORECLR_ENABLE_PROFILING',
])

/** Whether Gemini CLI keeps a variable out of what its MCP configuration reads (`shouldRedactEnvironmentVariable`). */
function redacted(name: string, value: string, strict: boolean): boolean {
  const key = name.toUpperCase()
  if (key.startsWith('GEMINI_CLI_')) return false
  if (SENSITIVE_VALUES.some(pattern => pattern.test(value))) return true
  if (key.startsWith('GIT_CONFIG_')) return false
  if (ALWAYS_ALLOWED.has(key)) return false
  if (NEVER_ALLOWED.has(key)) return true
  // In a GitHub Actions run Gemini CLI redacts everything not allowed above.
  if (strict) return true
  return SENSITIVE_NAMES.some(pattern => pattern.test(key))
}

/** The environment Gemini CLI expands an MCP server's `env` and `headers` from: `env` with sensitive variables left out. */
export function redactedEnvironment(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  const strict = (env['GITHUB_SHA'] ?? '').length > 0 || env['SURFACE'] === 'Github'
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !redacted(name, value, strict)) kept[name] = value
  }
  return kept
}

/**
 * Expand `$NAME` and `${NAME}` in a text from `env`, and before them `%NAME%` on Windows, as Gemini CLI does: an unset
 * name becomes empty text. Only the forms Gemini CLI documents are read; a `$` that starts none of them stays.
 */
export function expandGeminiEnvironment(text: string, env: Readonly<Record<string, string>>, platform: NodeJS.Platform = process.platform): string {
  const windows = platform === 'win32' ? text.replace(/%(\w+)%/gu, (_, name: string) => env[name] ?? '') : text
  return windows.replace(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/gu, (_, braced: string | undefined, bare: string | undefined) => env[braced ?? bare ?? ''] ?? '')
}

/** Whether Gemini CLI drops this `env` entry of an MCP server, as one that changes how the program loads. */
export function geminiLoaderVariable(name: string): boolean {
  return LOADER_VARIABLES.has(name.toUpperCase())
}
