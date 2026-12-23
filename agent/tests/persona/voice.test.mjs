import assert from 'node:assert/strict'
import test from 'node:test'
import {reviewKorean,ownerReview} from '../../openclaude/src/local/koreanReview.mjs'
import {gateway} from '../../model/gateway/client.mjs'
const directive={register:'해요체',structure:'대화형',length:'보통',warmth:'가벼움',offer:false,
  certainty:'여지형',detail:'사실 우선',colloquial:1,variation:3,dialect:{region:null,level:0},lexicon:[],emoji:0,exclamations:0}
const review=(text,edit,overrides={})=>reviewKorean(text,{voice:{directive,edit,...overrides}})
const good=rows=>rows.map(row=>row.replaceAll('했습니다.','했어요.').replaceAll('입니다.','이에요.'))
test('검수 후 규칙으로 해결한 문장은 편집기 무호출',async()=>{
  const events=[]
  const text='제목입니다.\n그대로예요.\n메일 3건을 `a.js`에 저장했습니다.\n진행中입니다.'
  const out=await reviewKorean(text,{edit:async lines=>{events.push(lines);return ['진행 중입니다.']},
    voice:{directive,edit:async lines=>{events.push(lines);return good(lines)},record:s=>events.push(s)}})
  assert.equal(out,'제목이에요.\n그대로예요.\n메일 3건을 `a.js`에 저장했어요.\n진행 중이에요.')
  assert.deepEqual(events[0],['진행中입니다.'])
  assert.deepEqual(Object.keys(events[1]),['calls','elapsedMs'])
  assert.equal(events[1].calls,0)
})
test('숫자·인용·표식 순서·상태·새 영문·부정·원인·새 제안 변경 거부',async()=>{
  const text='메일 3건을 `/tmp/a`에 저장하지 못했소.'
  for(const bad of ['메일 5건을 ⟦1⟧에 저장하지 못했어요.','메일 ⟦0⟧을 저장하지 못했어요.',
    '메일 ⟦1⟧을 ⟦0⟧에 저장하지 못했어요.','메일 ⟦0⟧을 ⟦1⟧에 저장했어요.',
    '메일 ⟦0⟧을 ⟦1⟧에 save 하지 못했어요.','잠자기 모드 때문에 메일 ⟦0⟧을 ⟦1⟧에 저장하지 못했어요.',
    '메일 ⟦0⟧을 ⟦1⟧에 저장하지 못했어요. 다시 할까요?',null]){
    let called=false
    assert.equal(await review(text,()=>{called=true;return [bad]}),text)
    assert.ok(called)
  }
  for(const [before,after] of [['실패했소.','성공했어요.'],['비가 와서 취소했소.','눈이 와서 취소했어요.'],
    ['“약속”을 확인했소.','약속을 확인했어요.'],['확인했소.','확인했어요. 사과할게요.']])
    assert.equal(await review(before,()=>[after]),before)
})
test('경고 줄의 편집기는 새 표현을 넣을 수 없다',async()=>{
  for(const text of ['저장 실패가 있소.','접속 차단이 있소.','보안 경고가 있소.','아직 미확인 상태가 있소.']){
    const original={...directive,dialect:{region:'경상',level:2},lexicon:['오키']}
    const next=text.replace('있소','있어요')
    let called=false
    assert.equal(await review(text,(lines,reasons,signal,style)=>{
      called=true
      assert.doesNotMatch(style,/오키|경상/)
      assert.match(reasons[0],/표준어/)
      return ['오키 '+next]
    },{directive:original}),text)
    assert.ok(called)
    assert.equal(await review(text,()=>[next+' 맞나 뭐하노']),text)
    assert.equal(await review(text,()=>[next]),next)
  }
})
test('코드·표·JSON·명령·인용·삭제와 권한 확인은 보정하지 않는다',async()=>{
  let calls=0
  const lines=['```sh','설명입니다.','```','~~~','확인했습니다.','~~~',
    'git log 확인했습니다.','node test.js 확인했습니다.','$ echo 확인했습니다.',
    '명령 | 결과입니다.','| 값 | 결과입니다. |','> 합니다.','파일을 삭제할까요?',
    '폴더 접근 권한을 승인하시겠습니까?','{"result":"처리했습니다."}','“수정했습니다.”']
  const text=lines.join('\n')
  assert.equal(await review(text,()=>{calls++;return []}),text)
  assert.equal(calls,0)
  assert.equal(await review('{"result":"처리했습니다."}',good),'{"result":"처리했습니다."}')
  const guard=ownerReview({voice:{directive,edit:good}})
  const message={content:[{type:'text',text:'했습니다.'},{type:'tool_use',input:{text:'했습니다.'}}]}
  await guard.approve(message)
  const interim={content:[{type:'text',text:'준비했습니다.'}]}
  await guard.approve(interim,false)
  assert.equal(interim.content[0].text,'준비했습니다.')
  assert.equal(message.content[0].text,'했습니다.')
  assert.equal(message.content[1].input.text,'했습니다.')
})
test('긴 보고는 첫 문장과 맺음 문장만, 같은 줄의 다른 문장 유지',async()=>{
  const text=['첫 문장일세. 둘째일세.',...Array(11).fill('중간일세.'),'그대로일세. 마지막일세.'].join('\n')
  let rows
  const result=await review(text,input=>{rows=input;return input.map(s=>s.replace('일세','이에요'))})
  assert.deepEqual(rows,['첫 문장일세.','마지막일세.'])
  assert.equal(result,text.replace('첫 문장일세.','첫 문장이에요.').replace('마지막일세.','마지막이에요.'))
})
test('시간 상한·예외·형식 오류는 원문, 외부 취소는 전파, 일치하면 무호출',async()=>{
  const orig='확인했소.'
  const metrics=[]
  assert.equal(await review(orig,()=>new Promise(()=>{}),{timeoutMs:12,record:m=>metrics.push(m)}),orig)
  assert.equal(await review(orig,()=>{throw Error('private')}),orig)
  assert.equal(await review(orig,()=>[]),orig)
  assert.equal(await review('확인했어요.',good,{record:m=>metrics.push(m)}),'확인했어요.')
  assert.deepEqual(metrics.map(m=>m.calls),[1,0])
  const controller=new AbortController()
  await assert.rejects(reviewKorean(orig,{signal:controller.signal,voice:{directive,edit:()=>{controller.abort()}}}),{name:'AbortError'})
})
test('사투리 어미와 불필요한 도입만 안전하게 줄인다',async()=>{
  const result=await review('처리했어유.\n우선 말씀드리면 자료입니다.',
    rows=>rows.map(row=>row.replace('했어유','했어요').replace('우선 말씀드리면 자료입니다','자료예요')),
    {directive:{...directive,structure:'보고형'}})
  assert.equal(result,'처리했어요.\n자료예요.')
})
test('가짜 게이트웨이만 사용하고 사전 검수와 같은 보호문으로 보낸다',async t=>{
  let called=false
  t.mock.method(gateway(),'generate',async(body,{delta})=>{
    called=true
    assert.equal(body.role,'helper')
    assert.equal(body.tools,undefined)
    assert.match(body.messages[0].content,/오너 최종 말투/)
    assert.doesNotMatch(JSON.stringify(body),/secret\.js|235건/)
    delta({kind:'text',value:'["문서 ⟦0⟧을 ⟦1⟧에 저장한 기록이 있어요."]'})
    return {stop:'stop',usage:{}}
  })
  assert.equal(await reviewKorean('문서 235건을 `secret.js`에 저장한 기록이 있소.',{voice:{directive}}),'문서 235건을 `secret.js`에 저장한 기록이 있어요.')
  assert.ok(called)
})
test('직접 넣은 표현은 빈도 없이 한 번만 허용하고 다음 턴과 경고 줄에서는 생략',async()=>{
  const {syntheticStyle}=await import('../../tools/persona/evaluation.mjs')
  const {default:config}=await import('./settings.json',{with:{type:'json'}})
  const f={name:'표현',expressions:['오키'],turns:['정리 다 됐어요?']}
  const h=new Map(),first=syntheticStyle(f,config,h),next=syntheticStyle(f,config,h)
  assert.deepEqual(first.lexicon,['오키'])
  assert.deepEqual(next.lexicon,[])
  assert.equal(await review('오키 완료했어요. 오키 저장했어요.',good,{directive:first}),'오키 완료했어요. 저장했어요.')
  assert.equal(await review('오키 완료했어요.',good,{directive:next}),'완료했어요.')
  assert.equal(await review('오키 저장 실패했어요.',good,{directive:first}),'저장 실패했어요.')
})

test('파일 이름으로 시작하는 문장도 산문으로 보고, 명령 줄은 그대로 둔다',async()=>{
  const local={...directive,dialect:{region:'경상',level:1}}
  const never=async()=>{throw Error('편집기 호출 금지')}
  assert.equal(await review('notes 폴더에 파일은 두 개 있어요. 둘 다 저장되었어요.',never,{directive:local}),
    'notes 폴더에 파일은 두 개 있어예. 둘 다 저장되었어요.')
  assert.equal(await review('npm install 한글패키지',never,{directive:local}),'npm install 한글패키지')
  assert.equal(await review('report.md 열어 볼게요',never,{directive:local}),'report.md 열어 볼게요')
})
test('한글 문장에 섞인 다른 문자(베트남어·키릴 등)는 고치고, 못 고치면 숨기지 않는다',async()=>{
  const calls=[]
  const fix=async(lines,reasons)=>{calls.push([lines,reasons]);return lines.map(s=>s.replace(/ nằm| результат/,''))}
  assert.equal(await reviewKorean('`a.md`도 같이 nằm 있어.',{edit:fix}),'`a.md`도 같이 있어.')
  // The glued ASCII letter stays in the sentence so the editor can drop the whole word.
  assert.deepEqual(calls[0],[['⟦0⟧도 같이 nằm 있어.'],['혼용 문자나 깨진 문자']])
  assert.equal(await reviewKorean('결과는 результат 폴더에 있어요.',{edit:fix}),'결과는 폴더에 있어요.')
  // An editor that cannot repair it leaves the owner's information visible.
  assert.equal(await reviewKorean('café 메뉴는 3개예요.',{edit:async l=>l}),'café 메뉴는 3개예요.')
  // Mathematical signs and units are not another language.
  const quiet=async()=>{throw Error('편집기 호출 금지')}
  assert.equal(await reviewKorean('면적은 3 × 4 m²이고 온도는 20°C예요.',{edit:quiet}),'면적은 3 × 4 m²이고 온도는 20°C예요.')
  // The owner asked about another language: its words are the answer.
  assert.equal(await reviewKorean('안녕은 Xin chào예요.',{request:'베트남어 인사말 알려줘',edit:quiet}),'안녕은 Xin chào예요.')
  assert.equal(await reviewKorean('러시아어로는 привет이에요.',{request:'이 낱말 번역해 줘',edit:quiet}),'러시아어로는 привет이에요.')
})
