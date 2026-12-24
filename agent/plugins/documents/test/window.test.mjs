import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {launch} from '../../../visual/runtime.mjs'
import {show} from '../src/window.mjs'
import {HwpDocument} from '../formats/rhwp.mjs'
import '../formats/hangul.mjs'

async function open(t,file,bytes,ask){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-window-')))
  writeFileSync(join(root,file),bytes)
  const {browser}=await launch()
  t.after(async()=>{await browser.close();rmSync(root,{recursive:true,force:true})})
  const {page,doc}=await show({root,file,browser,ask,viewport:{width:1220,height:850}})
  page.setDefaultTimeout(6000)
  return {page,doc,root}
}
test('JSON 보기 전용 · 태그 문자열은 실행되지 않음',async t=>{
  const {page}=await open(t,'data.json',Buffer.from('{"a":"<img src=x>"}'))
  assert.ok(await page.isDisabled('#edit'))
  assert.equal(await page.locator('#content img').count(),0)
  assert.ok((await page.textContent('#content')).includes('\n'))
})

test('로컬 모델 · 표시된 한글 원문과 수정 요청을 함께 받아 새 버전 열기',
  {skip:process.env.DOC_LIVE_MODEL!=='1',timeout:110000},async t=>{
    const d=HwpDocument.createEmpty()
    d.createBlankDocument()
    d.insertText(0,0,0,'상반기 운영 계획')
    const bytes=Buffer.from(d.exportHwp())
    d.free()
    const {page,root}=await open(t,'계획.hwp',bytes)
    await page.click('#mark')
    await page.mouse.move(300,200)
    await page.mouse.down()
    await page.mouse.move(690,300,{steps:6})
    await page.mouse.up()
    await page.waitForSelector('.gate-chip img')
    await page.click('[data-act=done]')
    await page.selectOption('.gate-row select','edit')
    await page.fill('.gate-composer textarea','표시된 제목의 "상반기"를 "하반기"로 바꿔줘.')
    await page.click('.gate-row button.primary')
    await page.waitForSelector('.gate-composer textarea:enabled',{timeout:95000})
    assert.match(await page.innerText('.gate-msg.assistant'),/v1 저장/)
    const {toMarkdown}=await import('../src/focus.mjs')
    assert.match(await toMarkdown(readFileSync(join(root,'계획','계획 v1.hwp')),'hwp'),/하반기 운영 계획/)
    assert.deepEqual(readFileSync(join(root,'계획.hwp')),bytes)
})

test('바로 수정 모드 · 저장 전후 원문과 편집본의 연속성',async t=>{
  const ask=async ({doc,history})=>{
    const b=doc.blocks[0]
    const word=b.text==='초안'?'검토본':'배포본'
    if(word==='배포본')assert.ok(history.some(h=>h.saved==='기안.txt'))
    return {answer:'변경',edits:[{id:b.id,before:b.text,after:word}]}
  }
  const {page,root}=await open(t,'기안.txt',Buffer.from('초안\r\n다음 문단'),ask)
  await page.click('#chat')
  await page.selectOption('#mode','auto')
  for(const [word,rev] of [['검토본',1],['배포본',2]]){
    await page.fill('#question',word+'으로 변경')
    await page.click('#send')
    await page.getByText('v'+rev+' 저장 · 기안.txt',{exact:true}).waitFor()
    await page.locator('#content pre',{hasText:word}).waitFor()
    assert.equal(readFileSync(join(root,'기안','기안 v'+rev+'.txt'),'utf8'),word+'\r\n다음 문단')
    assert.equal(readFileSync(join(root,'기안.txt'),'utf8'),'초안\r\n다음 문단')
  }
  assert.equal(readFileSync(join(root,'기안','기안(원본).txt'),'utf8'),'초안\r\n다음 문단')
})
