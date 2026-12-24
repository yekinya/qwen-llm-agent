// qwen browser open | do | click | fill | select | press | goto | scroll | look | find | shot | show | hide | close
// Commands for the work browser: a browser per site that stays open, so each command goes on from the page it is on.
import {mkdirSync,writeFileSync,existsSync,readFileSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'

export const liveUsage=`작업 브라우저 · 사이트마다 열어 두고 이어서 조작합니다 (로그인 상태 유지, 기본은 창을 숨긴 위임 작업)
qwen browser open https://사이트/경로 [--show]   열고 페이지 구조를 출력 · --show 는 창을 보여 주며 함께 작업
qwen browser find "문구"                 지금 페이지 전체에서 문구가 든 버튼·링크·칸을 찾아 대상과 함께 출력
qwen browser click "대상"                누르기 · 대상은 보이는 이름("장바구니") 또는 role=button 장바구니 처럼 지정
qwen browser fill "대상" "값"            칸에 입력 ("검색어" "생수")
qwen browser press 키 ["대상"]           Enter, Tab, Escape 같은 키
qwen browser select "대상" "항목"        목록에서 고르기
qwen browser goto /경로                  같은 사이트 안의 주소로 이동
qwen browser scroll bottom|top|픽셀|"대상"
qwen browser look ["대상"]               페이지 구조 다시 보기 (대상을 주면 그 부분만)
qwen browser shot [이름]                 화면 저장
qwen browser do '[{"fill":"검색어","value":"생수"},{"press":"Enter"}]'   여러 동작을 한 번에
qwen browser show | hide                 창 보이기(공동 작업) | 숨기기(위임) · 작업 중 언제든 전환
qwen browser close                       작업 브라우저 닫기 (로그인 상태는 보관소에 남음)
명령마다 지금 주소, 알림창, 열린 대화상자를 출력합니다. 같은 동작을 확인하려고 처음부터 다시 하지 마세요.`

const roles=['button','link','tab','menuitem','checkbox','radio','option','textbox','searchbox','combobox','heading','cell','row','listitem','switch']

async function call(payload){
  const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
  if(!endpoint)throw Error('작업 브라우저는 qwen 세션 안에서만 사용할 수 있습니다.')
  const reply=await fetch(new URL('../live/',endpoint),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(180000)})
  if(reply.status===404)throw Error('이 세션은 작업 브라우저가 추가되기 전에 시작되어 호스트가 명령을 모릅니다 (HTTP 404) · 오너가 세션을 종료한 뒤 qwen -c 로 다시 시작하면 됩니다 · 사이트의 문제가 아닙니다')
  if(!reply.ok)throw Error('작업 브라우저 HTTP '+reply.status)
  return reply.json()
}

function render(r,base){
  const lines=[]
  const mode=r.shown===undefined?'':r.shown?' · 공동 작업 (창 보임)':' · 위임 (창 숨김)'
  lines.push((r.ok?'작업 브라우저':'작업 브라우저 실패')+' · '+(r.site||'')+mode+(r.closed?' · 닫음 (로그인 상태는 보관됨)':''))
  if(r.login)lines.push(r.login.saved?'보관된 로그인 상태로 열었습니다'+(r.login.verified?' (마지막 로그인 확인 '+String(r.login.verified).replace('T',' ').slice(0,16)+')':'')+' · 페이지가 로그인을 요구할 때만 qwen browser login 을 실행하세요'
    :'이 사이트에 보관된 로그인이 없습니다 · 로그인이 필요한 작업이면 qwen browser login 주소 를 실행한 뒤 이어서 작업하세요 (작업 브라우저는 그 로그인을 이어받습니다)')
  if(r.error)lines.push('오류 · '+r.error)
  for(const s of r.steps??[])lines.push(String(s.i).padStart(2)+(s.ok?'  ':' ✗')+' '+s.step+' · '+s.ms+'ms'+(s.error?'\n     '+s.error:''))
  if(r.url)lines.push('현재 주소 · '+r.url+(r.title?' · '+r.title:''))
  for(const d of r.dialogs??[])lines.push((d.kind==='confirm'||d.kind==='prompt'?'확인 질문 (아니오로 답함) · ':'알림창 · ')+d.message)
  if(r.opened)lines.push('새 탭이 열렸고 이제 그 탭에서 작업합니다')
  if(r.layer)lines.push('페이지 위에 열린 창\n'+r.layer)
  if(r.find){
    lines.push('찾기 · '+r.find.count+'곳'+(r.find.count>r.find.hits.length?' (앞 '+r.find.hits.length+'곳만 표시)':''))
    for(const h of r.find.hits)lines.push('  '+h.line+(h.target?'\n    대상 · '+h.target:'')+(h.in?'\n    위치 · '+h.in:''))
    if(!r.find.count)lines.push('  이 페이지에 없습니다 · 다른 페이지로 가거나 다른 낱말로 찾으세요')
  }
  if(r.shots?.length){
    const dir=join('.agent-local','quality','live-'+Date.now())
    mkdirSync(join(base,dir),{recursive:true,mode:0o700})
    for(const shot of r.shots){
      if(!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(shot.id))continue
      writeFileSync(join(base,dir,shot.id+'.png'),Buffer.from(shot.png,'base64'),{mode:0o600})
      lines.push('화면 · '+join(dir,shot.id+'.png'))
    }
  }
  if(r.snapshot)lines.push('페이지 구조 (역할 "이름") · 대상은 보이는 이름이나 role=역할 이름 으로 지정\n'+r.snapshot)
  return {ok:r.ok!==false&&!(r.steps??[]).some(s=>!s.ok),summary:lines.join('\n')}
}

export async function liveCommand(command,args,base=process.env.QWEN4_WORKSPACE||process.cwd()){
  base=realpathSync(base)
  const one=step=>call({op:'do',steps:[step]})
  let r
  if(command==='open'){
    const show=args.includes('--show'), rest=args.filter(a=>a!=='--show')
    if(rest.length!==1||!/^https?:\/\//.test(rest[0]))throw Error('사용법 · qwen browser open https://사이트/경로 [--show]')
    r=await call({op:'open',url:rest[0],...(show?{show:true}:{})})
  }
  else if(command==='do'){
    if(args.length!==1)throw Error("사용법 · qwen browser do '[{\"click\":\"장바구니\"}]' 또는 qwen browser do 단계파일.json")
    let steps
    const text=existsSync(resolve(base,args[0]))&&/\.json$/i.test(args[0])?readFileSync(resolve(base,args[0]),'utf8'):args[0]
    try{steps=JSON.parse(text)}catch(e){throw Error('단계 JSON 오류 · '+e.message.slice(0,120))}
    r=await call({op:'do',steps:Array.isArray(steps)?steps:[steps]})
  }
  else if(['click','dblclick','hover','check','uncheck'].includes(command)){
    // click button "장바구니": a role and a name, as they appear in the page structure.
    if(args.length===2&&roles.includes(args[0]))args=['role='+args[0]+' '+args[1]]
    if(args.length!==1)throw Error('사용법 · qwen browser '+command+' "대상" · 예 qwen browser click "장바구니" 또는 qwen browser click button "장바구니"')
    r=await one({[command]:args[0]})
  }
  else if(command==='fill'||command==='select'){
    if(args.length===3&&roles.includes(args[0]))args=['role='+args[0]+' '+args[1],args[2]]
    if(args.length!==2)throw Error('사용법 · qwen browser '+command+' "대상" "값"')
    r=await one({[command]:args[0],value:args[1]})
  }
  else if(command==='press'){
    if(args.length<1||args.length>2)throw Error('사용법 · qwen browser press 키 ["대상"]')
    r=await one({press:args[0],...(args[1]?{in:args[1]}:{})})
  }
  else if(command==='goto'){
    if(args.length!==1)throw Error('사용법 · qwen browser goto /경로')
    r=await one({goto:args[0]})
  }
  else if(command==='scroll'){
    const v=args[0]===undefined?'bottom':/^-?\d+$/.test(args[0])?+args[0]:args[0]
    r=await one({scroll:v})
  }
  else if(command==='shot'){
    r=await one({shot:args[0]||'screen'})
  }
  else if(command==='look')r=await call({op:'look',...(args[0]?{target:args[0]}:{})})
  else if(command==='find'){
    if(args.length<1)throw Error('사용법 · qwen browser find "문구"')
    r=await call({op:'find',text:args.join(' ')})
  }
  else if(['show','hide','close'].includes(command))r=await call({op:command})
  else throw Error(liveUsage)
  return render(r,base)
}
