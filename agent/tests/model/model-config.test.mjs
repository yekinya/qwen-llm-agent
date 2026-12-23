import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,realpathSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {loadConfig} from '../../model/model-config.mjs'
import {managedRuntime,auxiliaryRequest,discoverModel} from '../../model/model-runtime.mjs'
import {initializeModelOptions,modelOptionsCommand,localModelRequest,withBackgroundSummary} from '../../model/model-options.mjs'

const cases = JSON.parse(readFileSync(new URL('../fixtures/model-config.json',import.meta.url)))
function fixture(t) {
  const state = mkdtempSync(join(tmpdir(),'model-test-'))
  t.after(()=>rmSync(state,{recursive:true,force:true}))
  const file = join(state,'models.json')
  const write = data => writeFileSync(file,JSON.stringify(data))
  write(cases.base)
  return {state,file,write,env:{QWEN4_MODELS_FILE:file,QWEN4_STATE_DIR:state}}
}

test('shared valid and invalid profiles report file and offending key',t=>{
  const {file,write,env} = fixture(t)
  assert.deepEqual(loadConfig(env),cases.base)
  for (const kind of ['valid','invalid']) for (const [path,value] of cases[kind]) {
    const data = structuredClone(cases.base)
    const keys = path.split('.'), last = keys.pop()
    const obj = keys.reduce((v,k)=>v[k],data.models.sample)
    obj[last] = value
    write(data)
    if (kind==='valid') assert.deepEqual(loadConfig(env),data)
    else assert.throws(()=>loadConfig(env),e=>e.message.includes(file) && e.message.includes(path),path)
  }
  for (const [key,value] of [['active','missing'],['unknown',1]]) {
    write({...cases.base,[key]:value})
    assert.throws(()=>loadConfig(env),new RegExp(key))
  }
})

test('new ID pins a distinct socket, and uses configured background even when it differs from fast',async t=>{
  const {env,state,write} = fixture(t)
  const data = loadConfig(env)
  data.models.other = structuredClone(data.models.sample)
  data.models.other.connector.alias = 'second'
  data.models.other.connector.socket='other.sock'
  data.models.other.aliases=[]
  data.default = 'other'
  write(data)
  assert.equal(managedRuntime(env).model,'other')
  env.QWEN4_MANAGED_MODEL = 'sample'
  const profile = managedRuntime(env)
  assert.equal(profile.model,'sample')
  assert.equal(profile.baseUrl,undefined)
  assert.equal(profile.concurrency,1)
  assert.throws(()=>managedRuntime({...env,QWEN4_MANAGED_MODEL:'missing'}),/models.missing/)
  initializeModelOptions(4096,state,env)
  assert.match(modelOptionsCommand('effort','high',env),/small\|large\|server/)
  assert.match(modelOptionsCommand('fast','',env),/사고 small/)
  assert.match(modelOptionsCommand('options','save',env),/model-options.sample.json/)
  const run = async()=>{
    const body = {}
    await localModelRequest(body,env)
    return body.effort
  }
  assert.deepEqual(await run(),'small')
  assert.deepEqual(await withBackgroundSummary(run),'large')
  assert.deepEqual(auxiliaryRequest(100,0,profile).effort,'large')
  assert.match(modelOptionsCommand('deep','',env),/사고 large/)
  assert.match(modelOptionsCommand('effort','server',env),/사고 server/)
  assert.equal(await run(),'server')
})

test('actual server slots take precedence over configured concurrency in both directions',async t=>{
  const {env} = fixture(t)
  const profile = managedRuntime(env)
  const discover = (slots,concurrency)=>discoverModel({...profile,concurrency},{request:async name=>{
    assert.equal(name,'model.props')
    return {...profile,concurrency:slots??concurrency}
  }})
  assert.equal((await discover(4,1)).concurrency,4)
  assert.equal((await discover(4,1)).parallelSummary,true)
  assert.equal((await discover(1,4)).parallelSummary,false)
  assert.equal((await discover(undefined,3)).concurrency,3)
})

test('both switchable engines use their own reasoning transport for auxiliary calls',t=>{
  const {env,write} = fixture(t)
  const config = loadConfig({})
  config.default = 'qwen4'
  const c = config.models.qwen4.connector
  c.engine = 'splash'
  write(config)
  const splash = managedRuntime({...env,QWEN4_SPLASH_CONCURRENCY:'5'})
  assert.equal(splash.concurrency,5)
  assert.equal(auxiliaryRequest(20,0,splash).effort,null)
  c.engine = 'llama'
  write(config)
  const llama = managedRuntime(env)
  assert.equal(llama.concurrency,1)
  assert.deepEqual(auxiliaryRequest(20,0,llama),{model:c.alias,stream:false,max_tokens:20,temperature:0,
    role:'helper',effort:null})
})

test('launcher pins ID, socket, reasoning and discovered slots without starting a server',
  {skip:process.platform!=='darwin'}, t=>{
  const {state,file} = fixture(t)
  const cwd = realpathSync(state)
  mkdirSync(join(cwd,'.agent/cli'),{recursive:true})
  const script = `
    import assert from 'node:assert/strict'
    const {gateway}=await import(${JSON.stringify(new URL('../../model/gateway/client.mjs',import.meta.url).href)})
    gateway().request=async(name,body)=>{
      assert.equal(name,'model.props')
      assert.equal(body.model,'sample')
      return {id:'sample',name:'sample',engine:'llama',context:8192,concurrency:4}
    }
    process.execve = (_,argv,env)=>{
      assert.equal(argv[argv.indexOf('--model')+1],'sample')
      assert.equal(env.OPENAI_MODEL,'sample')
      assert.equal(env.OPENAI_BASE_URL,undefined)
      assert.equal(env.QWEN4_MODEL_SOCKET,'model.sock')
      assert.equal(env.QWEN4_MANAGED_MODEL,'sample')
      assert.equal(env.QWEN4_MODEL_CONCURRENCY,'4')
      assert.equal(env.QWEN4_PARALLEL_SUMMARY,'1')
      assert.equal(env.QWEN4_SERVER_CONTEXT,'8192')
      assert.equal(JSON.parse(env.QWEN4_MODEL_OPTIONS).thinking,'large')
      console.log(env.QWEN4_MODEL_PROFILE)
    }
    await import(${JSON.stringify(new URL('../../core/launch.mjs',import.meta.url).href)})
  `
  const raw = execFileSync(process.execPath,['--input-type=module','-e',script,'launch','-p','테스트'],{
    cwd,encoding:'utf8',env:{PATH:process.env.PATH,HOME:cwd,QWEN4_WORKSPACE:cwd,QWEN4_MODELS_FILE:file,
      TMPDIR:join(cwd,'tmp'),AGENT_BUILD_DIR:join(cwd,'build')}
  })
  const {id,reasoning} = JSON.parse(raw)
  assert.equal(id,'sample')
  assert.deepEqual(reasoning,cases.base.models.sample.reasoning)
})
