import type { ToolUseContext } from '../../Tool.js'

// A stored native rule for these characters matches one literal command.
// Wildcards, redirects and shell operators stay with the native compound-command UI.
export function canRememberLiteral(command: unknown): command is string {
  return typeof command === 'string' && /^[\p{L}\p{N}._/@+%,= -]+$/u.test(command)
}

// A user's exact exception can override their broader ask pattern. Keep deny,
// managed and flag rules, path checks, and compound-command parsing intact.
export function withQwenExactException(tool: string, command: unknown, context: ToolUseContext) {
  if (!process.env.QWEN4_WORKSPACE || tool !== 'Bash' || !canRememberLiteral(command)) return context
  const permission = context.getAppState().toolPermissionContext
  if (!permission.alwaysAllowRules.localSettings?.includes('Bash(' + command + ')')) return context
  return {
    ...context,
    getAppState() {
      const state = context.getAppState()
      const askRules = { ...state.toolPermissionContext.alwaysAskRules }
      for (const source of ['userSettings', 'projectSettings', 'localSettings'] as const) {
        askRules[source] = askRules[source]?.filter(rule => rule !== 'Bash' && !rule.startsWith('Bash('))
      }
      return { ...state, toolPermissionContext: {
        ...state.toolPermissionContext, alwaysAskRules: askRules, qwenExactShellApproval: state.toolPermissionContext.mode !== 'plan',
      } }
    },
  }
}
