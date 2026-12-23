import {test} from 'node:test'
import {withMail} from './client.mjs'
import assert from 'node:assert/strict'
import {createServer as socketServer} from 'node:net'
import {mkdtemp,chmod,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {createServer,Engine,sdk,uri} from './server.mjs'
const {Client}=await sdk('client/index.js')
const {InMemoryTransport}=await sdk('inMemory.js')
const {ResourceUpdatedNotificationSchema}=await sdk('types.js')
const ids=['mail:a:1']
const samples={
  directory_sync:{entries:[{id:'1',name:'김민서',emails:['kim@example.org']}],removed:[]},
  invite_status_set:{message_id:ids[0],event_ref:'event:1',status:'invited'},legacy_export:{kind:'contacts'},
  assistant_reply:{request_id:crypto.randomUUID(),done:true,actions:[{tool:'messages_archive',args:{ids},label:'보관'}]},
  spoke_info:{},spoke_health:{},settings_get:{},settings_set:{sync_interval_minutes:5},
  sync_run:{scope:['a']},watch_start:{lease_seconds:30},watch_renew:{id:'lease'},watch_stop:{id:'lease'},
  changes_list:{cursor:0,limit:100},window_show:{view:'message',id:ids[0]},accounts_list:{},folders_list:{accounts:['a']},
  messages_search:{terms:['문서'],fields:['attachment_name','subject'],unread:true,limit:5},
  messages_read:{ids,max_chars:200},bodies_fetch:{ids},threads_get:{thread_id:'thread:a:1'},attachments_list:{ids},
  attachment_save:{id:'a',dir:'/tmp/files'},messages_archive:{ids},messages_move:{ids,folder:'INBOX'},
  messages_flag:{ids,flagged:true,color:4},messages_mark_read:{ids,read:true},messages_junk:{ids},messages_trash:{ids},
  compose_open:{to:['owner@example.org'],cc:[],subject:'안내',body:'안녕하세요'},compose_send:{compose_id:'1'.repeat(32)},
  undo_last:{},account_import:{token:'a'.repeat(48)}
}
async function pair(t,engine){
  const server=createServer(engine)
  const client=new Client({name:'qwen-hub',version:'1'})
  const [a,b]=InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(async()=>{await client.close();await server.close()})
  return client
}
async function check(client){
  const {tools}=await client.listTools()
  assert.deepEqual(tools.map(t=>t.name).sort(),Object.keys(samples).sort())
  for(const {name,annotations,_meta} of tools){
    const owner=['legacy_export','settings_set','attachment_save','messages_archive','messages_move','messages_flag','messages_mark_read','messages_junk','messages_trash','undo_last','account_import'].includes(name)
    assert.equal(_meta['qwen/approval'],name==='compose_send'?'owner-each':owner?'owner':'none',name)
    assert.equal(annotations.destructiveHint,name==='messages_trash')
    assert.equal(typeof annotations.idempotentHint,'boolean')
    assert.equal(annotations.readOnlyHint,['legacy_export','spoke_info','spoke_health','settings_get','changes_list','accounts_list','folders_list','messages_search','messages_read','threads_get','attachments_list'].includes(name))
    const result=await client.callTool({name,arguments:samples[name]})
    assert.equal(result.isError,undefined,name)
    assert.equal(result._meta['qwen/sensitive'],true)
    assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent)
    assert.deepEqual(result.structuredContent.args,samples[name])
    assert.equal(result.structuredContent.name,name)
    assert.equal((await client.callTool({name,arguments:{...samples[name],extra:'invalid'}})).isError,true)
  }
  for(const [name,args] of [
    ['assistant_reply',{request_id:'잘못된 값'}],
    ['assistant_reply',{...samples.assistant_reply,actions:[{tool:'compose_send',args:{},label:'발송'}]}],
    ['assistant_reply',{...samples.assistant_reply,actions:[{tool:'calendar.events_delete',args:{},label:'삭제'}]}],
    ['assistant_reply',{...samples.assistant_reply,actions:[{tool:'messages_move',args:{ids},label:'이동'}]}],
    ['settings_set',{sync_period_days:25}],['settings_set',{}],['messages_search',{terms:[],fields:['password']}],
    ['messages_search',{terms:[],since:'2026-02-30'}],['window_show',{view:'message'}],
    ['watch_start',{lease_seconds:0}],['watch_start',{lease_seconds:1.5}],['messages_read',{ids:[]}],
    ['attachment_save',{id:'a',dir:'/tmp/../other'}],['attachment_save',{id:'a',dir:'relative'}],
    ['compose_send',{compose_id:'wrong'}],['messages_flag',{ids,flagged:true,color:7}],['changes_list',{cursor:-1}]
  ]) assert.equal((await client.callTool({name,arguments:args})).isError,true,name)
  assert.equal((await client.listResources()).resources[0].uri,uri)
  const data=await client.readResource({uri})
  assert.equal(JSON.parse(data.contents[0].text).name,'changes_list')
  assert.equal(data._meta['qwen/sensitive'],true)
}
async function subscribe(client,notify){
  const update=new Promise(resolve=>client.setNotificationHandler(ResourceUpdatedNotificationSchema,resolve))
  await client.subscribeResource({uri})
  notify()
  assert.equal((await update).params.uri,uri)
  await client.unsubscribeResource({uri})
}
test('모든 도구의 입력과 주석, 민감한 결과와 리소스 구독',{timeout:5000},async t=>{
  const engine={connect(){},close(){},async call(name,args){return {result:{name,args}}}}
  const client=await pair(t,engine)
  await check(client)
  await subscribe(client,()=>engine.updated())
  assert.equal(engine.updated,null)
})
test('자동 시작은 한 번만 시도하고 대기 만료를 보고한다',async t=>{
  let count=0
  const engine=new Engine({dir:join(tmpdir(),'missing-'+crypto.randomUUID()),timeout:30,launch(){count++}})
  const client=await pair(t,engine)
  const result=await client.callTool({name:'spoke_health',arguments:{}})
  assert.equal(result.isError,true)
  assert.match(result.content[0].text,/시간 초과/)
  assert.equal(count,1)
})
test('종료된 엔진이 남긴 소켓은 서버를 죽이지 않고 엔진을 다시 띄운다',{timeout:10000},async t=>{
  // An engine killed without cleanup leaves engine.sock behind: connect() gets ECONNREFUSED.
  const dir=await mkdtemp(join(process.platform==='darwin'?'/private/tmp':tmpdir(),'mail-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await chmod(dir,0o700)
  const {execFileSync}=await import('node:child_process')
  execFileSync('python3',['-I','-c','import socket,sys;s=socket.socket(socket.AF_UNIX);s.bind(sys.argv[1])',join(dir,'engine.sock')])
  await chmod(join(dir,'engine.sock'),0o600)
  await writeFile(join(dir,'engine.token'),'f'.repeat(64),{mode:0o600})
  let count=0
  const engine=new Engine({dir,timeout:300,launch(){count++}})
  const client=await pair(t,engine)
  const result=await client.callTool({name:'spoke_health',arguments:{}})
  assert.equal(result.isError,true)
  assert.match(result.content[0].text,/시간 초과/)
  assert.equal(count,1)
})
test('가짜 엔진 소켓에서 인증, 모든 도구와 알림 검증',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(process.platform==='darwin'?'/private/tmp':tmpdir(),'mail-'))
  const path=join(dir,'engine.sock')
  const secret='f'.repeat(64)
  await writeFile(join(dir,'engine.token'),secret,{mode:0o600})
  let peer
  const listener=socketServer(socket=>{
    peer=socket
    let auth=false
    createInterface({input:socket}).on('line',line=>{
      if(!auth){
        assert.equal(line,secret)
        auth=true
        socket.write('{"ready":true}\n')
        return
      }
      const {id,name,args}=JSON.parse(line)
      socket.write(JSON.stringify({id,result:{name,args}})+'\n')
    })
  })
  t.after(async()=>{peer?.destroy();listener.close();await rm(dir,{recursive:true,force:true})})
  try {listener.listen(path);await once(listener,'listening')}
  catch(e){if(['EPERM','EACCES'].includes(e.code)) return t.skip('샌드박스 소켓 바인드 거부 '+e.code);throw e}
  const engine=new Engine({dir,launch(){assert.fail('unexpected launch')}})
  await chmod(path,0o666)
  await assert.rejects(engine.connect(),/권한/)
  await chmod(path,0o600)
  const client=await pair(t,engine)
  await check(client)
  await subscribe(client,()=>peer.write('{"changed":true}\n'))
})

test('stdio로 엔진 실행 없이 도구와 리소스를 탐색한다',{timeout:5000},async()=>{
  await withMail(async (_,client)=>{
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),Object.keys(samples).sort())
    assert.equal((await client.listResources()).resources[0].uri,uri)
  })
})
