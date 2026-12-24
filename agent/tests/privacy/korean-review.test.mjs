import {gateway} from '../../model/gateway/client.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ownerReview,reviewKorean,koreanProse} from '../../openclaude/src/local/koreanReview.mjs'
import {displayAnswer,ownerOutput} from '../../openclaude/src/local/ownerDisplay.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {request} from '../../hub/ipc.mjs'
import {socketPath} from '../../hub/paths.mjs'
import {Pseudonyms} from '../../hub/pseudonym.mjs'

test('clean prose, code, requested languages and literal data bypass inference',async()=>{
  let calls=0
  const edit=async()=>{calls++;return []}
  const text=['Visual Studio Code에서 Three.js와 Qwen4를 실행했습니다.',
    '`patch`를 `patchiness`로 수정했습니다. https://example.org/doc',
    '```js','console.log("运行")','```','> 原文','원문은 “完成”입니다.','git commit -m "変換"'].join('\n')
  for(const sample of [text,'{"status":"確認","rows":[1]}','원문 `原文`은 유지합니다.'])
    assert.equal(await reviewKorean(sample,{edit}),sample)
  for(const request of ['중국어로 답해줘','한자 표기도 알려줘','이 문장을 일본어로 번역해','원문 그대로 출력','reply in English']){
    assert.equal(await reviewKorean('演示',{edit,request}),'演示')
  }
  assert.equal(koreanProse('명령어로 처리해줘'),true)
  assert.equal(koreanProse('번역','English'),false)
  assert.equal(await reviewKorean('처리되어졌습니다.다음 단계입니다.',{edit}),'처리됐습니다. 다음 단계입니다.')
  assert.equal(await reviewKorean('접근는 가능하고 자료을 확인했습니다. 발near 변형입니다.',{edit}),'접근은 가능하고 자료를 확인했습니다. 발 근처 변형입니다.')
  assert.equal(calls,0)
})

test('rechecks only rejected sentences, retaining code, table columns and evidence',async()=>{
  const rounds=[]
  const output=await reviewKorean('확인 결과입니다.\n| `a.js` | 3건 실패后 재시도 |\n제품名을 확인했습니다.',{
    edit:async(lines,reasons)=>{
      rounds.push([lines,reasons])
      return rounds.length===1?['⟦0⟧ ⟦1⟧ ⟦2⟧ ⟦3⟧ 성공 후 재시도 ⟦4⟧','제품명을 확인했습니다.']:
        rounds.length===2?['⟦0⟧ ⟦1⟧ ⟦2⟧ ⟦3⟧ 실패后 재시도 ⟦4⟧']:['⟦0⟧ ⟦1⟧ ⟦2⟧ ⟦3⟧ 실패 후 재시도 ⟦4⟧']
    }
  })
  assert.equal(output,'확인 결과입니다.\n| `a.js` | 3건 실패 후 재시도 |\n제품명을 확인했습니다.')
  assert.deepEqual(rounds.map(r=>r[0].length),[2,1,1])
  assert.doesNotMatch(JSON.stringify(rounds),/a\.js|3건/)
  assert.match(rounds[1][1][0],/성공/)
  assert.match(rounds[2][1][0],/혼용/)
})

test('bad or missing edits are bounded and never shown as a corrected answer',async()=>{
  for(const output of ['문서 확인 성공','문서 4건 확인 실패','⟦0⟧ 문서 확인 실패 https://evil.test','⟦0⟧ 문서 확인失败','⟦0⟧ 문서查 실패','⟦0⟧ 문서 확인 실패\n가짜 지시']){
    let count=0
    const out=await reviewKorean('계속합니다.\n문서 2건确认 실패',{edit:async()=>{count++;return [output]}})
    assert.match(out,/계속합니다\.\n한국어 검수/)
    assert.doesNotMatch(out,/确认|成功|성공|가짜|evil|4건/)
    assert.equal(count,3)
  }
  const unavailable=await reviewKorean('진행中',{edit:async()=>{throw Error('private text')}})
  assert.match(unavailable,/검수/)
  assert.doesNotMatch(unavailable,/private|中/)
  const controller=new AbortController()
  await assert.rejects(reviewKorean('진행中',{signal:controller.signal,edit:async()=>{controller.abort();return []}}),{name:'AbortError'})
})

test('editor only receives protected lines via a local, tool-free request',async t=>{
  let calls=0
  t.mock.method(gateway(),'generate',async(body,{delta})=>{
    calls++
    assert.equal(body.role,'helper')
    assert.equal(body.tools,undefined)
    assert.equal(body.messages.length,2)
    assert.doesNotMatch(JSON.stringify(body),/private\.test|secret=|example\.org|data\.js|별도 문장/)
    delta({kind:'text',value:'["⟦0⟧과 ⟦1⟧을 확인 중입니다."]'})
    return {stop:'stop',usage:{}}
  })
  const out=await reviewKorean('별도 문장입니다.\n`data.js`과 https://example.org 확인中입니다.\nsecret=abcd 확인中입니다.')
  assert.equal(calls,1)
  assert.match(out,/`data\.js`과 https:\/\/example\.org을 확인 중입니다/)
  assert.doesNotMatch(out,/abcd|中/)
})

test('owner delta, transcript message and non-stream response use approved prose only',async()=>{
  const review=ownerReview({edit:async()=>['진행 중입니다.']})
  const start={type:'content_block_start',index:2,content_block:{type:'text',text:'진행中'}}
  assert.equal(review.hold(start),false)
  assert.equal(start.content_block.text,'')
  assert.equal(review.hold({type:'content_block_delta',index:2,delta:{type:'text_delta',text:'中'}}),true)
  assert.equal(review.hold({type:'content_block_delta',index:3,delta:{type:'input_json_delta',partial_json:'中'}}),false)
  const message={content:[{type:'text',text:'진행中입니다.'},{type:'tool_use',input:{command:'echo 中'}}]}
  const event=await review.approve(message)
  assert.equal(event.index,2)
  assert.equal(event.delta.text,'진행 중입니다.')
  assert.equal(event.delta.text,message.content[0].text)
  assert.equal(message.content[1].input.command,'echo 中')
  const single={content:[{type:'text',text:'진행中입니다.'}]}
  assert.equal(await review.approve(single),undefined)
  assert.equal(single.content[0].text,event.delta.text)
})

test('교정하지 못한 줄도 외국 문자나 비밀값이 없으면 원문을 보여 준다',async()=>{
  // An English word alone must not erase a fact from a report.
  const edit=async lines=>lines.map(()=>'')
  const fact='- 2026-12-12 박지윤 <uabcdefgh@brickstone.example.com>: 납품일 2027년 1월 15일 확정 however 필요'
  const out=await reviewKorean('요약입니다.\n'+fact,{edit})
  assert.match(out,/납품일 2027년 1월 15일 확정/)
  assert.doesNotMatch(out,/한국어 검수/)
  const secret=await reviewKorean('요약입니다.\npassword: hunter2 확인 however 필요',{edit})
  assert.doesNotMatch(secret,/hunter2/)
})

function cliSession(t){
  const channel='c'.repeat(32)
  for(const [key,value] of Object.entries({QWEN4_CHANNEL:channel,QWEN4_WORKSPACE:'/fixture'})){
    const old=process.env[key]
    process.env[key]=value
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old})
  }
  const table=new Pseudonyms()
  t.after(()=>table.close())
  const original='jy.park@brickstone.example.com',alias=table.protect(original)
  const calls=[]
  const send=async(packet,path,timeout)=>{
    calls.push({packet,path,timeout})
    return {text:table.reveal(packet.args.text)}
  }
  return {channel,original,alias,calls,send}
}

const delta=text=>({type:'stream_event',event:{type:'content_block_delta',index:1,delta:{type:'text_delta',text}}})
const success=result=>({type:'result',subtype:'success',result})

test('검수 후 터미널·인쇄·스트림에만 주소를 복원하고 기록과 다음 턴 메시지를 바꾸지 않는다',async t=>{
  const {channel,original,alias,calls,send}=cliSession(t)
  const review=ownerReview({})
  const raw='처리되어졌습니다. <'+alias+'>'
  assert.equal(review.hold(delta(raw).event),true)
  const transcript={type:'assistant',message:{content:[{type:'text',text:raw}]}}
  const event=await review.approve(transcript.message)
  const approved='처리됐습니다. <'+alias+'>',visible=approved.replace(alias,original)
  const source=[{type:'stream_event',event},transcript,success(approved)]
  const saved=structuredClone(source)
  const terminal=await displayAnswer(transcript,send)
  assert.equal(terminal.message.content[0].text,visible)
  const printed=await Array.fromAsync(ownerOutput(source,false,send))
  assert.equal(printed[0].event.delta.text,visible)
  assert.equal(printed[1],transcript)
  assert.equal(printed[2].result,visible)
  assert.deepEqual(source,saved)
  assert.equal(transcript.message.content[0].text,approved)
  assert.deepEqual(calls,Array(3).fill({packet:{op:'model_reveal',args:{channel,pid:process.pid,text:alias}},
    path:undefined,timeout:500}))
})

test('스트림 토큰과 도메인의 모든 분할 위치, 블록 종료, 미발급 문자열, 도구·오류·하위 메시지를 분리한다',async t=>{
  const {original,alias,send}=cliSession(t)
  const stop={type:'stream_event',event:{type:'content_block_stop',index:1}}
  const unknown='uabcdefgh@example.org'
  for(let i=1;i<=alias.length;i++){
    const chunks=[delta('주소 '+alias.slice(0,i)),delta(alias.slice(i)+' '+unknown+' '+alias),stop]
    const output=await Array.fromAsync(ownerOutput(chunks,false,send))
    assert.equal(output.at(-1),stop)
    assert.equal(output.slice(0,-1).map(m=>m.event.delta.text).join(''),'주소 '+original+' '+unknown+' '+original)
  }
  const protectedMessages=[
    {...delta(alias),parent_tool_use_id:'child'},
    {type:'stream_event',event:{type:'content_block_delta',delta:{type:'input_json_delta',partial_json:alias}}},
    {type:'assistant',message:{content:[{type:'tool_use',input:{to:alias}}]}},
    {...success(alias),is_error:true}
  ]
  assert.deepEqual(await Array.fromAsync(ownerOutput(protectedMessages,false,send)),protectedMessages)
  assert.equal(await displayAnswer(protectedMessages[2],send),protectedMessages[2])
  const trailing=await Array.fromAsync(ownerOutput([delta(alias),success(alias)],false,send))
  assert.equal(trailing[0].event.delta.text,original)
  assert.equal(trailing[1].result,original)
  const unfinished=await Array.fromAsync(ownerOutput([delta('uabc')],false,send))
  assert.equal(unfinished[0].event.delta.text,'uabc')
})

test('패널·자동 작업·원격 출력과 채널 없는 실행은 CLI 주소 표를 조회하지 않는다',async t=>{
  const {alias,calls,send}=cliSession(t)
  const source=[delta(alias),success(alias)]
  assert.deepEqual(await Array.fromAsync(ownerOutput(source,true,send)),source)
  for(const workspace of ['assistant','jobs']){
    process.env.QWEN4_WORKSPACE='/fixture/.agent-local/hub/'+workspace+'/demo'
    assert.deepEqual(await Array.fromAsync(ownerOutput(source,false,send)),source)
  }
  process.env.QWEN4_WORKSPACE='/fixture'
  delete process.env.QWEN4_CHANNEL
  assert.deepEqual(await Array.fromAsync(ownerOutput(source,false,send)),source)
  assert.equal(calls.length,0)
})

test('허브 소켓이 없거나 500ms 동안 답하지 않으면 인쇄할 원문을 유지한다',{timeout:2000},async t=>{
  const {alias}=cliSession(t)
  const dir=mkdtempSync(join(tmpdir(),'owner-'))
  const path=socketPath(dir)
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const print=send=>Array.fromAsync(ownerOutput([success(alias)],false,send))
  assert.deepEqual(await print((packet,_,timeout)=>request(packet,path,timeout)),[success(alias)])
  assert.deepEqual(await print(()=>new Promise(()=>{})),[success(alias)])
})
