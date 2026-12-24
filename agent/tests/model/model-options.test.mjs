import {prepare} from '../../model/gateway/engines.mjs'
// Exercise both ends of the custom input budget without a live tokenizer.
async function adapt(body,url,headers,signal,env,send){
  await localModelRequest(body,env)
  const engine=env.QWEN4_ENGINE
  const p={engine,alias:body.model,context:Number(env.QWEN4_SERVER_CONTEXT),
    reasoning:{transport:engine==='splash'?'openai-effort':'enable-thinking'}}
  const {stream,stream_options,...result}=await prepare(body,p,async(path,data)=>{
    const response=await send(url+path.slice(3),{body:JSON.stringify(data),signal,headers})
    return (await response.json()).input_tokens
  })
  for(const key of Object.keys(body))delete body[key]
  Object.assign(body,result)
}
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {initializeModelOptions, localModelRequest, modelOptionsCommand, summaryOutputLimit, withBackgroundSummary} from '../../model/model-options.mjs'

function session(t) {
  const state = mkdtempSync(join(tmpdir(), 'qwen-inference-'))
  t.after(() => rmSync(state, {recursive:true, force:true}))
  const env = {QWEN4_STATE_DIR:state,QWEN4_MANAGED_MODEL:'qwen4',QWEN4_ENGINE:'llama'}
  initializeModelOptions(32768, state, env)
  return env
}

test('live model options validate atomically, save per project and reset independently', t => {
  const env = session(t)
  const command = text => modelOptionsCommand('options', text, env)
  const mode = (name, args = '') => modelOptionsCommand(name, args, env)
  assert.match(command(''), /속도 deep · 사고 xhigh · 사고 예산 2048\n입력 24,576.*출력 8,192/)
  assert.match(mode('fast'), /속도 fast.*사고 off/)
  assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '4096')
  assert.match(mode('deep'), /속도 deep.*사고 high.*2048/)
  assert.match(mode('effort', 'xhigh'), /속도 deep · 사고 xhigh/)
  command('budget 512')
  command('input 20000')
  const before = {...env}
  for (const args of ['', 'off', 'medium', 'high low']) {
    assert.match(mode('effort', args), /현재 사고 · xhigh.*\n사용법 · \/effort low\|high\|xhigh\|server/)
    assert.deepEqual(env, before)
  }
  assert.match(mode('fast','extra'), /사용법 · \/fast/)
  assert.match(command('speed fast'), /\/fast · \/balanced · \/deep/)
  assert.match(command('thinking low'), /\/effort/)
  assert.deepEqual(env, before)
  for (const invalid of ['budget -1','budget 8192','input 26000','output 16000','context 65536']) {
    assert.match(command(invalid), /모델 설정/)
    assert.deepEqual(env, before)
  }
  command('save')
  for (const effort of ['low','high','server']) {
    assert.match(mode('effort', effort), new RegExp('사고 ' + effort + ' · 사고 예산 512'))
    assert.equal(env.QWEN4_MODEL_INPUT_LIMIT, '20000')
  }
  assert.match(mode('balanced'), /속도 balanced.*사고 server/)
  assert.match(command('reset'), /속도 deep · 사고 xhigh/)
  assert.equal(env.QWEN4_MODEL_INPUT_LIMIT, undefined)
  const other = {QWEN4_STATE_DIR:env.QWEN4_STATE_DIR,QWEN4_MANAGED_MODEL:'qwen4',QWEN4_ENGINE:'llama'}
  initializeModelOptions(32768, env.QWEN4_STATE_DIR, other)
  assert.deepEqual(other,before)
  command('context 16384')
  assert.equal(env.QWEN4_AGENT_CONTEXT, '16384')
  assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '4096')
  assert.equal(other.QWEN4_AGENT_CONTEXT, '32768')
})

test('adapter applies reasoning, honors smaller per-call outputs and counts a custom ceiling before inference', async t => {
  const env = session(t)
  const source = {model:'qwen4', messages:[{role:'user',content:'질문'}], tools:[{type:'function',function:{name:'Read'}}]}
  const url='http://127.0.0.1:8123/v1', headers={'Content-Type':'application/json'}
  const signal=new AbortController().signal
  let used=19999, counts=0
  const send = async (path, options) => {
    counts++
    assert.equal(path,url+'/chat/completions/input_tokens')
    assert.equal(options.signal,signal)
    assert.deepEqual(JSON.parse(options.body).tools,source.tools)
    return Response.json({input_tokens:used})
  }
  const prepare = async max => {
    const body={...source,max_completion_tokens:max}
    await adapt(body,url,headers,signal,env,send)
    return body
  }
  const first = await prepare(65536)
  assert.equal(first.max_completion_tokens,8192)
  assert.deepEqual(first.chat_template_kwargs,{enable_thinking:true,reasoning_effort:'xhigh'})
  assert.equal(first.reasoning_budget_tokens,2048)
  assert.equal(counts,0)
  modelOptionsCommand('deep','',env)
  let r=await prepare(128)
  assert.deepEqual(r.chat_template_kwargs,{enable_thinking:true,reasoning_effort:'high'})
  assert.equal(r.reasoning_format,'deepseek')
  assert.equal(r.reasoning_budget_tokens,127)
  modelOptionsCommand('options','input 20000',env)
  await prepare(8192)
  used=20001
  await assert.rejects(prepare(8192),/20001 tokens > 20000/)
  modelOptionsCommand('options','input auto',env)
  modelOptionsCommand('options','context 16384',env)
  await assert.rejects(prepare(8192),/20001 tokens > 12288/)
  modelOptionsCommand('fast','',env)
  used=10
  r=await prepare(8192)
  assert.deepEqual(r.chat_template_kwargs,{enable_thinking:false,reasoning_effort:'off'})
  assert.equal(r.max_completion_tokens,4096)
  assert.equal(counts,4)
})

test('Splash uses its effort, budget and tokenizer API for the same CLI settings', async t => {
  const env = session(t)
  env.QWEN4_ENGINE = 'splash'
  modelOptionsCommand('options', 'input 200', env)
  const send = async (path, {body}) => {
    assert.equal(path, 'http://local/v1/chat/completions/count_tokens')
    assert.equal(JSON.parse(body).model, 'qwen4')
    return Response.json({input_tokens:160})
  }
  const request = async () => {
    const body = {model:'qwen4', max_completion_tokens:64}
    await adapt(body, 'http://local/v1', {}, undefined, env, send)
    return body
  }
  assert.deepEqual(await request(), {model:'qwen4', max_completion_tokens:64, reasoning_effort:'xhigh', thinking_token_budget:63})
  modelOptionsCommand('fast', '', env)
  assert.equal((await request()).reasoning_effort, 'none')
  modelOptionsCommand('balanced', '', env)
  assert.deepEqual(await request(), {model:'qwen4', max_completion_tokens:64})
  modelOptionsCommand('options', 'input 150', env)
  await assert.rejects(request(), /160 tokens > 150/)
})

test('500k summary uses up to ten percent, stays within remaining space and leaves ordinary requests alone', async t => {
  const env = session(t)
  env.QWEN4_ENGINE = 'splash'
  initializeModelOptions(500000, env.QWEN4_STATE_DIR, env)
  assert.equal(summaryOutputLimit(32768), 3276)
  assert.match(modelOptionsCommand('options','',env), /요약 출력 상한 50,000토큰/)
  const request = async (length = 16) => {
    const body = {model:'qwen4', messages:[{role:'user',content:'가'.repeat(length)}], max_completion_tokens:90000}
    await adapt(body, 'http://local/v1', {}, undefined, env, async path => {
      assert.equal(path, 'http://local/v1/chat/completions/count_tokens')
      return Response.json({input_tokens:475000})
    })
    return body
  }
  const [summary, normal, full] = await Promise.all([
    withBackgroundSummary(() => request()), request(), withBackgroundSummary(() => request(150000)),
  ])
  assert.equal(summary.max_completion_tokens,50000)
  assert.equal(summary.reasoning_effort,'none')
  assert.equal(normal.max_completion_tokens,81920)
  assert.equal(normal.reasoning_effort,'xhigh')
  assert.equal(full.max_completion_tokens,25000)
})

test('a simultaneous Splash summary disables only its own reasoning', async t => {
  const env = session(t)
  env.QWEN4_ENGINE = 'splash'
  async function prepare(limit) {
    await new Promise(resolve => setImmediate(resolve))
    const body = {model:'qwen4', max_completion_tokens:limit}
    await adapt(body, 'http://local/v1', {}, undefined, env)
    return body
  }
  const [summary, main] = await Promise.all([
    withBackgroundSummary(() => prepare(1024)), prepare(8192),
  ])
  assert.equal(summary.reasoning_effort, 'none')
  assert.equal(summary.max_completion_tokens, 1024)
  assert.equal(summary.thinking_token_budget, undefined)
  assert.equal(main.reasoning_effort, 'xhigh')
  assert.equal(main.thinking_token_budget, 2048)
})

test('large managed windows reserve up to 81920, retaining fast mode, small windows and custom profiles', t => {
  const env = session(t)
  for (const engine of ['splash','llama','openai-local']) {
    env.QWEN4_ENGINE = engine
    env.QWEN4_RUNTIME = '{}'
    initializeModelOptions(500000, env.QWEN4_STATE_DIR, env)
    if (engine === 'openai-local') {
      assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '8192')
      continue
    }
    const command = arg => modelOptionsCommand('options',arg,env)
    assert.match(command(''), /입력 418,080.*출력 81,920/)
    modelOptionsCommand('fast','',env)
    assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '4096')
    modelOptionsCommand('deep','',env)
    assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, '81920')
    assert.match(command('context 65536'), /출력 16,384/)
    assert.match(command('context auto'), /출력 81,920/)
    assert.match(command('output 16384'), /출력 16,384/)
    assert.match(command('output auto'), /출력 81,920/)
  }
})

test('a saved input budget survives the increase in automatic output size', t => {
  const env = session(t)
  env.QWEN4_ENGINE = 'splash'
  initializeModelOptions(500000, env.QWEN4_STATE_DIR, env)
  modelOptionsCommand('options','input 450000',env)
  modelOptionsCommand('options','save',env)
  initializeModelOptions(500000, env.QWEN4_STATE_DIR, env)
  assert.equal(env.QWEN4_MODEL_INPUT_LIMIT,'450000')
  assert.equal(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,'50000')
  assert.match(modelOptionsCommand('options','output 81920',env),/모델 설정/)
  assert.match(modelOptionsCommand('options','input auto',env),/출력 81,920/)
})

test('obsolete saved thinking reports once and restores startup settings',t=>{
  const env = session(t)
  writeFileSync(join(env.QWEN4_STATE_DIR,'model-options.json'),'{"thinking":"medium"}')
  const errors = t.mock.method(console,'error',()=>{})
  initializeModelOptions(32768,env.QWEN4_STATE_DIR,env)
  assert.equal(errors.mock.callCount(),1)
  assert.match(errors.mock.calls[0].arguments[0],/기본값.*사고 모드/)
  assert.match(modelOptionsCommand('options','',env),/속도 deep · 사고 xhigh · 사고 예산 2048/)
})
