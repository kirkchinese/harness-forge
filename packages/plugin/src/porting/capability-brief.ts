/**
 * The brief for one capability (`capabilities/registry.ts`): what DSH's creation mode needs to write ONE adapter that
 * provides a capability to every plugin that needs it, instead of one adapter per part of each plugin. It names the
 * capability and its contract, every plugin and part that needs it, and the check the adapter must pass; the data
 * rules and the creator's facts are the part brief's (core `port-brief.ts`).
 * @module @kirkchinese/harness-forge/porting
 */
import { absolutePath, appBinding, DATA_RULES, dataLocationLines, defaultAdapterDir, kebabCase, PATHS_CHECK, type ForeignComponent, type ForeignPlugin, type PortRuntime } from '@kirkchinese/harness-forge-core'
import { capabilitySpec, type CapabilityId } from '../capabilities/registry.js'

/** One plugin that needs the capability, with its parts that do. */
export interface CapabilityNeeder {
  readonly plugin: ForeignPlugin
  readonly components: readonly ForeignComponent[]
}

/** What a capability brief is written from. */
export interface CapabilityBriefInput {
  readonly capability: CapabilityId
  /** Every plugin listed here that needs it. */
  readonly needs: readonly CapabilityNeeder[]
  readonly runtime?: PortRuntime
}

/** The npm name of the adapter for a capability: unscoped, `dsh-adapter-<capability>`. */
export function capabilityPackageName(capability: CapabilityId): string {
  return `dsh-adapter-${kebabCase(capability)}`
}

/** What the brief and the tools call a capability. */
export function capabilityTitle(capability: CapabilityId): string {
  return capabilitySpec(capability)?.title ?? capability
}

const bullet = (line: string): string => `- ${line}`
const code = (text: string): string => `\`${text}\``

/** One part as the brief lists it: where it is, and why it cannot run itself. */
function partLines(plugin: ForeignPlugin, component: ForeignComponent): string[] {
  const where = component.path !== undefined ? ` at ${code(absolutePath(plugin.root, component.path))}` : ''
  const lines = [bullet(`${component.kind} ${code(component.name)} (component id ${code(component.id)})${where}${component.description !== undefined ? ` — ${component.description}` : ''}`)]
  if (component.kind === 'mcp') {
    const bound = appBinding(component)
    if (bound !== undefined) {
      lines.push(`  Its server only works inside its app: ${bound.variables.length > 0 ? `it forwards ${bound.variables.map(code).join(', ')}, which only the app sets` : `${code(bound.command ?? '')} is the app's own runtime`}. Read its configuration to learn what it offers (tools, their documentation), but do not start it, set those variables or imitate the app: that check is its vendor's access control.`)
    }
  }
  return lines
}

/** Write the brief for one capability, as Markdown. */
export function capabilityBrief(input: CapabilityBriefInput): string {
  const { capability } = input
  const spec = capabilitySpec(capability)
  const title = capabilityTitle(capability)
  const packageName = capabilityPackageName(capability)
  const verifyArgs = JSON.stringify({ capability })
  const lines: string[] = [
    `# Provide ${title} in DSH`,
    '',
    `Harness Forge runs Claude Code, Codex and other harnesses' plugins inside DSH. The plugins below expect their host to provide **${title}** (capability \`${capability}\`), and nothing in this DSH provides it yet. Write ONE small DSH adapter plugin that provides it, for every plugin below at once, and install it into the current profile. The original plugins stay where they are, untouched.`,
    '',
    '## The capability',
    '',
    bullet(`Id: \`${capability}\``),
    bullet(`Contract: ${spec?.contract ?? 'no contract is known to Harness Forge; derive it from what the plugins below expect, and say it in the README.'}`),
    bullet('Provide it through DSH\'s own extension points (confirm each with the dsh-doc skill and runtime inspection), so every plugin and every session gets it, not only one plugin.'),
    '',
    '## Plugins that need it',
    '',
    ...input.needs.flatMap(({ plugin, components }) => [
      bullet(`**${plugin.displayName ?? plugin.name}**${plugin.version !== undefined ? ` ${plugin.version}` : ''} (${plugin.source}, id \`${plugin.id}\`), root ${code(plugin.root)}${plugin.license !== undefined ? `, license ${plugin.license}` : ''}`),
      ...components.flatMap(component => partLines(plugin, component).map(line => `  ${line}`)),
    ]),
    ...(input.needs.length === 0 ? [bullet('none listed: the capability was asked for directly')] : []),
    '',
    'Read these parts, their plugins\' README and the configuration they use until you can say in one sentence what each plugin expects the host to do.',
    '',
    '## The check the adapter must pass',
    '',
    bullet(`\`harness_verify_port\` with \`${verifyArgs}\` answers \`"covered": true\`. It checks that an installed package declares \`"harnessForge": { "provides": [${JSON.stringify(capability)}] }\`, that DSH runs its bundle without a fault, and its source's paths (${PATHS_CHECK}).`),
    bullet(spec?.check !== undefined
      ? `It also runs the contract check of \`${capability}\` against the running DSH; its rule: ${contractRule(capability)}.`
      : `No contract check is known for \`${capability}\`: show what the plugins expect working instead.`),
    '',
    '## Where DSH keeps its data',
    '',
    ...dataLocationLines(input.runtime),
    '',
    '## Data access rules',
    '',
    'Firm rules; an adapter that breaks one is not done:',
    '',
    ...DATA_RULES.map(bullet),
    '',
    '## Questions for the user',
    '',
    bullet(`Where the adapter's source lives. Default: \`${defaultAdapterDir(packageName)}\`.`),
    '',
    '## Acceptance criteria',
    '',
    bullet(`In a DSH session of this profile, the model can do what ${title} means for the plugins above: exercise it and observe the result.`),
    bullet(`Its \`package.json\` declares \`"harnessForge": { "provides": [${JSON.stringify(capability)}] }\`, so Harness Forge shows every part that needs ${title} as provided by the adapter.`),
    bullet('The adapter loads without errors (check `plugin_manager` `list_bundles` and `cordis_inspect`) and disabling it in the Plugin Manager removes everything it registered.'),
    bullet('Its README says what it provides, through which DSH extension points, for which plugins, and every difference from what those plugins\' own hosts do.'),
    bullet(`\`harness_verify_port\` with \`${verifyArgs}\` answers \`"covered": true\`.`),
    '',
    '## Constraints',
    '',
    bullet(`Package name \`${packageName}\`, unscoped. Author it in the directory the user agreed to (default \`${defaultAdapterDir(packageName)}\`), never inside a plugin's root.`),
    bullet('Install it as a LOCAL plugin into the current profile only (`plugin_manager` `install_bundle` with the absolute package directory). Do not install it anywhere else.'),
    bullet('Never bypass or imitate another product\'s access control (an app\'s turn check, a sign-in it hosts): provide the capability with what DSH and the user control.'),
    bullet('Publishing is optional: publish nothing unless the user explicitly asks, and then only under the user\'s own npm scope.'),
    bullet('Respect each original\'s license: reuse no code of a plugin whose license does not allow it, keep the notices of anything reused, and credit it in the README.'),
    bullet('Verify what the page shows with `cordis_inspect` or by asking the user. Never read DSH\'s access token or logs, `/proc` of another process, or another process\'s files.'),
  ]
  return `${lines.join('\n')}\n`
}

/** The contract check's rule in words, as `capabilities/registry.ts` applies it. */
function contractRule(capability: CapabilityId): string {
  switch (capability) {
    case 'computer-use': return 'a computer-use provider is registered with DSH (`ctx.computerUse.register(name)`, `@deepseek-ai/dsh-computer-use`), so `ctx.computerUse.providerName` is set'
    case 'browser-control': return 'a browser-use provider is registered with DSH (`ctx.browserUse`, `@deepseek-ai/dsh-browser-use`), or tools to navigate and to take a screenshot are registered (their names contain `navigate` and `screenshot`)'
    case 'code-intelligence': return 'a tool named `LSP` or `lsp` is registered besides Harness Forge\'s own `LSP` tool, which the language servers answer through'
    case 'status-line': return 'the package.json declares a Client plugin (`cordis.client`), which draws the status line'
    default: return 'none'
  }
}
