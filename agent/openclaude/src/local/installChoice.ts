import type { Prerequisites } from './prerequisites.js'
import type { Candidate } from './catalog.js'

export type InstallQuestion = {
  question: string; header: string; multiSelect: boolean
  options: {label: string; description: string}[]
}
export type InstallChoice = {
  kind: 'select' | 'source' | 'blocked' | 'target' | 'catalog' | 'dependencies'
  names: string[]
  candidates?: Candidate[]
  question: InstallQuestion
}
const stop = {label: '이번 작업 중단', description: '설치를 실행하지 않고 이 작업을 끝냅니다.'}
const hold = '설치를 보류했습니다.'
const discover = {label:'검색 후 설치', description:'표시한 스킬만 카탈로그에서 찾아 설치하고 등록을 다시 확인합니다.'}
const refresh = {label:'환경 다시 확인', description:'준비된 도구와 현재 프로젝트 등록 상태를 다시 확인합니다.'}
const installReply = /^(?:(?:찾아서?|검색해서?)\s*)?(?:설치(?:해(?:\s*줘|\s*주세요)?|하세요|(?:하고|(?:한\s*)?후)\s*(?:계속\s*)?진행(?:해(?:\s*줘|\s*주세요)?|해야지|하세요)?|하고|해봐|해라)?|다운\s*받아(?:서|줘|와)|install(?: it)?(?: and continue)?)[.!]?$/i
export const installExamples = '설치 예시 · context7 을 설치해줘 / npm install three'
export const bareInstall = /^(?:설치(?:해\s*(?:줘|주세요)|하세요)?|install(?: it)?)[.!]?$/i
export function targetChoice(): InstallChoice {
  return {kind: 'target', names: [], question: {header: '설치 대상', multiSelect: false,
    question: '무엇을 설치할까요? 직접 입력에 “context7 을 설치해줘” 또는 “npm install three”처럼 입력하세요.',
    options: [{label: '설치 예시 보기', description: '설치 대상과 명령을 입력하는 예시를 표시합니다.'}, stop]}}
}
export function sourceChoice(name: string, reason: string, skill: boolean, canDiscover = skill): InstallChoice {
  return {kind: skill ? 'source' : 'blocked', names: [name], question: {header: '설치 조건', multiSelect: false,
    question: name + ' · ' + reason + (skill ? ' 로컬 원본은 직접 입력에 프로젝트 안의 폴더 경로를 지정하세요.' : ' 어떻게 진행할까요?'),
    options: skill && canDiscover ? [stop, discover, refresh] : [stop, refresh]}}
}
export function dependencyChoice(names: string[]): InstallChoice {
  return {kind:'dependencies', names, question:{header:'프로젝트 의존성', multiSelect:false,
    question:'다음 npm 패키지의 설치 범위를 확인하세요 · ' + names.join(', '),
    options:[{label:'프로젝트 의존성 설치', description:'목록의 패키지를 카탈로그에서 확인하고 차례로 설치합니다.'}, stop]}}
}

function retryChoice(plan: Prerequisites, choice: InstallChoice, hint: string): undefined {
  const question = choice.question.question.split('\n입력 안내 · ')[0] + '\n입력 안내 · ' + hint
  plan.choice = {...choice, question:{...choice.question, question}}
  plan.blocker = question
  return undefined
}

function approvesDependencies(answer: string) {
  // Accept a short affirmative or an unqualified batch instruction. A condition,
  // exclusion or additional package in the answer needs a new selection.
  answer = answer.replace(/^npm\s*(?:으로|로|설치(?:를)?|install)?\s*(?:설치)?(?:하면\s*(?:돼|됩니다|되잖아)|진행해(?:줘)?|사용해(?:줘)?)[.!]\s*/i, '')
  return /^(?:yes|y|네|예|진행|설치(?:해\s*(?:줘|주세요)?)?|설치 진행|프로젝트 의존성 설치)[.!]?$/i.test(answer) ||
    /^(?:(?:순차적으로|차례로|npm(?:으로|로)?)\s+)*(?:프로젝트\s*)?의존성(?:들)?(?:을|를)?\s*(?:순차적으로\s*|차례로\s*)?설치(?:해(?:\s*(?:줘|주세요))?|하세요)[.!]?$/i.test(answer) ||
    /^install (?:the |all )*(?:project )?dependencies(?: (?:sequentially|in order))?[.!]?$/i.test(answer)
}
function candidateLabel(row: Candidate, rows: Candidate[]) {
  return rows.some(other => other.display === row.display && other.id !== row.id) ? row.display + ' · ' + row.id : row.display
}
export function catalogChoice(name: string, selectionKey: string, rows: Candidate[], inferred=false): InstallChoice {
  const options = rows.slice(0, 3).map(r => ({label:candidateLabel(r, rows), description:r.origin + ' · ' + r.ref + ' · ' + r.id}))
  return {kind:'catalog', names:[selectionKey], candidates:rows, question:{header:'설치 후보', multiSelect:false,
    question:name + (inferred ? ' · 한글에서 추정한 이름입니다. 일치하는 설치 원본을 선택하세요.' : ' 설치 원본을 선택하세요.') + (rows.length > 3
      ? ' 추가 후보는 직접 입력에 ID를 넣으세요.\n' + rows.slice(3).map(r => r.display + ' · ' + r.id).join('\n') : ''),
    options:inferred ? [stop,...options] : [...options, stop]}}
}
export function selectChoice(names: string[]): InstallChoice {
  const batch = names.slice(0, 4)
  const multiple = batch.length > 1
  return {kind: 'select', names: batch, question: {header: '설치 범위', multiSelect: multiple,
    question: multiple ? '이번에 설치할 항목을 선택하세요. 선택하지 않은 항목은 제외합니다.' : batch[0] + ' 설치를 진행할까요?',
    options: multiple ? batch.map(label => ({label, description: '이 프로젝트에 설치'})) :
      [{label: '설치 진행 (권장)', description: batch[0] + ' 설치 후 실제 사용 가능 여부를 확인합니다.'}, stop]}}
}

export function answerInstall(plan: Prerequisites, choice: InstallChoice, raw: string): string | undefined {
  const answer = raw.trim().replace(/ \(권장\)/g, '')
  if (answer === stop.label || /^(?:중단|취소|보류|설치(?:를)?\s*하지\s*마(?:세요)?|아니요?|no|stop|cancel)[.!]?$/i.test(answer)) return hold
  if (choice.kind === 'target') return installExamples
  const name = choice.names[0]!
  if (choice.kind === 'catalog') {
    const singleSkill=choice.candidates?.length===1 && choice.candidates[0]?.kind==='skill'
    const row = singleSkill && installReply.test(answer) ? choice.candidates![0] :
      choice.candidates?.find((r, _, rows) => candidateLabel(r, rows) === answer || r.id === answer)
    if (!row) return retryChoice(plan, choice, '목록의 후보 또는 표시된 후보 ID를 선택하세요.')
    plan.selectedCatalog.set(name, row)
  } else if (choice.kind === 'dependencies') {
    if (!approvesDependencies(answer)) return retryChoice(plan, choice, '목록을 설치하려면 프로젝트 의존성 설치, 취소하려면 이번 작업 중단을 선택하세요.')
    for (const target of choice.names) plan.approvedDependencies.add(target)
  } else if (choice.kind === 'select') {
    const selected = choice.question.multiSelect ? answer.split(', ').filter(v => choice.names.includes(v)) :
      answer === '설치 진행' ? [name] : []
    if (!selected.length) return retryChoice(plan, choice, '설치할 항목을 목록에서 선택하세요.')
    for (const target of choice.names) {
      if (selected.includes(target)) plan.confirmed.add(target)
      else plan.skipped.add(target)
    }
  } else if (answer === refresh.label) {
    plan.discoveries.clear()
  } else if (choice.kind === 'source' && (answer === discover.label || installReply.test(answer))) {
    // Bind a follow-up to this one question. Never use an installation sentence as a path.
    if (!choice.question.options.some(opt => opt.label === discover.label))
      return '같은 스킬 검색을 반복하지 않았습니다. ' + choice.question.question.split(' 로컬 원본')[0]
    plan.ownerSources.delete(name)
    plan.skillRequests.add(name)
  } else {
    if (choice.kind !== 'source' || !answer || /[\r\n\0]/.test(answer) || answer.length > 1024)
      return retryChoice(plan, choice, '표시된 선택지로 다시 응답하세요.')
    const path = answer.replace(/\/SKILL\.md$/, '') || '.'
    if (/^(?:https?:|~)|(?:^|\/)\.\.(?:\/|$)/i.test(path) ||
        (!path.includes('/') && (!/^[\w.가-힣-]+$/.test(path) || /설치|다운\s*받|진행|해주세요|해줘|^네$|^yes$/i.test(path))))
      return retryChoice(plan, choice, '표시된 선택지 또는 ./skills/이름처럼 프로젝트 안의 원본 경로를 지정하세요.')
    plan.ownerSources.set(name, path)
  }
  plan.choice = undefined
  plan.refresh = true
}

export function choiceText(q: InstallQuestion) {
  return q.question + '\n' + q.options.map((option, i) => (i + 1) + '. ' + option.label + ' — ' + option.description).join('\n')
}
