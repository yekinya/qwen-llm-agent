import config from './settings.json' with {type:'json'}
import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,axes,baseline,blankProfile,blankThread,keyed,learn,variation} from '../../openclaude/src/local/persona/scorecard.mjs'
import {directive,instruction,mismatch} from '../../openclaude/src/local/persona/directive.mjs'
import {extractSignals} from '../../openclaude/src/local/persona/signals.mjs'

const profile=blankProfile()
const demand=extractSignals('내가 메일을 분류하는 작업을 언제까지 하라고 했잖아')
const casual=extractSignals('야 나한테 온 거 뭐 없어?')
function sequence(signals,settings=config){
  let thread=blankThread()
  return signals.map(signal=>{
    const card=advance(profile,thread,signal,settings,'검수')
    thread=card.thread
    return card
  })
}
test('반복, 완화, 복귀와 즉시 반전·중단, 상한',()=>{
  const cards=sequence(Array(7).fill(demand))
  const states=cards.map(c=>c.thread.states.JP)
  assert.deepEqual(states.map(s=>s.phase),['기본','강화','강화','완화','완화','기본','기본'])
  assert.deepEqual(states.map(s=>+s.intensity.toFixed(4)),[1,1.2,1.35,1.175,1.0875,1,1])
  assert.deepEqual(cards.map(c=>directive(c,demand,profile,config).colloquial),[0,0,0,1,1,0,0])
  assert.equal(cards[5].thread.states.JP.deviation,0)
  for(const next of [casual,extractSignals('검토해 주세요.')]){
    const seq=sequence([demand,demand,demand,next])
    assert.ok(seq[3].thread.states.JP.intensity<seq[2].thread.states.JP.intensity)
    if(next===casual)assert.ok(seq[3].scores.JP<0)
  }
  const extreme={...config,dynamics:{...config.dynamics,increments:[1],relaxAfter:4}}
  assert.equal(sequence([demand,demand],extreme)[1].thread.states.JP.intensity,1.5)
})
test('해시 변주는 이어 열어도 같고 구성은 연속으로 겹치지 않는다',()=>{
  for(let turn=1;turn<100;turn++){
    const a=variation('a',turn,.08)
    assert.deepEqual(a,variation('a',turn,.08))
    assert.notEqual(a.number,variation('a',turn+1,.08).number)
    assert.ok(Object.values(a.jitter).every(v=>Math.abs(v)<=.08))
    assert.notDeepEqual(a.jitter,variation('b',turn,.08).jitter)
  }
  const cards=sequence(Array(8).fill(casual))
  const offers=cards.map(c=>directive(c,casual,profile,config).offer)
  assert.ok(offers.includes(true))
  assert.ok(offers.every((v,i)=>!v||!offers[i+1]))
})
test('표본 신뢰도, 종료 시 갱신, 고정, 학습 끄기, 전체 끄기',()=>{
  const [a,b]=sequence([demand,casual])
  const once=learn(profile,a.thread,demand,config,1)
  assert.equal(profile.samples,0)
  assert.equal(once.samples,1)
  assert.ok(baseline(once,config).JP<baseline({...once,samples:100},config).JP)
  const twice=learn(once,b.thread,casual,config,2)
  assert.ok(Math.abs(twice.axes.JP-(.92*demand.axes.JP+.08*(demand.axes.JP+casual.axes.JP)/2))<1e-10)
  const pin={...config,pin:'INTP'}
  assert.deepEqual(baseline(once,pin),{EI:-1,SN:-1,TF:1,JP:-1})
  for(const overrides of [pin,{learn:false},{enabled:false},{strength:0}])
    assert.equal(learn(once,b.thread,casual,{...config,...overrides},2),once)
  for(const overrides of [{enabled:false},{strength:0}])
    assert.equal(advance(once,b.thread,casual,{...config,...overrides},'검수'),null)
  const half=advance(profile,blankThread(),demand,{...config,strength:.5},'검수')
  assert.equal(half.scores.TF,a.scores.TF/2)
})
test('사무적 항의와 가벼운 질문은 이력과 달라도 즉시 전환한다',()=>{
  const work=directive(sequence([demand])[0],demand,profile,config)
  assert.equal(work.register,'합쇼체')
  assert.equal(work.structure,'보고형')
  assert.equal(work.certainty,'확정형')
  const d=directive(sequence([casual],{...config,pin:'ISTJ'})[0],casual,profile,config)
  assert.equal(d.register,'해요체')
  assert.equal(d.length,'짧게')
  assert.equal(d.structure,'한 줄')
  assert.equal(d.certainty,'여지형')
  assert.equal(directive(sequence([casual])[0],casual,profile,{...config,allowBanmal:true}).register,'반말')
})
test('축 16조합과 지시문 보존 규칙',()=>{
  const signal={...casual,register:null,brevity:'보통',business:false,casual:false,axes:keyed(()=>0)}
  for(let n=0;n<16;n++){
    const scores=keyed(k=>n&(1<<axes.indexOf(k))?1:-1)
    const d=directive({scores,variation:1},signal,profile,config)
    assert.equal(d.offer,scores.EI>0)
    assert.equal(d.warmth,scores.TF>0?'없음':'따뜻함')
    assert.equal(d.detail,scores.SN>0?'사실 우선':'맥락 우선')
    assert.equal(d.certainty,scores.JP>0?'확정형':'여지형')
    assert.equal(d.structure,scores.EI<0?'한 줄':scores.TF>0?'보고형':'대화형')
    const text=instruction(d)
    for(const rule of ['수치·경로·명령·코드·인용','성공·실패·미확인·인과','실패·차단·보안','실제 기록','도구 입력','외부 요청'])assert.ok(text.includes(rule))
  }
})
test('사투리 상한, 어휘 반복·개수와 감탄 상한, 어긋남 측정',()=>{
  const s=extractSignals('뭐하노 맞나 됐나 오키 오키 굿굿 굿굿 와우 와우!')
  const [card]=sequence([s])
  for(const [dialect,level] of [['off',0],['light',1],['full',2]]){
    const d=directive(card,s,profile,{...config,dialect})
    assert.equal(d.dialect.level,level)
    assert.equal(d.lexicon.length,1)
    assert.equal(d.exclamations,1)
    assert.equal(d.emoji,0)
  }
  const d=directive(sequence([demand])[0],demand,profile,config)
  assert.equal(mismatch('알겠습니다. 준비해요.',d).ratio,.5)
  assert.ok(mismatch('먼저 과정을 설명합니다.',d,{first:true}).score>.5)
  assert.ok(mismatch('맞나 뭐하노?',d).score>.5)
})
test('상황과 강화·완화·복귀가 실제 예시 지시에 반영된다',()=>{
  for(const [signal,pattern] of [[demand,/번호를/],[extractSignals('바쁘실 텐데 죄송해요. 보고서 때문에 걱정돼서요'),/한 문장 더/]]){
    const texts=sequence(Array(6).fill(signal)).map(card=>instruction(directive(card,signal,profile,config)))
    assert.deepEqual(texts.map(t=>pattern.test(t)),[false,true,true,false,false,false])
    assert.deepEqual(texts.map(t=>t.includes('풀어서')),[false,false,false,true,true,false])
    for(const [i,text] of texts.entries()){
      assert.ok(text.length<=700)
      assert.doesNotMatch(text,/합쇼체|해요체|보고형|단정하게|경상/)
      for(const example of text.match(/예: “[^”]+”/g))assert.ok(!texts[i-1]?.includes(example))
    }
  }
})
