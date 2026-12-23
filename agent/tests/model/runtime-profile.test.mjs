import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,realpathSync,writeFileSync,rmSync,existsSync,readdirSync} from 'node:fs'
import {useEnabledModels,modelsCopy} from '../fixtures/enabled-models.mjs'
useEnabledModels()
import {managedRuntime,discoverModel,parseRuntime,auxiliaryRequest} from '../../model/model-runtime.mjs'
import {initializeModelOptions,localModelRequest,modelOptionsCommand,withBackgroundSummary} from '../../model/model-options.mjs'

const profile=model=>parseRuntime(JSON.stringify({model}))
function fixture(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'local-runtime-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}

test('only gateway IDs and aliases are accepted by the runtime selector',()=>{
  for(const value of [{model:'qwen4',baseUrl:'http://localhost/v1'},{model:'missing'},{model:1},{},null])
    assert.throws(()=>parseRuntime(JSON.stringify(value)))
  assert.deepEqual(profile('글리머'),{model:'muse-glimmer'})
  assert.deepEqual(profile('qwen4'),{model:'qwen4'})
})
test('a model turned off in the config cannot be selected or made the default',t=>{
  const dir=fixture(t),saved=process.env.QWEN4_MODELS_FILE
  t.after(()=>{process.env.QWEN4_MODELS_FILE=saved})
  process.env.QWEN4_MODELS_FILE=modelsCopy(dir,c=>{c.models['muse-glimmer'].enabled=false})
  for(const name of ['muse-glimmer','glimmer','grimmer'])assert.throws(()=>profile(name),/꺼져 있는 모델/)
  assert.deepEqual(profile('qwen4'),{model:'qwen4'})
  process.env.QWEN4_MODELS_FILE=modelsCopy(dir,c=>{c.models['muse-glimmer'].enabled=false;c.default='muse-glimmer'})
  assert.throws(()=>profile('qwen4'),/꺼진 모델은 기본 모델이 될 수 없습니다/)
})
test('model.props pins exact ID without HTTP discovery',async()=>{
  const p=managedRuntime({})
  const send={request:async(name,data)=>{
    assert.equal(name,'model.props')
    assert.equal(data.model,p.id)
    return {...p,context:32768}
  }}
  assert.equal((await discoverModel(p,send)).context,32768)
  await assert.rejects(discoverModel({...p,id:'missing'},{request:async()=>p}),/모델 설정/)
})
test('Glimmer uses its own profile, actual server window and supported reasoning modes',async t=>{
  const root=fixture(t)
  const managed=managedRuntime({QWEN4_MANAGED_MODEL:'muse-glimmer'})
  const discover=id=>discoverModel(managed,{request:async()=>({id,engine:'llama',context:500224,concurrency:4,name:'test'})})
  await assert.rejects(discover('qwen4'),/모델 설정/)
  assert.deepEqual(await discover(managed.model),{engine:'llama',context:500224,concurrency:4,parallelSummary:true,name:'test'})
  writeFileSync(join(root,'model-options.json'),'{"output":4444}')
  const env={QWEN4_STATE_DIR:root,QWEN4_ENGINE:'llama',QWEN4_MANAGED_MODEL:managed.id}
  initializeModelOptions(500224,root,env)
  assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,'81920')
  const request=async()=>{
    const body={model:managed.model,reasoning_effort:'off'}
    await localModelRequest(body,env)
    assert.equal(body.reasoning_effort,undefined)
    assert.equal(body.reasoning_format,undefined)
    return body
  }
  assert.match(modelOptionsCommand('options','',env),/속도 balanced · 사고 medium/)
  assert.deepEqual((await request()).effort,'medium')
  modelOptionsCommand('effort','high',env)
  assert.match(modelOptionsCommand('effort','medium',env),/사고 medium/)
  assert.deepEqual((await request()).effort,'medium')
  modelOptionsCommand('fast','',env)
  assert.deepEqual((await request()).effort,'low')
  modelOptionsCommand('deep','',env)
  assert.deepEqual((await request()).effort,'high')
  const summary=await withBackgroundSummary(request)
  assert.equal(summary.max_completion_tokens,50022)
  assert.deepEqual(summary.effort,'low')
  assert.deepEqual(auxiliaryRequest(50,0,managed).effort,'low')
  modelOptionsCommand('options','save',env)
  assert.ok(existsSync(join(root,'model-options.muse-glimmer.json')))
  initializeModelOptions(500000,root,Object.assign(env,{QWEN4_MANAGED_MODEL:'qwen4'}))
  assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,'4444')
})
test('generic request omits vendor fields and isolates saved options',async t=>{
  const root=fixture(t)
  writeFileSync(join(root,'model-options.json'),'{"output":4444}')
  const env={QWEN4_STATE_DIR:root,QWEN4_ENGINE:'openai-local',QWEN4_RUNTIME:JSON.stringify(profile('qwen4'))}
  initializeModelOptions(65536,root,env)
  assert.equal(JSON.parse(env.QWEN4_MODEL_OPTIONS).output,'auto')
  assert.match(modelOptionsCommand('effort','xhigh',env),/호환 서버/)
  modelOptionsCommand('options','output 2048',env)
  modelOptionsCommand('options','save',env)
  assert.equal(readdirSync(root).length,2)
  const body={max_completion_tokens:3000,reasoning_effort:'high'}
  await localModelRequest(body,env)
  assert.deepEqual(body,{max_tokens:2048})
})


// Run the installed launcher below the management boundary. No path in this
// test can start a real engine, even on the reviewer's unsandboxed Mac.
test('built CLI routes a complete turn through a registered sandbox PID and fake gateway',
  {skip:process.platform!=='darwin',timeout:50000},async t=>{
  const {execFile}=await import('node:child_process')
  const {promisify}=await import('node:util')
  const {createServer}=await import('node:http')
  const {once}=await import('node:events')
  const {readFileSync,mkdirSync}=await import('node:fs')
  const {Gateway}=await import('../../model/gateway/server.mjs')
  const root=mkdtempSync('/private/tmp/qw-cli-')
  const agent=join(import.meta.dirname,'../..')
  const dir=join(root,'hub'),cwd=join(root,'work')
  mkdirSync(join(cwd,'.agent/cli'),{recursive:true})
  for(const name of ['tmp','build'])mkdirSync(join(cwd,name))
  const messages=[]
  const fake=createServer(async(req,res)=>{
    let raw=''
    for await(const part of req)raw+=part
    messages.push(JSON.parse(raw))
    const result={choices:[{delta:{content:'HARNESS_OK'},finish_reason:'stop'}],usage:{prompt_tokens:5,completion_tokens:1}}
    res.end('data: '+JSON.stringify(result)+'\n\ndata: [DONE]\n\n')
  })
  const server=new Gateway({dir,start:async id=>({socketPath:join(dir,'svc/fake.sock'),
    props:{id,alias:id,engine:'llama',context:65536,concurrency:2,reasoning:{transport:'template-effort',default:'medium'}},
    close:async()=>{}})})
  t.after(async()=>{
    fake.close()
    await server.close()
    rmSync(root,{recursive:true,force:true})
  })
  try{await server.listen()}catch(error){
    if(error.code==='EPERM')return t.skip('sandbox denies Unix bind')
    throw error
  }
  fake.listen(join(dir,'svc/fake.sock'))
  await once(fake,'listening')
  const rules='(version 1)\n(allow default)\n'+readFileSync(join(agent,'sandbox/model.sb'),'utf8')
  const args=['-IB',join(agent,'model/gateway_client.py'),'register','/usr/bin/sandbox-exec',
    '-D','MODEL_KEYS='+dir,'-D','MODEL_DIR='+dir,'-p',rules,process.execPath,join(agent,'core/launch.mjs'),
    '--tools','','-p','--max-turns','1','Reply HARNESS_OK only.']
  const env={PATH:process.env.PATH,HOME:root,QWEN_HUB_HOME:dir,QWEN4_WORKSPACE:cwd,
    QWEN4_MODELS_FILE:process.env.QWEN4_MODELS_FILE,
    QWEN4_RUNTIME:JSON.stringify({model:'glimmer'}),QWEN4_SANDBOX_MODE:'developer',
    TMPDIR:join(cwd,'tmp'),AGENT_BUILD_DIR:join(cwd,'build')}
  const {stdout}=await promisify(execFile)('/usr/bin/python3',args,{cwd,env,timeout:30000})
  assert.match(stdout,/HARNESS_OK/)
  assert.ok(messages.length)
  for(const m of messages)assert.equal(m.model,'muse-glimmer')
})
