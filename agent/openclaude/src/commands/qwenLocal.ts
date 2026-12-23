import { gracefulShutdown } from '../utils/gracefulShutdown.js'
import { loginRequest } from '../local/ownerRun.js'
import { qwenLogin } from './qwenLogin.js'
import { setYolo, yolo } from '../local/yolo.js'
import { catalogControl, catalogRoute } from '../local/catalog.js'
import { localUsageReport } from '../local/tokenUsage.js'
import { effortLevels, modelOptionsCommand } from '../../../model/model-options.mjs'
import { messengerRoute, messengerUsage } from '../local/messengerRoute.js'
import { manageMessenger, messengerControl, underGateway } from '../local/messenger.js'
import { isOwnerCompactRequest } from '../local/ownerCompact.js'
import { namedSkills } from '../local/prerequisites.js'
import { formatSkillList, isSkillListRequest } from '../local/skillInventory.mjs'
import { manageWorktree, worktreeRoute } from '../local/worktree.js'
import { latestReview, latestOutcome } from '../local/taskReview.js'
import { knowledgeRequest } from '../local/knowledgeClient.js'
import { manualCommand } from '../../../defaults/manuals/index.mjs'
import { diagnose } from '../local/incidentEvidence.mjs'
import { otherTarget, statusRequest } from '../local/requestMode.js'
import { textToolCall } from '../local/ownerReport.mjs'
import { bestieCommand } from '../local/persona/session.mjs'
import { risk } from '../local/privacy.mjs'
import { describeThread, listThreads, openThreadStatus } from '../local/threadStatus.js'
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getSessionId } from '../bootstrap/state.js'
import { getCommandName, type Command, type LocalCommandCall } from '../types/command.js'
const state = (name: string) => join(process.env.QWEN4_WORKSPACE!, '.agent/cli', name)
const goalPath = () => state('goal-' + getSessionId() + '.json')
const read = (path: string) => existsSync(path) ? readFileSync(path, 'utf8') : ''
type Route = { prefix?: string; phrase?: string; args?: string; command?: string; tool?: string }
const codingRoutes: Route[] = [
  // Existing workspaces keep their original profile when the CLI is updated.
  { prefix: '절친모드', command: 'bestie' },
  { prefix: '절친 모드', command: 'bestie' },
  { prefix: '장애진단', command: 'diagnose' },
  { prefix: '장애 진단', command: 'diagnose' },
  { prefix: '토큰 사용량', command: 'usage' },
  { prefix: '지식 검색', command: 'knowledge' },
  { prefix: '작업 평가', command: 'evaluation' },
  { prefix: '코딩 기능', command: 'coding' },
  { prefix: '스레드 현황', command: 'threads' },
  { prefix: '프로젝트 검사', command: 'check' },
  { prefix: '버그 수정', command: 'debug-code' },
  { prefix: '변경 리뷰', command: 'review-changes' },
]
const routes = (): Route[] => {
  const profile: Route[] = JSON.parse(process.env.QWEN4_ROUTES || '[]')
  return [...profile.map(route => route.prefix === '스킬 목록' && route.command === 'routes' && !route.args
    ? {...route, command: 'skills'} : route), ...codingRoutes]
}
function local(name: string, description: string, call: LocalCommandCall): Command {
  return { name, description, type: 'local', supportsNonInteractive: true, load: async () => ({ call }) }
}
const text = (value: string) => ({ type: 'text' as const, value })
export function selectQwenRoute(input: string, commands: Command[], tools: {name: string}[]) {
  const raw = input.trimStart()
  const messenger = messengerRoute(raw)
  if (messenger) return { input: messenger, target: messenger.split(' ')[0] }
  if (raw.startsWith('/')) return { input, target: raw.split(/\s/, 1)[0] }
  if (statusRequest(raw) && commands.some(c => c.name === 'result')) return {input:'/result', target:'/result'}
  const login = loginRequest(raw)
  if (login && commands.some(c => c.name === 'login')) return {input: login, target: '/login'}
  if (isSkillListRequest(raw) && commands.some(c => c.name === 'skills')) return {input: '/skills', target: '/skills'}
  if (isOwnerCompactRequest(raw)) return {input: '/compact', target: '/compact'}
  const worktree = worktreeRoute(raw)
  if (worktree && commands.some(c => c.name === 'worktree')) return { input: worktree, target: '/worktree' }
  const install = !otherTarget(raw) && catalogRoute(raw)
  if (install && commands.some(c => c.name === 'catalog')) return {input:install, target:'/catalog'}
  if (namedSkills(raw).length) return {input, target: 'model'}
  const names = commands.filter(c => c.type === 'prompt' && c.userInvocable !== false).flatMap(c => [c.name, getCommandName(c)])
  const candidates: Route[] = [...routes(), ...names.map(name => ({ prefix: name, command: name }))]
  candidates.sort((a, b) => (b.prefix ?? b.phrase!).length - (a.prefix ?? a.phrase!).length)
  for (const route of candidates) {
    // A default listing shortcut must not consume a longer task about the list.
    if (route.prefix === '스킬 목록' && route.command === 'skills') continue
    const trigger = route.prefix ?? route.phrase!
    const index = raw.toLowerCase().indexOf(trigger.toLowerCase())
    if (index < 0 || (route.prefix && index !== 0)) continue
    const suffix = raw.slice(index + trigger.length)
    if (route.prefix && suffix && !/^[\s:：]/.test(suffix)) continue
    const args = route.phrase ? raw : suffix.replace(/^[\s:：]+/, '')
    if (route.command && commands.some(c => c.name === route.command || getCommandName(c) === route.command || c.aliases?.includes(route.command!))) {
      return { input: ['/' + route.command, route.args, args].filter(Boolean).join(' '), target: '/' + route.command }
    }
    if (route.tool && tools.some(t => t.name === route.tool)) {
      return { input: 'Use the available tool ' + route.tool + ' for this request, subject to its normal permissions.\n' + raw, target: route.tool }
    }
    return { input, target: 'unavailable', error: '현재 세션에 등록되지 않은 실행 대상: ' + (route.command ?? route.tool) }
  }
  return { input, target: 'model' }
}
export function logQwenRoute(target: string | undefined) {
  appendFileSync(state('events.jsonl'), JSON.stringify({ at: new Date().toISOString(), session: getSessionId(), event: 'Route', target }) + '\n', { mode: 0o600 })
}
export function goalActive() {
  const value = read(goalPath())
  return Boolean(value && JSON.parse(value).status === 'active')
}
export function goalControl(input: string): string | undefined {
  if (!/^\/goal(?:\s+(?:status|cancel))?\s*$/.test(input)) return
  const saved = read(goalPath())
  if (!saved) return '등록된 목표 없음'
  if (input.trim() !== '/goal cancel') return saved
  const current = JSON.parse(saved)
  const tmp = goalPath() + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify({ ...current, status: 'cancelled' }), { mode: 0o600 })
  renameSync(tmp, goalPath())
  return '목표 취소 · ' + current.text
}
function workflow(name: string, description: string, instruction: string): Command {
  return {
    type: 'prompt', name, source: 'builtin', contentLength: 0, progressMessage: description,
    description, async getPromptForCommand(args) {
      return [{ type: 'text', text: instruction + (args.trim() ? '\nUser scope: ' + args.trim() : '') }]
    },
  }
}
export const qwenCommands: Command[] = [
  qwenLogin,
  {...local('bestie', '절친 모드 조회와 전환', async args => text(await bestieCommand(args))), argumentHint: '[on|off]'},
  // Handled on the screen before commands run (switching needs the screen); listed here so /task is offered as itself, not as /tasks.
  {...local('task','작업 맥락 목록·전환 · /task 번호 · /task new 제목',async () => text('/task 는 대화 화면에서 사용합니다.')),argumentHint:'[번호|new 제목]'},
  local('life','개인 데스크탑 작업과 프로젝트 플러그인',async () => text('qwen life help · /manual desktop')),
  local('risk','요청 위험도 미리보기 · /risk 요청문',async args => {
    const level = risk(args)
    return text('L'+level+' · '+['로컬 작업','공개 웹 읽기','개인정보·인증 · 사용자 지정 범위','중요 작업·추가 인증 · 직접 확인'][level])
  }),
  local('browse','등록한 계정으로 지정 페이지 읽기 · /browse 별칭 [요약 요청]',async () =>
    text('사용자 터미널에서 qwen --account 별칭 실행 후 /browse 별칭 [요약 요청] · 읽기 1회')),
  {...local('diagnose','장애진단 · --thread 세션앞자리, --log 상대경로.log, --error 오류코드',async args=>
    text(await diagnose(process.env.QWEN4_WORKSPACE!,args.trim()?args.trim().split(/\s+/):[]))),aliases:['장애진단']},
  workflow('recover','실패한 작업의 상태 확인, 원인 해소와 재검증',
    '메인에서 지정한 장애를 진단한다. 필요한 오류 로그와 현재 상태를 확인하고 요청한 범위 안에서만 원인을 해소한다. 실패한 최소 검증을 다시 실행한다. 권한이나 승인 거절을 우회하지 말고, 이전 명령이나 설치를 재실행하기 전에 완료 상태를 확인한다. 대상이 불분명하면 확인된 근거와 필요한 정보만 보고한다.'),
  {...local('reload','세션을 껐다 켜고 이 대화를 이어서 열기 · 새 코드·매뉴얼·설정 반영',async () => {
    if (!underGateway()) return text('이 세션은 /reload 를 지원하지 않습니다. 종료한 뒤 qwen -c 로 다시 시작하세요.')
    // The gateway that started this CLI starts it again with --continue.
    setTimeout(() => void gracefulShutdown(75, 'other'), 50)
    return text('다시 시작합니다 · 이 대화를 이어서 엽니다.')
  }), aliases:['리로드','재시작']},
  {...local('yolo','질문은 권장안, 승인은 Yes로 자동 처리 · /yolo on | off',async args => {
    const want = args.trim().toLowerCase()
    if (want && !['on','off','status','켜기','끄기'].includes(want)) return text('사용법 · /yolo on | off | status')
    if (want !== 'status') setYolo(want ? ['on','켜기'].includes(want) : !yolo())
    return text(yolo()
      ? ['YOLO 켜짐 · 이 세션 동안 묻지 않고 진행합니다.',
         '질문은 권장안(없으면 첫 선택지)으로 답하고, 설치와 승인 요청은 Yes로 처리합니다.',
         '계속 묻는 것 · 프로젝트 밖 파일의 삭제·이동, 출처가 확인되지 않은 스킬 후보 선택, 직접 만든 ask 규칙',
         '끄기 · /yolo off'].join('\n')
      : 'YOLO 꺼짐 · 질문과 승인 요청을 다시 표시합니다.')
  }), aliases:['욜로']},
  local('access','현재 실행 권한과 승인 정책',async () => text([
    '실행 권한 · '+process.env.QWEN4_SANDBOX_MODE+' · 승인 · '+process.env.QWEN4_APPROVAL+(yolo()?' · YOLO 켜짐 (/yolo off)':''),
    '작업 폴더 · '+process.env.QWEN4_WORKSPACE+' · 밖의 삭제·이동은 '+(process.env.QWEN4_SANDBOX_MODE==='danger-full-access'?'도구 위치만 허용':'차단')+(process.env.QWEN4_APPROVAL==='never'?'':' · 막힌 명령은 오너 승인 후 샌드박스 밖에서 실행'),
    '다음 실행 시 qwen --sandbox read-only|workspace-write|developer|danger-full-access --ask-for-approval untrusted|on-request|never',
    '기본값 · 메인 세션 danger-full-access, 워크트리·공유 세션·계정 사용 developer',
    '도구별 예외는 /permissions 에서 관리합니다. 실행 중에는 OS 권한을 확대할 수 없습니다.',
  ].join('\n'))),
  local('manual', '공통 매뉴얼 미리보기 · --os macos|linux 주제 또는 요청문', async args => text(manualCommand(args))),
  local('result', '최근 작업 결과 및 미검증 항목 조회', async () => text(latestOutcome(getSessionId()))),
  local('skills', '현재 세션의 스킬 이름과 설치 출처', async (_, ctx) => text(formatSkillList(ctx.options.commands))),
  {...local('options', '모델 설정 조회 · 토큰 예산과 컨텍스트 설정', async args => text(modelOptionsCommand('options', args))), aliases:['옵션']},
  local('fast', '빠른 작업 · 모델별 최소 사고 강도', async args => text(modelOptionsCommand('fast', args))),
  local('balanced', '일반 작업 · 서버 기본 사고 강도', async args => text(modelOptionsCommand('balanced', args))),
  local('deep', '심층 작업 · 높은 사고 강도', async args => text(modelOptionsCommand('deep', args))),
  {...local('effort', '현재 사고 강도 조회 또는 변경', async args => text(modelOptionsCommand('effort', args))),
    argumentHint: effortLevels().join('|')},
  local('catalog', '설치 방식 검색 · 이름 또는 후보 ID로 설치 · 설치 이력', async (args, ctx) => text(await catalogControl(args, ctx))),
  {name:'catalog-pick', type:'local-jsx', description:'설치 방법 직접 선택', load: () => import('../local/catalogPick.js')},
  local('help', '사용 가능한 Qwen 명령과 확장 목록', async (_, ctx) => {
    const cmds = ctx.options.commands.filter(c => !c.isHidden && (c.type !== 'prompt' || c.userInvocable !== false))
    return text(['Qwen 로컬 명령', ...[...new Set(cmds.map(c => '/' + getCommandName(c)))].sort(),
      '모델 설정은 /options, 현재 도구는 /coding, 토큰 사용량은 /usage 에서 확인하세요.'].join('\n'))
  }),
  {...local('usage', '로컬 입력·출력 토큰 · hour / day / week', async args => text(await localUsageReport(args))), aliases: ['stats']},
  {...local('config', '프로젝트의 로컬 에이전트 설정', async () => {
    const profile = JSON.parse(read(state('profile.json')))
    return text(['언어 · ' + profile.language, '기본 프롬프트 · ' + (profile.systemPrompt || '기본값'),
      '설정 파일 · ' + state('profile.json'), '모델 · /options    권한 · /permissions    훅 · /hooks    확장 · /plugin'].join('\n'))
  }), aliases: ['settings']},

  {name:'telegram-bots', description:'Telegram 공용 봇 선택 및 등록', type:'local-jsx', isHidden:true,
    load: () => import('../local/telegramBots.js')},
  {name:'messenger-token', description:'Telegram 토큰 보안 입력', type:'local-jsx', isHidden:true,
    load: () => import('../local/messengerToken.js')},
  local('messenger', 'Telegram·Slack 연동 안내 및 현재 세션에서 다시 연결', async input => {
    const args = input.trim().toLowerCase()
    if (args === 'status') return text(await messengerControl('subscribe', 'status'))
    const select = /^telegram\s+(@[a-z0-9_]{5,32}|\d{1,20})$/.exec(args)
    if (select) return text(await manageMessenger('select','telegram',select[1]))
    const keywords = /^keywords\s+telegram(?:\s+(.+))?$/.exec(args)
    if (keywords) return text(await manageMessenger('keywords','telegram',keywords[1]))
    const match = /^(?:(reload|setup|disconnect)\s+)?(telegram|slack)$/.exec(args)
    return text(match ? await manageMessenger(match[1] === 'reload' || match[1] === 'disconnect' ? match[1] : 'connect', match[2]!) : messengerUsage)
  }),
  local('subscribe', '봇 DM을 현재 세션에 연결하거나 연결 상태 확인', async args => text(await messengerControl('subscribe', args))),
  local('unsubscribe', '현재 세션의 메신저 구독 해제', async args => text(await messengerControl('unsubscribe', args))),
  local('worktree', '워크트리 생성·추가 작업·증분 병합', async (args, ctx) => text(await manageWorktree(args, ctx.messages))),
  local('knowledge', '지식 검색 · categories, legend, recent, explain, show, feedback, status, legacy', async args => {
    if(!/^legacy\s/.test(args)){
      const value=await knowledgeRequest<string>({action:'command',args:args.trim().split(/\s+/).filter(Boolean)})
      if(value)return text(value)
    }else args=args.slice(7)
    const terms = [...new Set(args.normalize('NFC').toLowerCase().trim().split(/\s+/).filter(Boolean))].slice(0, 4)
    if (!terms.length) return text('사용법 · /knowledge 키워드 (예: 라우팅, Android, 아키텍처)')
    const matches = new Map<string, string>()
    for (const term of terms) {
      const key = createHash('sha256').update(term).digest('hex').slice(0, 24)
      const value = read(join(process.env.QWEN4_LEARNING!, 'key-' + key + '.json'))
      if (!value) continue
      for (const item of JSON.parse(value)) {
        if (typeof item.content !== 'string' || textToolCall(item.content)) continue
        matches.set(item.path, item.content + '\n  ' + item.confidence + ' · .agent/knowledge/' + item.path)
      }
    }
    return text([...matches.values()].slice(0, 6).join('\n') || '이 키워드의 공유 지식 자산이 없습니다.')
  }),
  local('evaluation', '최근 작업의 속도·품질과 다음 계획', async () => text(latestReview(getSessionId()))),
  local('threads', '프로젝트의 세션과 에이전트별 작업 상태', async () => {
    openThreadStatus()
    const now = Date.now()
    return text(listThreads(now).map(t => describeThread(t, now)).join('\n') || '활성 스레드 없음')
  }),
  local('coding', '코딩 도구 및 작업 명령 목록', async (_, ctx) => text([
    '탐색 · AGENTS.md, 파일 패턴·본문 검색, 구간 읽기',
    '설계 · 계획 모드, 단계별 작업 추적, 승인 후 구현',
    '수정 · 여러 파일 편집, 생성, 노트북 셀 편집, Git 패치',
    '검증 · /check 빌드·테스트·타입·린트, /debug-code 오류 재현·수정·회귀 확인',
    '리뷰 · /review-changes 현재 diff 또는 커밋 검토, /rewind 파일 편집 체크포인트(대화형)',
    '분업 · Agent 탐색·계획·구현 위임, 백그라운드 작업 조회·중단, /threads',
    '공통 매뉴얼 · /manual git, /manual --os linux 잠자기 방지 · 마지막 작업 결과 /result',
    '격리 · qwen -w 이름, 버전별 독립 파일·Git 저장소',
    '컨텍스트 · /context, /compact, --continue, --resume, --shared-session',
    '확장 · 스킬·플러그인·MCP·훅, /routes, /permissions. LSP는 언어 서버 플러그인 연결 시 활성화',
    '지식·평가 · /knowledge 키워드, /evaluation. 작업 기록은 .agent/history.noindex/에 보관',
    '현재 도구 · ' + ctx.options.tools.map(t => t.name).sort().join(', '),
  ].join('\n'))),
  workflow('check', '프로젝트의 검증 명령 실행', 'Inspect project instructions, manifests, and CI to discover the applicable test, build, typecheck and lint commands. Run the relevant checks within scope and permissions. Report each actual result, skipped checks, and blockers. Do not edit source files.'),
  workflow('debug-code', '오류 재현, 수정, 회귀 확인', 'Inspect project instructions and reproduce the reported coding failure with the smallest relevant check. Inspect its cause, make a focused fix, rerun the reproduction and related checks, and report the diff and actual results.'),
  workflow('review-changes', '로컬 코드 변경사항 리뷰', 'Review the requested local diff, commit, or base branch. If no target is specified inspect staged and unstaged changes and relevant new files. Read callers and tests. Report concrete regressions in severity order with path, line, and reproduction or verification. Report any test gaps. Leave files unchanged.'),
  local('routes', 'Show prompt routes, active commands and tools', async (_, ctx) => text([
    ...routes().filter(r => r.command ? ctx.options.commands.some(c => c.name === r.command || c.aliases?.includes(r.command!))
      : ctx.options.tools.some(t => t.name === r.tool)).map(r => (r.prefix ?? r.phrase) + ' → ' + (r.command ? ['/' + r.command, r.args].filter(Boolean).join(' ') : r.tool)),
    'Commands: ' + ctx.options.commands.map(c => c.name).sort().join(', '),
    'Tools: ' + ctx.options.tools.map(t => t.name).sort().join(', '),
  ].join('\n'))),
  local('shared', 'Read or append a project handoff shared between sessions', async args => {
    const path = state('shared.jsonl')
    if (args.trim()) appendFileSync(path, JSON.stringify({ session: getSessionId(), text: args.trim() }) + '\n', { mode: 0o600 })
    return text(read(path).trim().split('\n').filter(Boolean).slice(-12).map(line => JSON.parse(line).text).join('\n') || '공유 메모가 없습니다.')
  }),
  local('sessions', 'List named workspace conversations and their IDs', async () => {
    const dir = state('shared-sessions')
    const names = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile()) : []
    return text(names.map(f => f.name + '  ' + read(join(dir, f.name))).join('\n') || '등록된 공용 세션 없음')
  }),
  local('session-info', 'Show local session ID, workspace, model context and goal', async () =>
    text([getSessionId(), process.env.QWEN4_SHARED_SESSION || '개별 세션', process.env.QWEN4_WORKSPACE, join(process.env.QWEN4_LEARNING!, getSessionId()), process.env.OPENAI_MODEL + ' · ' + process.env.QWEN4_AGENT_CONTEXT + ' tokens', read(goalPath()) || '활성 목표 없음'].join('\n'))),
  {
    name: 'goal', type: 'prompt', source: 'builtin', contentLength: 0, progressMessage: 'goal',
    disableModelInvocation: true, description: 'Set a verified session goal, view status, or cancel it',
    async getPromptForCommand(input) {
      const args = input.trim()
      if (args && args !== 'status') {
        const value = args === 'cancel' ? { status: 'cancelled' } : { status: 'active', text: args, retries: 0 }
        const temp = goalPath() + '.' + randomUUID()
        writeFileSync(temp, JSON.stringify(value), { mode: 0o600 })
        renameSync(temp, goalPath())
      }
      const summary = read(goalPath()) || 'No current goal'
      const task = !args || args === 'status' || args === 'cancel' ? 'Report goal status: ' :
        'Carry out and verify this goal. End with GOAL_COMPLETE: and specific evidence, or GOAL_BLOCKED: and the blocker. Goal: '
      return [{ type: 'text', text: task + summary }]
    },
  },
]
