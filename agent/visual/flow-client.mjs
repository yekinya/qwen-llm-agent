// Session-side half of `qwen browser flow`: reads the steps file, asks the host
// to run it, saves the pictures and prints a report the model can act on.
import {existsSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {plan,secretRef} from './flow.mjs'
import {findEntry,serve,within} from './client.mjs'

async function request(payload){
  const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
  if(endpoint){
    const reply=await fetch(new URL('../flow/',endpoint),{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(170000)})
    if(!reply.ok)throw Error('브라우저 서비스 HTTP '+reply.status+(reply.status===429?' · 다른 검사 진행 중':''))
    return reply.json()
  }
  if(process.env.QWEN4_SANDBOX_MODE)throw Error('현재 권한에서 브라우저 사용 불가')
  // Outside a session there is no credential store to draw on.
  if(payload.session||payload.steps.some(s=>typeof s.value==='string'&&secretRef.test(s.value)))
    throw Error('보관한 로그인과 세션 저장은 qwen 세션 안에서만 사용할 수 있습니다.')
  const {flow}=await import('./flow.mjs')
  return flow(payload)
}

export async function runFlow({base=process.env.QWEN4_WORKSPACE||process.cwd(),target,steps,size,session,show}={}){
  base=realpathSync(base)
  let server
  try{
    plan(steps)
    if(session!==undefined&&!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(session))throw Error('--session 이름은 영문자로 시작하는 40자 이내입니다.')
    target ||= findEntry(base)
    let url=target
    if(!/^http:\/\//i.test(target)&&!/^https:\/\/[^/]+\./i.test(target)){
      if(/^[a-z]+:\/\//i.test(target))throw Error('로컬 HTTP 주소 또는 프로젝트 안의 폴더만 지원합니다.')
      const folder=within(base,resolve(base,target))
      if(!existsSync(join(folder,'index.html')))throw Error('index.html 없음')
      server=await serve(folder)
      url='http://127.0.0.1:'+server.address().port+'/'
    }
    const result=await request({url,steps,...(size?{size}:{}),...(session?{session}:{}),...(show?{show:true}:{})})
    const dir=join('.agent-local','quality',randomUUID()), dest=join(base,dir)
    mkdirSync(dest,{recursive:true,mode:0o700})
    for(const shot of result.shots??[]){
      if(!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(shot.id))throw Error('잘못된 캡처 이름')
      writeFileSync(join(dest,shot.id+'.png'),Buffer.from(shot.png,'base64'),{flag:'wx',mode:0o600})
      delete shot.png
    }
    writeFileSync(join(dest,'report.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600})
    const done=(result.steps??[]).filter(s=>s.ok).length
    // A page of refusal is not the site's content, whatever the steps found on it.
    if(result.blocked)result.ok=false
    const lines=[(result.ok?'브라우저 흐름 통과':'브라우저 흐름 실패')+(result.window?(/숨긴/.test(result.runtime?.engine||'')?' · 숨긴 창에서 실행':' · 보이는 창에서 실행'):'')+' · '+done+'/'+(result.total??steps.length)+'단계 · '+
      ((result.ms??0)/1000).toFixed(1)+'초 · '+dir+(result.saved&&session?' · 세션 '+session+' 저장':'')]
    for(const s of result.steps??[])lines.push(String(s.i).padStart(2)+(s.ok?'  ':' ✗')+' '+s.step+' · '+s.ms+'ms'+(s.error?'\n     '+s.error:''))
    if(result.blocked)lines.push('사이트가 접속을 거절했습니다 (HTTP '+result.blocked+') · 아래 내용은 사이트의 페이지가 아니라 거절 화면입니다 · 로그인이 필요한 사이트면 qwen browser login 주소 를 실행하세요')
    if(result.errors?.length)lines.push('오류 · '+result.errors.join(' / '))
    if(result.url)lines.push('현재 주소 · '+result.url+(result.title?' · '+result.title:''))
    for(const shot of result.shots??[])lines.push('화면 · '+join(dir,shot.id+'.png'))
    if(result.failedRequests?.length)lines.push('실패한 요청 · '+result.failedRequests.join(' / '))
    if(result.consoleErrors?.length)lines.push('콘솔 오류 · '+result.consoleErrors.join(' / '))
    if(result.snapshot)lines.push('페이지 구조 (역할 "이름") · 대상은 여기 보이는 역할과 이름으로 지정\n'+result.snapshot)
    return {ok:result.ok===true,dir,summary:lines.join('\n')}
  }catch(e){return {ok:false,summary:'브라우저 흐름 미완료 · '+String(e.message).split('\n')[0].slice(0,300)}}
  finally{server?.close();server?.closeAllConnections()}
}

export async function flowCommand(args){
  const options={}
  const rest=[]
  for(let i=0;i<args.length;i++){
    if(args[i]==='--size'||args[i]==='--session'){options[args[i].slice(2)]=args[++i];if(!options[args[i-1].slice(2)])throw Error(args[i-1]+' 값이 필요합니다.')}
    else if(args[i]==='--snapshot')options.snapshot=args[i+1]&&!args[i+1].startsWith('--')?args[++i]:'/'
    else if(args[i]==='--show')options.show=true
    else rest.push(args[i])
  }
  let steps
  if(options.snapshot){
    // Look before writing steps: the page as roles and names.
    if(rest.length>1)throw Error('사용법 · qwen browser flow 대상 --snapshot [경로]')
    // A page path, not a file: the structure is printed, and a file name here would be opened as a page.
    if(!/^\//.test(options.snapshot)||/\.(?:json|txt|log|md)$/i.test(options.snapshot))throw Error('--snapshot 다음에는 열 페이지의 경로를 씁니다 (예 --snapshot /my/posts) · 파일 이름이 아닙니다 · 구조는 화면에 출력됩니다')
    steps=[{goto:options.snapshot},{snapshot:true}]
  }else{
    if(rest.length!==2)throw Error('사용법 · qwen browser flow 대상 단계파일.json [--session 이름] [--size 1280x800]')
    const file=resolve(rest[1])
    if(!existsSync(file))throw Error('단계 파일 없음 · '+rest[1])
    try{steps=JSON.parse(readFileSync(file,'utf8'))}catch(e){throw Error('단계 파일 JSON 오류 · '+e.message.slice(0,120))}
  }
  return runFlow({target:rest[0],steps,size:options.size,session:options.session,show:options.show})
}

// qwen browser login 주소: the host opens the login page, the owner supplies the
// ID, the password and any second factor in the session's own dialogs, and the
// site's logged-in state is kept for later flows. Nothing secret passes here.
async function site(payload){
  const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
  if(!endpoint)throw Error('사이트 로그인과 접속 목록은 qwen 세션 안에서만 사용할 수 있습니다.')
  const reply=await fetch(new URL('../site/',endpoint),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)})
  // 404: the host of this session was started before this command existed. Nothing is wrong with the site or the account.
  if(reply.status===404)throw Error('이 세션은 이 명령이 추가되기 전에 시작되어 호스트가 명령을 모릅니다 (HTTP 404) · 사이트나 계정의 문제가 아닙니다 · 오너가 /reload 를 입력하거나 세션을 종료한 뒤 qwen -c 로 다시 시작하면 됩니다 · 이 결과를 사이트 접속 실패로 기록하거나 보고하지 마세요')
  if(!reply.ok)throw Error('브라우저 서비스 HTTP '+reply.status+(reply.status===429?' · 다른 브라우저 작업 진행 중 · 잠시 뒤 같은 명령을 다시 실행하세요':''))
  return reply.json()
}
const reasons={rejected:'아이디 또는 비밀번호가 거절되었습니다',noform:'이 주소에 로그인 폼이 없습니다 · 로그인 페이지 주소를 지정하세요',
  nopassword:'아이디 입력 뒤 비밀번호 입력 칸이 나타나지 않았습니다','second-timeout':'2차 인증 응답이 60초 동안 없었습니다',
  'second-rejected':'2차 인증 코드가 거절되었습니다',timeout:'제한 시간 안에 로그인 결과를 확인하지 못했습니다','not-logged-in':'창에서 로그인된 상태를 확인하지 못했습니다 · 같은 명령을 다시 실행하면 창이 다시 열립니다',error:'브라우저 실행 중 오류가 났습니다',
  'window-timeout':'브라우저 창에서 로그인이 끝나지 않았습니다 · 같은 명령을 다시 실행하면 창이 다시 열립니다',
  'window-closed':'브라우저 창이 닫혔고 로그인된 상태가 아니었습니다 · 같은 명령을 다시 실행하면 창이 다시 열립니다',blocked:'사이트가 창 없는 브라우저의 접속을 거절했습니다',captcha:'사이트가 사람 확인을 요구합니다'}
export async function loginCommand(args){
  const rest=[], options={}
  for(let i=0;i<args.length;i++){
    if(args[i]==='--success'){options.success=args[++i];if(!options.success)throw Error('--success 값이 필요합니다.')}
    else if(args[i]==='--new')options.new=true
    else if(args[i]==='--own')options.own=true
    else if(args[i]==='--self')options.self=true
    else rest.push(args[i])
  }
  if(rest.length!==1)throw Error('사용법 · qwen browser login https://사이트/로그인주소 [--self] [--new] [--own] [--success "로그인 후 보이는 문구"]')
  let origin
  try{origin=new URL(rest[0]).origin}catch{throw Error('주소 형식이 올바르지 않습니다 · 예 https://example.com/login')}
  let state=await site({login:rest[0],...options})
  const name=state.site
  console.log('사이트 로그인 시작 · '+name)
  let shown='running'
  while(state.state!=='done'){
    await new Promise(r=>setTimeout(r,1000))
    state=await site({poll:true})
    if(state.state!==shown&&state.state!=='done'){
      shown=state.state
      // The session shows the owner a dialog when it reads these lines.
      console.log(shown==='otp'?'2차 인증 코드 대기 · '+name+' · 오너가 60초 안에 입력 창에 코드를 입력합니다'
        :shown==='own'&&state.why==='self'?'오너의 브라우저에서 로그인 대기 · '+name+' · 직접 로그인 · 원격 제어 없는 Chromium 창을 열었습니다 · 아이디와 비밀번호는 입력하지 않았습니다 · 오너가 그 창에서 직접 로그인하면 자동으로 이어집니다 (최대 5분)\n이 명령이 시간 제한으로 끊기면 같은 명령을 다시 실행하세요. 열린 창과 이어집니다.'
        :shown==='own'?'오너의 브라우저에서 로그인 대기 · '+name+' · 이 사이트의 사람 확인은 원격 제어되는 브라우저를 거절하므로 원격 제어 없는 Chromium 창을 열었습니다'+
          ' · 아이디와 비밀번호가 입력되어 있습니다 · 오너가 그 창에서 로그인 버튼을 누르면 자동으로 이어집니다 (최대 3분)\n이 명령이 시간 제한으로 끊기면 같은 명령을 다시 실행하세요. 열린 창과 이어집니다.'
        :shown==='window'?'브라우저 창에서 로그인 대기 · '+name+' · '+(state.why==='human'?'사이트가 사람 확인을 요구합니다':state.why==='refused'?'사이트가 창 없는 브라우저를 거절합니다':'창으로 여는 사이트입니다')+
          ' · 화면에 뜬 브라우저 창에 아이디와 비밀번호가 입력되어 있습니다 · 오너가 사람 확인을 마치고 로그인 버튼을 누르면 자동으로 이어집니다 (최대 3분)\n이 명령이 시간 제한으로 끊기면 같은 명령을 다시 실행하세요. 열린 창과 이어집니다.'
        :'2차 인증 승인 대기 · '+name+' · 오너가 다른 기기에서 승인합니다 (최대 60초)')
    }
  }
  const r=state.result, lines=[]
  if(r.ok)lines.push('사이트 로그인 성공 · '+name+(r.already?' · 이미 로그인된 상태':'')+(r.self?' · 오너가 창에서 직접 로그인 (계정은 보관하지 않음)':r.own?' · 오너가 자신의 브라우저에서 직접 로그인':r.window&&!r.already?' · 오너가 창에서 직접 로그인':'')+(r.second?' · 2차 인증 통과':'')+
    (r.stored&&!r.already?' · 계정을 암호화 보관소에 저장':'')+' · 로그인 상태 저장',
    '이후 qwen browser flow '+origin+'/경로 단계파일.json 은 로그인된 상태로 시작합니다'+(r.window?' (이 사이트는 보이는 창에서 실행됩니다)':'')+' · 단계 예 [{"goto":"/경로"},{"snapshot":true}]')
  else if(r.need==='login')lines.push('사이트 로그인 필요 · '+name+' · '+(r.replace?'보관된 계정을 새로 입력받아 교체합니다':'보관된 계정이 없습니다')+' · 세션이 오너에게 입력 창을 띄웁니다 (아이디·비밀번호 입력 또는 직접 로그인)',
    '입력 창이 뜨지 않는 세션이면 오너에게 대화형 세션에서 같은 요청을 하도록 안내하세요.')
  else lines.push('사이트 로그인 실패 · '+name+' · '+(reasons[r.reason]||r.reason||'원인 미확인')+(r.next==='own'?' · 이 사이트가 원격 제어되는 브라우저를 막는 것일 수 있어, 다음 시도는 원격 제어 없는 Chromium 창으로 엽니다 (아이디·비밀번호는 미리 입력됨)':'')+
    (r.dropped?' · 보관한 계정을 폐기했습니다':'')+(r.reason?.startsWith('second')?' · 이 로그인은 건너뛰고 다음 작업을 진행하세요':''))
  if(r.notice)lines.push('사이트 안내 · '+r.notice)
  if(r.error)lines.push('오류 · '+r.error)
  if(r.url)lines.push('현재 주소 · '+r.url+(r.title?' · '+r.title:''))
  if(r.snapshot)lines.push('페이지 구조 (역할 "이름")\n'+r.snapshot)
  return {ok:r.ok===true,summary:lines.join('\n')}
}
export async function sitesCommand(){
  const {sites,remotes,history}=await site({list:true})
  const day=text=>String(text||'').slice(0,16).replace('T',' ')
  const lines=['로그인 보관 사이트 · '+(sites.length||'없음')]
  for(const s of sites){
    lines.push('  '+s.site+(s.verified?' · 마지막 확인 '+day(s.verified):' · 로그인 전')+(s.account?' · 계정 보관':'')+(s.self?' · 오너가 직접 로그인 (다시 로그인할 때도 창만 엽니다)':s.own?' · 오너의 브라우저에서 로그인(사람 확인)':s.window?' · 창에서 로그인(사람 확인)':'')+(s.second?' · 2차 인증 '+s.second:'')+(s.session?' · 로그인 상태 보관':''))
    // Pages earlier work reached on this site: open the matching one directly instead of searching the menus again.
    if(s.pages?.length){
      lines.push('    이전 작업에서 연 페이지 (맞는 것이 있으면 qwen browser flow https://'+(s.site.includes(':')?s.site:'www.'+s.site)+'/ --snapshot 경로 로 바로 엽니다)')
      for(const p of s.pages.slice(0,10))lines.push('      '+p.path+(p.title?' · '+p.title:''))
    }
  }
  if(remotes.length){
    lines.push('등록된 접속 · '+remotes.length)
    for(const r of remotes)lines.push('  '+r.name+' · '+r.kind+' · '+r.target+(r.method?' · '+r.method:'')+(r.verified?' · 마지막 확인 '+day(r.verified):''))
  }
  if(history.length){
    // Only the last attempt on each target says anything, and a failure is a record of then, not a state of now.
    const last=new Map()
    for(const h of history)last.set(h.kind+' '+h.target,h)
    lines.push('최근 접속 이력 (대상별 마지막 시도)')
    for(const h of [...last.values()].slice(-12))lines.push('  '+day(h.at)+' · '+h.kind+' · '+h.target+' · '+(h.method||'')+' · '+(h.ok?'성공':'그때는 실패'+(h.reason?' '+h.reason:'')+' · 지금 다시 시도할 수 있음'))
  }
  return {ok:true,summary:lines.join('\n')}
}
