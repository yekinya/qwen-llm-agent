import assert from 'node:assert/strict'
import {Socket} from 'node:net'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {readFileSync,writeFileSync,existsSync,statSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import {Client,gatewayResponse} from '../../model/gateway/client.mjs'
import {Gateway} from '../../model/gateway/server.mjs'
import {loadConfig} from '../../model/model-config.mjs'
import {join} from 'node:path'
import {C,Wire,ERROR} from '../../model/gateway/protocol.mjs'

const [dir,child,...fds]=process.argv.slice(2)
const socket=fd=>new Socket({fd:+fd,readable:true,writable:true})
async function until(test){
  for(let i=0;i<800;i++){
    if(test())return
    await pause(5)
  }
  assert.fail('timeout '+test)
}
if(child==='tool'){
  await until(()=>existsSync(join(dir,'registered')))
  assert.equal(readFileSync(join(dir,'model.token')).length,32)
  const tool=new Client({dir,dial:()=>socket(fds[0])})
  await assert.rejects(tool.request('model.status'),/disconnected|reset/i)
  writeFileSync(join(dir,'blocked'),String(process.pid))
  process.exit(0)
}

const pair=()=>[socket(fds.shift()),socket(fds.shift())]
const config=loadConfig({QWEN4_MODELS_FILE:process.env.QWEN4_MODELS_FILE})
Object.assign(config.gateway,{heartbeatMs:50,timeoutMs:350})
const q='qwen4',g='muse-glimmer'
config.models[g].memory.idleReleaseSeconds=1
const events=[],logs=[],bodies=[]
let fail=false,aborted=0,died
const fake=createServer(async(req,res)=>{
  let raw=''
  for await(const chunk of req)raw+=chunk
  const body=JSON.parse(raw)
  bodies.push(body)
  assert.equal(req.url,'/v1/chat/completions')
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const send=row=>res.write('data: '+JSON.stringify(row)+'\r\n\r\n')
  const delta=d=>send({choices:[{delta:d}]})
  delta({reasoning_content:'생각'})
  if(body.slow){
    res.once('close',()=>aborted++)
    return
  }
  if(body.broken)return res.destroy()
  await pause(30)
  delta({content:'대답'})
  delta({tool_calls:[{index:0,id:'id',type:'function',function:{name:'Read',arguments:'{'}}]})
  delta({tool_calls:[{index:0,function:{arguments:'}'}}]})
  send({choices:[{delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:5,completion_tokens:4,prompt_tokens_details:{cached_tokens:2}}})
  res.end('data: [DONE]\n\n')
})
const start=async(id,mode,death)=>{
  events.push('+'+id+'/'+mode)
  if(fail&&id===g&&mode==='coresident')throw Error('OOM')
  died=death
  return {socketPath:join(dir,'fake.sock'),props:{id,alias:id,concurrency:2,context:4096,
    engine:id===q?'splash':'llama',reasoning:{transport:id===q?'openai-effort':'template-effort',default:'high'}},
    createConnection(){
      const [a,b]=pair()
      fake.emit('connection',a)
      return b
    },close:async()=>events.push('-'+id)}
}
const server=new Gateway({dir,read:()=>config,start,log:data=>logs.push(data)})
const dial=()=>{
  const [a,b]=pair()
  server.accept(a)
  return b
}
const client=kind=>new Client({dir,kind,dial})
// Invalid version and excessive length must each elicit an error before EOF.
for(const [offset,code] of [[2,'version'],[12,'length']]){
  const sock=dial()
  const frame=new Wire().encode(C.hello,1,{}).subarray(0,16)
  frame[offset]^=1
  const response=once(sock,'data')
  const closed=once(sock,'close')
  sock.end(frame)
  const [data]=await response
  const frames=[]
  new Wire().feed(data,f=>frames.push(f))
  assert.equal(frames[0].kind,ERROR)
  assert.equal(frames[0].body.code,code)
  await closed
}
const admin=client('admin')
assert.equal(statSync(join(dir,'model.token')).mode&0o777,0o600)
await assert.rejects(client('session').request('model.status'))
await admin.request('model.control',{action:'register',pid:process.pid})
await assert.rejects(admin.request('model.control',{action:'register',pid:process.pid}),{code:'duplicate'})
const session=client('session')
assert.equal((await session.request('model.props')).id,q)
assert.equal((await session.request('model.status')).connections,2)
await assert.rejects(session.send(0x10101010,{}),{code:'unsupported'})
assert.ok((await session.request('ping')).pong)
await assert.rejects(session.request('model.control',{action:'load'}),{code:'forbidden'})
const toolSock=socket(fds.pop())
const native=createRequire(import.meta.url)('../../bin/agent-native.node')
assert.equal(native.peerPid(toolSock._handle.fd),+child)
assert.equal(native.peerUid(toolSock._handle.fd),process.getuid())
server.accept(toolSock)
writeFileSync(join(dir,'registered'),'1')
await until(()=>existsSync(join(dir,'blocked')))
assert.equal(readFileSync(join(dir,'blocked'),'utf8'),child)
console.log('peer session='+process.pid+' allowed, bash='+child+' denied')
const readOnly=client('status')
assert.equal((await readOnly.request('model.status')).default,q)
await assert.rejects(readOnly.generate({messages:[]}),{code:'forbidden'})
readOnly.close()
const status=[]
session.on('status',m=>status.push(m))
await session.request('sub',{subscribe:true})
const req={messages:[{role:'user',content:'SECRET'}],effort:'high'}
const seq=[[],[],[]]
const results=await Promise.all(['큐웬',null,'missing'].map((model,i)=>session.generate({...req,model},{delta:d=>seq[i].push(d.seq)})))
assert.deepEqual(seq,[[1,2,3,4],[1,2,3,4],[1,2,3,4]])
assert.equal(results[2].model,q)
assert.ok(results[2].queue>0&&results[2].warning)
assert.equal(results[0].usage.cached,2)
assert.equal(bodies[0].reasoning_effort,'high')
assert.ok(status.every(s=>s.active<=2))
const origin=client('session')
await origin.generate(req)
const {conn,resumeKey}=origin.welcome
const rid=origin.rid
origin.close()
await until(()=>server.history.has(conn))
const replay=client('session')
await replay.open()
const chunks=[]
const receive=replay.receive.bind(replay)
replay.receive=f=>f.op===C['gen.delta']||f.op===C['gen.end']?chunks.push(f):receive(f)
await replay.request('resume',{conn,resumeKey,last:{[rid]:2}})
await until(()=>chunks.length===3)
assert.deepEqual(chunks.map(f=>f.body.seq),[3,4,4])
assert.equal(chunks[2].op,C['gen.end'])
replay.close()
const sse=await (await gatewayResponse({...req,stream:true},null,session)).text()
assert.match(sse,/reasoning_content.*생각/)
assert.match(sse,/tool_calls/)
const json=await (await gatewayResponse(req,null,session)).json()
assert.equal(json.choices[0].message.tool_calls[0].function.arguments,'{}')
assert.equal(json.choices[0].message.reasoning_content,'생각')
await assert.rejects(session.generate({...req,broken:true}),{code:'engine'})
const wait=()=>new Promise(resolve=>session.once('delta',resolve))
const slow=(c,signal)=>c.generate({...req,slow:true},{signal,delta:()=>session.emit('delta')}).catch(e=>e.code)
const controller=new AbortController()
let pending=slow(session,controller.signal)
await wait()
const second=session.generate({...req,model:'글리머'})
const countBeforeDrain=bodies.length
const waitingDefault=session.generate(req)
await pause(30)
assert.deepEqual(events,['+qwen4/solo'])
assert.equal(bodies.length,countBeforeDrain)
controller.abort()
await pending
await until(()=>aborted===1)
assert.equal((await second).model,g)
assert.deepEqual(events,['+qwen4/solo','-qwen4','+qwen4/coresident','+muse-glimmer/coresident'])
assert.deepEqual(bodies.find(m=>m.model===g).chat_template_kwargs,{reasoning_effort:'high'})
assert.equal((await waitingDefault).model,q)
await until(()=>events.at(-1)==='+qwen4/solo')
assert.deepEqual(events.slice(-3),['-muse-glimmer','-qwen4','+qwen4/solo'])
fail=true
await session.generate({...req,model:'grimmer'})
assert.deepEqual(events.slice(-3),['+muse-glimmer/coresident','-qwen4','+muse-glimmer/solo'])
assert.equal(server.scheduler.resolve(g).state.error,'coresident_failed')
await session.generate(req)
assert.deepEqual(events.slice(-2),['-muse-glimmer','+qwen4/solo'])
pending=slow(session)
await wait()
session.socket.destroy()
assert.equal(await pending,'cancelled')
await until(()=>aborted===2)
assert.ok(session.welcome)
const stale=client('session')
pending=slow(stale)
await wait()
stale.closed=true
clearInterval(stale.heartbeat)
await pending
await until(()=>aborted===3)
pending=slow(session)
await wait()
died()
assert.equal(await pending,'engine')
await session.generate(req)
assert.equal(events.at(-1),'+qwen4/solo')
assert.doesNotMatch(JSON.stringify([logs,server.status()]),/SECRET|생각|대답/)
const old=readFileSync(server.paths.token)
await admin.request('model.control',{action:'rotate-key'})
assert.notDeepEqual(readFileSync(server.paths.token),old)
await until(()=>!server.connections.size)
assert.equal((await session.request('model.status')).default,q)
session.close()
admin.close()
await server.close()
console.log('stream queue cancel disconnect heartbeat resume crash rotation',events.join(' '))
