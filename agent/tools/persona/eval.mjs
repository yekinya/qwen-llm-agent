// Owner-run only. All records, state and settings are synthetic.
import {Client,gateway,gatewayResponse} from '../../model/gateway/client.mjs'
import {auxiliaryRequest} from '../../model/model-runtime.mjs'
import {reviewKorean,writingPolicy} from '../../openclaude/src/local/koreanReview.mjs'
import config from '../../tests/persona/settings.json' with {type:'json'}
import {instruction} from '../../openclaude/src/local/persona/directive.mjs'
import fixtures from '../../tests/persona/dialogues.json' with {type:'json'}
import {messages,syntheticStyle,verify,tone} from './evaluation.mjs'

const admin=new Client({kind:'admin'})
async function run(fixture,d,on,base){
  const start=performance.now()
  const body={...auxiliaryRequest(640,0),role:'main',messages:messages(fixture,on?d:base,writingPolicy)}
  const response=await gatewayResponse(body,AbortSignal.timeout(120000))
  const raw=(await response.json()).choices[0].message.content
  let calls=0
  const styleOn=on?d:base
  const voice=styleOn&&!fixture.artifact?{directive:styleOn,...config.voice,record:m=>{calls+=m.calls}}:undefined
  const text=await reviewKorean(raw,{request:fixture.turns.at(-1),voice})
  const facts=verify(text,fixture),style=tone(text,fixture,d)
  if(!Object.values(facts).every(Boolean)||on&&!style.말투)process.exitCode=1
  return {text,metrics:{...facts,...style,보정호출:calls,소요ms:Math.round(performance.now()-start)}}
}
const escape=s=>s.replace(/[\p{Cc}\p{Cf}]/gu,c=>c==='\n'?'<br>':' ').replaceAll('|','\\|')
try{
  await admin.request('model.control',{action:'register',pid:process.pid})
  admin.close()
  const history=new Map()
  for(const fixture of fixtures){
    const d=syntheticStyle(fixture,config,history)
    const base=fixture.bestie?syntheticStyle({...fixture,bestie:false},config):null
    console.log('\n## '+fixture.name+'\n'+(fixture.artifact?'산출물 본문 · 말투 지시 생략':instruction(d)))
    const off=await run(fixture,d,false,base),on=await run(fixture,d,true)
    console.log('| 끔 | 켬 |\n|---|---|\n| '+escape(off.text)+' | '+escape(on.text)+' |')
    console.table({끔:off.metrics,켬:on.metrics})
  }
}finally{
  admin.close()
  gateway().close()
}
