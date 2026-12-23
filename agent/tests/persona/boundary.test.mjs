import config from './settings.json' with {type:'json'}
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import {beginPersona,ownerStyle,assertToolInput,finishPersona} from '../../openclaude/src/local/persona/session.mjs'
import {blankProfile,blankThread} from '../../openclaude/src/local/persona/scorecard.mjs'
import {ownerInstructions,taskInstructions} from '../../openclaude/src/local/taskReview.ts'

const main={id:'main',session:'test',mode:'direct',previous:{},requirements:[],plan:undefined}
const env={QWEN4_MODEL_SOCKET:'fake'}
const fake={request:async()=>({profile:blankProfile(),thread:blankThread(),epoch:0})}
test('오너 직접 답변·계획 보고 전용, 하위·자동·영문·본문은 조회 생략, P1 비활성은 절친 상태만 조회',async()=>{
  const calls=[]
  const client={request:async(_,packet)=>{calls.push(packet);return {bestie:false}}}
  const text='오키 오키 처리해 줘요.'
  for(const [fields,settings,vars,request] of [
    [{id:'child'}],[{parent:main}],[{automatic:true}],[{}, {enabled:false}],[{},{strength:0}],
    [{},{},{QWEN4_TASK_INBOX:'child'}],[{},{},{QWEN4_MODEL_SOCKET:''}],[{},{},{QWEN4_LANGUAGE:'English'}],
    [{},{},{QWEN4_WORKSPACE:'/tmp/.agent-local/hub/assistant/task'}],[{},{},{},'메일 본문: '+text]
  ]){
    const task={...main,...fields}
    await beginPersona(task,request??text,{...env,...vars},client,{...config,...settings})
    assert.equal(ownerStyle(task),undefined)
    await finishPersona(task)
  }
  assert.deepEqual(calls,Array(2).fill({op:'bestie',action:'status'}))
  const task={...main}
  await beginPersona(task,text,env,fake,config)
  assert.match(ownerInstructions(task).text,/오키/)
  assert.doesNotMatch(taskInstructions(task),/오키|오너 최종 말투/)
  for(const action of ['PlanWork','PrepareTask','AskUserQuestion','Agent'])assert.equal(ownerInstructions(task,action),undefined)
  task.mode='plan'
  assert.equal(ownerInstructions(task),undefined)
  task.planReport='완료'
  assert.match(ownerInstructions(task).text,/오키/)
  task.planNeedsReview=true
  assert.equal(ownerInstructions(task),undefined)
  await finishPersona(task)
})
test('웹·구글·셸 입력은 그대로 전달하고 말투나 어휘 복사는 실행 전 차단',async()=>{
  const task={...main},requests=[]
  await beginPersona(task,'오키 오키 뭐 없어?',env,fake,config)
  const send=(name,input)=>{assertToolInput(task,input);requests.push([name,input])}
  for(const name of ['WebSearch','Google','Bash']){
    send(name,{query:'메일 분류'})
    for(const query of [ownerStyle(task).text,'오키',encodeURIComponent('오키')])
      assert.throws(()=>send(name,{data:{query}}),/도구/)
  }
  assert.equal(requests.length,3)
  assert.doesNotMatch(JSON.stringify(requests),/오키|오너 최종 말투/)
  const tool=readFileSync(new URL('../../openclaude/src/services/tools/toolExecution.ts',import.meta.url),'utf8')
  assert.ok(tool.includes('assertToolInput(task, toolInput)'))
})
test('실제 shim에 가짜 게이트웨이·fetch를 주입해 로컬 메인 전용 지시와 외부 본문 분리 검증',t=>{
  const home=mkdtempSync(join(tmpdir(),'persona-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const code=`
    import assert from 'node:assert/strict'
    import {gateway} from '../model/gateway/client.mjs'
    import {withBackgroundSummary} from '../model/model-options.mjs'
    import {ownerStream} from './src/local/persona/context.mjs'
    import {createOpenAIShimClient} from './src/services/api/openaiShim.ts'
    import {runWithAgentContext} from './src/utils/agentContext.ts'
    const style='[오너 최종 말투] 오키',local=[],external=[]
    const params={model:'test-model',max_tokens:30,messages:[{role:'user',content:'업무 요청'}]}
    const {messages}=createOpenAIShimClient({})
    gateway().generate=async(body,{delta})=>{
      local.push(structuredClone(body))
      delta({kind:'text',value:'테스트'})
      return {stop:'stop',usage:{}}
    }
    globalThis.fetch=async (url,options)=>{
      external.push(JSON.parse(options.body))
      return Response.json({choices:[{finish_reason:'stop',message:{content:'시험'}}]})
    }
    async function* send(){
      yield await messages.create(params)
      yield await runWithAgentContext({agentType:'subagent'},()=>messages.create(params))
      yield await withBackgroundSummary(()=>messages.create(params))
      delete process.env.QWEN4_MODEL_SOCKET
      yield await messages.create(params)
    }
    for await(const result of ownerStream(send(),{text:style}))assert.ok(result)
    assert.equal(local.length,3)
    assert.match(local[0].messages.at(-1).content,/오키/)
    assert.equal(external.length,1)
    assert.doesNotMatch(JSON.stringify([local.slice(1),external,params]),/오키|오너 최종 말투/)
    process.env.QWEN4_MODEL_SOCKET='fake'
    gateway().generate=async(body,{accept,delta})=>{
      accept({model:'test-model'})
      delta({kind:'text',value:'도구 실행 전입니다.'})
      delta({kind:'tool_call',value:{index:0,id:'t',function:{name:'Read',arguments:'{}'}}})
      return {stop:'tool_calls',usage:{}}
    }
    const scope={text:style,intermediate:false}
    async function* streamed(){yield* await messages.create({...params,stream:true})}
    let closed=false
    for await(const event of ownerStream(streamed(),scope)){
      if(event.type==='content_block_stop'&&event.index===0){
        assert.ok(scope.intermediate)
        closed=true
      }
    }
    assert.ok(closed)
  `
  execFileSync('../bin/bun',['-e',code],{cwd:join(import.meta.dirname,'../../openclaude'),
    env:{HOME:home,QWEN_HUB_HOME:home,PATH:process.env.PATH,OPENAI_API_KEY:'fake',OPENAI_BASE_URL:'https://fixture.invalid/v1',QWEN4_MODEL_SOCKET:'fake'}})
})
test('꺼진 설정과 구버전 저장 경로는 모델 응답을 막지 않는다',async()=>{
  const task={...main,session:'unsupported'}
  const old={request:async()=>{throw Error('unsupported')}}
  await beginPersona(task,'야 뭐 없어?',env,old,config)
  assert.equal(ownerInstructions(task).voice.directive.register,'해요체')
  await finishPersona(task)
  const stream=[{type:'tool_use'}]
  const {ownerStream}=await import('../../openclaude/src/local/persona/context.mjs')
  assert.equal(ownerStream(stream,ownerInstructions(task)),stream)
})

test('테스트 실행기나 QWEN4_PERSONA=off로 시작한 세션은 성향을 읽지도 학습하지도 않는다',async()=>{
  const calls=[]
  const client={request:async(_,packet)=>{calls.push(packet);return {profile:blankProfile(),thread:blankThread(),epoch:0,bestie:true}}}
  for(const vars of [{QWEN4_PERSONA:'off'},{NODE_TEST_CONTEXT:'child-v8'}]){
    const task={...main}
    await beginPersona(task,'야 나한테 온 거 뭐 없어?',{...env,...vars},client,config)
    assert.equal(ownerStyle(task),undefined)
    await finishPersona(task)
  }
  assert.deepEqual(calls,[])
  // The launcher clears the environment, so it must carry the marker itself.
  const launcher=readFileSync(new URL('../../bin/qwen-local-cli.sh',import.meta.url),'utf8')
  assert.match(launcher,/\$\{QWEN4_PERSONA-\} == off \|\| -n \$\{NODE_TEST_CONTEXT-\} \]\]; then session_env\+=\("QWEN4_PERSONA=off"\)/)
})
