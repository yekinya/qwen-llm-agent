import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync,mkdtempSync,rmSync,lstatSync} from 'node:fs'
import {join} from 'node:path'
import {C,Wire,keys,proof,parseHeader} from '../../model/gateway/protocol.mjs'
import {useEnabledModels} from '../fixtures/enabled-models.mjs'
useEnabledModels()

test('real Unix socketpairs, peer pid, HTTP/SSE, slots, cancellation, replay and modes',{skip:process.platform!=='darwin'},t=>{
  const dir=mkdtempSync('/private/tmp/qw-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const fixture=join(import.meta.dirname,'../fixtures')
  const out=execFileSync('/usr/bin/python3',['-IB',join(fixture,'model-pairs.py'),process.execPath,join(fixture,'model-session.mjs'),dir],{timeout:15000,encoding:'utf8'})
  assert.match(out,/allowed, bash=\d+ denied/)
  assert.match(out,/heartbeat resume crash rotation/)
  t.diagnostic(out)
})

const vector=JSON.parse(readFileSync(new URL('../fixtures/model-protocol.json',import.meta.url)))
const token=Buffer.from(vector.token,'hex'),k=keys(token,vector.cn,vector.sn)
test('fixed welcome, HKDF, authenticated frames, split bytes and replay rejection',()=>{
  assert.equal(proof(token,vector.cn,vector.sn),vector.proof)
  for(const direction of ['c2s','s2c'])assert.equal(k[direction].toString('hex'),vector[direction])
  for(const {name,rid,kind,body,hex} of vector.examples){
    const tx=new Wire(!!kind),rx=new Wire(!kind)
    tx.secure(k)
    rx.secure(k)
    const data=tx.encode(C[name],rid,body,kind)
    assert.equal(data.toString('hex'),hex)
    const frames=[]
    for(const byte of data)rx.feed(Buffer.from([byte]),frame=>frames.push(frame))
    assert.deepEqual(frames,[{op:C[name],rid,kind,body}])
    assert.throws(()=>rx.feed(data,assert.fail))
    for(const i of [9,16,data.length-1]){
      const other=new Wire(!kind)
      other.secure(k)
      const tampered=Buffer.from(data)
      tampered[i]^=1
      assert.throws(()=>other.feed(tampered,assert.fail))
    }
  }
})
test('reject header before body allocation, both directions and invalid bits',()=>{
  const frame=new Wire().encode(C.ping,1,{})
  for(const [index,mask,code] of [[0,1,'magic'],[2,2,'version'],[3,4,'flags'],[3,32,'flags'],[3,8,'flags'],
    [3,64,'flags'],[3,128,'flags'],[3,1,'direction'],[3,2,'direction'],[12,1,'length']]){
    const h=Buffer.from(frame.subarray(0,16))
    h[index]^=mask
    const wire=new Wire(true)
    assert.throws(()=>wire.feed(h,assert.fail),{code})
    assert.equal(wire.payload,undefined)
  }
  assert.throws(()=>parseHeader(frame,false,false),{code:'direction'})
  const tx=new Wire(),rx=new Wire(true)
  tx.secure(k);rx.secure(k)
  const data=Buffer.concat([tx.encode(C.ping,1,Buffer.from('{"a":'),0,false),tx.encode(C.ping,1,Buffer.from('1}'))])
  rx.feed(data,f=>assert.deepEqual(f.body,{a:1}))
})

test('OpenClaude shim consumes local reasoning, text, tool calls and usage, including subagents',()=>{
  const script=`
    import assert from 'node:assert/strict'
    import {gateway} from '../model/gateway/client.mjs'
    import {createOpenAIShimClient} from './src/services/api/openaiShim.ts'
    import {runWithAgentContext} from './src/utils/agentContext.ts'
    globalThis.fetch=()=>assert.fail('unexpected HTTP fetch')
    const roles=[]
    gateway().generate=async(body,{accept,delta})=>{
      roles.push(body.role)
      assert.equal(body.model,'글리머')
      accept({model:'muse-glimmer'})
      delta({kind:'reasoning',value:'판단'})
      delta({kind:'text',value:'답변'})
      delta({kind:'tool_call',value:{index:0,id:'a',function:{name:'Read',arguments:'{'}}})
      delta({kind:'tool_call',value:{index:0,function:{arguments:'}'}}})
      return {stop:'tool_calls',usage:{prompt:5,cached:1,completion:3}}
    }
    const {messages}=createOpenAIShimClient({})
    const params={model:'글리머',messages:[{role:'user',content:'test'}],max_tokens:80}
    const stream=await messages.create({...params,stream:true})
    const events=[]
    for await(const e of stream)events.push(e)
    assert.deepEqual(events.filter(e=>e.content_block).map(e=>e.content_block.type),['thinking','text','tool_use'])
    assert.equal(events.find(e=>e.delta?.thinking).delta.thinking,'판단')
    assert.equal(events.find(e=>e.delta?.text).delta.text,'답변')
    assert.equal(events.map(e=>e.delta?.partial_json||'').join(''),'{}')
    assert.equal(events.find(e=>e.type==='message_delta').usage.output_tokens,3)
    const reply=await runWithAgentContext({agentType:'subagent'},()=>messages.create(params))
    assert.deepEqual(reply.content.map(b=>b.type),['thinking','text','tool_use'])
    assert.deepEqual(roles,['main','subagent'])
  `
  execFileSync('../bin/bun',['-e',script],{cwd:join(import.meta.dirname,'../../openclaude'),
    env:{PATH:process.env.PATH,QWEN4_AGENT_CONTEXT:'4096',OPENAI_API_KEY:'local'}})
})

test('filesystem sockets have private modes and HTTP uses socketPath only',async t=>{
  if(process.platform!=='darwin')return t.skip('Darwin')
  const {createServer}=await import('node:http')
  const {once}=await import('node:events')
  const {statSync}=await import('node:fs')
  const {Gateway}=await import('../../model/gateway/server.mjs')
  const {Client}=await import('../../model/gateway/client.mjs')
  const dir=mkdtempSync('/private/tmp/model-test-')
  const path=join(dir,'svc/fake.sock')
  const fake=createServer(async(req,res)=>{
    assert.equal(req.url,'/v1/chat/completions')
    for await(const chunk of req)assert.ok(chunk.length)
    res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  const g=new Gateway({dir,start:async id=>({socketPath:path,props:{
    id,engine:'splash',concurrency:1,context:4096,reasoning:{transport:'openai-effort',default:'low'}
  },close:async()=>{}})})
  const client=new Client({dir,kind:'hub'})
  t.after(async()=>{
    client.close()
    fake.close()
    await g.close()
    rmSync(dir,{recursive:true,force:true})
  })
  try{await g.listen()}catch(e){
    if(e.code==='EPERM')return t.skip('sandbox denies Unix bind')
    throw e
  }
  fake.listen(path)
  await once(fake,'listening')
  assert.equal(statSync(g.paths.socket).mode&0o777,0o600)
  assert.equal(statSync(g.paths.dir).mode&0o777,0o700)
  const chunks=[]
  await client.generate({messages:[]},{delta:d=>chunks.push(d.value)})
  assert.deepEqual(chunks,['ok'])

  // On an unsandboxed Mac, test the actual Seatbelt policy and exec chain too.
  const {execFile}=await import('node:child_process')
  const {promisify}=await import('node:util')
  const agent=join(import.meta.dirname,'../..')
  const rules='(version 1)\n(allow default)\n'+readFileSync(join(agent,'sandbox/model.sb'),'utf8')
  const childCode=`
    import assert from 'node:assert/strict'
    import {readFileSync} from 'node:fs'
    import {connect} from 'node:net'
    import {once} from 'node:events'
    import {Client} from './model/gateway/client.mjs'
    const client=new Client()
    assert.equal(readFileSync(client.paths.token).length,32)
    assert.throws(()=>readFileSync(client.paths.admin),e=>['EPERM','EACCES'].includes(e.code))
    await assert.rejects(once(connect(client.paths.protected+'/fake.sock'),'connect'),e=>['EPERM','EACCES'].includes(e.code))
    await assert.rejects(client.request('model.status'),/disconnected|reset/i)
    console.log(process.pid)
  `
  const sessionCode=`
    import {Client} from './model/gateway/client.mjs'
    import {execFileSync} from 'node:child_process'
    const client=new Client()
    await client.request('model.props')
    const child=execFileSync('/bin/bash',['-c','exec "$@"','tool',process.execPath,'--input-type=module','-e',${JSON.stringify(childCode)}])
    console.log(process.pid,Number(child.toString()))
    client.close()
  `
  const {stdout}=await promisify(execFile)('/usr/bin/python3',[
    '-IB','model/gateway_client.py','register','/usr/bin/sandbox-exec',
    '-D','MODEL_KEYS='+dir,'-D','MODEL_DIR='+dir,'-p',rules,
    process.execPath,'--input-type=module','-e',sessionCode
  ],{cwd:agent,timeout:15000,env:{PATH:process.env.PATH,HOME:dir,QWEN_HUB_HOME:dir}})
  const [sessionPid,toolPid]=stdout.trim().split(' ').map(Number)
  assert.ok(sessionPid>0&&toolPid>0&&sessionPid!==toolPid)
  t.diagnostic('sandbox session='+sessionPid+' allowed, tool='+toolPid+' denied')
})

test('requests for a model turned off in the config go to the default model and never start its engine',async t=>{
  const {Scheduler}=await import('../../model/gateway/scheduler.mjs')
  const {loadConfig}=await import('../../model/model-config.mjs')
  const {modelsCopy}=await import('../fixtures/enabled-models.mjs')
  const dir=mkdtempSync('/private/tmp/qw-off-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=modelsCopy(dir,c=>{c.models['muse-glimmer'].enabled=false})
  const started=[]
  const s=new Scheduler(()=>loadConfig({QWEN4_MODELS_FILE:file}),(...args)=>{started.push(args);throw Error('no engine in this test')},()=>{})
  for(const name of ['muse-glimmer','glimmer','grimmer']){
    const {state,warning}=s.resolve(name)
    assert.equal(state.id,'qwen4')
    assert.equal(warning,'disabled model: muse-glimmer')
  }
  assert.deepEqual(s.list().map(m=>m.model),['qwen4'])
  await assert.rejects(s.control({action:'load',model:'muse-glimmer'}),/unknown/)
  assert.equal(started.length,0)
})

test('registered sessions survive a gateway restart only while the same process is alive',{skip:process.platform!=='darwin'},async t=>{
  const {Gateway}=await import('../../model/gateway/server.mjs')
  const {loadConfig}=await import('../../model/model-config.mjs')
  const {createRequire}=await import('node:module')
  const {mkdirSync,writeFileSync,chmodSync,existsSync}=await import('node:fs')
  const native=createRequire(import.meta.url)('../../bin/agent-native.node')
  const dir=mkdtempSync('/private/tmp/qw-reg-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const options={dir,read:()=>loadConfig({QWEN4_MODELS_FILE:process.env.QWEN4_MODELS_FILE}),start:()=>{throw Error('no engine in this test')}}
  const first=new Gateway(options)
  const birth=native.processBirth(process.pid)
  first.sessions.set(process.pid,birth)
  first.remember()
  await first.close()
  const file=join(dir,'svc','sessions.json')
  assert.equal(lstatSync(file).mode&0o777,0o600)
  const second=new Gateway(options)
  assert.equal(second.sessions.get(process.pid),birth)
  await second.close()
  // A reused PID, a dead process and a file others can write are all ignored.
  writeFileSync(file,JSON.stringify([[process.pid,'not-this-process'],[999999,birth],[1,birth],['x',birth]]))
  const third=new Gateway(options)
  assert.equal(third.sessions.size,0)
  await third.close()
  writeFileSync(file,JSON.stringify([[process.pid,birth]]))
  chmodSync(file,0o644)
  const fourth=new Gateway(options)
  assert.equal(fourth.sessions.size,0)
  await fourth.close()
})
