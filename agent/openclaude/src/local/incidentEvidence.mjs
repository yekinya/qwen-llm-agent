import {unlinkSync,openSync,closeSync,readSync,writeSync,constants as C,fstatSync,mkdirSync,realpathSync,readdirSync,statSync,renameSync} from 'node:fs'
import {join,resolve,relative,isAbsolute} from 'node:path'

// Never persist raw shell output, command arguments, environment variables or prompts.
const rules=[
  // An Edit error echoes the requested text, so classify it before any rule can match that echo.
  ['편집 문자열 불일치',/String to replace not found|matches of the string to replace|편집 문자열 불일치/i],
  ['사이트 확인 필요',/사이트가 브라우저에서 직접 확인을 요구/],
  // A browser binary started from the agent shell dies at Mach port registration. Name the supported route.
  ['브라우저 직접 실행 불가',/mach_port_rendezvous|bootstrap_check_in|(?:Chrome|Chromium|chrome-headless-shell)[^\n]{0,400}Abort trap|Abort trap: 6[^\n]{0,400}(?:Chrome|Chromium|headless)/i],
  ['검색 결과 미확인',/검색 결과에서 제목과 원문 링크를 확인하지 못했/],
  ['본문 미확인',/이 페이지에서 읽을 수 있는 본문을 찾지 못했/],
  ['권한 거부',/EPERM|EACCES|operation not permitted|permission denied|not authorized|승인 거절|접근 거부|권한 거부|denied by|not allowed|E403|HTTP(?:\/\S+)?\s+403\b|forbidden/i],
  ['인증 필요',/E401|HTTP(?:\/\S+)?\s+401\b|unauthorized|authentication failed/i],
  ['저장 공간 부족',/ENOSPC|no space left/i],
  ['메모리 부족',/out of memory|ENOMEM|oom[- ]kill|heap limit/i],
  ['포트 사용 중',/EADDRINUSE|address already in use/i],
  ['편집 전 다시 읽기',/file (?:must be read first|has not been read|has been modified since read)|편집 전 파일 읽기|읽은 후 파일 변경/i],
  ['의존성 충돌',/ERESOLVE|peer dep|dependency conflict|lockfile.*(?:invalid|out of date)/i],
  ['Makefile 위치 오류',/no targets specified and no makefile found|make(?:\[\d+\])?:.*(?:no makefile|cannot find (?:a )?makefile)|makefile:\s*no such file or directory/i],
  ['컴파일 선언 오류',/error:\s*(?:unknown type name|use of undeclared identifier|no (?:type|member|template) named|undeclared identifier|.*? (?:was not declared in this scope|does not name a type|is not a member of))|error TS2304\b/i],
  ['링크 오류',/undefined symbols for architecture|undefined reference to|linker command failed|ld: (?:library|framework) not found/i],
  ['컴파일 오류',/\.(?:[ch](?:pp|xx)?|cc|hh|m|mm|tsx?|jsx?|rs|go|java):\d+(?::\d+)?:\s*(?:fatal )?error\b|\berror TS\d{4}:/i],
  ['도구·파일 누락',/ENOENT|command not found|executable not found|no such file|does not exist|cannot find (?:module|package)|module_not_found|경로 또는 명령 없음/i],
  ['연결 일시 장애',/ECONNRESET|EAI_AGAIN|ETIMEDOUT|socket hang up|(?:HTTP(?:\/\S+)?\s+|status=)(?:429|502|503|504)\b/i],
  ['연결 실패',/ENOTFOUND|ECONNREFUSED|connection refused|DNS failure/i],
  ['시간 초과',/timeout|timed out|시간 초과|시간초과/i],
  ['검사 실패',/검사 실패|테스트 실패|tests? failed|assertionerror|test failure/i],
  ['모델 응답 오류',/turn\.failed|model_error|inference failed|model failed/i],
]
export function reasonOf(s){
  const text=String(s??'').slice(-32768).trim()
  const value=/^(401|403|429|502|503|504)$/.test(text)?'HTTP '+text:text
  return rules.find(([,pattern])=>pattern.test(value))?.[0]??'원인 미확인'
}
export function toolKind(name,input={}){
  if(name==='Bash'){
    const cmd=String(input.command??'')
    if(/\bqwen\s+browser\s+(?:search|read)\b/.test(cmd))return '공개 웹 조회'
    if(/\b(?:npm|pnpm|yarn|bun|pip3?|brew|cargo|apt(?:-get)?)\s+(?:install|ci|i|add|upgrade)\b|\bmake(?:\s+-C\s+\S+)?\s+install\b|catalog\/cli\.py['"]?\s+['"]?install\b|install-skill\.py/.test(cmd))return '설치'
    if(/\b(?:make|cmake)\b/.test(cmd))return '빌드'
    if(/\b(?:test|vitest|pytest|jest|verify|lint)\b/.test(cmd))return '검사'
    if(/\b(?:build|make|cmake|tsc)\b/.test(cmd))return '빌드'
    return '명령 실행'
  }
  return /^(?:Read|Edit|Write|Glob|Grep|PlanWork|Agent|Skill|Model|Preview|AskUserQuestion)$/.test(name)?name:name.startsWith('mcp__')?'MCP':'도구'
}
export function nextCheck(reason,kind){
  return ({
    '사이트 확인 필요':'해당 출처는 직접 확인이 필요하므로 다른 독립 작업을 진행',
    '브라우저 직접 실행 불가':'브라우저 실행 파일을 직접 띄우지 말 것. 화면은 qwen browser capture 대상, 검수는 qwen verify 대상 분야, PDF 저장은 qwen browser capture 대상 --pdf a4 사용',
    '검색 결과 미확인':'동일 요청을 반복하지 말고 확인한 출처만 보고',
    '본문 미확인':'검색 목록과 실제로 읽은 본문을 구분해 보고',
    '권한 거부':'권한과 작업 경계를 확인하고 동일 실행을 중지',
    '인증 필요':'로그인 상태 확인 후 오너에게 인증 요청',
    '저장 공간 부족':'남은 용량과 출력 경로 확인, 임의 삭제 금지',
    '메모리 부족':'메모리 상태와 동시 실행 수 확인',
    '포트 사용 중':'기존 서버 응답 확인 후 승인된 빈 포트 사용',
    '편집 전 다시 읽기':'최신 파일을 다시 읽고 변경 범위 재검토',
    '편집 문자열 불일치':'해당 구간을 다시 읽고 파일에 실제로 있는 문자열(공백·들여쓰기 포함)을 짧고 유일하게 지정',
    '의존성 충돌':'잠금 파일과 런타임 버전 비교, 강제 설치 금지',
    'Makefile 위치 오류':'이전 셸의 cd를 가정하지 말고 Makefile을 확인한 폴더를 make -C로 지정',
    '컴파일 선언 오류':'첫 오류 위치와 선언부의 이름·네임스페이스·헤더를 대조하고 누락된 선언을 수정한 뒤 같은 대상 재빌드',
    '컴파일 오류':'첫 컴파일 오류의 파일과 행을 확인하고 해당 소스 수정 후 재빌드',
    '링크 오류':'정의가 포함된 소스와 링크 대상을 확인하고 빌드 설정 수정 후 재검증',
    '도구·파일 누락':'현재 경로, 명령 위치, 필요한 파일과 버전 확인',
    '연결 실패':'대상 주소, DNS와 서비스 응답 확인',
    '검사 실패':'실패한 검사의 원인을 수정하고 같은 검사로 확인',
    '연결 일시 장애':'재시도 대기 시간과 기존 요청의 완료 여부 확인',
    '시간 초과':'기존 작업과 산출물 확인 후 중복 실행 방지',
  })[reason]??(kind==='설치'?'설치 상태와 잠금 파일부터 확인':'마지막 정상 결과와 오류 로그 확인')
}
function inside(root,path){
  const rel=relative(root,path)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) && realpathSync(path)===path
}
function tail(root,path,limit=32768){
  if(!inside(root,path))throw Error('프로젝트 경로 밖 또는 링크')
  const fd=openSync(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK)
  try {
    const stat=fstatSync(fd)
    if(!stat.isFile() || stat.nlink!==1)throw Error('일반 파일이 아님')
    const buf=Buffer.alloc(Math.min(stat.size,limit))
    const n=readSync(fd,buf,0,buf.length,stat.size-buf.length)
    return {text:buf.toString('utf8',0,n),mtime:stat.mtimeMs}
  }finally{closeSync(fd)}
}
export function inspectLog(root,file,since=0){
  if(!root || !file || isAbsolute(file) || !/\.(?:log|txt)$/.test(file))return '로그 경로 거절'
  try{
    const data=tail(root,resolve(root,file))
    if(data.mtime<since)return '이전 기록'
    const line=data.text.split(/\r?\n/).reverse().find(l=>reasonOf(l)!=='원인 미확인')
    return line?reasonOf(line):'알려진 오류 없음'
  }catch{return '열람 불가'}
}
export function recentErrors(root,since){
  const signals=new Set()
  for(const path of ['.agent-local/error.log','.agent-local/server.log','server.log','npm-debug.log']){
    const kind=inspectLog(root,path,since)
    if(!['이전 기록','알려진 오류 없음','열람 불가'].includes(kind))signals.add(kind)
  }
  return [...signals].join(', ')||'최근 프로젝트 로그에 분류 가능한 오류 없음'
}
function folder(root,create=false){
  if(!root || realpathSync(root)!==root)throw Error()
  let dir=root
  for(const name of ['.agent-local','diagnostics']){
    dir=join(dir,name)
    if(create)try{mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
    if(!inside(root,dir)||!statSync(dir).isDirectory())throw Error()
  }
  return dir
}
function channelKey(id){
  if(!/^[a-f0-9]{32}$/.test(id))throw Error('잘못된 세션')
  return id
}
export function journal(root,id,record){
  try{
    const path=join(folder(root,true),channelKey(id)+'.jsonl')
    const flags=C.O_APPEND|C.O_WRONLY|C.O_CREAT|C.O_NOFOLLOW|C.O_NONBLOCK
    let fd=openSync(path,flags,0o600)
    try{
      const stat=fstatSync(fd)
      if(!stat.isFile()||stat.nlink!==1)return false
      if(stat.size>512*1024){
        renameSync(path,path+'.old')
        closeSync(fd)
        fd=-1
        fd=openSync(path,flags|C.O_EXCL,0o600)
      }
      writeSync(fd,JSON.stringify(record)+'\n')
      return true
    }finally{if(fd!==-1)closeSync(fd)}
  }catch{return false}
}
export function lastRecord(root,match=''){
  try{
    const dir=folder(root)
    const files=readdirSync(dir).filter(f=>/^[a-f0-9]{32}\.jsonl$/.test(f)&&f.startsWith(match))
    const rows=[]
    for(const f of files.slice(-128))try{
      const row=JSON.parse(tail(root,join(dir,f),8192).text.trim().split('\n').at(-1))
      if(typeof row.at==='number' && typeof row.message==='string')rows.push(row)
    }catch{}
    const row=rows.sort((a,b)=>b.at-a.at)[0]
    if(row)return new Date(row.at).toISOString()+' · '+row.message.replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,340)
  }catch{}
  return ''
}
import {gateway} from '../../../model/gateway/client.mjs'
export async function modelStatus(){
  try{
    const {models}=await gateway().request('model.status',{},{timeout:2000})
    if(models.some(m=>m.active||m.queue))return '처리 또는 대기 요청 있음'
    if(models.some(m=>m.status==='loading'))return '모델 준비 중'
    if(models.some(m=>m.status==='ready'||m.status==='sleeping'))return '활성 요청 없음'
    return '상태 미확인'
  }catch{return '상태 조회 실패'}
}
export function liveThreads(root,now=Date.now()){
  const dir=join(root,'.agent','threads')
  const rows=[]
  try{
    if(!inside(root,dir))return rows
    for(const id of readdirSync(dir).filter(s=>/^[0-9a-f]{32}$/.test(s))){
      try{
        const data=JSON.parse(tail(root,join(dir,id,'status.json'),131072).text)
        if(!Number.isFinite(data.at)||Math.abs(now-data.at)>30000)continue
        const current=data.jobs.find(j=>j.id==='main'&&!j.end&&j.start>0)
        if(current)rows.push({id,start:current.start,phase:current.phase==='승인 대기'?'승인 대기':'진행',
          tool:toolKind(String(current.tool||'')),idle:current.quietSince, accepts:current.diagnostics===true})
      }catch{}
    }
  }catch{}
  return rows
}
// Legacy status heartbeats signalled liveness only. Associate a pending tool
// with the exact submission by timestamp, without exposing the tool input.
function pendingRead(root,row){
  try{
    const event=tail(root,join(root,'.agent/cli/events.jsonl')).text.trim().split('\n').reverse()
      .map(line=>{try{return JSON.parse(line)}catch{return null}})
      .find(e=>e?.event==='UserPromptSubmit'&&Math.abs(Date.parse(e.at)-row.start)<2000)
    if(!/^[a-f0-9-]{36}$/.test(event?.session))return
    const dir=join(root,'.agent/cli/config/projects')
    if(!inside(root,dir))return
    for(const sub of readdirSync(dir).slice(0,20)){
      let last
      try{
        const line=tail(root,join(dir,sub,event.session+'.jsonl'),65536).text.trim().split('\n').at(-1)
        last=JSON.parse(line)
      }catch{continue}
      if(last?.type==='assistant'&&Array.isArray(last.message?.content)&&last.message.content.some(b=>b.type==='tool_use'&&b.name===row.tool)){
        const ts=Date.parse(last.timestamp)
        if(ts>=row.start&&ts<=Date.now())return Math.floor((Date.now()-ts)/1000)
      }
    }
  }catch{}
}
// A manual trigger carries only the start timestamp. No text or executable payload.
export function requestCheck(root,row){
  if(!row.accepts)return false
  try{
    const path=join(folder(root,true),channelKey(row.id)+'.request')
    const fd=openSync(path,C.O_CREAT|C.O_EXCL|C.O_WRONLY|C.O_NOFOLLOW,0o600)
    try{writeSync(fd,String(row.start))}finally{closeSync(fd)}
    return true
  }catch{return false}
}
export function takeCheck(root,id,start){
  try{
    const path=join(folder(root),channelKey(id)+'.request')
    const message=tail(root,path,64)
    unlinkSync(path)
    return message.text===String(start)
  }catch{return false}
}
export async function diagnose(root,args=[]){
  let file,match='',error=''
  const usage='사용법 · qwen diagnose [--thread 세션앞자리] [--log 상대경로.log | --error 오류코드]'
  for(let i=0;i<args.length;i++){
    const arg=args[i]
    if(!args[i+1]||args[i+1].startsWith('--'))return usage
    if(arg==='--log'&&!file&&!error)file=args[++i]
    else if(arg==='--thread'&&!match)match=args[++i]
    else if(arg==='--error'&&!file&&!error)error=args[++i]
    else return usage
  }
  if(match&&!/^[a-f0-9]{6,32}$/.test(match))return '세션 앞자리 6~32자를 확인하세요.'
  const all=liveThreads(root).filter(j=>j.id.startsWith(match))
  const status=await modelStatus()
  const out=['메인 장애진단 · 수동 · 모델 서버 '+status]
  for(const row of all){
    const queued=all.length===1&&requestCheck(root,row)
    const pending=row.accepts?undefined:pendingRead(root,row)
    const silence=Number.isFinite(row.idle)?'새 진척 없음 '+Math.max(0,Math.floor((Date.now()-row.idle)/1000))+'초':
      pending!==undefined?'호출 후 결과 기록 없음 '+pending+'초':'진척 시각 미기록'
    out.push('#'+row.id.slice(0,6)+' · '+row.phase+' · '+row.tool+' · '+silence+
      (queued?' · 메인에 진단 요청 전달':row.accepts?' · 조회만 수행':' · 이전 실행기, 재시작 필요'))
  }
  if(all.length>1)out.push('세션이 여러 개입니다. --thread로 지정하면 해당 메인에 진단을 요청합니다.')
  if(!all.length)out.push('실행 중인 메인 세션 없음')
  if(file||error){
    const kind=file?inspectLog(root,file):reasonOf(error)
    out.push('오류 분류 · '+kind+' · '+nextCheck(kind,''))
  }else out.push('로그 · '+recentErrors(root,Date.now()-3600000))
  const previous=lastRecord(root,match)
  if(previous)out.push('최근 기록 · '+previous)
  return out.join('\n')
}
