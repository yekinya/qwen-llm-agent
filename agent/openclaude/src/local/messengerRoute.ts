// These controls are dispatched only from local owner input by processUserInput.
export function messengerRoute(text: string): string | undefined {
  const raw = text.trim()
  if (/^\/messenger\s+token\s+telegram$/i.test(raw)) return '/messenger-token'
  if (/^\/messenger\s+(?:(?:setup|list)\s+)?telegram$/i.test(raw)) return '/telegram-bots'
  const shell = /^qwen\s+messenger\s+(setup|reload|status)(?:\s+(telegram|slack))?(?:\s+(?:실행(?:해\s*(?:줘|주세요))?))?[.!]?$/i.exec(raw)
  if (shell) {
    if (shell[1]!.toLowerCase() === 'status') return '/subscribe status'
    if (shell[1]!.toLowerCase()==='setup' && shell[2]?.toLowerCase()==='telegram') return '/telegram-bots'
    if (shell[2]) return '/messenger ' + (shell[1]!.toLowerCase() === 'reload' ? 'reload ' : '') + shell[2].toLowerCase()
  }
  if (/^(?:(?:qwen|큐웬)\s*(?:에서|에)?\s*)?(?:텔레그램|텔레그람|telegram)(?:을|를|과|이랑)?\s*(?:봇\s*)?(?:연동|연결|설정|구독)(?:\s*(?:설정|방법|가이드|안내|방법을|하는\s*법|하고\s*싶어|하는\s*방법|을|해\s*(?:줘|주세요)|알려\s*(?:줘|주세요)|시작|도와\s*(?:줘|주세요)))*[.!?]?$/i.test(raw)) return '/telegram-bots'
}

export const messengerUsage = '이 Qwen 창에서 /messenger telegram 에서 공용 봇을 선택하거나 새 봇을 등록하세요. 프로젝트 키워드는 /messenger keywords telegram 키워드 로 설정하세요. 연결 상태는 /subscribe status, 연결 다시 불러오기는 /messenger reload telegram 입니다. Slack은 /messenger slack 을 사용하세요.'
