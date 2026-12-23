import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,statSync,existsSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {execFile,spawnSync} from 'node:child_process'
import {promisify} from 'node:util'
import {createRequire} from 'node:module'
import {createHubServer} from '../../hub/mcp.mjs'
import {createProxyServer} from '../../hub/proxy.mjs'
import {Hub} from '../../hub/hub.mjs'
import {Index,retention} from '../../hub/index.mjs'
import {agent,socketPath} from '../../hub/paths.mjs'
import {request} from '../../hub/ipc.mjs'
import {slotFree} from '../../hub/jobs.mjs'
import {MessengerSession} from '../../messenger/session.mjs'

const require=createRequire(new URL('../../hub/package.json',import.meta.url))
const {Client}=require('@modelcontextprotocol/sdk/client/index.js')
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js')
const base=Date.parse('2026-12-19T08:00:00Z')
const change=(seq,fields={},kind='mail.received',at=base)=>({
  seq,kind,at:new Date(at).toISOString(),ref:'mail:'+seq,account:'test',fields
})
const save=(file,data)=>writeFileSync(file,JSON.stringify(data))
async function until(fn){
  for(let n=0;n<100;n++){if(fn())return;await delay(20)}
  assert.fail('대기 시간 초과')
}
function setup(t){
  const root=mkdtempSync(join(tmpdir(),'hub-'))
  const plugins=join(root,'plugins'),dir=join(root,'store')
  mkdirSync(plugins)
  let now=base
  const clock=()=>now
  const hubs=[]
  function plugin(id='mail',options={}){
    const folder=join(plugins,id)
    mkdirSync(join(folder,'.claude-plugin'),{recursive:true})
    save(join(folder,'.claude-plugin/plugin.json'),{name:id})
    const server={command:'node',args:[join(agent,'tests/fixtures/hub-spoke.mjs')]}
    save(join(folder,'hub.json'),{id,contract:'qwen-spoke/1',server,default_policy:{},...options})
    const feed={id,contract:'qwen-spoke/1',minutes:5,rows:[]}
    const update=patch=>save(join(folder,'feed.json'),Object.assign(feed,patch))
    update({})
    const calls=name=>existsSync(join(folder,'calls'))?readFileSync(join(folder,'calls'),'utf8').trim()
      .split('\n').map(s=>JSON.parse(s)).filter(c=>!name||c.name===name).map(c=>name?c.args:c.name):[]
    return {folder,calls,update}
  }
  function open({jobs={},life}={}){
    const hub=new Hub({dir,plugins,clock,life:life??null,jobs:{idle:async()=>false,free:async()=>false,
      root:join(root,'.agent-local/hub/jobs'),...jobs}})
    hubs.push(hub)
    return hub
  }
  t.after(async()=>{
    for(const h of hubs)await h.close()
    rmSync(root,{recursive:true,force:true})
  })
  return {plugin,open,root,plugins,dir,clock,advance:ms=>now+=ms}
}

test('플러그인 선언과 hub.json만으로 발견하고 계약 불일치와 중지된 바퀴살을 격리한다',async t=>{
  const x=setup(t)
  const a=x.plugin('wrong',{contract:'qwen-spoke/2'})
  const b=x.plugin('old')
  b.update({contract:'qwen-spoke/0'})
  const c=x.plugin('paused',{default_policy:{enabled:false}})
  mkdirSync(join(x.plugins,'incomplete'))
  const h=x.open()
  await h.tick()
  const {spokes}=await h.handle({op:'hub_status'})
  assert.equal(spokes.length,3)
  assert.equal(spokes.filter(s=>/불일치/.test(s.error)).length,2)
  assert.deepEqual(b.calls(),['spoke_info'])
  assert.deepEqual(a.calls(),[])
  assert.deepEqual(c.calls(),[])
  await assert.rejects(h.handle({op:'window_show',args:{view:'spam'}}))
})

test('실행 중 추가한 앱을 다음 주기에 발견하고 기존 서버를 다시 띄우지 않는다',async t=>{
  const x=setup(t),mail=x.plugin(),h=x.open()
  await h.tick()
  const list=async()=>(await h.handle({op:'spoke_tools'})).tools.map(t=>t.name)
  assert.ok(!(await list()).includes('calendar__spoke_info'))
  const calendar=x.plugin('calendar')
  await h.tick()
  assert.ok((await list()).includes('calendar__spoke_info'))
  assert.equal(calendar.calls('spoke_info').length,1)
  assert.equal(mail.calls('spoke_info').length,1)
})

test('첫 동기화·주기 재정의·설정 다시 읽기·임대 갱신과 종료 후 자연 만료',async t=>{
  const x=setup(t),mail=x.plugin(),h=x.open()
  await h.tick()
  assert.deepEqual(mail.calls('subscribe'),[{uri:'spoke://mail/changes'}])
  assert.deepEqual(mail.calls('watch_start'),[{lease_seconds:1800}])
  assert.equal(mail.calls('sync_run').length,1)
  x.advance(299999)
  await h.tick()
  assert.equal(mail.calls('sync_run').length,1)
  x.advance(1)
  await h.tick()
  assert.equal(mail.calls('sync_run').length,2)
  await h.handle({op:'hub_policy_set',args:{policy:{spokes:{mail:{sync_interval_seconds:30}}}}})
  x.advance(30000)
  await h.tick()
  assert.equal(mail.calls('sync_run').length,3)
  mail.update({minutes:15})
  await h.handle({op:'hub_policy_set',args:{policy:{spokes:{mail:{sync_interval_seconds:null}}}}})
  x.advance(1169999)
  await h.tick()
  assert.equal(h.spokes.get('mail').period,900000)
  assert.equal(mail.calls('watch_renew').length,0)
  x.advance(1)
  await h.tick()
  assert.deepEqual(mail.calls('watch_renew'),[{id:'lease1'}])
  const expiry=Date.parse(h.spokes.get('mail').status().lease_until)
  assert.equal(expiry,x.clock()+1800000)
  await h.close()
  x.advance(1800001)
  await h.tick()
  assert.ok(x.clock()>expiry)
  assert.equal(mail.calls('watch_renew').length,1)
  assert.equal(mail.calls('watch_stop').length,0)
})

test('수동 확인, 오너 정책 일시 중지, 잘못된 파일과 재개',async t=>{
  const x=setup(t),m=x.plugin(),h=x.open()
  m.update({minutes:'manual'})
  await h.tick()
  assert.equal(m.calls('watch_start').length+m.calls('sync_run').length,0)
  await h.handle({op:'hub_policy_set',args:{policy:{spokes:{mail:{enabled:false}}}}})
  const n=m.calls().length
  x.advance(1800000)
  await h.tick()
  assert.equal(m.calls().length,n)
  await assert.rejects(h.handle({op:'window_show',args:{view:'mail'}}))
  const file=join(x.dir,'policy.json')
  assert.equal(statSync(file).mode&0o777,0o600)
  writeFileSync(file,'{')
  await h.tick()
  assert.ok(h.policy.error)
  assert.equal(m.calls().length,n)
  save(file,{spokes:{mail:{enabled:true,sync_interval_seconds:60}}})
  await h.tick()
  assert.equal(m.calls('sync_run').length,1)
})

test('변경 알림, 1분 폴링, 페이지 처리, 재시작 커서, 앱별 reset과 끊김 복구',async t=>{
  const x=setup(t),m=x.plugin(),other=x.plugin('calendar')
  other.update({rows:[change(1,{title:'일정'},'event.created')]})
  let h=x.open()
  await h.tick()
  const rows=[change(1,{subject:'분기보고서'})]
  m.update({rows})
  await h.spokes.get('mail').call('window_show',{view:'inbox'})
  await until(()=>h.index.position('mail').cursor===1)
  assert.equal(h.index.query({query:'분기'}).length,1)
  rows.push(change(2),change(3),change(4))
  m.update({rows})
  x.advance(59999)
  await h.tick()
  assert.equal(h.index.position('mail').cursor,1)
  x.advance(1)
  await h.tick()
  assert.equal(h.index.position('mail').cursor,4)
  assert.equal(h.index.query({apps:['mail']}).length,4)
  await h.close()
  h=x.open()
  await h.tick()
  assert.equal(m.calls('changes_list').at(-1).cursor,4)
  assert.equal(h.index.query({apps:['mail']}).length,4)
  m.update({rows:[change(1,{subject:'재색인'})],reset:true})
  x.advance(60000)
  await h.tick()
  assert.equal(m.calls('changes_list').at(-1).cursor,undefined)
  assert.equal(h.index.query({query:'재색인'}).length,1)
  assert.equal(h.index.query({query:'분기'}).length,0)
  assert.equal(h.index.query({apps:['mail']}).length,1)
  assert.equal(h.index.query({apps:['calendar']}).length,1)
  process.kill(Number(readFileSync(join(m.folder,'pid'))),'SIGTERM')
  await until(()=>!h.spokes.get('mail').ready)
  m.update({reset:false})
  x.advance(61000)
  await h.tick()
  assert.ok(h.spokes.get('mail').ready)
})

test('SQLCipher, 색인 메타데이터와 활동 분리, 트랜잭션, FTS와 90일 보존',t=>{
  const x=setup(t)
  const db=new Index(x.dir)
  db.apply('mail',[change(1,{subject:'ConfidentialFixture',from:'sender@example.org',preview:'결재 요청',
    file_names:['October.pdf'],body:'raw text',html:'<h1>original</h1>'}),{...change(2,{read:true},'mail.read'),ref:'mail:1'},
    change(3,{},'mail.sent'),change(4,{},'mail.composing')],4,base)
  for(const query of ['Confidential','sender@example.org','결재','October.pdf']){
    const [hit]=db.query({query})
    assert.equal(hit.kind,'mail.read')
    assert.equal(hit.ref,'mail:1')
    assert.equal(hit.fields.body,undefined)
  }
  assert.equal(db.query({query:'raw OR text'}).length,0)
  assert.equal(db.query({kinds:['mail.sent','mail.composing']}).length,2)
  assert.equal(db.query({since:new Date(base+1).toISOString()}).length,0)
  assert.doesNotMatch(JSON.stringify(db.query()),/raw text|original/)
  assert.throws(()=>db.apply('mail',[change(5),{seq:6}],6,base))
  assert.equal(db.position('mail').cursor,4)
  assert.equal(db.query().length,4)
  db.prune(base+retention+1)
  assert.equal(db.query().length,0)
  assert.equal(db.query({query:'결재'}).length,1)
  db.close()
  const bytes=readFileSync(join(x.dir,'index.db'))
  assert.ok(bytes.length>4096)
  assert.ok(!bytes.includes('ConfidentialFixture')&&!bytes.includes('SQLite format'))
  assert.equal(statSync(join(x.dir,'index.key')).mode&0o777,0o600)
  assert.equal(statSync(join(x.dir,'index.db')).mode&0o777,0o600)
})

test('소켓 없이도 MCP 도구·주석·오너 승인·개인정보 가림과 읽기 전용 경로를 검증한다',async t=>{
  const x=setup(t),m=x.plugin(),h=x.open()
  m.update({rows:[change(1,{subject:'은하제안서',from:'sender@example.org'})]})
  await h.tick()
  const {InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js')
  async function attach(server){
    const [left,right]=InMemoryTransport.createLinkedPair()
    const client=new Client({name:'tester',version:'1.0.0'})
    t.after(()=>client.close())
    await server.connect(right)
    await client.connect(left)
    return client
  }
  const send=data=>h.handle(data)
  const client=await attach(createHubServer(send))
  const {tools}=await client.listTools()
  assert.deepEqual(tools.map(t=>t.name).sort(),['hub_activity','hub_job_run','hub_jobs','hub_policy_get','hub_policy_set','hub_search','hub_status'])
  const policy=tools.find(t=>t.name==='hub_policy_set')
  assert.equal(policy._meta['qwen/approval'],'owner')
  assert.equal(policy.annotations.readOnlyHint,false)
  const query=await client.callTool({name:'hub_search',arguments:{query:'은하',apps:['mail']}})
  assert.equal(query.structuredContent.items[0].ref,'mail:1')
  assert.doesNotMatch(JSON.stringify(query),/sender@example.org/)
  assert.equal(query._meta['qwen/sensitive'],true)
  const read=await attach(createProxyServer(send,{job:true}))
  const batch=await attach(createHubServer(send,{job:true}))
  assert.deepEqual((await batch.listTools()).tools.map(t=>t.name).sort(),['hub_activity','hub_search'])
  const names=(await read.listTools()).tools.map(t=>t.name)
  assert.ok(names.includes('mail__messages_read'))
  assert.ok(!names.includes('mail__compose_send'))
  assert.equal((await read.callTool({name:'mail__compose_send',arguments:{}})).isError,true)
  assert.equal(m.calls('compose_send').length,0)
  const hook=spawnSync(process.execPath,[join(agent,'hub/hook.mjs')],{
    encoding:'utf8',env:{QWEN_HUB_HOME:x.dir},input:JSON.stringify({
      hook_event_name:'PreToolUse',tool_name:'mcp__plugin_hub_hub__hub_policy_set'})})
  assert.equal(JSON.parse(hook.stdout).hookSpecificOutput.permissionDecision,'ask')
  const result=await client.callTool({name:'hub_policy_set',arguments:{policy:{spokes:{mail:{enabled:false}}}}})
  assert.equal(result.structuredContent.policy.spokes.mail.enabled,false)
  assert.equal((await read.callTool({name:'mail__messages_read',arguments:{}})).isError,true)
})

test('실제 소켓 0600, MCP 도구·승인 주석·가림, 창 호출과 CLI 출력 최소화',async t=>{
  const x=setup(t),m=x.plugin(),h=x.open()
  m.update({rows:[change(1,{subject:'은하제안서',from:'sender@example.org'})]})
  try{await h.start()}catch(error){
    if(['EACCES','EPERM'].includes(error.code))return t.skip('샌드박스에서 Unix 소켓 바인드 불가')
    throw error
  }
  const path=socketPath(x.dir)
  assert.equal(statSync(path).mode&0o777,0o600)
  const session={channel:'f'.repeat(32),pid:process.pid}
  const packet={op:'hub_activity',args:{}}
  const {activity}=await request({op:'model_call',args:{...session,packet}},path)
  const alias=activity[0].fields.from
  assert.match(alias,/^u[a-z2-7]{8}@example\.org$/)
  assert.deepEqual(await request({op:'model_reveal',args:{...session,text:alias}},path,500),{text:'sender@example.org'})
  const client=new Client({name:'tester',version:'1.0.0'})
  t.after(()=>client.close())
  await client.connect(new StdioClientTransport({command:process.execPath,args:[join(agent,'hub/mcp.mjs')],
    env:{QWEN_HUB_HOME:x.dir}}))
  assert.equal((await client.listTools()).tools.length,7)
  const env={...process.env,QWEN_HUB_HOME:x.dir}
  const proxy=new Client({name:'fixture',version:'1'})
  t.after(()=>proxy.close())
  await proxy.connect(new StdioClientTransport({command:process.execPath,args:[join(agent,'hub/proxy.mjs')],
    env:{QWEN_HUB_HOME:x.dir}}))
  const name='mail__compose_send'
  assert.ok((await proxy.listTools()).tools.some(t=>t.name===name))
  await assert.rejects(request({op:'spoke_call',args:{app:'mail',tool:'compose_send',input:{}}},path))
  assert.equal(m.calls('compose_send').length,0)
  for(let i=0;i<2;i++){
    const check=promisify(execFile)(process.execPath,[join(agent,'hub/hook.mjs')],{env:{QWEN_HUB_HOME:x.dir}})
    check.child.stdin.end(JSON.stringify({hook_event_name:'PreToolUse',tool_name:'mcp__plugin_hub_spokes__'+name}))
    const {hookSpecificOutput}=JSON.parse((await check).stdout)
    assert.equal(hookSpecificOutput.permissionDecision,'ask')
    assert.match(hookSpecificOutput.permissionDecisionReason,/이번 실행/)
  }
  const input={compose_id:'1'.repeat(32)}
  assert.equal((await proxy.callTool({name,arguments:input})).isError,undefined)
  assert.deepEqual(m.calls('compose_send'),[input])
  for(const cmd of ['activity','policy','status','jobs','run']){
    const {stdout}=await promisify(execFile)(join(agent,'bin/qwen'),['hub',cmd,...(cmd==='run'?['mail-triage']:[])],{env})
    assert.doesNotMatch(stdout,/은하제안서|sender|mail:1/)
    assert.ok(stdout.trim())
  }
  for(const view of ['mail','contacts','calendar'])await request({op:'window_show',args:{view}},path)
  assert.deepEqual(m.calls('window_show').map(x=>x.view),['mail','contacts','calendar'])
  const result=await client.callTool({name:'hub_policy_set',arguments:{policy:{spokes:{mail:{enabled:false}}}}})
  assert.equal(result.structuredContent.policy.spokes.mail.enabled,false)
  assert.equal(h.spokes.get('mail').ready,false)
})

test('헤드리스 메인은 유휴 슬롯에서 한 번만 시작하고 성공한 묶음만 기록한다',async t=>{
  const x=setup(t),m=x.plugin()
  const command=join(x.root,'qwen'),calls=join(x.root,'jobs.jsonl')
  writeFileSync(command,`#!/usr/bin/env node
const fs=require('node:fs')
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({cwd:process.cwd(),args:process.argv.slice(2)})+'\\n')
console.log(JSON.stringify({type:'system'}))
setTimeout(()=>console.log(JSON.stringify({type:'result',result:JSON.stringify({items:[{
  id:fs.readFileSync(${JSON.stringify(calls)},'utf8').trim().split('\\n').length,
  important:true,needs_reply:true,reason:'회신 요청'
}]})})),120)
`,{mode:0o700})
  let idle=false,free=false
  const notices=[]
  const life=async data=>data.action==='clock'?{zone:'UTC',morning:'09:00'}:notices.push(data)
  const h=x.open({jobs:{command,idle:()=>idle,free:()=>free},life})
  m.update({rows:[change(1,{subject:'새 메일'})]})
  await h.tick()
  const s=h.spokes.get('mail')
  await h.jobs.tick(s)
  assert.equal(h.jobs.waiting,'오너 활동 중')
  idle=true
  await h.jobs.tick(s)
  assert.equal(h.jobs.waiting,'추론 슬롯 대기')
  free=true
  h.jobs.owner('owner',true)
  await h.jobs.tick(s)
  assert.ok(!existsSync(calls))
  h.jobs.owner('owner',false)
  const running=h.jobs.tick(s)
  await until(()=>existsSync(calls))
  assert.equal((await h.handle({op:'hub_activity',args:{batch:'mail-triage'}})).activity[0].id,1)
  await Promise.all([h.jobs.tick(s),h.jobs.tick(s),running])
  const invocations=()=>readFileSync(calls,'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(invocations().length,1)
  const [{args,cwd}]=invocations()
  assert.match(cwd,/\.agent-local\/hub\/jobs\/mail-triage-/)
  assert.ok(args.includes('-p')&&args.includes('stream-json')&&args.includes('--verbose'))
  assert.ok(args.includes('--strict-mcp-config'))
  assert.match(args[args.indexOf('--allowedTools')+1],/mcp__plugin_hub_spokes__mail__messages_read/)
  const {mcpServers}=JSON.parse(args[args.indexOf('--mcp-config')+1])
  assert.deepEqual(Object.keys(mcpServers).sort(),['plugin_hub_hub','plugin_hub_spokes'])
  assert.equal(mcpServers.plugin_hub_spokes.args[0],join(agent,'hub/proxy.mjs'))
  assert.doesNotMatch(args.join(' '),/compose_send|새 메일/)
  assert.equal(h.index.query()[0].insight.reason,'회신 요청')
  await h.reports.tick(h.policy.value.report,()=>true)
  assert.match(notices[0].title,/답장 필요.*회신 요청/)
  h.index.apply('mail',[change(2)],2,x.clock())
  x.advance(899999)
  await h.jobs.tick(s)
  assert.equal(invocations().length,1)
  x.advance(1)
  await h.jobs.tick(s)
  assert.equal(invocations().length,2)
  assert.equal(h.jobs.pending().length,0)
  assert.notEqual(invocations()[1].cwd,cwd)
})

test('Splash 대기열이나 llama 슬롯이 사용 중이면 배치를 시작하지 않는다',async()=>{
  const probe=(...models)=>slotFree({request:async name=>{
    assert.equal(name,'model.status')
    return {models}
  }})
  const idle={active:0,queue:0,status:'ready'}
  assert.equal(await probe(idle),true)
  assert.equal(await probe(idle,{...idle,active:1}),false)
  assert.equal(await probe({...idle,queue:1}),false)
  assert.equal(await probe({...idle,status:'loading'}),false)
  assert.equal(await probe(),false)
})

test('조용한 시간에는 보류하고 VIP와 24시간 마감은 즉시, 나머지는 아침에 한 번 보고한다',async t=>{
  const x=setup(t),notices=[]
  let fail=true
  const h=x.open({life:async data=>{
    if(data.action==='clock')return {zone:'UTC',morning:'09:00'}
    if(fail)throw Error()
    notices.push(data)
  }})
  const policy={...h.policy.value.report,quiet_hours:{start:'22:00',end:'08:10'},messenger:true}
  const send=()=>h.reports.tick(policy,()=>true)
  h.index.apply('mail',[change(1,{vip:true}),change(2,{deadline:new Date(base+7200000).toISOString()}),change(3)],3,base)
  await send()
  assert.equal(notices.length,0)
  x.advance(600000)
  await send()
  assert.ok(h.reports.error)
  fail=false
  await send()
  assert.equal(notices.length,1)
  assert.match(notices[0].title,/mail 2건/)
  assert.equal(h.reports.delivery,x.clock())
  x.advance(3000000)
  await send()
  await send()
  assert.equal(notices.length,2)
  assert.match(notices[1].title,/아침.*mail 1건/)
})

test('메신저는 승인된 세션에만 일반 문구를 한 번 보낸다',async()=>{
  let now=100
  const s=new MessengerSession(['slack'],()=>now)
  const replies=[]
  s.select('s')
  await s.receive({id:'1',room:'room',sender:'owner',platform:'slack',text:'subscribe',reply:x=>replies.push(x)})
  s.control('subscribe','slack '+s.pending.keys().next().value)
  now+=1
  await s.hubNotice('slack',now)
  await s.hubNotice('slack',now)
  s.select('s2')
  await s.hubNotice('slack',++now)
  assert.equal(replies.length,2)
  assert.equal(replies[1],'새 업무 알림이 있습니다. 소유자 터미널에서 qwen life inbox로 확인하세요.')
})

test('life 감독은 죽은 허브를 지수 백오프로 재기동하고 함께 종료한다',t=>{
  const x=setup(t)
  const stub=join(x.root,'프로세스')
  writeFileSync(stub,'#!/bin/sh\nexec /bin/sleep 120\n',{mode:0o700})
  const p=spawnSync('/usr/bin/python3',['-IB','-c',`
import sys
sys.path.insert(0,'life')
import service
now=[0]
s=service.Supervisor(sys.argv[1],'/unused',lambda:now[0])
try:
    for delay in (1,2,4):
        s.tick()
        assert 'PID' in s.status()
        s.child.kill()
        s.child.wait()
        s.tick()
        assert s.child is None and s.retry-now[0]==delay
        s.tick()
        assert s.child is None
        now[0]+=delay
    s.tick()
    proc=s.child
finally:
    s.close()
assert proc.poll() is not None
`,stub],{cwd:agent,encoding:'utf8',timeout:10000})
  assert.equal(p.status,0,p.stderr)
})

test('동기화 실패 중에도 감시와 변경 조회는 계속하고 완료 이벤트로 상태를 복구한다',async t=>{
  const x=setup(t),m=x.plugin(),h=x.open()
  m.update({fail:'sync_run',rows:[change(1),change(2,{},'sync.failed')]})
  await h.tick()
  const status=()=>h.spokes.get('mail').status()
  assert.match(status().error,/동기화 실패/)
  assert.ok(status().lease_until)
  assert.equal(h.index.position('mail').cursor,2)
  x.advance(300000)
  m.update({fail:null,rows:[change(3,{},'sync.finished',x.clock())]})
  await h.tick()
  assert.equal(status().error,null)
  assert.equal(status().last_completed,new Date(x.clock()).toISOString())
})

test('장기 마감은 아침 묶음 뒤에도 24시간 이내에 한 번 더 확인한다',async t=>{
  const x=setup(t),notices=[]
  const h=x.open({life:async data=>data.action==='clock'?{zone:'UTC',morning:'08:00'}:notices.push(data)})
  const policy={immediate:['deadline'],quiet_hours:null}
  const send=()=>h.reports.tick(policy,()=>true)
  h.index.apply('mail',[change(1,{deadline:new Date(base+2*86400000).toISOString()})],1,base)
  await send()
  assert.match(notices[0].title,/아침/)
  x.advance(86400000)
  await send()
  await send()
  assert.equal(notices.length,2)
  assert.match(notices[1].title,/업무 알림.*마감/)
})

test('운영 메일 MCP의 입력 스키마로 세 창과 임대를 확인한다 (엔진은 가짜)',async t=>{
  const {discover}=await import('../../hub/spoke.mjs')
  const mail=discover(join(agent,'plugins')).find(x=>x.id==='mail')
  if(!mail)return t.skip('메일 플러그인 미설치')
  assert.equal(mail.prefix,'mcp__plugin_hub_spokes__mail__')
  const x=setup(t),fixture=x.plugin()
  // The installed MCP adapter is loaded only by this fixture process. Never
  // instantiate its real Engine or use any owner profile.
  const source=`
    import {createServer,sdk} from './server.mjs'
    import {appendFileSync} from 'node:fs'
    const {StdioServerTransport}=await sdk('server/stdio.js')
    const fake={
      async connect(){},close(){},
      async call(name,args){
        appendFileSync('calls',JSON.stringify({name,args})+'\\n')
        const results={
          spoke_info:{id:'mail',contract:'qwen-spoke/1',capabilities:['changes','sync','watch','window']},
          settings_get:{sync_interval_minutes:5},sync_run:{job_id:'s'},watch_start:{id:'l'},
          changes_list:{changes:[],next_cursor:0}
        }
        return {result:results[name]??{ok:true}}
      }
    }
    await createServer(fake).connect(new StdioServerTransport())
  `.replace("'./server.mjs'",JSON.stringify(new URL('../../plugins/mail/mcp/server.mjs',import.meta.url).href))
  save(join(fixture.folder,'hub.json'),{id:'mail',contract:'qwen-spoke/1',
    server:{command:'node',args:['--input-type=module','-e',source]}})
  const h=x.open()
  await h.tick()
  assert.deepEqual(fixture.calls('watch_start'),[{lease_seconds:1800}])
  for(const view of ['mail','calendar','contacts'])await h.handle({op:'window_show',args:{view}})
  assert.deepEqual(fixture.calls('window_show'),[{view:'mail'},{view:'calendar'},{view:'contacts'}])
  const {approval}=await h.handle({op:'approval',args:{name:mail.prefix+'compose_send'}})
  assert.equal(approval,'owner-each')
  await assert.rejects(h.spokes.get('mail').call('compose_send'))
  assert.equal(fixture.calls('compose_send').length,0)
})

test('소켓 없이 CLI 다섯 명령이 메타데이터를 출력하지 않는지 확인한다',async t=>{
  const {cli}=await import('../../hub/cli.mjs')
  const x=setup(t),m=x.plugin(),h=x.open()
  m.update({rows:[change(1,{from:'sender@example.org',subject:'거래내역',preview:'개인정보'})]})
  await h.tick()
  for(const cmd of ['activity','jobs','status','policy','run']){
    const out=[]
    const code=await cli(cmd==='run'?[cmd,'mail-triage']:[cmd],p=>h.handle(p),(...args)=>out.push(args.join(' ')))
    assert.equal(code,0)
    assert.ok(out.length)
    assert.doesNotMatch(out.join(' '),/sender|거래내역|개인정보|mail:1/)
  }
})

test('감독 프로세스가 발급한 인증값으로만 life 알림함에 한 번 저장한다',()=>{
  const test=spawnSync('/usr/bin/python3',['-IB','-c',`
import sys, contextlib
sys.path.insert(0,'life')
from service import Supervisor
from storage import empty
s=Supervisor('node','/unused')
state=empty()
class Memory:
    @contextlib.contextmanager
    def edit(self, project):
        assert project==s.project
        yield state
    def read(self, project):
        return state
store=Memory()
alerts=[]
def alert(): alerts.append(True)
data=dict(action='notify',key='a'*64,token='bad',title='새 업무 알림',details=[
  dict(source='mail',title='활동 1',value='답장 필요',summary='회신 요청')])
try:
    s.receive(data,store,alert)
    raise AssertionError()
except ValueError: pass
assert not state['notices']
data['token']=s.token
assert s.receive(dict(action='clock',token=s.token),store,alert)['morning']=='08:00'
s.receive(data,store,alert)
s.receive(data,store,alert)
assert len(state['notices'])==len(state['reports'])==len(alerts)==1
report=state['reports'][state['notices'][0]['ref']]
assert report['private'] and report['rows'][0]['summary']=='회신 요청'
`],{cwd:agent,encoding:'utf8'})
  assert.equal(test.status,0,test.stderr)
})

test('허브 플러그인의 실제 stdio 시작과 데몬 부재 시 오류 처리',async t=>{
  const x=setup(t)
  const root=join(agent,'plugins/hub')
  const {mcpServers:{hub,spokes}}=JSON.parse(readFileSync(join(root,'.mcp.json'),'utf8'))
  const client=new Client({name:'fixture',version:'1.0.0'})
  t.after(()=>client.close())
  await client.connect(new StdioClientTransport({
    command:hub.command,args:hub.args.map(arg=>arg.replaceAll('${CLAUDE_PLUGIN_ROOT}',root)),env:{QWEN_HUB_HOME:x.dir}
  }))
  assert.equal((await client.listTools()).tools.length,7)
  const result=await client.callTool({name:'hub_status',arguments:{}})
  assert.equal(result.isError,true)
  assert.match(result.content[0].text,/life status/)
  const proxy=new Client({name:'fixture',version:'1.0.0'})
  t.after(()=>proxy.close())
  await proxy.connect(new StdioClientTransport({
    command:spokes.command,args:spokes.args.map(arg=>arg.replaceAll('${CLAUDE_PLUGIN_ROOT}',root)),env:{QWEN_HUB_HOME:x.dir}
  }))
  assert.deepEqual((await proxy.listTools()).tools,[])
  assert.equal((await proxy.callTool({name:'mail__messages_read',arguments:{}})).isError,true)
  assert.equal(existsSync(x.dir),false)
})
