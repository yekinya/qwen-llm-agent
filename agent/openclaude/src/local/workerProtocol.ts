import type {JobSpec} from './threadPlan.js'

export function testStage(spec: JobSpec) {
  const stage = /(?:^|[\s:_-])(red|green)(?=$|[\s:_-])/i.exec(spec.id + ' ' + spec.title)?.[1]?.toLowerCase()
  if (!stage || !/테스트|\b(?:tdd|tests?|vitest|jest)\b/i.test(spec.title + ' ' + spec.brief)) return
  return stage as 'red' | 'green'
}

export type TestEvidence = 'red' | 'green' | 'environment' | 'unverified'

// Do not trust a model's DONE label or the exit code of a trailing pipe.
// Only direct runner invocations with observed output qualify as TDD evidence.
export function observedTest(command: string, ok: boolean, output: unknown): TestEvidence | undefined {
  const invocation = command.trim().replace(/^(?:\/[\w.+-]+)+\/(?=(?:node|npm|pnpm|yarn|bun|npx|vitest|jest)\s)/, '')
  if (!/^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test(?::[\w-]+)?|vitest|jest)|(?:(?:npx\s+(?:--no-install\s+)?)|(?:\.\/)?node_modules\/\.bin\/)?(?:vitest|jest)|node --test)(?:\s|$)/i.test(invocation)) return
  if (/[;&|`$<>\r\n]/.test(command)) return 'unverified'
  const body = Array.isArray(output) ? output.map(b => b?.type === 'text' ? b.text : '').join('\n') : String(output ?? '')
  const text = body.replace(/\x1b\[[0-9;]*m/g,'')
  if (/ReferenceError: React is not defined|command not found|not installed|not recognized|cannot find (?:package|module) ['"](?![./]|@\/)|failed to (?:load config|resolve import ['"](?![./]|@\/))|ERR_MODULE_NOT_FOUND|no test files|missing (?:dependency|script)|syntaxerror|ENOTFOUND|EACCES|ERESOLVE|설치 요청/i.test(text)) return 'environment'
  if (ok) return /\b[1-9]\d* (?:passed|passing)\b|(?:ℹ|#)\s+pass [1-9]/i.test(text) ? 'green' : 'unverified'
  return /AssertionError|TestingLibraryElementError|expect\(.+?\)\.|failed to resolve import ['"](?:\.\.?\/|@\/)\S*|cannot find module ['"](?:\.\.?\/|@\/)\S*/i.test(text)
    ? 'red' : 'unverified'
}

export function missingTestEvidence(stage?: 'red' | 'green', evidence?: TestEvidence, project?: boolean, buildPassed?: boolean) {
  if (project && stage === 'red' && evidence === 'green') return
  if (project && stage === 'green' && evidence === 'green' && !buildPassed) return '프로덕션 빌드 미검증 · npm run build 성공 결과가 필요합니다.'
  if (!stage || stage === evidence) return
  if (evidence === 'environment') return '테스트 환경 오류 · 의존성 및 테스트 설정 확인 필요'
  return stage === 'red' ? 'RED 미검증 · 구현 부재나 단언 실패를 보여 주는 테스트 실행 결과가 없습니다.'
    : 'GREEN 미검증 · 테스트 통과 결과가 없습니다.'
}

export { textToolCall } from './ownerReport.mjs'

export function receiptInstruction(last: string) {
  return '도구 호출 종료. 마지막 진행은 ' + last.slice(0,120) +
    '입니다. XML, 명령, 도구를 출력하지 마세요. 확인한 결과만 DONE: 으로 보고하고, 미완료·실행 불가·검증 누락이면 BLOCKED: 에 수행 내용과 남은 작업을 적으세요.'
}
