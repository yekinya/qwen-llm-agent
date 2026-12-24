import type {JobSpec} from './threadPlan.js'

export function testStage(spec: JobSpec) {
  const stage = /(?:^|[\s:_-])(red|green)(?=$|[\s:_-])/i.exec(spec.id + ' ' + spec.title)?.[1]?.toLowerCase()
  if (!stage || !/테스트|\b(?:tdd|tests?|vitest|jest)\b/i.test(spec.title + ' ' + spec.brief)) return
  return stage as 'red' | 'green'
}

export type TestEvidence = 'red' | 'green' | 'environment' | 'unverified'

export function requiresTests(text: string) {
  if (/테스트.{0,8}(?:하지\s*마|제외|생략|금지|작성만|없이)|(?:skip|no|without|do not run) tests?/i.test(text)) return false
  return /(?:단위|통합|회귀|자동화)\s*테스트|테스트(?:를|도|까지)?\s*(?:실행|돌려|통과|수행)|\b(?:(?:regression|unit|integration) tests?|run (?:the )?tests?)\b/i.test(text)
}

// A build, a successful shell exit and an observed test run are independent.
export function testReceipt(command: string, ok: boolean, output: unknown) {
  if (!ok || /[;&|$<>`\r\n]|--(?:collect-only|dry-run|listTests)|-D(?:skipTests|maven.test.skip)/i.test(command)) return false
  const cmd = command.trim()
  const raw = Array.isArray(output) ? output.map(b => b?.type === 'text' ? b.text : '').join('\n') : String(output ?? '')
  const body = raw.replace(/\x1b\[[0-9;]*m/g,'')
  if (/\b[1-9]\d* (?:failed|errors?)\b|(?:ℹ|#)\s+fail [1-9]|^\s*FAIL(?:ED)?\b/im.test(body)) return false
  if (/^(?:\.\/)?(?:mvnw?|gradlew?)\s+(?:[\w:-]+\s+)*(?:test|verify|[\w:-]+:test)(?:\s|$)/.test(cmd)) {
    const results = [...body.matchAll(/Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)/g)]
    if (results.length) return results.every(m=>!Number(m[2])&&!Number(m[3])) && results.some(m=>Number(m[1])>Number(m[4]))
    return /\b[1-9]\d* tests? (?:passed|successful)\b/i.test(body)
  }
  if (/^(?:python3? -m )?pytest(?:\s|$)/.test(cmd)) return /\b[1-9]\d* passed\b/.test(body)
  if (/^python3? -m unittest(?:\s|$)/.test(cmd)) {
    const m=/Ran ([1-9]\d*) tests? in [^\n]+\n\s*OK(?: \(skipped=(\d+)\))?\s*$/m.exec(body)
    return !!m && Number(m[1])>Number(m[2]??0)
  }
  return observedTest(cmd,ok,body)==='green'
}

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
