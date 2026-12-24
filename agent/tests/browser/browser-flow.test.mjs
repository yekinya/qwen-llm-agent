import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {existsSync,mkdtempSync,readdirSync,readFileSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {plan} from '../../visual/flow.mjs'
import {runFlow} from '../../visual/flow-client.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const installed=existsSync(join(agent,'visual/.cache'))
const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-flow-')))
process.on('exit',()=>rmSync(root,{recursive:true,force:true}))
const user='flow-owner-7421', password='pw-Zx81!quiet'

async function app(t,port){
  const log=join(root,'app-'+port+'.log')
  const child=spawn(process.execPath,[join(agent,'tests/fixtures/login-app.mjs')],
    {env:{PATH:process.env.PATH,PORT:String(port),APP_USER:user,APP_PASSWORD:password,LOGFILE:log},stdio:['ignore','pipe','inherit']})
  t.after(()=>child.kill())
  await once(child.stdout,'data')
  return 'http://127.0.0.1:'+port
}
const login=(u,p)=>[{goto:'/login'},{fill:'label=아이디',value:u},{fill:'label=비밀번호',value:p},{click:'role=button 로그인'}]

test('a steps file is checked before any browser starts',()=>{
  // A masked value or a malformed reference is refused instead of being typed into the form.
  for(const value of ['secret:[private:token:masked] ','[private:password:masked]','secret:admin','secret:admin.user '])
    assert.throws(()=>plan([{fill:'label=아이디',value}]),/가려진 값이거나 형식이 다릅니다/,value)
  assert.equal(plan([{fill:'label=아이디',value:'secret:admin.user'}])[0].value,'secret:admin.user')
  assert.equal(plan([{fill:'label=비밀번호',value:'[private:password:pa97aa32271d608d3]'}]).length,1)
  assert.equal(plan([{goto:'/'},{click:'role=button 저장'},{expect:'css=.row',count:3}]).length,3)
  assert.throws(()=>plan([]),/단계 배열/)
  assert.throws(()=>plan([{click:'a',fill:'b'}]),/동작은 하나만/)
  assert.throws(()=>plan([{fill:'label=이름'}]),/value 문자열/)
  assert.throws(()=>plan([{click:'a',coords:[1,2]}]),/알 수 없는 항목/)
  assert.throws(()=>plan([{wait:60000}]),/0~5000ms/)
  assert.throws(()=>plan(Array.from({length:61},()=>({goto:'/'}))),/60개까지/)
})

test('a person-like flow logs in with a form POST, keeps its cookie across menus and checks the result',{skip:!installed,timeout:90000},async t=>{
  const url=await app(t,5411)
  const passed=await runFlow({base:root,target:url,steps:[...login(user,password),{expectUrl:'/dashboard'},
    {click:'role=link 주문 관리'},{expect:'role=row',count:11},{expect:'css=.total',text:'합계 10건'},{shot:'orders'},
    {click:'role=button 로그아웃'},{expectUrl:'/login'}]})
  assert.equal(passed.ok,true,passed.summary)
  assert.match(passed.summary,/브라우저 흐름 통과 · 11\/11단계/)
  assert.ok(statSync(join(root,passed.dir,'orders.png')).size>2000)
  // A wrong password is a failed check, with the page as roles and names for the next attempt.
  const failed=await runFlow({base:root,target:url,steps:[...login(user,'wrong'),{expectUrl:'/dashboard',timeout:1500}]})
  assert.equal(failed.ok,false)
  assert.match(failed.summary,/브라우저 흐름 실패 · 4\/5단계/)
  assert.match(failed.summary,/POST \/login → 401/)
  assert.match(failed.summary,/alert: 아이디 또는 비밀번호가 올바르지 않습니다/)
  assert.ok(existsSync(join(root,failed.dir,'failure.png')))
  // A target that names nothing on the page stops there and shows what is on the page.
  const missing=await runFlow({base:root,target:url,steps:[...login(user,password),{click:'role=link 주문 목록',timeout:1200}]})
  assert.match(missing.summary,/5 ✗ click role=link 주문 목록/)
  assert.match(missing.summary,/link "주문 관리"/)
})

const python='/Library/Developer/CommandLineTools/usr/bin/python3'
// The real vault and keychain are never touched: the store is redirected to a temp folder.
function host(script,arg){
  const r=spawnSync(python,['-IB','-c',`
import sys, json, os
sys.path.insert(0, ${JSON.stringify(join(agent,'catalog'))}); sys.path.insert(0, ${JSON.stringify(join(agent,'private'))})
import vault, bridge
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(join(root,'vault'))})
vault.keychain = lambda create, service=None: b'k' * 32
node = ${JSON.stringify(process.execPath)}
project = ${JSON.stringify(root)}
arg = json.loads(sys.argv[1])
${script}
`,JSON.stringify(arg??null)],{encoding:'utf8',timeout:120000})
  assert.equal(r.status,0,r.stderr)
  return JSON.parse(r.stdout)
}

test('a stored login is typed by the host and never appears in the result, the picture or the saved report',{skip:!installed||process.platform!=='darwin',timeout:120000},async t=>{
  const url=await app(t,5412)
  host(`
with vault.records(node, True) as v:
    v.setdefault('logins', {}).setdefault(vault.project_key(project), {})['admin'] = dict(user=arg[0], password=arg[1], project='fixture')
print('true')`,[user,password])
  // The store is encrypted on disk.
  assert.ok(!readFileSync(join(root,'vault/scret.enc')).includes(password))
  const run=`
request = bridge.flow_request(arg, project, node)
if 'errors' in request: print(json.dumps(request)); sys.exit(0)
import subprocess
out = subprocess.run([node, ${JSON.stringify(join(agent,'visual/flow.mjs'))}], input=json.dumps(request).encode(), capture_output=True, timeout=100)
result = json.loads(bridge.keep_state(out.stdout, project, node, arg['session']) if request.get('keepState') else out.stdout)
print(json.dumps(result))`
  const steps=[...login('secret:admin.user','secret:admin.password'),{expectUrl:'/dashboard'},{goto:'/login'},
    {fill:'label=아이디',value:'secret:admin.user'},{snapshot:true},{shot:'typed'}]
  const result=host(run,{url,steps,session:'admin'})
  assert.equal(result.ok,true,JSON.stringify(result.steps))
  const text=JSON.stringify({...result,shots:[]})
  assert.ok(!text.includes(user)&&!text.includes(password))
  assert.match(result.snapshot,/\[secret:admin\.user\]/)
  assert.match(result.steps[1].step,/fill label=아이디 ← secret:admin\.user/)
  assert.equal(readFileSync(join(root,'app-5412.log'),'utf8').trim(),'login attempt user-length='+user.length)
  // The passed flow left its session beside the vault. The next flow starts logged in, with no login step.
  assert.equal(result.saved,true)
  // The saved state is ciphertext with the vault's header, owner-only, and never part of the reply.
  assert.equal(result.state,undefined)
  const folder=join(root,'vault/sessions',readdirSync(join(root,'vault/sessions'))[0])
  assert.deepEqual(readdirSync(folder),['admin.enc'])
  const saved=readFileSync(join(folder,'admin.enc'))
  assert.equal(saved.subarray(0,19).toString(),'qwen-local/scret/v1')
  assert.ok(!saved.includes('cookies')&&!saved.includes('127.0.0.1'))
  assert.equal(statSync(join(folder,'admin.enc')).mode&0o777,0o600)
  const resumed=host(run,{url,steps:[{goto:'/orders'},{expect:'css=.total',text:'합계 10건'}],session:'admin'})
  assert.equal(resumed.ok,true,JSON.stringify(resumed.steps))
  // A password the owner gave in the conversation is used through its sealed reference.
  const ref=host("print(json.dumps(vault.seal(node, [['password', arg]])[0]))",password)
  assert.match(ref,/^\[private:password:p[0-9a-f]{16}\]$/)
  const typed=host(run,{url,steps:[{goto:'/login'},{fill:'label=아이디',value:user},{fill:'label=비밀번호',value:ref},{click:'role=button 로그인'},{expectUrl:'/dashboard'}]})
  assert.equal(typed.ok,true,JSON.stringify(typed.steps))
  assert.ok(!JSON.stringify({...typed,shots:[]}).includes(password))
  const gone=host(run,{url,steps:[{goto:'/login'},{fill:'label=비밀번호',value:'[private:password:p0000000000000000]'}]})
  assert.match(gone.errors[0],/보관된 참조 없음/)
  // A name nobody stored is reported with the command the owner runs. Nothing is started.
  const unknown=host(run,{url,steps:login('secret:guest.user','secret:guest.password')})
  assert.match(unknown.errors[0],/보관된 로그인 없음 · guest · .*\/login guest .*qwen secret login guest/)
})

test('a flow needs a local target and a stored value for every login it names',{skip:!installed,timeout:60000},async t=>{
  const {flow}=await import('../../visual/flow.mjs')
  const url=await app(t,5413)
  const probe=[{goto:'/login'},{fill:'label=아이디',value:'secret:a.user'},{expect:'css=h1',text:'관리자 로그인'}]
  const guarded=await flow({url,steps:probe,secrets:{'secret:a.user':user,'secret:a.password':password}})
  assert.equal(guarded.ok,true)
  // An outside site is opened over https only, and a stored test login is never typed into one.
  await assert.rejects(flow({url:'http://example.com/',steps:[{goto:'/'}]}),/https 주소/)
  await assert.rejects(flow({url:'https://example.com/',steps:probe,secrets:{'secret:a.user':user,'secret:a.password':password}}),/외부 사이트에는 보관 값을 입력하지 않습니다/)
  await assert.rejects(flow({url,steps:probe}),/등록되지 않은 로그인/)
})

test('the session login route stores a login on the host and returns names only',{timeout:30000},async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-login-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const run=(code,arg)=>{
    const out=spawnSync('/usr/bin/python3',['-c',`
import sys, json, os, types
sys.path[:0] = [${JSON.stringify(join(agent,'private'))}, ${JSON.stringify(join(agent,'catalog'))}]
import vault, bridge
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(join(root,'vault'))})
vault.keychain = lambda create, service=None: bytes(range(32))
server = types.SimpleNamespace(node=${JSON.stringify(process.execPath)}, flow_project=${JSON.stringify(join(root,'app'))})
arg = json.loads(sys.stdin.read())
${code}`],{input:JSON.stringify(arg),encoding:'utf8'})
    return {code:out.status,out:out.stdout.trim(),err:out.stderr}
  }
  const call='print(json.dumps(bridge.owner_login(server, arg), ensure_ascii=False))'
  assert.deepEqual(JSON.parse(run(call,{list:true}).out),{names:[]})
  const stored=run(call,{alias:'admin',user:'kim@example.test',password:'pw-9f3a-zz'})
  assert.deepEqual(JSON.parse(stored.out),{ok:true,names:['admin']})
  assert.ok(!stored.out.includes('pw-9f3a-zz')&&!stored.out.includes('kim@'))
  // On disk it is the encrypted vault only.
  const file=readFileSync(join(root,'vault/scret.enc'))
  assert.equal(file.subarray(0,19).toString(),'qwen-local/scret/v1')
  assert.ok(!file.includes('pw-9f3a-zz')&&!file.includes('kim@example.test'))
  assert.equal(statSync(join(root,'vault/scret.enc')).mode&0o777,0o600)
  assert.equal(statSync(join(root,'vault')).mode&0o777,0o700)
  // The flow on the host can use it; another project cannot see it.
  assert.equal(JSON.parse(run("print(json.dumps(vault.login_values(server.node, server.flow_project, ['admin'])))",{}).out)['secret:admin.password'],'pw-9f3a-zz')
  assert.notEqual(run("print(json.dumps(vault.login_values(server.node, server.flow_project + '2', ['admin'])))",{}).code,0)
  // Anything other than a store or a list is refused, as are empty values, control characters and a bad alias.
  for(const bad of [{alias:'admin',user:'a'},{alias:'admin',user:'a',password:'b',show:true},{alias:'../x',user:'a',password:'b'},
      {alias:'admin',user:'',password:'b'},{alias:'admin',user:'a\nb',password:'b'},{read:'admin'}])
    assert.notEqual(run(call,bad).code,0,JSON.stringify(bad))
})

test('steps written the way models write them are read as meant, and a page structure is kept short',async()=>{
  const {compact}=await import('../../visual/flow.mjs')
  // goto and wait in one step are two steps; scroll and a snapshot of one part are actions of their own.
  assert.deepEqual(plan([{goto:'/',wait:1500},{scroll:'bottom'},{scroll:800},{scroll:'text=다음'},{snapshot:'css=table'},{snapshot:'/full'},{shot:'write-bottom'}]),
    [{action:'goto',path:'/'},{action:'wait',ms:1500},{action:'scroll',to:'bottom'},{action:'scroll',by:800},{action:'scroll',target:'text=다음'},
     {action:'snapshot',target:'css=table'},{action:'snapshot'},{action:'shot',name:'write-bottom'}])
  assert.throws(()=>plan([{scroll:'down a bit'}]),/scroll은/)
  assert.throws(()=>plan([{goto:'/',click:'a',wait:100}]),/동작은 하나만/)
  // Empty wrappers go, a link keeps its address on one line, a row keeps only what its name does not already say.
  const tree=['- navigation:','  - list:','    - listitem:','      - link "내 정보":','        - /url: /myinfo/','- table:','  - rowgroup:',
    '    - row "1 첫 글 2026.03.09 1000":','      - cell "1"','      - cell:','        - link "첫 글":','          - /url: view.php?no=1','      - cell "2026.03.09"','      - cell "1000"',
    '- button "검색"'].join('\n')
  assert.equal(compact(tree),['      - link "내 정보" → /myinfo/','    - row "1 첫 글 2026.03.09 1000":','        - link "첫 글" → view.php?no=1','- button "검색"'].join('\n'))
})

test('a part of a page can be looked at alone, and the page scrolled',{skip:!installed,timeout:90000},async t=>{
  const url=await app(t,5413)
  const r=await runFlow({base:root,target:url,steps:[...login(user,password),{goto:'/orders'},{scroll:'bottom'},{snapshot:'css=table'}]})
  assert.equal(r.ok,true,r.summary)
  const structure=r.summary.split('페이지 구조')[1]
  assert.match(structure,/row "10 상품 10"/)
  assert.doesNotMatch(structure,/로그아웃|합계 10건/)
})

test('pages reached on a logged-in site are remembered by address and title, never with a token or on a login page',()=>{
  const out=host(`
vault.mark_window(node, 'board.example.com', 'https://board.example.com/login')
for url, title in [('https://board.example.com/myinfo/my_write_list.php', '내가 쓴 글'), ('https://board.example.com/zboard.php?id=free', '자유게시판'),
                   ('https://board.example.com/view.php?id=1&token=abc', '토큰'), ('https://board.example.com/member/login.php', '로그인'),
                   ('https://board.example.com/myinfo/my_write_list.php', '내가 쓴 글 · 다시')]:
    vault.note_page(node, 'board.example.com', url, title)
vault.note_page(node, 'unknown.example.com', 'https://unknown.example.com/a', 'x')
listed = vault.access_list(node)
print(json.dumps([[p['path'], p['title']] for s in listed['sites'] for p in s['pages']] + [[s['site'] for s in listed['sites']]]))
`)
  assert.deepEqual(out,[['/myinfo/my_write_list.php','내가 쓴 글 · 다시'],['/zboard.php?id=free','자유게시판'],['board.example.com']])
})

test('a work browser that has to be a real window stays hidden and keeps working',{skip:!installed||process.platform!=='darwin',timeout:60000},async()=>{
  const {visibleBrowser}=await import('../../visual/runtime.mjs')
  const browser=await visibleBrowser({hidden:true})
  try{
    const page=await (await browser.newContext({viewport:{width:800,height:600}})).newPage()
    await page.setContent('<button onclick="this.textContent=\'눌림\'">버튼</button>')
    await page.click('button')
    assert.equal(await page.textContent('button'),'눌림')
    await new Promise(r=>setTimeout(r,800))
    const pid=spawnSync('/usr/bin/pgrep',['-n','-P',String(process.pid),'-f','Chrom'],{encoding:'utf8'}).stdout.trim()
    const shown=spawnSync('/usr/bin/osascript',['-l','JavaScript','-e',`ObjC.import('CoreGraphics');ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly,0))).filter(w=>w.kCGWindowOwnerPID===${pid}&&w.kCGWindowLayer===0).length`],{encoding:'utf8'}).stdout.trim()
    assert.equal(shown,'0','windows on screen')
    assert.ok((await page.screenshot()).length>1000)
  }finally{await browser.close()}
})

test('--snapshot takes a page path, not a file name',async()=>{
  const {flowCommand}=await import('../../visual/flow-client.mjs')
  for(const bad of ['.agent-local/tmp/home.json','my-posts.txt'])
    await assert.rejects(flowCommand(['http://127.0.0.1:5999','--snapshot',bad]),/페이지의 경로/)
})
