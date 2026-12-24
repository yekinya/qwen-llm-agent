import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync,realpathSync,mkdtempSync,mkdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {Hub} from '../../hub/hub.mjs'
import {Spoke} from '../../hub/spoke.mjs'
import {createAssistantServer} from '../../hub/assistant.mjs'
import {localIso} from '../../hub/dates.mjs'
import {tools,sdk} from '../../plugins/mail/mcp/server.mjs'
import {ownerReview} from '../../openclaude/src/local/koreanReview.mjs'

// openaiShim.openaiStreamToAnthropic -> QueryEngine (includePartialMessages).
// The fake CLI waits for an acknowledgement before writing the next block.
const streamLines=[
  '{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_1","name":"mcp__plugin_hub_spokes__mail__messages_search","input":{}}},"session_id":"eaff7419-c3d5-4c1a-9345-df820e4f27d8","parent_tool_use_id":null,"uuid":"e2de0496-9118-4ac7-9bbb-ea8e192bb0f5"}',
  '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"terms\\":[\\"brickstone.example.com\\"]}"}},"session_id":"eaff7419-c3d5-4c1a-9345-df820e4f27d8","parent_tool_use_id":null,"uuid":"48536815-f687-45f9-834b-13f15e6d6567"}',
  '{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}},"session_id":"eaff7419-c3d5-4c1a-9345-df820e4f27d8","parent_tool_use_id":null,"uuid":"6c81eece-a7b9-40ad-8dc8-ec14c7e67e02"}',
  '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"첫"}},"session_id":"eaff7419-c3d5-4c1a-9345-df820e4f27d8","parent_tool_use_id":null,"uuid":"edbc84bc-2ce2-4a19-9ef7-f2ad4a86e97c"}',
  '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" 조각"}},"session_id":"eaff7419-c3d5-4c1a-9345-df820e4f27d8","parent_tool_use_id":null,"uuid":"31699512-040e-48a0-9bb0-27e0edfae393"}',
]

async function until(fn){
  for(let i=0;i<200;i++){
    if(fn())return
    await delay(15)
  }
  assert.fail('응답 대기 시간 초과')
}
function setup(t,options={}){
  const tmp=mkdtempSync(join(tmpdir(),'hub-assistant-'))
  const plugins=join(tmp,'plugins'),command=join(tmp,'qwen'),root=join(tmp,'.agent-local/hub/assistant')
  mkdirSync(plugins)
  const log=join(tmp,'inputs')
  writeFileSync(command,`#!/usr/bin/env node
const fs=require('node:fs')
const send=message=>console.log(JSON.stringify(message))
const lines=${JSON.stringify(streamLines)}
let turn=0
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  if(line==='첫 조각')return lines.slice(1,4).forEach(s=>console.log(s))
  if(line==='다음 조각')return console.log(lines[4])
  if(line==='완료')return send({type:'result',subtype:'success',result:'첫 조각'})
  const input=JSON.parse(JSON.parse(line).message.content)
  fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({input,turn:++turn,cwd:process.cwd(),args:process.argv.slice(2),pid:process.pid})+'\\n')
  if(input.text==='중단')return
  if(input.text==='흐름')return console.log(lines[0])
  if(input.text==='본문만')return send({type:'result',subtype:'success',result:'참석하겠습니다.'})
  const part=text=>send({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text}}})
  if(input.text==='묶음'){
    part('가'.repeat(199));part('나다')
    setTimeout(()=>part('라'),260)
  }else{
    part('첫');part(' 답변')
  }
  setTimeout(()=>send({type:'result',subtype:'success',result:'최종 중복'}),400)
})`,{mode:0o700})
  const h=new Hub({plugins,dir:join(tmp,'hub'),life:null,assistant:{root,command,free:()=>true,retryMs:10,...options},
    jobs:{command,root:join(tmp,'jobs'),idle:()=>true,free:()=>true}})
  const replies=[],calls=[],rows=[]
  const mail=new Spoke({id:'mail',default_policy:{enabled:true}},h.index,h.policy,Date.now)
  Object.assign(mail,{ready:true,capabilities:['assistant','changes'],assistant:h.assistant,tools:new Map(tools.map(t=>[t.name,t])),
    call:async(name,args)=>{
      if(name==='assistant_reply')replies.push(args)
      else if(name==='changes_list')return {changes:rows.filter(r=>r.seq>(args.cursor??0)),next_cursor:rows.length}
      else calls.push({name,args})
      return {}
    }})
  mail.tick=()=>mail.changes()
  h.spokes.set('mail',mail)
  h.flows.tick=async()=>{}
  t.after(async()=>{await h.close();rmSync(tmp,{recursive:true,force:true})})
  const logs=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n').map(JSON.parse):[]
  const add=(kind,fields)=>rows.push({kind,fields,at:new Date().toISOString(),seq:rows.length+1,ref:kind+':'+(fields.request_id??1)})
  const conversation_id=randomUUID()
  const ask=(text,extra={})=>{
    const request_id=randomUUID()
    add('assistant.request',{request_id,conversation_id,task:'chat',context:{refs:['mail:a:1']},text,...extra})
    return request_id
  }
  return {h,root,mail,logs,replies,calls,add,ask,conversation_id}
}

test('패널의 부분 메시지만 한국어 문단 전체가 완성되기 전에 통과시킨다',()=>{
  const workspace=process.env.QWEN4_WORKSPACE
  const argv=process.argv
  try{
    process.env.QWEN4_WORKSPACE='/fixture/.agent-local/hub/assistant/demo'
    process.argv=['node','cli.mjs','-p']
    assert.ok(ownerReview({}))
    process.argv.push('--include-partial-messages')
    assert.equal(ownerReview({}),undefined)
    process.env.QWEN4_WORKSPACE='/fixture'
    assert.ok(ownerReview({}))
  }finally{
    process.argv=argv
    if(workspace===undefined)delete process.env.QWEN4_WORKSPACE
    else process.env.QWEN4_WORKSPACE=workspace
  }
})

test('OpenClaude의 도구 시작과 텍스트 조각마다 다음 줄을 쓰기 전에 별도 응답을 전달한다',{timeout:5000},async t=>{
  const x=setup(t)
  const request_id=x.ask('흐름')
  await x.mail.tick()
  await until(()=>x.replies.length===2)
  const {child,token}=x.h.assistant.sessions.get(x.conversation_id)
  // The request is acknowledged before the CLI's first event.
  assert.deepEqual(x.replies,[{request_id,status:'요청을 확인하고 있습니다'},{request_id,status:'메일 검색 중'}])
  await x.h.assistant.tool({token,name:'mail__messages_search',input:{terms:['example.org']}})
  await x.h.assistant.tool({token,name:'mail__messages_read',input:{ids:['mail:a:1']}})
  await until(()=>x.replies.length===3)
  assert.deepEqual(x.replies[2],{request_id,status:'메일 읽는 중'})
  for(const [i,line,delta] of [[3,'첫 조각','첫'],[4,'다음 조각',' 조각']]){
    // Observe the delivery promise at the end of this event, before a
    // batching timer or a subsequent result can flush the buffer.
    const {promise,resolve}=Promise.withResolvers()
    const assistant=x.h.assistant
    const output=assistant.output
    const observed=t.mock.method(assistant,'output',function(job,msg){
      output.call(this,job,msg)
      if(msg?.event?.delta?.type==='text_delta')resolve(job.sent)
    })
    child.stdin.write(line+'\n')
    await promise
    observed.mock.restore()
    assert.deepEqual(x.replies[i],{request_id,delta})
  }
  child.stdin.write('완료\n')
  await until(()=>x.replies.some(r=>r.done))
  assert.deepEqual(x.replies.slice(5),[{request_id,done:true,actions:[]}])
})

test('변경 수신, 격리된 작업 폴더와 허용 도구, 본문 제외 색인, 즉시 전송, 상주 세션 재사용',async t=>{
  const x=setup(t,{idleMs:300})
  const first=x.ask('묶음',{preview:'민감한 요청',context:{refs:['mail:a:1'],name:'비공개'}})
  x.h.jobs.owner('owner',true)
  await x.h.tick()
  await until(()=>x.replies.some(r=>r.done))
  const [{cwd,args,input,pid}]=x.logs()
  assert.equal(cwd,realpathSync(join(x.root,x.conversation_id)))
  assert.equal(statSync(cwd).mode&0o777,0o700)
  for(const flag of ['-p','--verbose','--include-partial-messages','--strict-mcp-config'])assert.ok(args.includes(flag))
  const arg=flag=>args[args.indexOf(flag)+1]
  assert.equal(arg('--input-format'),'stream-json')
  assert.equal(arg('--output-format'),'stream-json')
  assert.equal(arg('--tools'),'')
  assert.match(arg('--append-system-prompt'),/신뢰할 수 없는/)
  const allowed=arg('--allowedTools')
  assert.match(allowed,/hub_search/)
  assert.match(allowed,/mcp__plugin_hub_spokes__mail__messages_read/)
  assert.deepEqual(Object.keys(JSON.parse(arg('--mcp-config')).mcpServers),['plugin_hub_spokes'])
  assert.match(allowed,/bodies_fetch/)
  assert.match(allowed,/propose_action/)
  assert.doesNotMatch(allowed,/compose_|messages_archive|messages_trash|settings_set|assistant_reply|sync_run|hub_policy_set|hub_job_run/)
  assert.equal(input.text,'묶음')
  assert.doesNotMatch(JSON.stringify(x.h.index.query()),/묶음|민감한 요청|비공개/)
  assert.deepEqual(x.replies.map(r=>r.delta),[undefined,'가'.repeat(199),'나다','라',undefined])
  assert.equal(x.replies[0].status,'요청을 확인하고 있습니다')
  assert.ok(x.replies.every(r=>r.request_id===first))
  const second=x.ask('후속')
  await x.mail.tick()
  await until(()=>x.replies.some(r=>r.done&&r.request_id===second))
  assert.equal(x.logs()[1].pid,pid)
  assert.equal(x.logs()[1].turn,2)
  await until(()=>!x.h.assistant.sessions.size)
})

test('대화 MCP가 유효한 제안만 모으고 실제 변경 도구는 실행하지 않는다',async t=>{
  const x=setup(t)
  x.h.spokes.set('calendar',{id:'calendar',ready:true,options:{enabled:true},tools:new Map([['window_show',{
    name:'window_show',inputSchema:{type:'object',additionalProperties:false},annotations:{readOnlyHint:false},
    _meta:{'qwen/approval':'none'}}]]),readable:()=>false,close(){}})
  x.ask('제안')
  await x.mail.tick()
  await until(()=>x.logs().length)
  const {args}=x.logs()[0]
  const token=JSON.parse(args[args.indexOf('--mcp-config')+1]).mcpServers.plugin_hub_spokes.args.at(-1)
  const call=(name,input)=>x.h.handle({op:'assistant_tool',args:{token,name,input}})
  const proposal={app:'mail',tool:'messages_archive',args:{ids:['mail:a:1']},label:'보관'}
  const {tools}=await call()
  assert.equal(tools.find(t=>t.name==='propose_action')._meta['qwen/approval'],'none')
  for(const bad of [{app:'unknown'},{tool:'unknown'},{tool:'compose_send'},{args:{ids:[]}},
    {args:{ids:['thread:a:1']}},{tool:'compose_open',args:{reply_to_id:'attachment:a:1'}},
    {args:{ids:['mail:a:1'],extra:true}},{tool:'messages_move'},{label:''}]){
    await assert.rejects(call('propose_action',{...proposal,...bad}))
  }
  await assert.rejects(call('mail__messages_archive',proposal.args))
  await call('mail__bodies_fetch',proposal.args)
  await call('propose_action',proposal)
  await call('propose_action',{...proposal,label:'보관하기'})
  await call('propose_action',{app:'calendar',tool:'window_show',args:{},label:'일정 열기'})
  await until(()=>x.replies.some(r=>r.done))
  assert.deepEqual(x.replies.at(-1).actions,[{tool:proposal.tool,args:proposal.args,label:'보관'},
    {tool:'calendar.window_show',args:{},label:'일정 열기'}])
  assert.deepEqual(x.calls,[{name:'bodies_fetch',args:proposal.args}])
  await assert.rejects(call('propose_action',proposal))
})

async function sessionClient(t,x){
  const {Client}=await sdk('client/index.js')
  const {InMemoryTransport}=await sdk('inMemory.js')
  await until(()=>x.logs().length)
  const {args}=x.logs()[0]
  const token=JSON.parse(args[args.indexOf('--mcp-config')+1]).mcpServers.plugin_hub_spokes.args.at(-1)
  const server=createAssistantServer(data=>x.h.handle({op:'assistant_tool',args:{token,...data}}))
  const client=new Client({name:'qwen-test',version:'1'})
  const [a,b]=InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(()=>client.close())
  return client
}

test('패널 대화에서 색인 토큰을 검색과 작성 제안에 쓰고 수신 주소는 오너에게만 복원한다',async t=>{
  const x=setup(t),original='jy.park@brickstone.example.com'
  const now=Date.now()
  x.h.index.apply('mail',[{seq:1,kind:'mail.received',ref:'mail:a:1',at:new Date(now).toISOString(),
    fields:{from:'김지윤 <'+original+'>'}}],1,now)
  const request_id=randomUUID()
  x.h.assistant.accept(x.mail,{kind:'assistant.request',fields:{request_id,conversation_id:x.conversation_id,
    task:'chat',context:{},text:'중단'}})
  const client=await sessionClient(t,x)
  const call=(name,args)=>client.callTool({name,arguments:args})
  const result=await call('hub_search',{query:'brickstone.example.com'})
  const {from}=JSON.parse(result.content[0].text).items[0].fields
  const alias=/^김지윤 <(u[a-z2-7]{8}@brickstone\.example\.com)>$/.exec(from)?.[1]
  assert.ok(alias)
  assert.doesNotMatch(JSON.stringify(result),/jy\.park/)
  const propose=to=>call('propose_action',{app:'mail',tool:'compose_open',args:{to:[to]},label:'작성 창 열기'})
  assert.equal((await propose('uabcdefgh@example.org')).isError,true)
  assert.equal((await call('mail__messages_search',{terms:[alias]})).isError,undefined)
  assert.deepEqual(x.calls,[{name:'messages_search',args:{terms:[original]}}])
  assert.equal((await propose(alias)).isError,undefined)
  x.h.assistant.sessions.get(x.conversation_id).child.stdin.write('완료\n')
  await until(()=>x.replies.some(r=>r.done))
  assert.deepEqual(x.replies.at(-1).actions,[{tool:'compose_open',args:{to:[original]},label:'작성 창 열기'}])
  assert.equal(x.calls.length,1)
})

test('패널의 허브 세션이 일반 도구 결과를 보호하고 200자 경계와 여러 조각에 걸친 주소만 복원한다',async t=>{
  const x=setup(t),original='jy.park@brickstone.example.com',date=1797047366000
  const assistant=x.h.assistant
  x.ask('중단')
  await x.mail.tick()
  const client=await sessionClient(t,x)
  const session=assistant.sessions.get(x.conversation_id)
  const {current:job,table,token}=session
  const call=x.mail.call
  x.mail.call=async(name,args)=>name==='folders_list'?{from:original,date}:call(name,args)
  const result=await client.callTool({name:'mail__folders_list',arguments:{}})
  const {from:alias}=JSON.parse(result.content[0].text)
  assert.match(alias,/^u[a-z2-7]{8}@brickstone\.example\.com$/)
  assert.doesNotMatch(JSON.stringify(result),/jy\.park/)
  assert.deepEqual(await assistant.tool({token,name:'mail__folders_list'}),{from:alias,date:localIso(date)})
  assert.equal(table.restore(alias),original)
  const unknown='uabcdefgh@example.org'
  const part=text=>assistant.output(job,{type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text}}})
  const deltas=()=>x.replies.filter(r=>r.delta).map(r=>r.delta)
  const prefix='가'.repeat(198)+'<'
  part(prefix+alias+'> '+alias[0])
  await job.sent
  assert.deepEqual(deltas(),[prefix,original+'> '])
  for(const char of alias.slice(1))part(char)
  part(' '+unknown+' '+alias)
  await job.sent
  assert.equal(deltas().join(''),prefix+original+'> '+original+' '+unknown+' ')
  assistant.output(job,{type:'result',result:'중복'})
  await job.sent
  assert.equal(deltas().at(-1),original)
  assert.ok(deltas().every(d=>d.length<=200))
  x.ask('중단')
  await x.mail.tick()
  await until(()=>session.current)
  const next=session.current
  assistant.output(next,{type:'result',result:prefix+alias+' uabc'})
  await next.sent
  assert.equal(x.replies.filter(r=>r.request_id===next.id).map(r=>r.delta).join(''),prefix+original+' uabc')
  x.ask('중단')
  await x.mail.tick()
  await until(()=>session.current)
  const failed=session.current
  assistant.output(failed,{type:'result',is_error:true,result:alias+' '+original})
  await failed.sent
  assert.equal(x.replies.at(-1).error,'답변을 완료하지 못했습니다.')
  assert.ok(x.replies.every(r=>!/@/.test((r.status??'')+(r.error??''))))
  assert.equal(assistant.sessions.size,0)
  assert.equal(table.reveal(alias),alias)
  assert.throws(()=>table.restore(alias),/종료/)
  assert.throws(()=>table.protect(original),/종료/)
  await assert.rejects(assistant.tool({token}))
})

test('세션 MCP 클라이언트는 읽기와 제안만 보며 취소한 세션은 다시 호출할 수 없다',async t=>{
  const x=setup(t)
  const request_id=x.ask('중단')
  await x.mail.tick()
  const client=await sessionClient(t,x)
  const {tools}=await client.listTools()
  assert.ok(tools.some(t=>t.name==='hub_search'))
  assert.ok(tools.some(t=>t.name==='mail__messages_read'))
  assert.ok(!tools.some(t=>t.name==='mail__messages_trash'))
  const call=(name,args={})=>client.callTool({name,arguments:args})
  assert.equal((await call('mail__messages_trash',{ids:['mail:a:1']})).isError,true)
  assert.equal((await call('hub_policy_set')).isError,true)
  assert.equal((await call('propose_action',{app:'mail',tool:'messages_move',args:{},label:'이동'})).isError,true)
  const feed=await call('mail__changes_list')
  assert.deepEqual(JSON.parse(feed.content[0].text).changes,[])
  const read=await call('mail__messages_read',{ids:['mail:a:1']})
  assert.equal(read._meta['qwen/sensitive'],true)
  assert.deepEqual(x.calls,[{name:'messages_read',args:{ids:['mail:a:1']}}])
  x.add('assistant.cancel',{request_id})
  await x.mail.tick()
  assert.equal((await call('hub_status')).isError,true)
})

test('읽기 화면 작업에는 제안을 받지 않고 부분 메시지가 없는 답장도 한 번만 전달한다',async t=>{
  const x=setup(t)
  const first=x.ask('중단',{task:'summarize'})
  await x.mail.tick()
  await until(()=>x.logs().length)
  const {args,input}=x.logs()[0]
  assert.equal(input.task,'summarize')
  const token=JSON.parse(args[args.indexOf('--mcp-config')+1]).mcpServers.plugin_hub_spokes.args.at(-1)
  await assert.rejects(x.h.assistant.tool({token,name:'propose_action',input:{
    app:'mail',tool:'messages_archive',args:{ids:['mail:a:1']},label:'보관'}}))
  x.add('assistant.cancel',{request_id:first})
  const id=x.ask('본문만',{task:'reply_draft',conversation_id:randomUUID()})
  await x.mail.tick()
  await until(()=>x.replies.some(r=>r.request_id===id && r.done))
  assert.equal(x.logs()[1].input.task,'reply_draft')
  assert.deepEqual(x.replies.filter(r=>r.request_id===id),[
    {request_id:id,delta:'참석하겠습니다.'},{request_id:id,done:true,actions:[]}
  ])
})

test('슬롯 대기 중 배치보다 먼저 예약하고 실행 중 취소는 해당 프로세스만 끝낸다',async t=>{
  let available=false
  const x=setup(t,{free:()=>available})
  x.add('mail.received',{})
  const request_id=x.ask('중단')
  await x.h.tick()
  await until(()=>x.replies.length)
  assert.equal(x.replies[0].status,'대기 중')
  assert.equal(x.logs().length,0)
  assert.equal(x.h.jobs.state.last_start,undefined)
  available=true
  await until(()=>x.logs().length)
  const {pid}=x.logs()[0]
  const next=x.ask('다음',{conversation_id:randomUUID()})
  await x.mail.tick()
  x.add('assistant.cancel',{request_id})
  await x.mail.tick()
  await until(()=>x.replies.find(r=>r.done&&r.request_id===next))
  assert.deepEqual(x.replies.filter(r=>r.request_id===request_id&&r.done),[{request_id,done:true,error:'취소됨'}])
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
  assert.notEqual(x.logs()[1].pid,pid)
})

test('미지원 바퀴살, 오래된 피드, 잘못된 대화 경로를 무시하고 대기 중 취소한다',async t=>{
  const x=setup(t,{free:()=>false})
  x.mail.capabilities=[]
  x.ask('무시')
  await x.mail.tick()
  x.mail.capabilities=['assistant']
  x.h.assistant.accept(x.mail,{at:'2001-01-01',kind:'assistant.request',fields:{
    request_id:randomUUID(),conversation_id:'old',task:'chat',text:'old',context:{}}})
  x.ask('무시',{conversation_id:'../unsafe'})
  await x.mail.tick()
  assert.ok(!x.h.assistant.busy)
  const request_id=x.ask('취소')
  await x.mail.tick()
  x.add('assistant.cancel',{request_id})
  await x.mail.tick()
  await until(()=>x.replies.some(r=>r.done))
  assert.equal(x.replies.at(-1).error,'취소됨')
  assert.ok(!x.h.assistant.busy)
  assert.equal(x.logs().length,0)
})
