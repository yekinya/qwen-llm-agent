import { AsyncLocalStorage } from 'node:async_hooks'

// Scope the authorization to this one dispatch, including headless owner input.
// Hook-generated messages and overlapping worker requests have separate async contexts.
export const ownerCompactDispatch = new AsyncLocalStorage<boolean>()

export function isOwnerCompactRequest(input: string): boolean {
  const command = input.trim()
  return /^\/compact(?:\s|$)/.test(command) ||
    /^(?:(?:현재|이)\s+)?(?:대화\s+)?컨텍스트(?:를|을)?\s*(?:요약|압축)(?:해\s*줘|해\s*주세요|하세요)?[.!]?$/.test(command)
}
