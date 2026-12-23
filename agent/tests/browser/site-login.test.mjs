import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,statSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {login,siteUrl,siteKey,privateHost} from '../../visual/site.mjs'
import {plan} from '../../visual/flow.mjs'
import {app} from '../fixtures/site-app.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const installed=existsSync(join(agent,'visual/.cache'))
const good={user:'kim',password:'pw-1234'}

test('a site is https, or a local app on its own port, and is keyed without www',()=>{
  assert.equal(siteKey(siteUrl('https://www.example.com/login?x=1')),'example.com')
  assert.equal(siteKey(siteUrl('http://127.0.0.1:5421/login')),'127.0.0.1:5421')
  for(const bad of ['http://example.com/login','https://user:pw@example.com/','ftp://example.com/','http://127.0.0.1:80/'])
    assert.throws(()=>siteUrl(bad),/https 주소/,bad)
  assert.ok(privateHost('192.168.0.10')&&privateHost('localhost')&&privateHost('nas.local')&&!privateHost('example.com'))
})

test('step files written in the long form are read as the short form',()=>{
  const read=steps=>plan(steps).map(s=>[s.action,s.target??s.path??s.key??s.text??s.ms??s.name??true,s.value].filter(v=>v!==undefined))
  assert.deepEqual(read([{action:'goto',url:'/orders'},{action:'snapshot'},{snapshot:''},{action:'click',role:'button',name:'저장'},
    {action:'fill',label:'이름',value:'kim'},{action:'press',key:'Enter'},{action:'wait',ms:300},{type:'click',selector:'css=.a'},{action:'expectText',text:'완료'}]),
    [['goto','/orders'],['snapshot',true],['snapshot',true],['click','role=button 저장'],['fill','label=이름','kim'],['press','Enter'],['wait',300],['click','css=.a'],['expectText','완료']])
  assert.throws(()=>plan([{action:'dance'}]),/예 \{"goto":"\/orders"\}/)
})

test('the login runner handles one form, ID first, a code, an approval, a refusal and silence',{skip:!installed,timeout:240000},async t=>{
  await new Promise(r=>app.listen(0,'127.0.0.1',r))
  t.after(()=>{app.close();app.closeAllConnections()})
  const base='http://127.0.0.1:'+app.address().port
  const run=async(path,extra={},answer)=>{
    const events=[];let value
    const result=await login({url:base+path,...extra},{say:e=>{events.push(e.event);if(answer!==undefined)setTimeout(()=>value=answer,1200)},code:()=>value})
    return {...result,events}
  }
  const none=await run('/login')
  assert.equal(none.need,'login')
  const [one,two,otp,push,refused,quiet,home]=await Promise.all([
    run('/login',{credentials:good}),run('/two',{credentials:good}),run('/otp-login',{credentials:good},'424242'),
    run('/push-login',{credentials:good}),run('/login',{credentials:{user:'kim',password:'wrong-pw'}}),
    run('/otp-login',{credentials:good,secondMs:5000}),run('/')])
  for(const ok of [one,two,otp,push]){
    assert.equal(ok.ok,true,JSON.stringify(ok))
    assert.match(ok.url,/\/dashboard$/)
    assert.equal(ok.state.cookies.length,1)
    assert.ok(!JSON.stringify(ok).includes('pw-1234'))
    // No action follows another within a second.
    assert.ok(ok.ms>=3300,String(ok.ms))
  }
  assert.deepEqual([otp.second,otp.events,push.second,push.events],['otp',['otp'],'approval',['approval']])
  assert.deepEqual([refused.ok,refused.reason,refused.state],[false,'rejected',undefined])
  assert.deepEqual([quiet.ok,quiet.reason,quiet.events],[false,'second-timeout',['otp']])
  assert.equal(home.reason,'noform')
  assert.match(home.snapshot,/link "로그인"/)
  // The state a login left opens the site without the form.
  const again=await run('/login',{state:one.state})
  assert.deepEqual([again.ok,again.already],[true,true])
})

test('the host keeps a login only after the site accepted it, encrypts the state, and drops a refused login',{skip:!installed,timeout:240000},async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-site-')))
  const server=spawn(process.execPath,[join(agent,'tests/fixtures/site-app.mjs')],{env:{...process.env,PORT:'5433'},stdio:'ignore'})
  t.after(()=>{server.kill();rmSync(root,{recursive:true,force:true})})
  await new Promise(r=>setTimeout(r,700))
  const host=(code,arg)=>new Promise((resolve,reject)=>{
    const child=spawn('/usr/bin/python3',['-c',`
import sys, json, os, types, threading, time
sys.path[:0] = [${JSON.stringify(join(agent,'private'))}, ${JSON.stringify(join(agent,'catalog'))}]
import vault, bridge
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(join(root,'vault'))})
vault.keychain = lambda create, service=None: bytes(range(32))
node = ${JSON.stringify(process.execPath)}
server = types.SimpleNamespace(node=node, inspector=node, home=${JSON.stringify(root)}, flow_project=${JSON.stringify(root)}, site_pending={}, site_job=None, checking=threading.Lock())
arg = json.loads(sys.stdin.read())
def attempt(url, otp=None):
    job = server.site_job = {'state': 'running', 'site': bridge.site_of(url, True), 'proc': None}
    server.checking.acquire()
    worker = threading.Thread(target=bridge.site_login_job, args=(server, job, url, None)); worker.start()
    while worker.is_alive():
        if job['state'] == 'otp' and otp:
            bridge.owner_login(server, {'otp': otp}); otp = None
        time.sleep(0.3)
    return job['result']
${code}`],{stdio:['pipe','pipe','pipe']})
    let out='',err=''
    child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d)
    child.on('close',code=>code?reject(Error(err.slice(-600))):resolve(JSON.parse(out.trim().split('\n').pop())))
    child.stdin.end(JSON.stringify(arg))
  })
  const url='http://127.0.0.1:5433/otp-login'
  const result=await host(`
first = attempt(arg)                                   # nothing stored: the session must ask the owner
bridge.owner_login(server, {'site': '127.0.0.1:5433', 'user': 'kim', 'password': 'wrong-pw'})
refused = attempt(arg)
after_refusal = [vault.site_login(node, '127.0.0.1:5433'), dict(server.site_pending)]
bridge.owner_login(server, {'site': '127.0.0.1:5433', 'user': 'kim', 'password': 'pw-1234'})
before = vault.site_login(node, '127.0.0.1:5433')      # typed, not yet accepted: still not in the vault
ok = attempt(arg, '424242')
request = bridge.flow_request({'url': 'http://127.0.0.1:5433', 'steps': [{'goto': '/orders'}]}, server.flow_project, node)
listed = vault.access_list(node)
print(json.dumps(dict(first=first, refused=refused, after_refusal=after_refusal, before=before, ok=ok, kept=bool(vault.site_login(node, '127.0.0.1:5433')),
    resumed=bool(request.get('state')), listed=listed)))`,url)
  assert.equal(result.first.need,'login')
  assert.deepEqual([result.refused.ok,result.refused.reason,result.refused.dropped],[false,'rejected',true])
  assert.deepEqual(result.after_refusal,[null,{}])
  assert.equal(result.before,null)
  assert.deepEqual([result.ok.ok,result.ok.second,result.ok.stored,result.kept,result.resumed],[true,'otp',true,true,true])
  // Nothing that opens the site is in a reply, a list or a file in the clear.
  const text=JSON.stringify(result)
  assert.ok(!text.includes('pw-1234')&&!text.includes('"cookies"'),text.slice(0,300))
  assert.equal(result.listed.sites[0].site,'127.0.0.1:5433')
  // The refusal is not carried past the login that worked.
  assert.deepEqual(result.listed.history.map(h=>[h.kind,h.ok,h.reason??'']),[['site',true,'']])
  const folder=join(root,'vault/sessions/site')
  const [file]=readdirSync(folder)
  assert.equal(readFileSync(join(folder,file)).subarray(0,19).toString(),'qwen-local/scret/v1')
  assert.equal(statSync(join(folder,file)).mode&0o777,0o600)
  assert.ok(!readFileSync(join(root,'vault/scret.enc')).includes('pw-1234'))
})

// The owner's window, without a window: the same code runs on a windowless browser that presents itself
// as an ordinary one, and `watch` plays the owner.
const windowless=async()=>{
  const {launch}=await import('../../visual/runtime.mjs')
  const {browser}=await launch()
  return {newContext:o=>browser.newContext({...o,viewport:{width:1000,height:700},userAgent:'Mozilla/5.0 TestWindow Chrome/1'}),
    version:()=>browser.version(),isConnected:()=>browser.isConnected(),close:()=>browser.close()}
}

test('a site that asks for a human check or turns the windowless browser away is handed to the owner in a window',{skip:!installed,timeout:240000},async t=>{
  await new Promise(r=>app.listen(0,'127.0.0.1',r))
  t.after(()=>{app.close();app.closeAllConnections()})
  const base='http://127.0.0.1:'+app.address().port
  const run=async(path,extra,owner)=>{
    const events=[],seen={}
    const result=await login({url:base+path,...extra},{say:e=>events.push(e.event+':'+e.why),open:windowless,
      watch:page=>owner&&setTimeout(()=>owner(page,seen).catch(e=>{seen.error=e.message}),1800)})
    return {...result,events,seen}
  }
  const press=async(page,seen)=>{
    // What the owner finds in the window: both fields already filled in.
    seen.user=await page.locator('input[name=username]').inputValue()
    seen.filled=await page.locator('input[type=password]').inputValue()
    if(await page.getByLabel('로봇이 아닙니다').count())await page.getByLabel('로봇이 아닙니다').check()
    await page.getByRole('button',{name:'로그인'}).click()
  }
  // Without leave to open a window the runner says what stands in the way and concludes nothing about the account.
  const closed=await login({url:base+'/human-login',credentials:good,window:false})
  assert.deepEqual([closed.ok,closed.reason,closed.state],[false,'captcha',undefined])
  const refused=await login({url:base+'/strict/login',credentials:good,window:false})
  assert.deepEqual([refused.ok,refused.reason,refused.status],[false,'blocked',403])
  // No account yet: the owner is asked first, so the window can open with the fields filled.
  const ask=await run('/human-login',{})
  assert.deepEqual([ask.need,ask.window,ask.events],['login',true,[]])
  const [human,strict,other,idle]=await Promise.all([
    run('/human-login',{credentials:good},press),
    run('/strict/login',{credentials:good},press),
    // The owner corrects the password in the window: the login holds, the account that was filled in is not the one used.
    run('/human-login',{credentials:{user:'kim',password:'old-pass'}},async(page,seen)=>{await page.locator('input[type=password]').fill('pw-1234');await press(page,seen)}),
    run('/human-login',{credentials:good,windowMs:4000})])
  for(const [r,why] of [[human,'human'],[strict,'refused']]){
    assert.deepEqual([r.ok,r.window,r.typed,r.events,r.seen],[true,true,true,['window:'+why],{user:'kim',filled:'pw-1234'}],JSON.stringify(r).slice(0,300))
    assert.match(r.url,/\/dashboard$/)
    assert.equal(r.state.cookies.length,1)
    assert.ok(!JSON.stringify({...r,seen:0}).includes('pw-1234'))
  }
  assert.deepEqual([other.ok,other.typed],[true,false])
  // Nobody acted in the window: it is a wait that ran out, not a refusal of the account.
  assert.deepEqual([idle.ok,idle.reason,idle.window,idle.events],[false,'window-timeout',true,['window:human']])
  // A site known to need the window skips the windowless attempt, and a kept state means no form and no wait.
  const again=await run('/strict/login',{window:true,state:strict.state})
  assert.deepEqual([again.ok,again.already,again.events],[true,true,['window:known']])
  // Flows: the windowless run reports the refusal instead of passing on a page of refusal, and the window run works.
  const {flow}=await import('../../visual/flow.mjs')
  const steps=[{goto:'/strict/orders'},{snapshot:true}]
  const blind=await flow({url:base,steps,state:strict.state},{outside:true})
  assert.equal(blind.blocked,403)
  const shown=await flow({url:base,steps:[...steps,{expectText:'S-1'}],state:strict.state,window:true},{outside:true,open:windowless})
  assert.deepEqual([shown.ok,shown.blocked],[true,undefined])
})

test('the host replaces what it kept, forgets old failures, and carries on a login whose command was cut off',{timeout:60000},async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-site2-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const out=await new Promise((resolve,reject)=>{
    const child=spawn('/usr/bin/python3',['-c',`
import sys, json, io, types, threading, time
sys.path[:0] = [${JSON.stringify(join(agent,'private'))}, ${JSON.stringify(join(agent,'catalog'))}]
import vault, bridge
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(join(root,'vault'))})
vault.keychain = lambda create, service=None: bytes(range(32))
node = ${JSON.stringify(process.execPath)}
server = types.SimpleNamespace(node=node, inspector=node, home=${JSON.stringify(root)}, flow_project=${JSON.stringify(root)}, site_pending={}, site_job=None, checking=threading.Lock())
site, url = 'shop.example.com', 'https://shop.example.com/login'
script, asked = [], []
class Runner:                     # stands in for the browser runner: reads the request, answers with the next scripted lines
    def __init__(self, *a, **k):
        self.stdin = types.SimpleNamespace(write=lambda data: asked.append(json.loads(data)), flush=lambda: None)
        self.stdout = iter([(json.dumps(line) + '\\n').encode() for line in script.pop(0)])
    def kill(self): pass
    def wait(self): pass
bridge.subprocess = types.SimpleNamespace(Popen=Runner, PIPE=-1, DEVNULL=-3)
def attempt(lines):
    script.append(lines)
    job = server.site_job = {'state': 'running', 'site': site, 'proc': None}
    server.checking.acquire()
    bridge.site_login_job(server, job, url, None)
    return job
state = {'cookies': [{'name': 'sid', 'value': 'c0ffee'}], 'origins': []}
r = {}
# 1. An old account is kept and two attempts fail without the site refusing the account.
vault.store_site(node, site, 'kim', 'old-pass', url)
attempt([{'done': {'ok': False, 'reason': 'blocked', 'status': 403}}])
attempt([{'event': 'window', 'why': 'refused'}, {'done': {'ok': False, 'reason': 'window-timeout', 'window': True}}])
r['after_failures'] = [vault.site_login(node, site), vault.site_window(node, site), [h['reason'] for h in vault.access_list(node)['history']]]
# 2. The owner types a new account: earlier failures are gone at once, the kept account is still the old one until the site accepts the new.
bridge.owner_login(server, {'site': site, 'user': 'kim', 'password': 'new-pass'})
r['after_typing'] = [vault.site_login(node, site)['password'], vault.access_list(node)['history']]
job = attempt([{'event': 'window', 'why': 'known'}, {'done': {'ok': True, 'window': True, 'typed': True, 'state': state}}])
r['sent'] = [asked[-1]['credentials']['password'], asked[-1].get('window')]
row = vault.access_list(node)['sites'][0]
r['replaced'] = [vault.site_login(node, site)['password'], row['window'], row['account'], row['session'], job['result']['stored'],
                 [(h['ok'], h['method']) for h in vault.access_list(node)['history']], dict(server.site_pending)]
# 3. In the window the owner used another account than the one filled in: the state is kept, the account is not.
bridge.owner_login(server, {'site': site, 'user': 'kim', 'password': 'guess'})
attempt([{'event': 'window', 'why': 'known'}, {'done': {'ok': True, 'window': True, 'typed': False, 'state': state}}])
r['untyped'] = [vault.site_login(node, site), vault.site_window(node, site), vault.access_list(node)['sites'][0]['session']]
r['listed'] = json.dumps(vault.access_list(node))
print(json.dumps(r))`],{stdio:['ignore','pipe','pipe']})
    let text='',err=''
    child.stdout.on('data',d=>text+=d);child.stderr.on('data',d=>err+=d)
    child.on('close',code=>code?reject(Error(err.slice(-900))):resolve(JSON.parse(text.trim().split('\n').pop())))
  })
  // A window login that did not finish makes the next attempt use the browser nothing remote-controls.
  assert.deepEqual(out.after_failures,[{user:'kim',password:'old-pass'},'own',['blocked','window-timeout']])
  assert.deepEqual(out.after_typing,['old-pass',[]])
  assert.deepEqual(out.sent,['new-pass','own'])
  assert.deepEqual(out.replaced,['new-pass',true,true,true,true,[[true,'window']],{}])
  assert.deepEqual(out.untyped,[null,true,true])
  assert.ok(!/new-pass|old-pass|guess|c0ffee/.test(out.listed))
})

test('a moment when something was unreachable is not saved or recalled as knowledge',async()=>{
  const {passing}=await import('../../openclaude/src/local/taskReview.ts')
  const {stale}=await import('../../knowledge/source.mjs')
  for(const text of ['로그인 주소를 수정해 `qwen browser login`을 실행했고, 이전과 동일하게 **HTTP 404**가 났습니다.','뽐뿌 공식 사이트는 Human 확인을 강제해서 자동 조회가 차단되었습니다.',
    '제가 등록 상태 확인 후 `qwen --account site` 흐름을 이어가겠습니다.','작성 글 목록은 미검증입니다.'])assert.equal(passing(text),true,text)
  for(const text of ['로그인 폼은 `src/pages/Sign.tsx`에 있고 제출은 `useAuth` 훅이 처리한다.','표 정렬은 서버 쿼리의 `sort` 인자로 구현했다.'])assert.equal(passing(text),false,text)
  assert.equal(stale('사용자 선택 · 사이트 접근이 IP 차단으로 불가합니다. 어떻게 진행할까요? · 재시도 (권장) / 그만하기 → 직접 로그인'),true)
  assert.equal(stale('사용자 선택 · 어떤 프레임워크로 만들까요? · React / Vue → React'),false)
})

test('a site whose check refuses automated browsers is handed to the owner\'s own browser, with nothing attached while they log in',{skip:!installed,timeout:180000},async t=>{
  await new Promise(r=>app.listen(0,'127.0.0.1',r))
  t.after(()=>{app.close();app.closeAllConnections()})
  const base='http://127.0.0.1:'+app.address().port
  process.env.PLAYWRIGHT_BROWSERS_PATH=join(agent,'visual/.cache')
  const {chromium}=await import(join(agent,'visual/node_modules/playwright-core/index.mjs'))
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-own-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  // The browser runs without a window here; in use it is the owner's own Chrome, shown on screen.
  const own={binary:{path:chromium.executablePath(),name:'Chromium'},extra:['--headless=new']}
  const events=[]
  // The page presses the login button once both fields are filled, as the owner would. Nobody says done: leaving the login page is enough.
  const result=await login({url:base+'/turnstile-press',credentials:good,profile:join(root,'p1'),windowMs:60000},{say:e=>events.push(e.event),own})
  assert.deepEqual([result.ok,result.own,result.filled,result.unverified,events],[true,true,true,undefined,['own']],JSON.stringify(result).slice(0,300))
  assert.match(result.url,/\/dashboard$/)
  // The login cookie ends with the browser, and is read while the browser is still open.
  assert.deepEqual(result.state.cookies.map(c=>[c.name,c.expires]),[['sid',-1]])
  assert.ok(!JSON.stringify(result).includes('pw-1234'))
  // The extension written for the launch is gone afterwards.
  assert.equal(existsSync(join(root,'p1','qwen-login')),false)
  // A sign-in in two steps: the ID, then a password field appearing on the same page, then a check with no password field.
  // Each field is filled as it appears; the check is still part of signing in, not a finished login.
  const two=await login({url:base+'/twostep/signin',credentials:good,window:'own',profile:join(root,'p4'),windowMs:60000},{own})
  assert.deepEqual([two.ok,two.filled],[true,true],JSON.stringify(two).slice(0,300))
  assert.match(two.url,/\/dashboard$/)
  // The kept state opens the site in a later, ordinary flow.
  const {flow}=await import('../../visual/flow.mjs')
  const orders=await flow({url:base,steps:[{goto:'/orders'},{expectText:'A-1'}],state:result.state})
  assert.equal(orders.ok,true,JSON.stringify(orders.steps))
  // The owner says done without having logged in, or gives up: nothing is kept and nothing is said about the account.
  let a2
  const none=await login({url:base+'/turnstile-login',credentials:good,window:'own',profile:join(root,'p2')},{say:()=>setTimeout(()=>a2='done',2500),code:()=>a2,own})
  assert.deepEqual([none.ok,none.reason,none.state],[false,'not-logged-in',undefined])
  let a3
  const gave=await login({url:base+'/turnstile-login',credentials:good,window:'own',profile:join(root,'p3')},{say:()=>setTimeout(()=>a3=null,1500),code:()=>a3,own})
  assert.deepEqual([gave.ok,gave.reason],[false,'window-closed'])
})

test('the owner\'s own browser is started without any remote control mark',{skip:!installed,timeout:60000},async t=>{
  const {createServer}=await import('node:http')
  const seen=[]
  const server=createServer((q,s)=>{if(q.url==='/r'){let d='';q.on('data',c=>d+=c);q.on('end',()=>{seen.push(JSON.parse(d));s.end()})}
    else{s.writeHead(200,{'Content-Type':'text/html'});s.end('<script>fetch("/r",{method:"POST",body:JSON.stringify({webdriver:navigator.webdriver})})</script>')}})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-mark-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const {ownLogin}=await import('../../visual/own.mjs')
  let answer
  setTimeout(()=>answer=null,4000)
  // Windowless here only so nothing appears on screen; the launch flags are the ones used in a window.
  process.env.PLAYWRIGHT_BROWSERS_PATH=join(agent,'visual/.cache')
  const {chromium}=await import(join(agent,'visual/node_modules/playwright-core/index.mjs'))
  await ownLogin({target:new URL('http://127.0.0.1:'+server.address().port+'/'),site:'x',profile:join(root,'p')},
    {binary:{path:chromium.executablePath(),name:'Chromium'},extra:['--headless=new'],code:()=>answer})
  assert.deepEqual(seen,[{webdriver:false}])
})

test('every Google address shares one login, and Google sign-in always uses the owner\'s browser',async()=>{
  const {siteKey}=await import('../../visual/site.mjs')
  for(const u of ['https://accounts.google.com/ServiceLogin','https://mail.google.com/mail/u/0/','https://drive.google.com','https://www.google.com'])
    assert.equal(siteKey(new URL(u)),'google.com')
  assert.equal(siteKey(new URL('https://www.notgoogle.com')),'notgoogle.com')
  const {execFileSync}=await import('node:child_process')
  const out=execFileSync('/usr/bin/python3',['-I','-c',`import sys;sys.path.insert(0,${JSON.stringify(join(agent,'catalog'))});sys.path.insert(0,${JSON.stringify(join(agent,'private'))})
import bridge;print([bridge.site_of(u) for u in ('https://mail.google.com/x','https://calendar.google.com','https://evilgoogle.com','https://www.ppomppu.co.kr/a')])`]).toString()
  assert.equal(out.trim(),"['google.com', 'google.com', 'evilgoogle.com', 'ppomppu.co.kr']")
})

test('the owner can log in themselves: the window opens with nothing filled in and waits for them',{skip:!installed,timeout:120000},async t=>{
  await new Promise(r=>app.listen(0,'127.0.0.1',r))
  t.after(()=>{app.close();app.closeAllConnections()})
  const base='http://127.0.0.1:'+app.address().port
  process.env.PLAYWRIGHT_BROWSERS_PATH=join(agent,'visual/.cache')
  const {chromium}=await import(join(agent,'visual/node_modules/playwright-core/index.mjs'))
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-self-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const own={binary:{path:chromium.executablePath(),name:'Chromium'},extra:['--headless=new']}
  const events=[]
  // Even with an account at hand nothing is filled in. The window opens on the home page, which is not a login:
  // only after the owner has been on the login page and left it is the login done.
  const result=await login({url:base+'/selfhome',self:true,credentials:good,profile:join(root,'p'),windowMs:60000},{say:e=>events.push(e),own})
  assert.deepEqual([result.ok,result.own,result.filled,events.map(e=>[e.event,e.self])],[true,true,false,[['own',true]]],JSON.stringify(result).slice(0,300))
  assert.match(result.url,/\/dashboard$/)
  assert.deepEqual(await (await fetch(base+'/self-report')).json(),{prefilled:0,posted:1})
})

test('choosing to log in oneself is kept for the site, sends no account, and typing an account later undoes it',{timeout:30000},async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-selfjob-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const {execFileSync}=await import('node:child_process')
  const out=execFileSync('/usr/bin/python3',['-c',`
import sys, json, types, threading
sys.path[:0] = [${JSON.stringify(join(agent,'private'))}, ${JSON.stringify(join(agent,'catalog'))}]
import vault, bridge
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(join(root,'vault'))})
vault.keychain = lambda create, service=None: bytes(range(32))
node = ${JSON.stringify(process.execPath)}
server = types.SimpleNamespace(node=node, inspector=node, home=${JSON.stringify(root)}, flow_project=${JSON.stringify(root)}, site_pending={}, site_job=None, checking=threading.Lock())
site, url = 'board.example.com', 'https://board.example.com/login'
script, asked = [], []
class Runner:
    def __init__(self, *a, **k):
        self.stdin = types.SimpleNamespace(write=lambda data: asked.append(json.loads(data)), flush=lambda: None)
        self.stdout = iter([(json.dumps(line) + '\\n').encode() for line in script.pop(0)])
    def kill(self): pass
    def wait(self): pass
bridge.subprocess = types.SimpleNamespace(Popen=Runner, PIPE=-1, DEVNULL=-3)
def attempt(lines):
    script.append(lines)
    job = server.site_job = {'state': 'running', 'site': site, 'proc': None}
    server.checking.acquire()
    bridge.site_login_job(server, job, url, None)
    return job
state = {'cookies': [{'name': 'sid', 'value': 'c0ffee'}], 'origins': []}
r = {}
vault.store_site(node, site, 'kim', 'kept-pass', url)
bridge.owner_login(server, {'site': site, 'self': True})
job = attempt([{'event': 'own', 'browser': 'Chromium', 'self': True}, {'done': {'ok': True, 'own': True, 'window': True, 'filled': False, 'state': state}}])
row = vault.access_list(node)['sites'][0]
r['first'] = [asked[-1].get('self'), 'credentials' in asked[-1], asked[-1].get('window'), job['why'] if 'why' in job else None, job['result'].get('self'),
              row['self'], row['account'], row['session'], vault.site_login(node, site)['password'], dict(server.site_pending), vault.access_list(node)['history'][-1]['method']]
attempt([{'done': {'ok': False, 'reason': 'window-timeout', 'own': True, 'window': True}}])
r['again'] = [asked[-1].get('self'), 'credentials' in asked[-1], vault.site_self(node, site), vault.site_login(node, site)['password']]
bridge.owner_login(server, {'site': site, 'user': 'kim', 'password': 'typed-pass'})
attempt([{'done': {'ok': True, 'state': state}}])
r['typed'] = [asked[-1].get('self'), asked[-1]['credentials']['password'], vault.site_self(node, site)]
print(json.dumps(r))
`]).toString()
  const r=JSON.parse(out.trim().split('\n').pop())
  assert.deepEqual(r.first,[true,false,'own','self',true,true,true,true,'kept-pass',{},'self'])
  // A later login of the site is the owner's own again, and a window left unfinished concludes nothing about the account.
  assert.deepEqual(r.again,[true,false,true,'kept-pass'])
  assert.deepEqual(r.typed,[null,'typed-pass',false])
})

test('the owner\'s own login is not called done on an account-help page or while they sign in through another site',{skip:!installed,timeout:120000},async t=>{
  await new Promise(r=>app.listen(0,'127.0.0.1',r))
  t.after(()=>{app.close();app.closeAllConnections()})
  const base='http://127.0.0.1:'+app.address().port
  process.env.PLAYWRIGHT_BROWSERS_PATH=join(agent,'visual/.cache')
  const {chromium}=await import(join(agent,'visual/node_modules/playwright-core/index.mjs'))
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-selfx-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const own={binary:{path:chromium.executablePath(),name:'Chromium'},extra:['--headless=new']}
  const {ownLogin}=await import('../../visual/own.mjs')
  // From the login page to "find my ID": still waiting when the owner gives up 12 seconds later.
  let answer
  setTimeout(()=>answer=null,12000)
  const found=await ownLogin({target:new URL(base+'/selffind'),site:'127.0.0.1',profile:join(root,'p'),windowMs:60000,self:true},{...own,code:()=>answer})
  assert.equal(found.reason,'window-closed',JSON.stringify(found).slice(0,200))
  // Through another site and back: the tab left this site for six seconds, and the login still ended logged in.
  const away=await ownLogin({target:new URL(base+'/selfaway'),site:'127.0.0.1',profile:join(root,'p'),windowMs:60000,self:true},own)
  assert.equal(away.ok,true,JSON.stringify(away).slice(0,200))
  assert.match(away.url,/\/dashboard$/)
  // The same profile opens again: the second login on a site works like the first.
  const again=await ownLogin({target:new URL(base+'/self-login'),site:'127.0.0.1',profile:join(root,'p'),windowMs:60000,self:true},own)
  assert.equal(again.ok,true,JSON.stringify(again).slice(0,200))
})

test('one site key covers a site\'s subdomains, but not other people\'s pages on shared hosting',async()=>{
  const {registrable}=await import('../../visual/site.mjs')
  assert.deepEqual(['www.11st.co.kr','buy.11st.co.kr','login.11st.co.kr','mail.google.com','www.ppomppu.co.kr','foo.github.io','a.b.example.co.uk','127.0.0.1'].map(registrable),
    ['11st.co.kr','11st.co.kr','11st.co.kr','google.com','ppomppu.co.kr','foo.github.io','example.co.uk','127.0.0.1'])
})
