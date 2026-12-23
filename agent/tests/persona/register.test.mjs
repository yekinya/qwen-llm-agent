import test from 'node:test'
import assert from 'node:assert/strict'
import table from '../../defaults/persona/endings.json' with {type:'json'}
import {convertSentence,ending,regional} from '../../openclaude/src/local/persona/register.mjs'
import {reviewKorean} from '../../openclaude/src/local/koreanReview.mjs'

const directive={register:'해요체',variation:0,lexicon:[],dialect:{level:0},exclamations:0,emoji:0}
const run=(text,d={},edit=()=>[])=>reviewKorean(text,{voice:{directive:{...directive,...d},edit}})
test('전체 어미 표에서 지원하는 방향, 과거 받침과 높임 해제',()=>{
  const rows=table.forms.map(row=>[row[0]==='습니까'?'있':row[0]==='십시오'?'읽':'확인',row])
  for(const [prefix,forms] of [...rows,['갔',table.past],['읽었',table.past],['됐',table.past],['집',table.copula.closed],['자료',table.copula.open]]){
    for(const from of forms.filter(Boolean)){
      for(const [i,target] of ['합쇼체','해요체','반말'].entries()){
        if(!forms[i])continue
        const expected=i===2?table.honorific[from]??forms[i]:forms[i]
        const out=convertSentence(prefix+from+'!',target)
        assert.equal(out.text,prefix+expected+'!',prefix+from+' → '+target)
      }
    }
  }
  for(const [from,to] of Object.entries({...table.informal,...table.honorific}))
    assert.equal(convertSentence('다시 '+from,'반말').text,'다시 '+to,from)
})
test('불명확한 받침·불규칙 미해결, 해라체·하오체·하게체와 명사 구별',()=>{
  for(const s of ['⟦0⟧입니다.','7입니다!','ABC입니다','어렵습니다.','먹다.','있소.','일세.']){
    assert.deepEqual(convertSentence(s,'해요체'),{text:s,unresolved:true})
  }
  for(const [s,r] of [['했다','해라체'],['된다!','해라체'],['있소.','하오·하게체'],['일세','하오·하게체'],['처리함','명사']])assert.equal(ending(s),r)
  assert.equal(convertSentence('오늘 12시다.','합쇼체').text,'오늘 12시입니다.')
})
test('어미만 변환하고 미해결만 편집, 잘못된 편집이어도 규칙 결과 보존',async()=>{
  const input='저장했다. 2건이 있소. “확인했습니다.”\n# 제목입니다.\n- **결과**: 완료했습니다.\n⟦0⟧입니다.'
  let seen
  const out=await run(input,{},rows=>{seen=rows;return ['실패했어요.','새 자료예요.']})
  assert.deepEqual(seen,['⟦0⟧이 있소.','⟦0⟧입니다.'])
  assert.equal(out,input.replace('저장했다','저장했어요').replace('완료했습니다','완료했어요'))
  assert.equal(await run('처리했습니다. 어렵습니다.',{},()=>{throw Error()}),'처리했어요. 어렵습니다.')
  assert.equal(await run("‘했습니다.’ '했습니다.' 「했습니다.」\n| 했습니다. |\n\`\`\`\n했습니다.\n\`\`\`"),"‘했습니다.’ '했습니다.' 「했습니다.」\n| 했습니다. |\n\`\`\`\n했습니다.\n\`\`\`")
})
test('지역별 확정 표와 격식 외에는 치환하지 않는다',()=>{
  for(const [region,registers] of Object.entries(table.dialect))
    for(const [r,forms] of Object.entries(registers))
      for(const [from,to] of Object.entries(forms)){
        const text='처리'+from.replace('ㅆ','했')+'.'
        assert.equal(regional(text,region,r),'처리'+to.replace('ㅆ','했')+'.',region+text)
      }
  for(const [text,region,r] of [['합니다.','충청','합쇼체'],['해요.','제주','해요체'],['없어요?','전라','해요체'],['됩니다.','경상','합쇼체'],['했어요.','강원','해요체']])
    assert.equal(regional(text,region,r),text)
})
test('경고 줄과 인용 제외, 완료·수치는 허용, 처음 하나·전체·끔',async()=>{
  const text='보안 오류가 있어요. 권한이 없어요.\n“있어요.” 3건 완료했어요. 여기 있어요.\n전송할까요?'
  for(const level of [0,1,2]){
    const first=level?text.replace('완료했어요','완료했어예'):text
    assert.equal(await run(text,{dialect:{region:'경상',level}}),level===2?first.replace('여기 있어요','여기 있어예'):first)
  }
  assert.equal(await run('없습니다. 처리했습니다.',{register:'합쇼체',dialect:{region:'제주',level:2}}),'없수다. 처리했수다.')
})
