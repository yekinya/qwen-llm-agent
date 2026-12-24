import config from './settings.json' with {type:'json'}
import {mkdtempSync,readFileSync,writeFileSync,rmSync,statSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import {command} from '../../tools/persona/cli.mjs'
import {loadConfig,validateConfig} from '../../openclaude/src/local/persona/config.mjs'
import {extractSignals} from '../../openclaude/src/local/persona/signals.mjs'
import {blankProfile,blankThread} from '../../openclaude/src/local/persona/scorecard.mjs'
import {openStore,personaRequest,threadId} from '../../openclaude/src/local/persona/store.mjs'
import {beginPersona,finishPersona,ownerStyle} from '../../openclaude/src/local/persona/session.mjs'

const id=threadId('테스트')
const signal=extractSignals('오키 오키 반드시 맞춰 주세요.')
const packet={op:'commit',id,signal,turn:1,epoch:0,stats:{reviews:2,calls:1,elapsedMs:20}}
function temp(t){
  const root=mkdtempSync(join(tmpdir(),'persona-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}
test('고정 필드만 0600 저장, 손상 시 독립 복구, 재개, 재전송과 초기화 전 요청 거부',t=>{
  const root=temp(t),store=openStore(root)
  const base=join(root,'persona.json'),file=join(root,'persona/threads',id+'.json')
  const bad={...signal,text:'원문 유출',axes:{...signal.axes,debug:'원문 유출'},lexicon:{오키:2,홍길동:3,병신:2,상사:10,삼성전자:2,오키9:3}}
  store.begin(id,bad.axes,config)
  assert.equal(store.latest().profile.samples,0)
  assert.equal(store.latest().thread.turn,1)
  assert.ok(store.commit({...packet,signal:bad},config).saved)
  assert.ok(!store.commit(packet,config).saved)
  assert.equal(statSync(root).mode&0o777,0o700)
  for(const path of [base,file,join(root,'persona/voice.json')]){
    assert.equal(statSync(path).mode&0o777,0o600)
    assert.doesNotMatch(readFileSync(path,'utf8'),/원문|홍길동|병신|상사|전자|오키9|맞춰|반드시|signal|text|debug/)
  }
  const reloaded=openStore(root)
  assert.deepEqual(reloaded.load(id).profile.lexicon,{오키:2})
  assert.equal(reloaded.load(id).thread.turn,1)
  reloaded.begin(id,signal.axes,config)
  assert.ok(reloaded.commit({...packet,turn:2},config).saved)
  assert.equal(store.load(id).thread.states.JP.phase,'강화')
  writeFileSync(base,'{')
  writeFileSync(file,'{"states":{}}')
  assert.deepEqual(store.load(id),{profile:blankProfile(),thread:blankThread(),epoch:0})
  store.begin(id,signal.axes,config)
  assert.ok(store.commit(packet,config).saved)
  store.reset()
  assert.ok(!store.commit(packet,config).saved)
  assert.equal(store.latest().profile.samples,0)
  assert.equal(store.latest().stats.calls,0)
  assert.equal(readdirSync(join(root,'persona/threads')).length,0)
})
test('프로필 공유, 스레드 격리, 학습 끄기·고정 시 이력 유지, 어휘 최대 40개',t=>{
  const root=temp(t),store=openStore(root),other=threadId('다른 작업')
  const words=JSON.parse(readFileSync(new URL('../../defaults/persona/lexicon.json',import.meta.url))).expressions
  store.begin(id,signal.axes,config)
  store.begin(other,signal.axes,config)
  store.commit({...packet,signal:{...signal,lexicon:Object.fromEntries(words.map(w=>[w,1]))}},config)
  store.commit({...packet,id:other},config)
  assert.equal(store.load(id).profile.samples,2)
  assert.equal(store.load(id).thread.turn,1)
  assert.equal(Object.keys(store.load(id).profile.lexicon).length,40)
  store.begin(id,signal.axes,{...config,pin:'ENTP'})
  store.commit({...packet,turn:2},{...config,pin:'ENTP'})
  store.commit({...packet,turn:2},{...config,learn:false})
  assert.equal(store.load(id).profile.samples,2)
  assert.equal(store.load(id).thread.turn,2)
})
test('등록 세션만 로컬 점수카드를 갱신하고 임의 경로·리셋·비활성화는 거부',t=>{
  const root=temp(t)
  for(const kind of ['hub','admin','status','tool'])assert.throws(()=>personaRequest(kind,packet,root,config))
  assert.throws(()=>personaRequest('session',{op:'begin',id:'../x'},root,config))
  assert.throws(()=>personaRequest('session',{op:'reset'},root,config))
  assert.throws(()=>personaRequest('session',packet,root,{...config,enabled:false}))
  personaRequest('session',{op:'begin',id,axes:signal.axes},root,config)
  assert.equal(personaRequest('session',packet,root,config).saved,true)
  const sb=readFileSync(new URL('../../sandbox/model.sb',import.meta.url),'utf8')
  assert.match(sb,/deny file-read\* file-write\* file-link\s+\(literal [^\n]*persona\.json[^\n]*\n\s*\(subpath [^\n]*persona"/)
})
test('명령 설정·검증, 점수·구간·보정 비율, 초기화',t=>{
  const root=temp(t),path=join(root,'settings.json')
  writeFileSync(path,JSON.stringify(config))
  const cmd=(...args)=>command(args,path,root)
  for(const overrides of [{enabled:1},{strength:-.1},{pin:'ABCD'},{dialect:'high'},{unknown:true},
    {voice:{...config.voice,timeoutMs:0}},{dynamics:{...config.dynamics,variation:.09}}])
    assert.throws(()=>validateConfig({...config,...overrides}))
  assert.throws(()=>cmd('pin','ENTX'))
  cmd('off')
  assert.equal(loadConfig(path).enabled,false)
  cmd('on')
  cmd('pin','intp')
  assert.equal(loadConfig(path).pin,'INTP')
  cmd('unpin')
  assert.equal(loadConfig(path).pin,null)
  openStore(root).begin(id,signal.axes,config)
  openStore(root).commit(packet,config)
  const result=cmd('status')
  for(const item of ['E/I','격식','사투리','오키','기본','50.0%'])assert.ok(result.includes(item))
  cmd('reset')
  assert.match(cmd('status'),/표본 0개/)
})
test('원문 없이 한 턴 한 번만 갱신하고 이어 열 때 강도와 변주를 복원',async t=>{
  const root=temp(t),packets=[]
  const client={request:async(name,body)=>{
    assert.equal(name,'persona.state')
    packets.push(body)
    return personaRequest('session',body,root,config)
  }}
  const env={QWEN4_MODEL_SOCKET:'fixture'}
  const slots=[]
  for(let i=0;i<3;i++){
    const task={id:'main',session:'테스트',mode:'direct'}
    await beginPersona(task,'새 메일을 반드시 확인해 주세요.',env,client,config)
    const voice=ownerStyle(task).voice
    slots.push(voice.directive.variation)
    voice.record({calls:1,elapsedMs:6})
    assert.equal(ownerStyle(task).voice,voice)
    await finishPersona(task)
    await finishPersona(task)
  }
  assert.notEqual(slots[0],slots[1])
  assert.equal(packets.length,6)
  assert.doesNotMatch(JSON.stringify(packets),/반드시|새 메일|테스트|말투|원문/)
  const {thread,stats}=openStore(root).latest()
  assert.equal(thread.states.JP.intensity.toFixed(2),'1.35')
  assert.deepEqual(stats,{reviews:3,calls:3,elapsedMs:18})
})
test('호출 사이 학습을 꺼도 세션 메모리는 이어지고 저장소의 축과 어휘는 바뀌지 않는다',async t=>{
  const root=temp(t),settings={...config,learn:false}
  const client={request:async(name,body)=>personaRequest('session',body,root,settings)}
  const phases=[]
  for(let i=0;i<4;i++){
    const task={id:'main',mode:'direct',session:'memory'}
    await beginPersona(task,'오키 기한을 반드시 지켜 주십시오.',{QWEN4_MODEL_SOCKET:'fake'},client,settings)
    const v=ownerStyle(task).voice
    phases.push(v.directive.colloquial)
    v.record({calls:0,elapsedMs:1})
    await finishPersona(task)
  }
  assert.deepEqual(phases,[0,0,0,1])
  assert.deepEqual(openStore(root).latest(),{profile:blankProfile(),thread:blankThread(),stats:{calls:0,reviews:4,elapsedMs:4}})
})
test('오너 등록·삭제·목록, 금지어와 개수·길이 제한',t=>{
  const root=temp(t),path=join(root,'config.json')
  writeFileSync(path,JSON.stringify(config))
  const word=(...args)=>command(['word',...args],path,root)
  word('add','반가워라')
  assert.equal(word('list'),'반가워라')
  word('add','이거지 이거')
  word('remove','이거지 이거')
  for(const invalid of ['','ㅅㅂ','바 보','바보','오키1','가'.repeat(13)])assert.throws(()=>word('add',invalid))
  for(let i=0;i<39;i++)word('add','표현'+String.fromCharCode(0xac00+i))
  assert.throws(()=>word('add','다른표현'))
  word('remove','반가워라')
  assert.doesNotMatch(word('list'),/반가워라/)
})
