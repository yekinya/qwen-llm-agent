import test from 'node:test'
import assert from 'node:assert/strict'
import cases from './signals.json' with {type:'json'}
import {extractSignals,safeWord} from '../../openclaude/src/local/persona/signals.mjs'

for(const c of cases)test('신호 · '+c.text.replaceAll('\n',' '),()=>{
  const s=extractSignals(c.text)
  if(c.register)assert.equal(s.register,c.register)
  for(const letter of c.direction){
    const [key,score]=Object.entries(s.axes).find(([key])=>key.includes(letter))
    assert.ok(key[0]===letter?score>0:score<0,key+'='+score)
  }
  assert.equal(s.dialect.region,c.region)
  if(c.word)assert.equal(s.lexicon[c.word],2)
})
test('길이·목록·어미·감탄과 이모티콘을 따로 센다',()=>{
  const s=extractSignals('1. 처리해 주세요!\n2. 가능할까요? 😊')
  assert.equal(s.list,true)
  assert.equal(s.exclamations,1)
  assert.equal(s.emoji,1)
  assert.equal(s.question,true)
  assert.ok(s.length>12)
  assert.equal(extractSignals('처리해 주세요.').imperative,true)
  assert.equal(extractSignals('무엇인가요?').question,true)
  assert.equal(extractSignals('첫 문장입니다. 둘째입니다.').sentences,2)
})
test('마스크·욕설·이름·기업·숫자·인용·대화·메일 본문·코드 제외',()=>{
  for(const word of ['김민수','이준','박서연','삼성전자','카카오','시발','병신','틀딱','ㄱㄱ2','오키123','가짜@회사.com','임의단어'])assert.equal(safeWord(word),false)
  const s=extractSignals('메일을 요약해요. “오키 오키”\n> 야 걱정이야!!\n본문: 거시기 한당께 오키 오키')
  assert.deepEqual(s.lexicon,{})
  assert.equal(s.axes.TF,0)
  assert.equal(s.dialect.region,null)
  assert.equal(extractSignals('제목: 오키 오키\n야 뭐하노 맞나?'),null)
  assert.equal(extractSignals('{"본문":"하나"}'),null)
  assert.equal(extractSignals('~~~\n오키 오키\n~~~'),null)
  assert.deepEqual(extractSignals('확인해 줘 {{private:오키}} {{private:오키}}').lexicon,{})
})
test('지시와 붙은 제3자 글, 이름이나 상호로도 쓰이는 표현은 배우지 않는다',()=>{
  for(const text of ['메일을 요약해 주세요.\n오키 오키 많이 걱정돼요','확인해요. 원문: 오키 오키 걱정돼요','주식회사 오키 오키 확인해 주세요.']){
    const s=extractSignals(text)
    assert.deepEqual(s.lexicon,{})
    assert.equal(s.axes.TF,0)
  }
  assert.equal(extractSignals('야 같이 보자!').axes.TF,0)
})
test('주제와 무관한 문형, 특징별 상한, 걱정과 항의 구분',()=>{
  for(const text of ['보고서','메일','파일','보고서 메일 파일 분류'])assert.deepEqual(extractSignals(text).axes,{EI:0,SN:0,TF:0,JP:0})
  for(const text of ['반드시 반드시','마감','걱정','근거'])assert.ok(Object.values(extractSignals(text).axes).every(v=>Math.abs(v)<.35))
  for(const c of cases.slice(54,62))assert.equal(extractSignals(c.text).complaint,true,c.text)
  for(const c of cases.slice(62,70))assert.equal(extractSignals(c.text).casual,true,c.text)
  const s=extractSignals('바쁘실 텐데 죄송해요. 보고서 마감과 수치 근거를 정확히 알려 주세요')
  assert.ok(s.careful&&!s.business&&s.axes.TF<=-.35)
})
