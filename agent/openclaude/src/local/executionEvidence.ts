import { openSync, closeSync, readSync, fstatSync, constants, realpathSync, readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import {reasonOf,toolKind} from './incidentEvidence.mjs'
import { isAbsolute, relative, resolve } from 'node:path'

// Keep only derived, bounded labels. Never copy command arguments, environment,
// model event payloads or arbitrary stdout to the history index.
type Ledger = {
  request:string; started:number; evidence:Set<string>; unresolved:Map<string,string>
  failed:number; childFailures:number; failureDetail:string; testsFailed:boolean; lastCheck:string
  workTree?: {children:(key:string)=>{phase:string}[]}
}
export function observe(t:Ledger, name:string, input:Record<string,unknown>, ok:boolean, output:unknown, nativeResult:unknown) {
  const cmd = typeof input.command === 'string' && name === 'Bash' ? input.command.trim() : ''
  const result = nativeResult && typeof nativeResult === 'object' ? nativeResult as Record<string, unknown> : undefined
  const foreground = !input.run_in_background && !result?.backgroundTaskId && !result?.interrupted
  const out = Array.isArray(output) ? output.map(b=>b?.type === 'text' ? b.text : '').join('\n') : String(output ?? '')
  const body = [out, result?.stdout, result?.stderr].filter(v=>typeof v==='string').join('\n').replace(/\x1b\[[0-9;]*m/g,'')
  const marker = /(?:echo|printf)\s+[^;\n]*\$\?/.test(cmd) && /(?:^|\n)\s*(?:EXIT(?:_CODE)?|STATUS)\s*[:=]\s*(\d+)\s*(?:\n|$)/i.exec(body)
  const code = marker ? Number(marker[1]) : name==='Bash' && Number.isInteger(result?.exitCode) ? Number(result?.exitCode) : 0
  const test = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|vitest|jest)|(?:(?:npx\s+(?:--no-install\s+)?)|(?:\.\/)?node_modules\/\.bin\/)?(?:vitest|jest)|node --test)\b/.test(cmd)
  const red = test && /^\s*(?:(?:Tests?|Test Files|Test Suites)\s*:?\s*[1-9]\d* failed|(?:#|ℹ)\s+fail [1-9]\d*)/mi.test(body)
  const codex = /(?:^|[|;&\n])\s*(?:timeout\s+\d+\w?\s+)?(?:\/[\w./-]+\/)?codex\s+exec(?:\s|$)/i.test(cmd) && !/--help\b|(?:^|\s)-h\b/.test(cmd)
  let eventError=false, completed=false, generated=false
  if (codex) for (const line of body.split('\n')) {
    if (!line.trimStart().startsWith('{') || line.length > 1048576) continue
    try {
      const event = JSON.parse(line)
      if (event.type === 'turn.failed') eventError = true
      if (event.type === 'turn.completed') completed = true
      if (event.type === 'response.image_generation_call.completed' ||
          event.type === 'item.completed' && ['image_generation','image_generation_call'].includes(event.item?.type) && event.item?.status === 'completed') generated = true
    } catch {}
  }
  const listener = /\bhttp\.server\b|\bserve\b|\blisten\s*\(|\b(?:vite|next)\b|curl.+(?:localhost|127\.0\.0\.1)/i.test(cmd)
  if (listener && /(?:^|\n)000\s*$|listen EPERM|SERVER_ERR:EPERM|socket\.bind\(self\.server_address\)[\s\S]*?Operation not permitted/.test(body)) ok=false
  if (code || red || eventError || result?.interrupted) ok = false
  if(listener && !ok) t.unresolved.set('preview', /EPERM|Operation not permitted/.test(body)
    ? '로컬 서버 기동 차단 · EPERM · 브라우저 렌더링 미확인' : '로컬 서버 검증 실패 · 응답 미확인')
  if (!ok && !body.startsWith('빌드 재실행 보류 · ')) {
    const exit=code || (name==='Bash'?Number(/^Exit code (\d+)\b/i.exec(body)?.[1]):0)
    const cause = exit ? '종료 코드 ' + exit : red ? '테스트 실패' : eventError ? 'turn.failed' :
      /File has not been read yet|File must be read first/i.test(body) ? '편집 전 파일 읽기 필요' :
      /File has been modified since read/i.test(body) ? '읽은 후 파일 변경됨' :
      /operation not permitted|\bEPERM\b/i.test(body) ? 'EPERM' : /permission denied|\bEACCES\b/i.test(body) ? '권한 거부' :
      /\bEISDIR\b/i.test(body) ? '폴더에 파일 읽기 요청' :
      /String to replace not found|matches of the string to replace/i.test(body) ? '편집 문자열 불일치' :
      /not found|file does not exist|\bENOENT\b/i.test(body) ? '경로 또는 명령 없음' : /timeout|timed out/i.test(body) ? '시간 초과' : '호출 실패'
    const build=cmd&&toolKind(name,input)==='빌드'?reasonOf(body):''
    t.failureDetail = (codex ? 'codex exec' : name.slice(0,60)) + ' · ' + cause+
      (build&&build!=='원인 미확인'&&build!==cause?' · '+build:'')
  }
  if (red && /[|;&]/.test(cmd)) t.unresolved.set('tests','테스트 실패 · 파이프 없이 재검사 필요')
  // Match foreground commands and protocol events separately. A successful
  // shell wrapper, help text or authentication alone is not provider evidence.
  if (codex) {
    if (!ok) t.unresolved.set('codex',t.failureDetail)
    else if (foreground && completed) {
      t.evidence.add('Codex turn.completed')
      t.unresolved.delete('codex')
      if (generated) t.evidence.add('이미지 생성 이벤트')
    }
  }
  if (ok && foreground && /^mcp__/.test(name) && !result?.isError && body.trim()) {
    t.evidence.add('MCP 호출')
    if (/^mcp__[^_]*(?:codex|openai|chatgpt|gpt)[\w-]*__/i.test(name)) {
      if (/__image_?gen(?:eration)?$|__generate_image$/i.test(name)) t.evidence.add('이미지 생성 도구 호출')
      if (/__(?:codex|codex-reply|chat|responses?)$/i.test(name)) t.evidence.add('외부 모델 MCP 호출')
    }
  }
  if (ok && foreground && /^brew (?:list --versions|info --json)\s+[\w@./-]+$/.test(cmd) && /\d+\.\d+/.test(body) &&
      (!cmd.startsWith('brew info') || /"installed"\s*:\s*\[\s*\{/.test(body))) t.evidence.add('brew 설치 조회')
  if (ok && foreground && /^(?:\/[\w./-]+\/)?git\s+(?:status|diff|log|branch|rev-parse)\b[^;&|]*(?:&&\s*git\s+(?:status|diff|log|branch|rev-parse)\b[^;&|]*)*$/.test(cmd)) t.evidence.add('Git 조회')
  return ok
}

export function requestedPng(request:string, root:string, started:number) {
  const match = /(?:^|[\s(‘"'\x60])([./\w가-힣-]+\.png)\b/i.exec(request)
  if (!match || !root) return
  let fd:number|undefined
  try {
    const path = resolve(root,match[1]!)
    const rel = relative(realpathSync(root),realpathSync(path))
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false
    fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.mtimeMs < started || stat.size < 45) return false
    const header = Buffer.alloc(24)
    if (readSync(fd,header,0,24,0) !== 24 || header.subarray(0,16).toString('hex') !== '89504e470d0a1a0a0000000d49484452') return false
    const w=header.readUInt32BE(16), h=header.readUInt32BE(20)
    if(!w || !h || w*h>16777216 || stat.size>64*1024*1024)return false
    const png=PNG.sync.read(readFileSync(fd),{checkCRC:true})
    return png.width===w && png.height===h ? 'PNG 디코딩 ' + w + '×' + h : false
  } catch { return false } finally { if (fd !== undefined) closeSync(fd) }
}

export function outstanding(t: Ledger, root:string) {
  const issues = [...t.unresolved.values()]
  if (t.testsFailed) issues.push('검사 실패 · ' + t.lastCheck)
  const jobs = t.workTree?.children('main') ?? []
  const unfinished = jobs.filter(j=>j.phase !== '완료')
  if (unfinished.length) issues.push('하위 작업 미완료 ' + unfinished.length + '건')
  const s = t.request
  const how = /(?:방법|가이드|설명|예시|어떻게\s*(?:해|하|할)|how (?:to|do)|example)/i.test(s) && !/(?:생성|저장|실행|연동|호출|설치)(?:해|하|할\s*것)|만들어/.test(s)
  if (!how && /\b(?:codex|gpt|chatgpt)\b|코덱스/i.test(s) && /(?:호출|연동|문의|물어봐|질문해|위임해|codex exec)/i.test(s) &&
      !/연동\s*(?:상태|여부)|호출\s*(?:상태|이력)|--help/.test(s) && !t.evidence.has('Codex turn.completed') &&
      !t.evidence.has('외부 모델 MCP 호출') && !t.evidence.has('이미지 생성 도구 호출')) issues.push('외부 모델 호출 완료 미확인')
  if (!how && /\bmcp\b/i.test(s) && /(?:실제|직접)\s*(?:도구를?\s*)?호출|(?:mcp|도구)(?:로|를)?\s*호출해/i.test(s) &&
      !t.evidence.has('MCP 호출')) issues.push('MCP 도구 호출 미확인')
  if (!how && /(?:이미지|그림|사진|png|image).{0,50}(?:생성|만들|그려|저장)|(?:generate|create|draw).{0,40}(?:image|png)|그려\s*줘/i.test(s)) {
    if (/\b(?:codex|gpt|openai|chatgpt)\b|코덱스/i.test(s) && !t.evidence.has('이미지 생성 이벤트') && !t.evidence.has('이미지 생성 도구 호출')) issues.push('요청한 이미지 생성 도구 실행 미확인')
    const png = requestedPng(s,root,t.started)
    if (png === false) issues.push('지정한 새 PNG 미확인')
    else if (png) t.evidence.add(png)
  }
  if (!how && /(?:\b(?:home)?brew\b|홈브루)/i.test(s) && /설치\s*(?:해|하|좀|부탁|요청|$)|\binstall\s+\S+/i.test(s) && !t.evidence.has('brew 설치 조회')) issues.push('brew 설치 조회 미확인')
  return issues
}
