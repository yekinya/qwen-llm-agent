// A site with the login shapes a person meets: one form, ID first then password,
// a one-time code after the password, and an approval on another device.
import {createServer} from 'node:http'
const USER=process.env.APP_USER||'kim', PASS=process.env.APP_PASSWORD||'pw-1234', CODE=process.env.APP_CODE||'424242'
const APPROVE_MS=+(process.env.APP_APPROVE_MS||4000)
const sessions=new Map()   // sid → {user?, stage, since}
const selfSeen={prefilled:0,posted:0}
const html=(title,body)=>'<!doctype html><html lang="ko"><meta charset="utf-8"><title>'+title+'</title><body><h1>'+title+'</h1>'+body+'</body></html>'
const body=req=>new Promise(resolve=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>resolve(new URLSearchParams(d)))})
const sid=req=>/(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1]
const send=(res,status,text,headers={})=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8',...headers});res.end(text)}
const go=(res,to,cookie)=>{res.writeHead(303,{Location:to,...(cookie?{'Set-Cookie':'sid='+cookie+'; Path=/; HttpOnly'}:{})});res.end()}
const form=(action,extra='')=>'<form method="post" action="'+action+'"><label>아이디 <input name="username" autocomplete="username"></label>'+
  '<label>비밀번호 <input name="password" type="password"></label>'+extra+'<button>로그인</button></form>'
export const app=createServer(async (req,res)=>{
  const url=new URL(req.url,'http://x'), s=sessions.get(sid(req))
  const start=(stage,user)=>{const id=[...crypto.getRandomValues(new Uint8Array(12))].map(b=>b.toString(16).padStart(2,'0')).join('');sessions.set(id,{stage,user,since:Date.now()});return id}
  if(url.pathname==='/')return send(res,200,html('홈','<a href="/login">로그인</a>'))
  if(url.pathname==='/dashboard')return s?.stage==='in'?send(res,200,html('대시보드','<p>환영합니다 '+s.user+'</p><a href="/orders">주문</a>')):go(res,'/login')
  if(url.pathname==='/orders')return s?.stage==='in'?send(res,200,html('주문','<table><tr><td>A-1</td></tr><tr><td>A-2</td></tr></table>')):go(res,'/login')
  for(const [path,next] of [['/login','in'],['/otp-login','otp'],['/push-login','push']]){
    if(url.pathname!==path)continue
    if(req.method!=='POST'&&s?.stage==='in')return go(res,'/dashboard')
    if(req.method!=='POST')return send(res,200,html('로그인',form(path)+(url.searchParams.has('e')?'<p role="alert">아이디 또는 비밀번호가 올바르지 않습니다.</p>':'')))
    const f=await body(req)
    if(f.get('username')!==USER||f.get('password')!==PASS)return go(res,path+'?e=1')
    return go(res,next==='in'?'/dashboard':next==='otp'?'/auth/verify':'/auth/challenge',start(next,USER))
  }
  // A login that asks whether a person is there, and a part of the site that turns a windowless browser away.
  if(url.pathname.startsWith('/strict')&&/HeadlessChrome/.test(req.headers['user-agent']||''))return send(res,403,'<html><head><title>403 Forbidden</title></head><body><h1>403 Forbidden</h1></body></html>')
  if(url.pathname==='/strict/orders')return s?.stage==='in'?send(res,200,html('엄격한 주문','<table><tr><td>S-1</td></tr></table>')):go(res,'/strict/login')
  // A login guarded by a check that refuses automated browsers. /turnstile-self stands in for the owner: it logs in by itself.
  // A sign-in in two steps on one page, like Google's: the ID, then a password field appears. It presses Next and then Sign in by itself once each is filled.
  if(url.pathname==='/twostep/signin'){
    if(req.method==='POST'){
      const f=await body(req)
      if(f.get('identifier')!==USER||f.get('Passwd')!==PASS)return go(res,'/twostep/signin?e=1')
      return go(res,'/twostep/challenge',start('second',USER))
    }
    return send(res,200,html('로그인','<form method="post"><input type="email" name="identifier"><div id="p" hidden><input type="password" name="Passwd"></div></form>'+
      '<script>const f=document.forms[0];const t=setInterval(()=>{if(f.identifier.value&&document.getElementById("p").hidden){setTimeout(()=>document.getElementById("p").hidden=false,700)}'+
      'if(f.Passwd.value){clearInterval(t);setTimeout(()=>f.submit(),700)}},300)</script>'))
  }
  // A second step with no password field: still signing in. It finishes by itself after a few seconds.
  if(url.pathname==='/twostep/challenge')return s?.stage==='second'?send(res,200,html('본인 확인','<p>휴대전화에서 확인하세요</p><script>setTimeout(()=>location.href="/twostep/done",4000)</script>')):go(res,'/twostep/signin')
  if(url.pathname==='/twostep/done'){if(s?.stage!=='second')return go(res,'/twostep/signin');s.stage='in';return go(res,'/dashboard')}
  // The owner logging in themselves: the window opens on the home page, they go to the login page a moment later,
  // find the fields empty and type their own account. Fields already filled are counted, as nothing should fill them.
  if(url.pathname==='/selfhome')return send(res,200,html('홈','<a href="/self-login">로그인</a><script>setTimeout(()=>location.href="/self-login",3500)</script>'))
  if(url.pathname==='/self-report')return send(res,200,JSON.stringify(selfSeen))
  if(url.pathname==='/self-login'){
    if(req.method!=='POST')return send(res,200,html('로그인',form('/self-login')+'<script>setTimeout(()=>{const f=document.forms[0];'+
      'if(f.username.value||f.password.value){fetch("/self-prefilled");return}f.username.value="'+USER+'";f.password.value="'+PASS+'";f.submit()},2500)</script>'))
    const f=await body(req)
    if(f.get('username')!==USER||f.get('password')!==PASS)return go(res,'/self-login?e=1')
    selfSeen.posted++
    return go(res,'/dashboard',start('in',USER))
  }
  if(url.pathname==='/self-prefilled'){selfSeen.prefilled++;return send(res,200,'')}
  // The owner goes from the login page to "find my ID" and stays there: not logged in, whatever the address says.
  if(url.pathname==='/selffind')return send(res,200,html('로그인',form('/self-login')+'<script>setTimeout(()=>location.href="/find/id",2000)</script>'))
  if(url.pathname==='/find/id')return send(res,200,html('아이디 찾기','<p>휴대폰 번호로 찾기</p>'))
  // The owner signs in through another site (as with Naver or Kakao) and comes back logged in.
  if(url.pathname==='/selfaway'){const port=req.headers.host.split(':')[1];return send(res,200,html('로그인',form('/self-login')+'<script>setTimeout(()=>location.href="http://localhost:'+port+'/away",1500)</script>'))}
  if(url.pathname==='/away'){const port=req.headers.host.split(':')[1];return send(res,200,html('다른 사이트 로그인','<script>setTimeout(()=>location.href="http://127.0.0.1:'+port+'/self-login",6000)</script>'))}
  // /turnstile-press stands in for the owner: once both fields are filled in, it presses the button.
  for(const path of ['/turnstile-login','/turnstile-self','/turnstile-press']){
    if(url.pathname!==path)continue
    if(req.method!=='POST'&&s?.stage==='in')return go(res,'/dashboard')
    const self=path==='/turnstile-self'?'<script>setTimeout(()=>{const f=document.forms[0];f.username.value="'+USER+'";f.password.value="'+PASS+'";f.submit()},2500)</script>':''
    const press=path==='/turnstile-press'?'<script>const t=setInterval(()=>{const f=document.forms[0];if(f.username.value&&f.password.value){clearInterval(t);setTimeout(()=>f.submit(),800)}},300)</script>':''
    if(req.method!=='POST')return send(res,200,html('로그인',form(path,'<div class="cf-turnstile" data-sitekey="x"></div>')+self+press))
    const f=await body(req)
    if(f.get('username')!==USER||f.get('password')!==PASS)return go(res,path+'?e=1')
    return go(res,'/dashboard',start('in',USER))
  }
  for(const path of ['/human-login','/strict/login','/strict/auto']){
    if(url.pathname!==path)continue
    if(req.method!=='POST'&&s?.stage==='in')return go(res,'/dashboard')
    const check=path==='/human-login'?'<div class="g-recaptcha"><label><input type="checkbox" name="human"> 로봇이 아닙니다</label></div>':''
    // /strict/auto presses the button itself a few seconds after the fields were filled: an owner for end-to-end runs.
    const press=path==='/strict/auto'?'<script>setTimeout(()=>{const f=document.forms[0];if(f.password.value)f.submit()},3500)</script>':''
    if(req.method!=='POST')return send(res,200,html('로그인',form(path,check)+press+(url.searchParams.has('e')?'<p role="alert">확인에 실패했습니다.</p>':'')))
    const f=await body(req)
    if(f.get('username')!==USER||f.get('password')!==PASS||check&&f.get('human')!=='on')return go(res,path+'?e=1')
    return go(res,'/dashboard',start('in',USER))
  }
  // ID first, password on the next screen.
  if(url.pathname==='/two'){
    if(req.method!=='POST')return send(res,200,html('로그인','<form method="post" action="/two"><label>이메일 또는 아이디 <input name="email"></label><button>다음</button></form>'))
    const f=await body(req)
    return go(res,'/two/password',start('id',f.get('email')))
  }
  if(url.pathname==='/two/password'){
    if(req.method!=='POST')return send(res,200,html('비밀번호 입력','<form method="post" action="/two/password"><label>비밀번호 <input name="password" type="password"></label><button>로그인</button></form>'))
    const f=await body(req)
    if(!s||s.user!==USER||f.get('password')!==PASS)return go(res,'/two/password?e=1')
    s.stage='in';return go(res,'/dashboard')
  }
  if(url.pathname==='/auth/verify'){
    if(s?.stage!=='otp')return go(res,'/otp-login')
    if(req.method!=='POST')return send(res,200,html('2단계 인증','<p>인증 코드를 입력하세요.</p><form method="post" action="/auth/verify"><label>인증 코드 <input name="otp" autocomplete="one-time-code" inputmode="numeric"></label><button>확인</button></form>'))
    const f=await body(req)
    if(f.get('otp')!==CODE)return go(res,'/auth/verify?e=1')
    s.stage='in';return go(res,'/dashboard')
  }
  if(url.pathname==='/auth/challenge'){
    if(s?.stage!=='push')return go(res,'/push-login')
    // The owner approves on a phone. Here the approval arrives after a delay, or never.
    if(APPROVE_MS>=0&&Date.now()-s.since>APPROVE_MS){s.stage='in';return go(res,'/dashboard')}
    return send(res,200,html('승인 대기','<p>휴대폰 앱에서 로그인을 승인하세요. 2단계 인증 진행 중입니다.</p><meta http-equiv="refresh" content="1">'))
  }
  send(res,404,html('없음',''))
})
if(process.argv[1]?.endsWith('site-app.mjs'))app.listen(+process.env.PORT||5420,'127.0.0.1',()=>console.log('listening',app.address().port))
