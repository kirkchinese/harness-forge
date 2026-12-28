/**
 * Dialects: one folder per harness, behind one interface and a registry.
 * @module @kirkchinese/harness-forge-core
 */
export * from './types.js'
export * from './registry.js'
export { claudeCodeDialect } from './claude-code/index.js'
export { codexDialect } from './codex/index.js'
export { openCodeDialect } from './opencode/index.js'
export { agentPluginsDialect } from './agent-plugins/index.js'
export { agentSkillsDialect, skillFolders } from './agent-skills/index.js'
export { geminiCliDialect, geminiHome, scanGeminiUser } from './gemini-cli/index.js'
export { cursorDialect, scanCursorUser } from './cursor/index.js'
export { copilotCliDialect, copilotHome, scanCopilotUser } from './copilot-cli/index.js'
export { kimiCodeDialect, kimiCodeHome, scanKimiCodeUser } from './kimi-code/index.js'
export * from './layout-contract.js'
export { instructionsText, stripFrontmatter } from './instructions-part.js'
