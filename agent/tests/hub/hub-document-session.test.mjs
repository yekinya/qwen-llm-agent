import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,realpathSync,rmSync,writeFileSync,readFileSync,statSync,chmodSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {listen} from '../../hub/ipc.mjs'
import {Hub} from '../../hub/hub.mjs'
import {Spoke} from '../../hub/spoke.mjs'
import {hook} from '../../hub/hook.mjs'
import {prefix} from '../../hub/view.mjs'
import {createProxyServer,createAssistantServer} from '../../hub/proxy.mjs'
import {sdk} from '../../hub/spoke-server.mjs'
import {Engine,createServer,tools} from '../../plugins/documents/mcp/server.mjs'
import {askPanel,requestPanel,endpoint} from '../../plugins/documents/mcp/panel.mjs'
import {workingSession} from '../../plugins/documents/mcp/session.mjs'
import {contentSkill} from '../../plugins/documents/gate/formats/content.mjs'

const {Client}=await sdk('client/index.js')
const {InMemoryTransport}=await sdk('inMemory.js')
const base='documents__document_session_'
async function attach(t,server){
  const client=new Client({name:'test',version:'1'})
  const [a,b]=InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(()=>client.close())
  return client
}
async function until(fn){
  for(let i=0;i<200;i++){if(fn())return;await delay(15)}
  assert.fail('문서 대화 대기 시간 초과')
}
function fixture(t,script='process.stdin.resume()'){
  const tmp=realpathSync(mkdtempSync(join(tmpdir(),'docs-hub-')))
  const command=join(tmp,'qwen.mjs'),dir=join(tmp,'hub')
  writeFileSync(command,'#!/usr/bin/env node\n'+script,{mode:0o700})
  const hub=new Hub({dir,plugins:tmp,life:null,assistant:{command,root:join(tmp,'.agent-local/hub/assistant'),free:()=>true}})
  const spoke=new Spoke({id:'documents',prefix:prefix+'documents__',default_policy:{enabled:true}},hub.index,hub.policy,Date.now)
  Object.assign(spoke,{ready:true,capabilities:['assistant'],assistant:hub.assistant,tools:new Map(tools.map(t=>[t.name,t]))})
  hub.spokes.set(spoke.id,spoke)
  t.after(async()=>{await hub.close();rmSync(tmp,{recursive:true,force:true})})
  return {hub,spoke,tmp}
}

test('문서 session 승인 · CLI는 ask, 배치는 거부, 패널은 출발 앱과 요청별 세션을 대조한다',async t=>{
  const {hub,spoke}=fixture(t)
  const send=p=>hub.handle(p)
  const owner=await attach(t,createProxyServer(send,{cwd:'/project',pollMs:0}))
  assert.ok(!(await owner.listTools()).tools.some(t=>t.name==='documents__assistant_reply'))
  const job=await attach(t,createProxyServer(send,{cwd:'/p/.agent-local/hub/jobs/a',pollMs:0}))
  const session_id=randomUUID(),calls=[]
  spoke.client={async callTool({name,arguments:args}){
    calls.push([name,args])
    return {content:[],structuredContent:name==='document_session_open'?{session_id}:{}}
  },async close(){}}
  for(const method of ['apply','save']){
    const name=base+method
    const decide=cwd=>hook({hook_event_name:'PreToolUse',tool_name:prefix+name},send,cwd,{})
    assert.equal((await decide('/project')).hookSpecificOutput.permissionDecision,'ask')
    assert.equal((await decide('/p/.agent-local/hub/jobs/a')).hookSpecificOutput.permissionDecision,'deny')
    await assert.rejects(spoke.invoke('document_session_'+method,{session_id}),/approval/)
    assert.equal((await job.callTool({name,arguments:{session_id,approved:true}})).isError,true)
    assert.ok(!(await owner.callTool({name,arguments:{session_id}})).isError)
  }
  const context={document_id:'documents:test',session_hint:randomUUID()}
  async function start(s,conversation_id=randomUUID()){
    const request_id=randomUUID()
    hub.assistant.accept(s,{kind:'assistant.request',fields:{request_id,conversation_id,task:'chat',context,text:'편집'}})
    await until(()=>hub.assistant.sessions.get(conversation_id)?.current)
    const {token}=hub.assistant.sessions.get(conversation_id)
    const client=await attach(t,createAssistantServer(args=>send({op:'assistant_tool',args:{token,...args}})))
    return {call:(method,args)=>client.callTool({name:base+method,arguments:args}),
      finish:()=>hub.assistant.finish(hub.assistant.pending.get(request_id),undefined,'끝'),conversation_id}
  }
  const doc=await start(spoke)
  assert.ok((await doc.call('save',{session_id})).isError)
  assert.ok((await doc.call('open',{id:'다른 문서'})).isError)
  assert.ok((await doc.call('open',{id:context.document_id,session_hint:'위조'})).isError)
  assert.equal((await doc.call('open',{id:context.document_id})).structuredContent.session_id,session_id)
  const decide=(id,conversation=doc.conversation_id)=>hook({hook_event_name:'PreToolUse',
    tool_name:prefix+base+'apply',tool_input:{session_id:id}},send,join(hub.assistant.root,conversation),{})
  assert.equal(await decide(session_id),undefined)
  assert.equal((await decide(randomUUID())).hookSpecificOutput.permissionDecision,'deny')
  assert.equal((await decide(session_id,randomUUID())).hookSpecificOutput.permissionDecision,'deny')
  for(const method of ['apply','save']){
    assert.ok((await doc.call(method,{session_id:randomUUID()})).isError)
    assert.ok(!(await doc.call(method,{session_id})).isError)
  }
  await doc.finish()
  const next=await start(spoke,doc.conversation_id)
  assert.ok((await next.call('apply',{session_id})).isError)
  await next.finish()
  const other=await start({...spoke,id:'mail',options:{enabled:true},call:async()=>({})})
  assert.ok((await other.call('save',{session_id})).isError)
  await other.finish()
  assert.equal(calls.filter(([name])=>name==='document_session_save').length,2)
})

for(const socket of [false,true])test((socket?'Unix 소켓':'메모리')+' · 문서 패널 → 변경 피드 → 가짜 qwen의 MCP 편집·화면 검증 → assistant_reply', {timeout:20000},async t=>{
  const {hub,spoke,tmp}=fixture(t,`
    import {createInterface} from 'node:readline'
    import {sdk} from ${JSON.stringify(new URL('../../hub/spoke-server.mjs',import.meta.url).href)}
    const {Client}=await sdk('client/index.js')
    const {StdioClientTransport}=await sdk('client/stdio.js')
    const config=JSON.parse(process.argv[process.argv.indexOf('--mcp-config')+1])
    const client=new Client({name:'fake',version:'1'})
    const send=p=>console.log(JSON.stringify(p))
    const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]()
    const line=(await lines.next()).value
    {
      const {context}=JSON.parse(JSON.parse(line).message.content)
      if(context.session_hint)throw Error()
      if(${socket})await client.connect(new StdioClientTransport(config.mcpServers.plugin_hub_spokes))
      else {
        const {createAssistantServer}=await import(${JSON.stringify(new URL('../../hub/proxy.mjs',import.meta.url).href)})
        const {InMemoryTransport}=await sdk('inMemory.js')
        const [a,b]=InMemoryTransport.createLinkedPair()
        const server=createAssistantServer(async args=>{
          send({type:'fixture_rpc',args})
          return JSON.parse((await lines.next()).value)
        })
        await server.connect(a)
        await client.connect(b)
      }
      await client.listTools()
      let session_id
      const call=async(method,args={})=>{
        const r=await client.callTool({name:'documents__document_session_'+method,arguments:{session_id,...args}})
        if(r.isError)throw Error()
        return r.structuredContent??r.content
      }
      const opened=await call('open',{id:context.document_id})
      session_id=opened.session_id
      await call('tools')
      const read=await call('read',{name:'read_content',input:{}})
      if(!read.output.includes('초안')||read.output.includes('owner@example.org'))throw Error()
      const view=await call('view')
      if(view[1].type!=='image'||view[1].mimeType!=='image/png'||view[1].data!=='QUJD')throw Error()
      const changed=await call('apply',{name:'set_block',input:{id:'p0',text:'최종안'},revision:read.revision})
      await call('save',{revision:changed.revision})
      await call('close')
      send({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'저장했습니다.'}}})
      send({type:'result',subtype:'success',result:'중복'})
      await client.close()
    }
  `)
  const dir=join(tmp,'documents'),engine=new Engine({dir})
  t.after(()=>engine.close())
  let transport
  if(socket){
    try{await engine.connect();hub.stopListening=await listen(p=>hub.handle(p),hub.assistant.socket)}catch(e){
      if(['EPERM','EACCES'].includes(e.code))return t.skip('샌드박스에서 Unix 소켓 바인드 불가')
      throw e
    }
    const {key,path}=endpoint(dir)
    for(const file of [key,path])assert.equal(statSync(file).mode&0o777,0o600)
    const token=readFileSync(key,'utf8')
    writeFileSync(key,'0'.repeat(64))
    await assert.rejects(requestPanel({dir,fields:{}}))
    writeFileSync(key,token)
    chmodSync(key,0o644)
    await assert.rejects(requestPanel({dir,fields:{}}))
    chmodSync(key,0o600)
  }else{
    // Same MCP handlers in a sandbox that disallows bind. Substitute only
    // the two Unix transports, using the fake CLI's stdin for RPC replies.
    const output=hub.assistant.output.bind(hub.assistant)
    hub.assistant.output=(job,msg)=>{
      if(msg.type!=='fixture_rpc')return output(job,msg)
      hub.assistant.tool({token:job.session.token,...msg.args}).then(data=>{
        job.session.child.stdin.write(JSON.stringify(data)+'\n')
      }).catch(()=>hub.assistant.finish(job,'도구 오류'))
    }
    let publish,route
    await engine.connect((_,post)=>{
      publish=post
      return {find:hint=>hint===route.context.session_hint?route:null,close(){},
        reply:packet=>route.reply(packet)}
    })
    transport=({fields,session,reply})=>new Promise((resolve,reject)=>{
      route={context:fields.context,call:session.call,reply(packet){
        reply(packet)
        if(packet.error)reject(Error(packet.error))
        else if(packet.done)resolve()
        return {delivered:true}
      }}
      publish('assistant.request',fields)
    })
  }
  spoke.client=await attach(t,createServer(engine))
  Object.assign(spoke,{ready:true,capabilities:['assistant','changes'],tick:()=>spoke.changes()})
  engine.updated=()=>spoke.changes()
  const value={value:'<!-- @p0 제목 -->\n초안 owner@example.org'}
  let stored
  const events=[]
  const session=await workingSession({skill:contentSkill(value),images:[{base64:'QUJD',mime:'image/png'}],
    save:async()=>{stored=value.value;return {version:1,name:'문서 v1.hwp'}}})
  const result=await askPanel({transport,dir,session,question:'제목을 최종안으로',conversation_id:randomUUID(),document_id:'documents:test',emit:e=>events.push(e)})
  assert.match(stored,/최종안/)
  assert.equal(result.text,'저장했습니다.')
  assert.equal(result.tasks[0].status,'done')
  assert.ok(events.some(x=>x.label==='새 버전 저장 중'))
  assert.equal(engine.requests.size,0)
  assert.doesNotMatch(JSON.stringify(engine.changes({})),/제목을 최종안으로/)
})
