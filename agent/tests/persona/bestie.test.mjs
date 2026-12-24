import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import config from './settings.json' with {type:'json'}
import routes from '../../../config/profile.json' with {type:'json'}
import {bestieLayer} from '../../openclaude/src/local/persona/bestie.mjs'
import {command} from '../../tools/persona/cli.mjs'
import {bestieCommand,beginPersona,finishPersona,ownerStyle,assertToolInput} from '../../openclaude/src/local/persona/session.mjs'
import {openStore,personaRequest} from '../../openclaude/src/local/persona/store.mjs'
import {extractSignals} from '../../openclaude/src/local/persona/signals.mjs'
import {blankProfile,blankThread,advance,variation} from '../../openclaude/src/local/persona/scorecard.mjs'
import {directive,instruction,mismatch} from '../../openclaude/src/local/persona/directive.mjs'
import {reviewKorean} from '../../openclaude/src/local/koreanReview.mjs'

const env={QWEN4_MODEL_SOCKET:'fixture'}
const task=()=>({id:'main',session:'owner',mode:'direct'})
const denied={...config,bestie:{allowed:false,slang:'off'}}
function fixture(t,settings=config){
  const root=mkdtempSync(join(tmpdir(),'bestie-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const path=join(root,'settings.json')
  writeFileSync(path,JSON.stringify(settings))
  const rpc=[]
  const client={request:async(name,packet)=>{
    assert.equal(name,'persona.state')
    rpc.push(packet)
    return personaRequest('session',packet,root,settings)
  }}
  return {root,client,rpc,cmd:(...args)=>command(args,path,root)}
}
test('슬래시와 한글 경로는 실제 등록부에서 같은 로컬 명령에 인자를 넘긴다',t=>{
  const {root}=fixture(t)
  assert.deepEqual(routes.routes.filter(r=>r.command==='bestie').map(r=>r.prefix),['절친모드','절친 모드'])
  const script=[
    "import {qwenCommands,selectQwenRoute} from './src/commands/qwenLocal.ts'",
    "import {gateway} from '../model/gateway/client.mjs'",
    "import assert from 'node:assert/strict'",
    "let state=false",
    "gateway().request=async(name,p)=>{assert.equal(name,'persona.state');if(p.action!=='status')state=p.action==='on';return {bestie:state}}",
    "const {call}=await qwenCommands.find(c=>c.name==='bestie').load()",
    "for(const input of ['/bestie','/bestie on','/bestie','/bestie off','절친모드 켜줘','절친 모드 꺼줘']){",
    "const route=selectQwenRoute(input,qwenCommands,[]);assert.equal(route.target,'/bestie')",
    "console.log((await call(route.input.slice(7).trim())).value)}"
  ].join('\n')
  const out=execFileSync('../bin/bun',['-e',script],{cwd:join(import.meta.dirname,'../../openclaude'),
    env:{HOME:root,QWEN_HUB_HOME:root,PATH:process.env.PATH,QWEN4_ROUTES:JSON.stringify(routes.routes)},encoding:'utf8'})
  const on='절친 모드 켰어. 끄려면 /bestie off',off='절친 모드를 껐습니다.'
  assert.deepEqual(out.trim().split('\n'),['절친 모드 · 끔 · 사용법 · /bestie on | off',on,'절친 모드 · 켬 · 사용법 · /bestie on | off',off,on,off])
})
test('오너 상태는 터미널·새 세션에서 공유하며 프로필 갱신이나 초기화와 독립적이다',async t=>{
  const {root,cmd,client}=fixture(t)
  assert.equal(cmd('bestie','status'),'절친 모드 · 끔')
  assert.equal(cmd('bestie','on'),'절친 모드 · 켬')
  assert.equal(statSync(join(root,'persona/bestie.json')).mode&0o777,0o600)
  const first=task()
  await beginPersona(first,'야 나한테 온 거 뭐 없어?',env,client,config)
  assert.equal(ownerStyle(first).voice.directive.register,'banmal')
  assert.throws(()=>assertToolInput(first,{input:ownerStyle(first).text}))
  await finishPersona(first)
  cmd('reset')
  assert.match(cmd('status'),/절친 모드 · 켬/)
  const next={...task(),session:'another'}
  await beginPersona(next,'표를 정리해 줘',env,client,config)
  assert.ok(ownerStyle(next).voice.directive.bestie)
  assert.match(await bestieCommand('off',client,config),/껐습니다/)
  await finishPersona(next)
  assert.equal(cmd('bestie','status'),'절친 모드 · 끔')
  assert.match(await bestieCommand('켜 줘',client,config),/켰어/)
  assert.equal(cmd('bestie','off'),'절친 모드 · 끔')
  assert.match(await bestieCommand('',client,config),/끔/)
  for(const kind of ['hub','admin','tool'])assert.throws(()=>personaRequest(kind,{op:'bestie',action:'on'},root,config))
  assert.throws(()=>personaRequest('session',{op:'bestie',action:'reset'},root,config))
})
test('허용되지 않으면 저장된 켬도 무시하고 명령을 거부한다',async t=>{
  const {root,cmd,client}=fixture(t,denied)
  openStore(root).bestie('on',config)
  assert.throws(()=>cmd('bestie','on'))
  assert.throws(()=>personaRequest('session',{op:'bestie',action:'off'},root,denied))
  assert.match(await bestieCommand('on',client,denied),/허용하지/)
  assert.match(cmd('status'),/절친 모드 · 끔/)
  const a=task()
  await beginPersona(a,'어때?',env,client,denied)
  assert.equal(ownerStyle(a).voice.directive.register,'해요체')
})
test('개인화 끔과 메신저에서는 상태만 읽고, 성향·어휘를 학습하지 않는다',async t=>{
  for(const messenger of [false,true]){
    const settings={...config,enabled:messenger,pin:'ENFP'}
    const {cmd,client,rpc,root}=fixture(t,settings)
    cmd('bestie','on')
    const starts=[]
    for(let i=0;i<4;i++){
      const a=task()
      await beginPersona(a,'걱정돼. 미안해. 오키 오키!',env,client,settings,messenger)
      const d=ownerStyle(a).voice.directive
      assert.equal(d.personalized,messenger)
      assert.equal(d.register,'banmal')
      if(!messenger)assert.deepEqual(d.lexicon,[])
      assert.notEqual(starts.at(-1),d.starter)
      starts.push(d.starter)
      await finishPersona(a)
    }
    assert.deepEqual(rpc,Array(4).fill({op:'bestie',action:'status'}))
    assert.equal(openStore(root).latest().profile.samples,0)
    cmd('bestie','off')
    const a=task()
    await beginPersona(a,'어때?',env,client,settings,messenger)
    assert.equal(ownerStyle(a),undefined)
  }
})
test('절친 겹은 이전 성향을 보존하고 끄면 P1과 같은 객체를 쓴다',()=>{
  for(const [pin,expected] of [['INTP',/결론부터/],['ENFP',/다정하게/]]){
    const settings={...config,pin}
    const signal=extractSignals('검토 결과를 알려 주세요.')
    const profile=blankProfile(),card=advance(profile,blankThread(),signal,settings,'test')
    const base=directive(card,signal,profile,settings)
    const d=bestieLayer(base,true,settings)
    assert.equal(bestieLayer(base,false,settings),base)
    for(const key of ['energy','detail','certainty','warmth','offer'])assert.equal(d[key],base[key])
    assert.match(instruction(d),expected)
    assert.doesNotMatch(instruction(d),/합쇼체|해요체|보고형|경상/)
    assert.equal(d.dialect.level,0)
    assert.equal(d.colloquial,2)
    assert.equal(mismatch('어. 없어. 여기 있습니다.',d).score,1)
  }
})
test('변주와 은어 세기, 오너가 쓴 욕설은 반영하지 않는다',()=>{
  const s=extractSignals('ㅅㅂ 바보 ㅂㅅ ㅇㅎ 뭐 없어?')
  assert.deepEqual(s.lexicon,{'ㅇㅎ':1})
  for(const [slang,limit] of [['off',0],['light',1],['full',2]]){
    let previous
    for(let i=1;i<=48;i++){
      const base={variation:variation('thread',i,.08).number,lexicon:['가'.repeat(12)],warmth:'따뜻함',offer:true,detail:'맥락 우선',certainty:'여지형'}
      const d=bestieLayer(base,true,{...config,bestie:{allowed:true,slang}},{used:['ㅇㅎ','ㅂㅅ','ㅅㅂ']})
      assert.equal(d.slangLimit,limit)
      assert.equal(d.words.includes('ㅇㅎ'),limit>0)
      assert.equal(d.words.includes('ㅊㅋ'),limit===2)
      assert.notEqual(d.starter,previous)
      previous=d.starter
      assert.doesNotMatch(instruction(d),/ㅅㅂ|바보|ㅂㅅ/)
      assert.ok(instruction(d).length<=700)
    }
  }
})
const d=bestieLayer({variation:0,lexicon:['오키'],dialect:{region:'전라',level:2}},true,config)
const review=(input,edit=()=>[],directive=d,request='')=>reviewKorean(input,{voice:{directive,edit},request})
test('존댓말 중 미해결만 보호 후 편집하며 사실을 바꾸는 결과는 버린다',async()=>{
  const before='어. 없어. 확인했습니다. 기록이 있소. 문서 3건이 맞습니다.'
  const after='어. 없어. 확인했어. 기록이 있어. 문서 3건이 맞습니다.'
  let batch
  assert.equal(await review(before,lines=>{batch=lines;return ['기록이 있어.','문서 9건이 맞아.']}),after)
  assert.deepEqual(batch,['기록이 있소.','문서 ⟦0⟧이 맞습니다.'])
  for(const bad of ['실패가 아니야.','성공했어.','오키 실패가 있어.','실패가 있어. 다시 해 볼까?'])
    assert.equal(await review('실패가 있소.',()=>[bad]),'실패가 있소.')
  assert.equal(await review('아직 확인하지 못했습니다. “완료했습니다.” 그대로예요.'),'아직 확인하지 못했어. “완료했습니다.” 그대로야.')
  assert.equal(await review('오너님, 확인해 드릴까요?'),'너, 확인해 줄까?')
})
test('경고·삭제·권한 줄은 초성·농담·타박 없이, 일반 답은 은어 한도와 시작말 준수',async()=>{
  assert.equal(await review('야. 웃기지마. ㅇㅋ 보안 오류가 있어요. ㅋㅋ'),'보안 오류가 있어.')
  assert.equal(await review('오키 ㅇㅋ 전송에 실패했어요.'),'전송에 실패했어.')
  assert.equal(await review('메일 3통을 삭제해도 될까요?'),'메일 3통을 삭제해도 될까?')
  assert.equal(await review('권한이 없어요.'),'권한이 없어.')
  assert.equal(await review('아. 어. ㅇㅋ ㅇㅇ 확인했어요.'),'ㅇㅋ 확인했어.')
  const off=bestieLayer(null,true,{bestie:{allowed:true,slang:'off'}})
  assert.equal(await review('ㅇㅋ 확인했어요.',()=>[],off),'확인했어.')
})
test('메일·문서 본문과 코드·명령·표·인용은 그대로이고 오너 설명만 바뀐다',async t=>{
  const {client,cmd}=fixture(t)
  cmd('bestie','on')
  const a=task()
  await beginPersona(a,'거래처에 보낼 메일 초안을 써 줘',env,client,config)
  assert.equal(ownerStyle(a),undefined)
  const mail='확인했습니다. 답변 부탁드립니다.'
  assert.equal(await review(mail,()=>[],d,'거래처에 보낼 문서를 작성해 주세요'),mail)
  for(const block of ['메일 초안:\n제목: 안내\n안녕하세요.\n'+mail,'## 문서 본문\n'+mail,
    '<artifact>\n'+mail+'\n</artifact>','\`\`\`txt\n'+mail+'\n\`\`\`','| 결과 | 확인했습니다. |','git log 확인했습니다.','> 확인했습니다.']){
    const prefix='작성했습니다.\n'
    assert.equal(await review(prefix+block),'작성했어.\n'+block)
  }
})
