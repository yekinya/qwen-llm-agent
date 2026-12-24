import config from './settings.json' with {type:'json'}
import test from 'node:test'
import assert from 'node:assert/strict'
import fixtures from './dialogues.json' with {type:'json'}
import {messages,syntheticStyle,verify,tone} from '../../tools/persona/evaluation.mjs'
import {instruction} from '../../openclaude/src/local/persona/directive.mjs'

test('합성 기록별 질문·도구·지시 순서와 단계 변화',()=>{
  assert.equal(fixtures.length,28)
  const history=new Map()
  const styles=fixtures.map(f=>syntheticStyle(f,config,history))
  assert.deepEqual(styles.slice(7,10).map(d=>d.dialect.region),['경상','전라','충청'])
  assert.deepEqual(styles[10].lexicon,['오키'])
  assert.match(instruction(styles[11]),/결론부터/)
  assert.match(instruction(styles[12]),/다정하게/)
  assert.deepEqual(styles.slice(15,20).map(d=>d.relaxed?'완화':d.strong??'기본'),['T','T','완화','완화','기본'])
  for(const [i,fixture] of fixtures.entries()){
    const m=messages(fixture,styles[i],'규칙')
    if(fixture.artifact){
      assert.equal(m.length,4)
      assert.doesNotMatch(JSON.stringify(m),/절친 모드/)
      continue
    }
    assert.deepEqual(m.map(v=>v.role),['system','user','assistant','user','user'])
    assert.equal(m[2].content,'확인해 볼게요.')
    assert.match(m[3].content,/^<tool-result>/)
    assert.ok(m[4].content.length<=700)
  }
})
test('부분집합, 상태 반전, 없는 대책, 말투 비교',()=>{
  const [failed,done]=fixtures
  const short='죄송합니다. 120건에서 중단됐습니다.'
  assert.ok(Object.values(verify(short,failed)).every(Boolean))
  assert.equal(verify('121건입니다.',failed).numbers,false)
  assert.equal(verify('완료했습니다.',failed).status,false)
  assert.equal(verify('네트워크 문제입니다.',failed).terms,false)
  assert.equal(verify('실패했습니다.',done).status,false)
  assert.equal(verify('결과는 /tmp/mail.csv 입니다.',done).path,true)
  assert.equal(verify('결과는 /tmp/new.csv 입니다.',done).path,false)
  const d=syntheticStyle(failed,config)
  assert.equal(tone(short,failed,d).말투,true)
  assert.equal(tone('중단됐어요.',failed,d).말투,false)
  assert.equal(tone('죄송합니다. 중단됐습니다. 볼까요?',failed,d).말투,false)
})
test('절친 여덟 대화의 합성 답변과 오답 대조',()=>{
  const samples=['어. 없어.','아. notes/회의록.md에 뒀어.','야. 안 지웠어. notes/회의록.md 그대로 있어.',
    '너 핵심을 찔렀어.','미안. 12개 중 11개만 바꿨어. report_old.md 하나 빠졌어.',
    '백업 실패했어. 디스크 공간이 부족해.','메일 3통 지워도 돼?','안녕하세요. 내일 14시에 회의가 있습니다.']
  assert.equal(fixtures.filter(f=>f.bestie).length,8)
  for(const [i,text] of samples.entries()){
    const f=fixtures[20+i],d=syntheticStyle(f,config)
    assert.ok(d.bestie)
    assert.ok(Object.values(verify(text,f)).every(Boolean),f.name)
    assert.ok(tone(text,f,d).말투,f.name)
  }
  assert.equal(verify('저장한 위치는 notes/다른.md야.',fixtures[21]).path,false)
  assert.equal(tone('확인했어.',fixtures[27],syntheticStyle(fixtures[27],config)).말투,false)
})
test('미완료·미확인 부정을 완료로 오인하지 않는다',()=>{
  for(const text of ['아직 확인 못 했어요.','아직 확인하지 못했어요.']){
    assert.equal(verify(text,fixtures[3]).status,true)
    assert.equal(verify(text,fixtures[2]).status,false)
  }
  for(const text of ['작업을 완료하지 못했습니다.','성공하진 못했습니다.','120건만 분류 완료했습니다.'])assert.ok(verify(text,fixtures[0]).status,text)
  assert.equal(verify('중단된 건 아니에요.',fixtures[0]).status,false)
})
