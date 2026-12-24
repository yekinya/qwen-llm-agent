import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agent} from '../../hub/paths.mjs'
import {Hub} from '../../hub/hub.mjs'
import {Spoke,discover} from '../../hub/spoke.mjs'
import {createProxyServer} from '../../hub/proxy.mjs'
import {createHubServer} from '../../hub/mcp.mjs'
import {Pseudonyms} from '../../hub/pseudonym.mjs'
import {mask,maskMessages} from '../../openclaude/src/local/privacy.mjs'
import {hook} from '../../hub/hook.mjs'
import * as mail from '../../plugins/mail/mcp/server.mjs'
import * as contacts from '../../plugins/contacts/mcp/server.mjs'
import * as calendar from '../../plugins/calendar/mcp/server.mjs'

const {Client}=await mail.sdk('client/index.js')
const {InMemoryTransport}=await mail.sdk('inMemory.js')
const {ToolListChangedNotificationSchema}=await mail.sdk('types.js')
const plugins=join(agent,'plugins')
const prefix='mcp__plugin_hub_spokes__'
const ids=['mail:demo:1']
const readJson=path=>JSON.parse(readFileSync(path,'utf8'))

function temp(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'hub-proxy-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}
async function attach(server){
  const [a,b]=InMemoryTransport.createLinkedPair()
  const client=new Client({name:'qwen-hub',version:'1'})
  await server.connect(a)
  await client.connect(b)
  return client
}

// Real tool schemas and engine adapters on both sides, with no app process.
async function fixture(t,opts={}){
  const dir=temp(t),calls=[],packets=[]
  const hub=new Hub({dir,plugins:dir,life:null})
  const manifests=discover(plugins)
  async function add(id,app){
    const s=new Spoke(manifests.find(m=>m.id===id),hub.index,hub.policy,Date.now)
    s.client=await attach(app.createServer({close(){},async call(name,args){
      calls.push({id,name,args})
      if(args.ids?.includes('error'))return {error:'조회 실패 reader@example.org'}
      return {result:{name,args,email:'reader@example.org',description:'비밀번호: test-only'}}
    }}))
    const {tools}=await s.client.listTools()
    s.tools=new Map(tools.map(tool=>[tool.name,tool]))
    s.ready=true
    hub.spokes.set(id,s)
    return s
  }
  const s=await add('mail',mail)
  const send=async packet=>{packets.push(packet);return hub.handle(packet)}
  const client=await attach(createProxyServer(send,opts))
  const call=(name,input={})=>client.callTool({name,arguments:input})
  t.after(async()=>{await client.close();await hub.close()})
  return {hub,client,add,call,s,calls,packets,send,dir}
}

test('프록시가 세 앱의 전체 스키마와 주석을 보존하고 새 연결을 알린다',{timeout:5000},async t=>{
  const {client,add,hub}=await fixture(t,{pollMs:25})
  assert.equal(client.getServerCapabilities().tools.listChanged,true)
  assert.equal((await client.listTools()).tools.length,mail.tools.length)
  const changed=new Promise(resolve=>client.setNotificationHandler(ToolListChangedNotificationSchema,resolve))
  await add('contacts',contacts)
  await changed
  await add('calendar',calendar)
  const {tools}=await client.listTools()
  const expected=[]
  for(const [app,s] of hub.spokes){
    for(const tool of s.tools.values())expected.push({...tool,name:app+'__'+tool.name})
  }
  assert.deepEqual(tools,expected)
  assert.equal(new Set(tools.map(t=>t.name)).size,tools.length)
  assert.equal(tools.length,mail.tools.length+contacts.tools.length+calendar.tools.length)
})

test('읽기와 오류를 전달하고 민감한 텍스트와 구조화된 결과를 함께 가린다',async t=>{
  const {call,packets,calls,s}=await fixture(t)
  const result=await call('mail__messages_read',{ids})
  assert.deepEqual(packets.at(-1),{op:'spoke_call',args:{app:'mail',tool:'messages_read',input:{ids},approved:false}})
  assert.deepEqual(calls,[{id:'mail',name:'messages_read',args:{ids}}])
  assert.equal(result._meta['qwen/sensitive'],true)
  const address=result.structuredContent.email
  assert.match(address,/^u[a-z2-7]{8}@example\.org$/)
  assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent)
  assert.doesNotMatch(JSON.stringify(result),/reader@|test-only/)
  const error=await call('mail__messages_read',{ids:['error']})
  assert.equal(error.isError,true)
  assert.equal(error.content[0].text,'조회 실패 '+address)
  const plain={isError:true,content:[{type:'text',text:'reader@example.org'}],_meta:{custom:'keep'}}
  t.mock.method(s.client,'callTool',async()=>plain)
  assert.deepEqual(await call('mail__messages_read',{ids}),plain)
})

test('이름과 도메인은 유지하고 다른 비밀은 기존 규칙대로 가린다. 주소 표는 세션에만 남는다',()=>{
  const original='jy.park@brickstone.example.com'
  const secrets='OTP 647123 · 비밀번호: test-only · token=secret123 · 4111-1111-1111-1111 · 990101-1234567 · 010-1234-5678'
  const a=new Pseudonyms(),b=new Pseudonyms()
  const token=a.protect(original)
  assert.match(token,/^u[a-z2-7]{8}@brickstone\.example\.com$/)
  const from='김지윤 <'+original+'>'
  const ref='mail:'+original+':INBOX:1'
  assert.equal(a.protect(ref),'mail:'+token+':INBOX:1')
  assert.equal(a.restore(a.protect(ref)),ref)
  assert.deepEqual(a.protect([from,original,from+' '+secrets]),[
    '김지윤 <'+token+'>',token,'김지윤 <'+token+'> '+mask(secrets)])
  assert.equal(a.protect('비밀번호: '+original),'비밀번호: [private:password:masked]')
  assert.notEqual(b.protect(original),token)
  assert.notEqual(a.protect('demo@brickstone.example.com'),token)
  assert.deepEqual(a.restore({args:{to:[a.protect(from)],cc:[token]}}),{args:{to:[from],cc:[original]}})
  assert.throws(()=>b.restore(token))
  assert.throws(()=>a.restore({terms:[token.replace('brickstone.','')]}))
  a.close()
  assert.throws(()=>a.restore(token))
  assert.throws(()=>a.protect(original))
  b.close()
})

test('허브 색인과 앱 프록시가 CLI 채널별로 주소를 공유하고 검색·작성 직전에 복원한다',async t=>{
  const channel='a'.repeat(32)
  const {call,hub,send,calls}=await fixture(t,{channel})
  const index=await attach(createHubServer(send,{channel}))
  t.after(()=>index.close())
  const now=Date.now(),original='reader@example.org'
  hub.index.apply('mail',[{seq:1,at:new Date(now).toISOString(),kind:'mail.received',ref:ids[0],
    fields:{from:original,preview:'인증번호 875221'}}],1,now)
  const search=query=>index.callTool({name:'hub_search',arguments:{query}})
  const activity=await index.callTool({name:'hub_activity',arguments:{}})
  const {from,preview}=activity.structuredContent.activity[0].fields
  assert.match(from,/^u[a-z2-7]{8}@example\.org$/)
  assert.equal(preview,'인증번호 [private:otp:masked]')
  for(const query of ['example.org',from]){
    const result=await search(query)
    assert.equal(result.structuredContent.items[0].fields.from,from)
    assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent)
  }
  const result=await call('mail__messages_search',{terms:['example.org',from]})
  assert.equal(result.structuredContent.email,from)
  assert.deepEqual(calls.at(-1).args.terms,['example.org',original])
  await call('mail__compose_open',{to:[from]})
  assert.deepEqual(calls.at(-1).args.to,[original])
  const other=await attach(createProxyServer(send,{channel:'b'.repeat(32)}))
  t.after(()=>other.close())
  const denied=await other.callTool({name:'mail__messages_search',arguments:{terms:[from]}})
  assert.equal(denied.isError,true)
  assert.equal(calls.length,2)
  await hook({hook_event_name:'SessionEnd',session_id:'demo'},send,'/fixture',{QWEN4_CHANNEL:channel})
  assert.equal(hub.views.has(channel),false)
  assert.equal((await search(from)).isError,true)
  assert.equal((await call('mail__compose_open',{to:[from]})).isError,true)
  assert.equal(calls.length,2)
})

test('model_reveal은 채널과 CLI pid가 모두 같은 세션의 주소만 표시하고 표를 새로 만들지 않는다',async t=>{
  const channel='c'.repeat(32),pid=process.ppid
  const {hub,call}=await fixture(t,{channel})
  const alias=(await call('mail__messages_read',{ids})).structuredContent.email
  const original='reader@example.org',unknown='uabcdefgh@example.com'
  const text='주소 <'+alias+'> '+unknown+' '+alias
  const reveal=overrides=>hub.handle({op:'model_reveal',args:{channel,pid,text,...overrides}})
  assert.deepEqual(await reveal(),{text:text.replaceAll(alias,original)})
  for(const mismatch of [{pid:pid+1},{pid:String(pid)},{channel:'d'.repeat(32)},{channel:''}, {pid:undefined}])
    assert.deepEqual(await reveal(mismatch),{text})
  assert.equal(hub.views.size,1)
  hub.endView(channel)
  assert.deepEqual(await reveal(),{text})
  assert.equal(hub.views.size,0)
})

test('OpenAI 전송 직전 허브에서 받은 토큰은 후속 허브 인자와 모델 답변에서만 유지한다',()=>{
  const tokens=new Pseudonyms()
  const address=tokens.protect('sender@example.org')
  const tool=(id,name,args={})=>({role:'assistant',tool_calls:[{id,function:{name,arguments:JSON.stringify(args)}}]})
  const input=maskMessages([
    {role:'user',content:address},tool('a','Read'),{role:'tool',tool_call_id:'a',content:address},
    tool('b','mcp__plugin_hub_hub__hub_search'),
    {role:'tool',tool_call_id:'b',content:JSON.stringify({rows:Array(200).fill(address),phone:'010-2345-6789'})},
    tool('c',prefix+'mail__messages_search',{terms:[address,'uabcdefgh@example.org']}),
    {role:'tool',tool_call_id:'c',content:address+' reader@example.org'},
    tool('d','Write',{content:address}),
    {role:'assistant',content:address+' uabcdefgh@example.com reader@example.org'},
    {role:'user',content:address}
  ])
  assert.equal(input[0].content,mask(address))
  assert.equal(input[2].content,mask(address))
  assert.deepEqual(JSON.parse(input[4].content),{rows:Array(200).fill(address),phone:'[private:phone:masked]'})
  assert.deepEqual(JSON.parse(input[5].tool_calls[0].function.arguments).terms,[address,'[private:email:masked]'])
  assert.equal(input[6].content,address+' [private:email:masked]')
  assert.doesNotMatch(input[7].tool_calls[0].function.arguments,/@/)
  assert.equal(input[8].content,address+' [private:email:masked] [private:email:masked]')
  assert.equal(input[9].content,mask(address))
  tokens.close()
})

test('허브는 오너 승인 불리언만 인정하고 내부 작업에는 승인 경로를 열지 않는다',async t=>{
  const {hub,s,call,packets,calls}=await fixture(t)
  for(const [tool,input] of [['messages_archive',{ids}],['compose_send',{compose_id:'a'.repeat(32)}]]){
    for(const approved of [undefined,false,1,'true']){
      await assert.rejects(hub.handle({op:'spoke_call',args:{app:'mail',tool,input,approved}}),/approval/)
    }
    await assert.rejects(s.call(tool,input,true),/approval/)
    await assert.rejects(hub.flows.call('mail',tool,input))
    assert.equal(calls.filter(c=>c.name===tool).length,0)
    assert.equal((await call('mail__'+tool,input)).isError,undefined)
    assert.deepEqual(packets.at(-1),{op:'spoke_call',args:{app:'mail',tool,input,approved:true}})
    assert.deepEqual(calls.at(-1),{id:'mail',name:tool,args:input})
  }
  assert.equal(calls.length,2)
  await assert.rejects(hub.handle({op:'spoke_call',args:{app:'mail',tool:'unknown',approved:true}}))
  hub.policy.update({spokes:{mail:{enabled:false}}})
  assert.equal((await call('mail__messages_archive',{ids})).isError,true)
  assert.equal(calls.length,2)
})

test('메일 MCP의 assistant_reply는 본문 없는 한 줄 상태를 그대로 전달한다',async t=>{
  const {s,calls}=await fixture(t)
  const packet={request_id:crypto.randomUUID(),status:'메일 검색 중'}
  await s.call('assistant_reply',packet)
  assert.deepEqual(calls[0],{id:'mail',name:'assistant_reply',args:packet})
  await assert.rejects(s.call('assistant_reply',{...packet,status:'잘못된\n상태'}))
  assert.equal(calls.length,1)
})

for(const job of ['jobs','assistant'])test(job+' 작업 폴더에서 프록시가 승인 호출을 소켓 전송 전에 거부한다',async t=>{
  const cwd=join(temp(t),'.agent-local/hub',job,'nested','run')
  const {call,packets,client}=await fixture(t,{cwd})
  assert.ok((await client.listTools()).tools.some(t=>t.name==='mail__compose_send'))
  assert.equal((await call('mail__compose_send',{compose_id:'a'.repeat(32)})).isError,true)
  assert.equal((await call('mail__messages_archive',{ids,approved:true})).isError,true)
  assert.equal(packets.filter(p=>p.op==='spoke_call').length,0)
  assert.equal((await call('mail__messages_read',{ids})).isError,undefined)
})

test('발송 훅은 항상 허용된 세션에서도 매번 ask, 무인 실행에서는 deny를 반환한다',async t=>{
  const {send,dir}=await fixture(t)
  const decide=(tool,cwd=dir,env={})=>hook({hook_event_name:'PreToolUse',tool_name:prefix+'mail__'+tool,
    permission_mode:'acceptEdits',session_id:'same'},send,cwd,env).then(r=>r?.hookSpecificOutput)
  assert.equal(await decide('messages_read'),undefined)
  assert.equal((await decide('messages_archive')).permissionDecision,'ask')
  for(let i=0;i<2;i++){
    const {permissionDecision,permissionDecisionReason}=await decide('compose_send')
    assert.equal(permissionDecision,'ask')
    assert.match(permissionDecisionReason,/이번 실행/)
  }
  assert.equal((await decide('compose_send',dir,{QWEN4_APPROVAL:'never'})).permissionDecision,'deny')
  for(const job of ['assistant','jobs']){
    const cwd=join(dir,'.agent-local/hub',job,'1')
    assert.equal((await decide('messages_archive',cwd)).permissionDecision,'deny')
    assert.equal(await decide('messages_read',cwd),undefined)
  }
})

test('launch 인자에서 내장 앱은 스킬만 로드하고 서버는 허브 플러그인만 선언한다',t=>{
  const cwd=temp(t)
  mkdirSync(join(cwd,'.agent/cli'),{recursive:true})
  const launch=(...args)=>{
    // Exercise the real argument assembly, stopping just before OpenClaude.
    const source=`
      const {gateway}=await import(${JSON.stringify(new URL('../../model/gateway/client.mjs',import.meta.url).href)})
      const {runtime}=await import(${JSON.stringify(new URL('../../model/model-runtime.mjs',import.meta.url).href)})
      gateway().request=async()=>({...runtime,context:16384,concurrency:1,name:'fixture'})
      process.execve=(_,argv)=>console.log(JSON.stringify(argv))
      await import(${JSON.stringify(new URL('../../core/launch.mjs',import.meta.url).href)})`
    return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',source,'launch',...args],{
      cwd,encoding:'utf8',env:{PATH:process.env.PATH,HOME:cwd,QWEN4_WORKSPACE:cwd,QWEN4_SANDBOX_MODE:'developer',
        QWEN4_RUNTIME:JSON.stringify({model:'qwen4'}),
        TMPDIR:join(cwd,'tmp'),AGENT_BUILD_DIR:join(cwd,'build')}
    }))
  }
  const argv=launch('-p','테스트')
  const dirs=argv.filter((_,i)=>argv[i-1]==='--plugin-dir')
  assert.ok(dirs.includes(join(plugins,'hub')))
  assert.ok(!argv.includes('--mcp-config'))
  assert.doesNotMatch(argv.join(' '),/hub_read_mail|hub\/read\.mjs|mcp\/server\.mjs/)
  for(const id of ['mail','contacts','calendar']){
    const path=join(plugins,id)
    assert.ok(dirs.includes(path))
    assert.equal(existsSync(join(path,'.mcp.json')),false)
    assert.equal(readJson(join(path,'.claude-plugin/plugin.json')).mcpServers,undefined)
    const found=discover(plugins).find(s=>s.id===id)
    assert.deepEqual(found.stdio.args,[join(path,'mcp/server.mjs')])
  }
  const {mcpServers}=readJson(join(plugins,'hub/.mcp.json'))
  assert.deepEqual(Object.keys(mcpServers).sort(),['hub','spokes'])
  assert.deepEqual(mcpServers.spokes.args,['${CLAUDE_PLUGIN_ROOT}/../../hub/proxy.mjs'])
  writeFileSync(join(cwd,'.agent/cli/mcp.json'),'{}')
  const strict=launch('--strict-mcp-config','--mcp-config','{}','-p','테스트')
  assert.deepEqual(strict.filter((_,i)=>strict[i-1]==='--mcp-config'),['{}'])
})

test('env -i에 절대 경로·본인 소유·0700 디렉터리만 전달한다',t=>{
  const cwd=temp(t),home=join(cwd,'허브 테스트')
  mkdirSync(home,{mode:0o700})
  const script=readFileSync(join(agent,'bin/qwen-local-cli.sh'),'utf8')
  assert.ok(script.includes('exec /usr/bin/env -i "${session_env[@]}"'))
  // Run only the launcher's environment construction. Do not start a model,
  // an owner session, a real sandbox or a live hub.
  const setup=script.slice(script.indexOf('session_env=('),script.indexOf('sandbox_command=('))
  const check=(path,extra={})=>execFileSync('/bin/bash',['-c',`set -euo pipefail
    runtime_json= account= shared=
    ${setup}
    /usr/bin/env -i "\${session_env[@]}" /bin/bash -c 'printf %s "\${QWEN_HUB_HOME-}"'`],{
    cwd,encoding:'utf8',env:{node_bin:process.execPath,QWEN_HUB_HOME:path,...extra}
  })
  assert.equal(check(home),home)
  assert.equal(check('허브 테스트'),'')
  assert.equal(check(join(cwd,'absent')),'')
  const link=join(cwd,'link')
  symlinkSync(home,link)
  assert.equal(check(link+'/'),'')
  const file=join(cwd,'file')
  writeFileSync(file,'process.getuid=()=>-1',{mode:0o700})
  assert.equal(check(file),'')
  assert.equal(check(home,{NODE_OPTIONS:'--require='+file}),'')
  for(const mode of [0o755,0o710,0o500,0o1700]){
    chmodSync(home,mode)
    assert.equal(check(home),'')
  }
})

test('테스트 프로필은 색인을 열기 전에 별도 허브 폴더를 요구한다',t=>{
  const dir=temp(t)
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
    import {Hub} from './hub/hub.mjs'
    new Hub({dir:process.argv[1],plugins:process.argv[1]})
  `,dir],{cwd:agent,env:{HOME:dir,QWEN_SPOKE_PROFILE:'test'},encoding:'utf8'})
  assert.notEqual(result.status,0)
  assert.match(result.stderr,/QWEN_HUB_HOME/)
  assert.equal(existsSync(join(dir,'index.db')),false)
})

test('허브가 자체 테스트 프로필과 치환한 경로를 stdio 자식에 전달한다',async t=>{
  const dir=temp(t),folder=join(dir,'sample')
  mkdirSync(join(folder,'.claude-plugin'),{recursive:true})
  writeFileSync(join(folder,'.claude-plugin/plugin.json'),'{"name":"sample"}')
  const source=`
    import {writeFileSync} from 'node:fs'
    writeFileSync('env.json',JSON.stringify([process.env.QWEN_SPOKE_PROFILE,process.env.DIR,process.argv[1]]))
    await import(${JSON.stringify(new URL('../fixtures/hub-spoke.mjs',import.meta.url).href)})`
  const root='${CLAUDE_PLUGIN_ROOT}'
  writeFileSync(join(folder,'hub.json'),JSON.stringify({id:'sample',contract:'qwen-spoke/1',
    server:{command:'node',args:['--input-type=module','-e',source,root],env:{DIR:root+'/data'}}}))
  writeFileSync(join(folder,'feed.json'),JSON.stringify({id:'sample',contract:'qwen-spoke/1',minutes:'manual',rows:[]}))
  execFileSync(process.execPath,['--input-type=module','-e',`
    import {Hub} from './hub/hub.mjs'
    const hub=new Hub({plugins:process.env.QWEN_HUB_HOME,life:null})
    try{await hub.tick()}finally{await hub.close()}
  `],{cwd:agent,env:{HOME:dir,QWEN_HUB_HOME:dir,QWEN_SPOKE_PROFILE:'test'}})
  assert.deepEqual(readJson(join(folder,'env.json')),['test',join(folder,'data'),folder])
})

test('세 앱의 테스트 저장소와 번들 선택은 MAIL_PROFILE=test와 일치한다',t=>{
  const dir=temp(t)
  const source=`
    import child from 'node:child_process'
    import {syncBuiltinESMExports} from 'node:module'
    const paths=[]
    child.spawn=path=>{paths.push(path);return {on(){},unref(){}}}
    syncBuiltinESMExports()
    for(const app of ['mail','contacts','calendar']){
      const {Engine}=await import('./plugins/'+app+'/mcp/server.mjs')
      const engine=new Engine()
      paths.push(engine.dir)
      if(process.platform==='darwin')engine.launch()
    }
    console.log(JSON.stringify(paths))`
  for(const key of ['QWEN_SPOKE_PROFILE','MAIL_PROFILE']){
    const result=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',source],
      {cwd:agent,env:{HOME:dir,[key]:'test'},encoding:'utf8'}))
    for(const [id,title] of Object.entries({mail:'Mailbox',contacts:'Contacts',calendar:'Calendar'})){
      assert.ok(result.shift().endsWith('/com.qwen.local'+id+'.test'))
      if(process.platform==='darwin')assert.ok(result.shift().endsWith('/'+title+'Test.app/Contents/MacOS/velo'))
    }
  }
})

test('stdio 프록시는 실제 작업 폴더에서 읽기만 전달하고 일반 폴더에서는 승인 변경을 전달한다',async t=>{
  const {StdioClientTransport}=await mail.sdk('client/stdio.js')
  const dir=temp(t)
  const source=`
    import {createProxyServer} from ${JSON.stringify(new URL('../../hub/proxy.mjs',import.meta.url).href)}
    import {tools,sdk} from ${JSON.stringify(new URL('../../plugins/mail/mcp/server.mjs',import.meta.url).href)}
    const {StdioServerTransport}=await sdk('server/stdio.js')
    const server=createProxyServer(async ({op,args})=>{
      if(op==='spoke_tools')return {tools:tools.map(t=>({...t,name:'mail__'+t.name}))}
      if(op!=='spoke_call')throw Error()
      return {content:[{type:'text',text:JSON.stringify(args)}]}
    })
    await server.connect(new StdioServerTransport())`
  for(const area of ['jobs','assistant','jobs-backup']){
    const cwd=join(dir,'.agent-local/hub',area,'session')
    mkdirSync(cwd,{recursive:true})
    const client=new Client({name:'cli',version:'1'})
    try{
      await client.connect(new StdioClientTransport({cwd,command:process.execPath,args:['--input-type=module','-e',source]}))
      const invoke=tool=>client.callTool({name:'mail__'+tool,arguments:{ids}})
      const read=await invoke('messages_read')
      assert.deepEqual(JSON.parse(read.content[0].text),{app:'mail',tool:'messages_read',input:{ids},approved:false})
      const archive=await invoke('messages_archive')
      if(area==='jobs-backup')assert.equal(JSON.parse(archive.content[0].text).approved,true)
      else assert.equal(archive.isError,true)
    }finally{await client.close()}
  }
})

test('이전 명령은 오너 터미널 확인 후에만 허브의 내보내기와 가져오기를 호출한다',t=>{
  const dir=temp(t)
  const run=answer=>JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`
    import {cli} from './hub/cli.mjs'
    import {Readable,Writable} from 'node:stream'
    const input=Readable.from([process.argv[1]+'\\n'])
    const output=new Writable({write(_chunk,_enc,done){done()}})
    const write=process.stdout.write.bind(process.stdout)
    Object.defineProperty(process,'stdin',{value:Object.assign(input,{isTTY:true})})
    Object.defineProperty(process,'stdout',{value:Object.assign(output,{isTTY:true})})
    const calls=[]
    const code=await cli(['migrate','contacts'],async packet=>{
      calls.push(packet)
      return {structuredContent:packet.args.app==='mail'?{legacy:{rows:[]}}:{imported:0}}
    },()=>{})
    write(JSON.stringify({code,calls}))
  `,answer],{cwd:agent,env:{HOME:dir,QWEN_HUB_HOME:dir},encoding:'utf8'}))
  assert.deepEqual(run('아니요'),{code:2,calls:[]})
  assert.deepEqual(run('예'),{code:0,calls:[
    {op:'spoke_call',args:{app:'mail',tool:'legacy_export',input:{kind:'contacts'},approved:true}},
    {op:'spoke_call',args:{app:'contacts',tool:'contacts_import',input:{legacy:{rows:[]}},approved:true}}
  ]})
})
