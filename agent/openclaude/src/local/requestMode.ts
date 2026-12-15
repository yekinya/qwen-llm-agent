import { platforms } from '../../../defaults/manuals/index.mjs'
import { allowsTestSetup } from './projectRestore.ts'

export function statusRequest(input: string) {
  return /^(?:(?:지금\s*|아까\s*|방금\s*|이전\s*)?(?:작업(?:은|이)?\s*)?(?:어떻게\s*(?:됐|되었|돼가|되고\s*있)(?:어|나요|어요|죠)?|다\s*됐어|끝났어|(?:진행\s*상황|진행률|작업\s*상태|작업\s*결과|처리\s*결과|결과)(?:를|는|은|가)?\s*(?:알려|보여|보고해)?\s*(?:줘|주세요)?)|how did it go|last result|task status)[.!?？\s]*$/i.test(input.trim().normalize('NFC'))
}

export function otherTarget(request: string, host = process.platform) {
  const systems = platforms(request,host)
  return systems.length !== 1 || systems[0] === 'unknown' || systems[0] !== platforms('',host)[0]
}

export type Mode = 'direct' | 'prepare' | 'plan'
export function requestMode(request: string): Mode {
  const s = request.trim().normalize('NFC')
  // Explicit coordination, existing project specifications and formal reviews
  // keep their intake and dependency checks. Routine work stays in the caller.
  if (/^\/(?:goal|loop|check|review-changes|debug-code)\b|\bSPEC[-_]\w|(?:하위|서브|병렬|여러)\s*(?:작업|에이전트|스레드)|분담해|\b(?:subagents?|workers?|parallelize|orchestrate)\b/i.test(s) ||
      /위임해|\bdelegate\b/i.test(s) && !/\b(?:codex|gpt|chatgpt|claude|gemini|mcp|llm)\b|외부\s*모델|코덱스/i.test(s) ||
      /아키텍처|스키마|마이그레이션|스킬|\b(?:architecture|schema|migration|skills?)\b/i.test(s) ||
      /(?:구현|제작|개발|구축|리팩터|전면\s*수정|implement|develop|refactor|build).{0,45}(?:프로젝트|홈페이지|웹사이트|앱|website|application|project)|(?:프로젝트|홈페이지|웹사이트|웹\s*앱|전체|여러\s*파일).{0,50}(?:구현해|제작|개발|구축|리팩터|만들어)/i.test(s) ||
      (s.match(/^\s*\d+[.)]\s+.*(?:파일|문서|페이지|모듈|서비스).{0,22}(?:작성|생성|제작|수정|구현)/gm)?.length ?? 0) >= 2 ||
      /(?:비교해|\bcompare\b)/i.test(s) && (s.match(/\.[a-z]{1,6}\b/gi)?.length ?? 0) >= 2) return 'plan'
  if (otherTarget(s) || /(?:설치|연동)\s*(?:여부|된|되어|상태|방법|경로|가이드|확인)|설치\s*없이|\b(?:installed|how to install)\b/i.test(s) && !/설치해|설치하|설치\s*진행/.test(s)) return 'direct'
  if (allowsTestSetup(s) || /설치|의존성\s*복원|\b(?:install|setup|npm\s+(?:i|ci|add)|pnpm add|yarn add)\b/i.test(s)) return 'prepare'
  return 'direct'
}

export function directTool(name: string) {
  return !['PrepareTask','PlanWork','Agent'].includes(name)
}

export function foreignSystemCommand(tool: string, input: Record<string, unknown>) {
  if (tool !== 'Bash') return false
  return /(?:^|[\s/;&|()])(?:pmset|caffeinate|shutdown|reboot|poweroff|halt|loginctl|systemctl|systemd-inhibit|launchctl|service|brew|apt(?:-get)?|dnf|yum|pacman|zypper|apk)(?:\s|$)/i.test(String(input.command))
}
