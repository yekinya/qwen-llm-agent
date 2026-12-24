import {scripted} from './panel-fixture.mjs'
// The Hangul window: IeumOffice's editor build with our ribbon, the three modes (보기·편집·집중 편집),
// versions in the document's folder, the shared AI panel with its task list, and marks.
// The model is a scripted transport, so each run checks the same steps.
import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync,readdirSync,existsSync} from 'node:fs'
import {show} from '../src/window.mjs'
import {editorReady} from '../src/hangul-window.mjs'
import {launch} from '../../../visual/runtime.mjs'
import {HwpDocument} from '../formats/rhwp.mjs'
import {workingSession} from '../mcp/session.mjs'
import {askPanel} from '../mcp/panel.mjs'
import {loadEngine,engineEnv} from '../gate/gate.mjs'
import {liveHwpSkill} from '../gate/formats/hwp.mjs'
import {screenContext} from '../gate/screen.mjs'
import {pageElements,writeHwp} from '../web/hwp/shell/document.js'

const skip=editorReady()?false:'편집기와 문서 엔진 빌드가 필요합니다 (node scripts/build.mjs)'

function sample(ext,text='상반기 운영 계획',build){
  const d=HwpDocument.createEmpty()
  try{
    d.createBlankDocument()
    d.insertText(0,0,0,text)
    build?.(d)
    return Buffer.from(ext==='hwp'?d.exportHwp():d.exportHwpx())
  }finally{d.free()}
}
async function textOf(bytes){
  const E=await loadEngine()
  const s=await E.openHwpForEdit(bytes,engineEnv())
  try{return (await E.applyHwpOps(s,[{op:'read_document'}],'best_effort')).results[0].output}
  finally{E.closeHwpSession(s)}
}
// replies in order; each entry is a tool call or a final text
async function open(t,ext,{transport,openPDF,build}={}){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'hangul-window-')))
  const file='운영 계획.'+ext,data=sample(ext,undefined,build)
  writeFileSync(join(root,file),data)
  let browser
  t.after(async()=>{
    await browser?.close().catch(()=>{})
    // the original is kept once, as it was
    const kept=join(root,'운영 계획','운영 계획(원본).'+ext)
    if(existsSync(kept))assert.deepEqual(readFileSync(kept),data,'원본은 그대로 보관된다')
    rmSync(root,{recursive:true,force:true})
  })
  browser=(await launch()).browser
  const external=[],errors=[]
  const view=await show({root,file,browser,transport,openPDF,viewport:{width:1360,height:880}})
  view.page.context().on('request',r=>{if(!r.url().startsWith('https://documents.local/'))external.push(r.url())})
  view.page.on('pageerror',e=>errors.push(e.message))
  view.page.setDefaultTimeout(15000)
  t.after(()=>{assert.deepEqual(external,[]);assert.deepEqual(errors,[])})
  const frame=view.page.frames().find(f=>f.url().includes('/editor/studio/'))
  return {...view,frame,root,file,folder:join(root,'운영 계획'),data}
}
async function ask(page,question,mode='edit'){
  await page.selectOption('.gate-row select',mode)
  await page.fill('.gate-composer textarea',question)
  await page.click('.gate-row button.primary')
  await page.waitForFunction(()=>{const b=[...document.querySelectorAll('.gate-msg.assistant')].at(-1);return b&&!b.classList.contains('working')&&!document.querySelector('.gate-row button.primary').classList.contains('stop')})
  return page.evaluate(()=>{const b=[...document.querySelectorAll('.gate-msg.assistant')].at(-1)
    return {text:b.querySelector('.gate-text')?.textContent??'',tasks:[...b.querySelectorAll('.gate-tasks li')].map(l=>l.className+':'+l.querySelector('.task-title').textContent),
      steps:[...b.querySelectorAll('.gate-steps li')].map(l=>l.className),footer:b.querySelector('.gate-changes span')?.textContent??null}})
}
const editorText=page=>page.evaluate(()=>window.hwpInvoke('readText',[]).then(r=>typeof r==='string'?r:JSON.stringify(r)))
const typeAtEnd=async(page,text)=>{
  await page.frameLocator('#editor iframe').locator('#scroll-container').click({position:{x:420,y:200}})
  await page.keyboard.press('End')
  await page.keyboard.insertText(text)
}
const files=dir=>readdirSync(dir).filter(n=>!n.startsWith('.')).sort()

// The same plugin and WASM document without a browser for bridge checks.
async function engineBridge(t,data){
  const E=await loadEngine(),s=await E.openHwpForEdit(data,engineEnv())
  t.after(()=>E.closeHwpSession(s))
  const invoke=(method,args)=>s.surface[method](...args)
  const plugins={loaded:new Map([['ieum-agent',{facade:{read:f=>f(s.doc)}}]]),invoke:(_,m,a)=>invoke(m,a)}
  const {skill}=await liveHwpSkill({invoke,write:(m,a)=>writeHwp(m,a,plugins)})
  return {doc:s.doc,skill,plugins}
}

test('화면 문맥 · 위치 순서대로 60개, 글은 80자까지 담는다',()=>{
  const elements=Array.from({length:61},(_,i)=>({id:'p0.'+i,kind:'문단',x:10,y:i,text:'가'.repeat(81)})).reverse()
  const text=screenContext({page:2,pages:3,selection:'선택한 글',elements,tools:['view_find','read_document']})
  const rows=text.split('\n').filter(l=>l.startsWith('- '))
  assert.equal(rows.length,60)
  assert.match(rows[0],/^- p0\.0 문단 .*"가{80}…"$/)
  assert.match(rows.at(-1),/^- p0\.59 문단/)
  assert.match(text,/선택: "선택한 글"/)
  assert.match(text,/\[쓸 수 있는 도구\] view_find, read_document/)
})

test('한글 브리지 · 새 문단과 바꾼 글은 빈 문단과 다른 스타일을 건너뛰고 같은 스타일을 따른다',{skip},async t=>{
  const data=sample('hwpx','기준 문단',d=>{
    d.splitParagraph(0,0,d.getParagraphLength(0,0))
    d.insertText(0,1,0,'다른 스타일')
    d.splitParagraph(0,1,d.getParagraphLength(0,1))
    d.applyStyle(0,1,1)
    d.applyCharFormat(0,0,0,5,JSON.stringify({fontName:'궁서',fontSize:1550,bold:true,italic:true,textColor:'#2255bb'}))
  })
  const {doc,skill,plugins}=await engineBridge(t,data)
  const transport=scripted([
    {tool:'insert_paragraphs',input:{where:'end',paragraphs:['새 문단','다음 문단']}},
    {tool:'replace_text',input:{find:'새 문단',replace:'바꾼 문단'}},
    {text:'추가했습니다.'},
  ])
  const context=screenContext({page:1,pages:1,elements:pageElements(doc,0,plugins),tools:skill.tools.map(t=>t.name)})
  const session=await workingSession({skill,preview:true})
  const result=await askPanel({session,transport,question:context+'\n\n[요청]\n문단을 추가해 줘'})
  assert.equal(transport.seen[0].messages.at(-1).text.endsWith(context+'\n\n[요청]\n문단을 추가해 줘'),true)
  assert.equal(result.changes.length,2)
  for(const r of transport.seen.slice(1))assert.match(r.messages.at(-1).results[0].output,/· 글자 모양: 궁서 15\.5pt/)
  const props=p=>JSON.parse(doc.getCharPropertiesAt(0,p,0))
  assert.notEqual(props(1).fontFamily,props(0).fontFamily)
  for(const p of [3,4])for(const key of ['fontFamily','fontSize','bold','italic','textColor'])assert.equal(props(p)[key],props(0)[key])
})

test('한글 브리지 · 여러 칸을 채울 때 같은 열, 같은 행의 값, 원래 칸 순서로 서식을 고른다',{skip},async t=>{
  const data=sample('hwp','담당자',d=>{
    d.splitParagraph(0,0,3)
    const {paraIdx:p,controlIdx:c}=JSON.parse(d.createTable(0,1,0,4,4))
    for(const [i,text] of ['부서','위','','','이름','','옆','','직무','아래','','','비고','','',''].entries()){
      if(text)d.insertTextInCell(0,p,c,i,0,0,text)
      if([1,6,9,15].includes(i))d.applyCharFormatInCell(0,p,c,i,0,0,Math.max(1,text.length),
        JSON.stringify({fontName:'맑은 고딕',fontSize:1100+i*100,italic:true,bold:true,textColor:'#123456'}))
    }
  })
  const {doc,skill,plugins}=await engineBridge(t,data)
  const transport=scripted([{tool:'fill_cells',input:{table:1,cells:[
    {row:2,col:2,text:'첫 줄\n둘째 줄'},{row:2,col:4,text:'옆 칸 모양'},{row:4,col:4,text:'원래 모양'},
  ]}},{text:'채웠습니다.'}])
  const context=screenContext({page:1,pages:1,elements:pageElements(doc,0,plugins),tools:skill.tools.map(t=>t.name)})
  assert.match(context,/t1\[3,2\] 표 칸 · 맑은 고딕 20pt/)
  await askPanel({session:await workingSession({skill,preview:true}),transport,question:'표를 채워줘'})
  assert.match(transport.seen[1].messages.at(-1).results[0].output,/글자 모양: 맑은 고딕 20pt, 맑은 고딕 17pt, 맑은 고딕 26pt/)
  const saved=await engineBridge(t,doc.exportHwp())
  const props=(i,k=0)=>JSON.parse(saved.doc.getCellCharPropertiesAt(0,1,0,i,k,0))
  assert.equal(props(15).fontSize,2600)
  for(const [i,k,peer] of [[5,0,9],[5,1,9],[7,0,6]]){
    for(const key of ['fontFamily','fontSize','bold','italic','textColor'])assert.equal(props(i,k)[key],props(peer)[key])
  }
})

for(const ext of ['hwp','hwpx'])test(ext+' · 보기는 읽기 전용, 편집에서 입력·저장, 저장마다 새 버전, 밖에서 바뀐 최신본도 보관',{skip},async t=>{
  const {page,frame,root,file,folder}=await open(t,ext)
  // 보기: the ribbon is folded and typing does nothing
  assert.equal(await page.getAttribute('body','data-mode'),'read')
  assert.equal(await frame.isVisible('#q-ribbon'),false)
  await typeAtEnd(page,' 읽기')
  assert.doesNotMatch(await editorText(page),/읽기/)
  assert.equal(await page.isDisabled('#save'),true)
  // 편집: the ribbon opens with the Hangul tabs
  await page.click('#mode-edit')
  assert.equal(await frame.isVisible('#q-ribbon'),true)
  const tabs=await frame.$$eval('.q-tab:not([hidden])',b=>b.map(x=>x.textContent))
  assert.deepEqual(tabs,['파일','편집','보기','입력','서식','쪽','검토','도구'])
  await typeAtEnd(page,' 확정본')
  await page.waitForFunction(()=>!document.querySelector('#save').disabled)
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(()=>/v1 저장됨/.test(document.querySelector('#state').textContent))
  assert.deepEqual(files(folder),['운영 계획 v1.'+ext,'운영 계획(원본).'+ext,'운영 계획.md'])
  assert.match(await textOf(readFileSync(join(root,file))),/상반기 운영 계획 확정본/)
  assert.match(readFileSync(join(folder,'운영 계획.md'),'utf8'),/@p0\.0[\s\S]*상반기 운영 계획 확정본/)
  await page.keyboard.insertText('안') // typing goes on after saving
  await page.waitForFunction(()=>!document.querySelector('#save').disabled)
  await page.click('#save')
  await page.waitForFunction(()=>/v2 저장됨/.test(document.querySelector('#state').textContent))
  assert.match(await textOf(readFileSync(join(folder,'운영 계획 v2.'+ext))),/확정본안/)
  // someone else changed the latest file: it is kept as v3 before ours becomes v4
  writeFileSync(join(root,file),sample(ext,'다른 곳의 수정'))
  await page.keyboard.insertText('!')
  await page.waitForFunction(()=>!document.querySelector('#save').disabled)
  await page.click('#save')
  await page.waitForFunction(()=>/v4 저장됨/.test(document.querySelector('#state').textContent))
  assert.match(await textOf(readFileSync(join(folder,'운영 계획 v3.'+ext))),/다른 곳의 수정/)
  assert.match(await textOf(readFileSync(join(root,file))),/확정본안!/)
  assert.deepEqual(files(root),['운영 계획','운영 계획.'+ext])
  // the owner's records hold every version with its content
  const {findDocument}=await import('../src/library.mjs')
  const entry=findDocument(root,file)
  assert.deepEqual(entry.versions.map(v=>[v.n,v.action]),[[1,'edit'],[2,'edit'],[3,'external'],[4,'edit']])
  // the versions panel lists them and brings back the original as v5
  page.on('dialog',d=>d.accept())
  await page.click('#versions')
  await page.waitForSelector('#history-list li.original')
  assert.equal(await page.locator('#history-list li').count(),5)
  await page.click('#history-list li.original button')
  await page.waitForFunction(()=>/v5 저장됨/.test(document.querySelector('#state').textContent))
  assert.doesNotMatch(await editorText(page),/확정본/)
  assert.match(await textOf(readFileSync(join(root,file))),/\n상반기 운영 계획\s*$/)
})

test('표 · 입력 탭의 표 칸 고르기로 표를 넣으면 표 상황 탭이 나온다',{skip},async t=>{
  const {page,frame}=await open(t,'hwp')
  await page.click('#mode-edit')
  await typeAtEnd(page,'')
  await page.keyboard.press('Enter')
  await frame.click('.q-tab:text-is("입력")')
  await frame.click('.q-btn[data-cmd="table:create"]')
  const cell=frame.locator('div[data-row="1"][data-col="2"]').first()
  await cell.hover();await cell.click()
  await frame.waitForFunction(()=>window.qwenShell.state().tabs.includes('표'))
  assert.equal((await page.evaluate(()=>window.hwpInvoke('listTables',[]))).count,1)
  await page.waitForFunction(()=>!document.querySelector('#save').disabled)
})

test('AI · 할 일 목록(완료/실패)만 보이고 고친 내용은 새 버전으로 저장, 되돌리기도 새 버전',{skip},async t=>{
  const seen=[]
  const transport=scripted([
    {tool:'replace_text',input:{find:'상반기 운영 계획',replace:'하반기 운영 계획'}},
    {tool:'fill_cells',input:{table:1,cells:[{row:1,col:1,text:'담당자'}]}},
    {text:'제목을 바꿨습니다.'},
    {tool:'replace_text',input:{find:'상반기 운영 계획',replace:'질문 모드'}},
    {text:'질문 모드에서는 바꾸지 않았습니다.'},
  ],seen)
  const {page,root,file,folder}=await open(t,'hwpx',{transport})
  const first=await ask(page,'제목을 하반기로 바꾸고 담당자 표를 채워줘')
  assert.deepEqual(first.tasks.map(x=>x.split(':')[0]),['task done','task failed'])
  assert.equal(first.text,'제목을 바꿨습니다.')
  assert.match(first.footer,/^v1 저장 · 변경 1건$/)
  assert.equal(await page.locator('.gate-msg.assistant').last().locator('details.gate-details').getAttribute('open'),null,'과정은 접혀 있다')
  assert.match(await editorText(page),/하반기 운영 계획/)
  assert.match(await textOf(readFileSync(join(folder,'운영 계획 v1.hwpx'))),/하반기 운영 계획/)
  assert.match(seen[0].system,/한국 공문서/)
  const user=seen[0].messages.find(m=>m.role==='user')
  assert.match(user.text,/\[현재 화면\] 1\/1쪽/)
  assert.match(user.text,/- p0\.0 문단 .*10pt.*"상반기 운영 계획"/)
  assert.ok(user.text.includes('[쓸 수 있는 도구] '+seen[0].tools.map(t=>t.name).join(', ')))
  assert.match(user.text,/\[요청\]\n제목을 하반기로/)
  assert.equal(user.images.length,1)
  assert.equal(user.images[0].mime,'image/png')
  assert.match(user.images[0].base64,/^iVBORw0KGgo/)
  const {findDocument}=await import('../src/library.mjs')
  const v1=findDocument(root,file).versions.at(-1)
  assert.equal(v1.action,'ai');assert.equal(v1.request,'제목을 하반기로 바꾸고 담당자 표를 채워줘')
  assert.deepEqual(v1.tasks.map(t=>t.status),['done','failed'])
  // the green and red marks
  const colors=await page.$$eval('.gate-tasks li .task-title',l=>l.map(x=>getComputedStyle(x).textDecorationLine+'|'+getComputedStyle(x.parentElement).color))
  assert.match(colors[0],/line-through/);assert.doesNotMatch(colors[1],/line-through/)
  await page.click('.gate-changes button')
  await page.getByText('되돌렸습니다',{exact:true}).waitFor()
  await page.waitForFunction(()=>/v2 저장됨/.test(document.querySelector('#state').textContent))
  assert.match(await textOf(readFileSync(join(root,file))),/상반기 운영 계획/)
  assert.deepEqual(files(folder),['운영 계획 v1.hwpx','운영 계획 v2.hwpx','운영 계획(원본).hwpx'])
  const second=await ask(page,'제목 바꿀 수 있어?','read')
  assert.equal(second.footer,null)
  assert.ok(!seen.at(-1).tools.some(t=>t.name==='replace_text'),'질문만 모드에는 쓰기 도구가 없다')
  assert.match(await editorText(page),/상반기 운영 계획/)
})

test('집중 편집 · 내용만 꺼내 AI가 고치고 원본 모양 그대로 반영해 새 버전',{skip},async t=>{
  const transport=scripted([
    {tool:'read_content',input:{}},
    {tool:'set_block',input:{id:'p0.0',text:'2027년 하반기 운영 계획'}},
    {tool:'insert_after',input:{id:'p0.0',text:'담당: 경영지원팀'}},
    {text:'고쳤습니다.'},
  ])
  const {page,root,file,folder}=await open(t,'hwp',{transport})
  // a rewrite-like request offers the focused way first
  await page.fill('.gate-composer textarea','문서를 전체적으로 다시 써줘')
  await page.click('.gate-row button.primary')
  await page.click('.gate-choice button.primary')
  await page.waitForFunction(()=>document.body.dataset.mode==='focus')
  assert.equal(await page.isVisible('#stage'),false)
  await page.waitForFunction(()=>!document.querySelector('.gate-row button.primary').classList.contains('stop')&&document.querySelectorAll('.block').length>=2)
  const cards=await page.$$eval('.block textarea',l=>l.map(x=>x.value))
  assert.deepEqual(cards,['2027년 하반기 운영 계획','담당: 경영지원팀'])
  assert.equal(await page.locator('.block.changed').count(),2)
  assert.equal(await textOf(readFileSync(join(root,file))).then(t=>/하반기/.test(t)),false,'반영 전에는 원본 그대로')
  // the owner edits a card too, then applies
  await page.locator('.block textarea').nth(1).fill('담당: 경영지원팀 홍길동')
  await page.click('#focus-apply')
  await page.waitForFunction(()=>document.body.dataset.mode==='read')
  await page.waitForFunction(()=>/v1 저장됨/.test(document.querySelector('#state').textContent))
  const text=await textOf(readFileSync(join(folder,'운영 계획 v1.hwp')))
  assert.match(text,/2027년 하반기 운영 계획/);assert.match(text,/담당: 경영지원팀 홍길동/)
  assert.match(await editorText(page),/담당: 경영지원팀 홍길동/)
  const tasks=await page.$$eval('.gate-messages .gate-tasks',l=>[...l.at(-1).querySelectorAll('li')].map(x=>x.className))
  assert.ok(tasks.length>=2&&tasks.every(c=>c==='task done'))
  assert.deepEqual(await page.$$eval('.gate-msg.assistant.has-tasks',l=>[...l[0].querySelectorAll('.task-title')].map(x=>x.textContent)),['고침 · 2027년 하반기 운영 계획','추가 · 담당: 경영지원팀'])
  assert.deepEqual(files(folder),['운영 계획 v1.hwp','운영 계획(원본).hwp'])
  const {findDocument}=await import('../src/library.mjs')
  assert.equal(findDocument(root,file).versions.at(-1).action,'focus')
})

test('표시 · 동그라미가 캡처되어 다음 질문에 이미지로 전달, 완료하면 표시가 지워짐',{skip},async t=>{
  const seen=[]
  const transport=scripted([{text:'표시한 곳은 제목입니다.'}],seen)
  const {page}=await open(t,'hwp',{transport})
  await page.click('#mark')
  assert.equal(await page.isVisible('#marking'),true)
  await page.mouse.move(380,200);await page.mouse.down();await page.mouse.move(720,300,{steps:8});await page.mouse.up()
  await page.waitForSelector('.gate-chip img')
  const src=await page.getAttribute('.gate-chip img','src')
  assert.match(src,/^data:image\/png;base64,/)
  await page.click('[data-act=done]')
  assert.equal(await page.isVisible('#marking'),false)
  await ask(page,'동그라미 친 곳이 뭐야?','read')
  const user=seen[0].messages.find(m=>m.role==='user')
  assert.equal(user.images.length,2)
  assert.equal(user.images[0].mime,'image/png')
  assert.notEqual(user.images[0].base64,user.images[1].base64)
  assert.equal('data:image/png;base64,'+user.images[1].base64,src)
  assert.equal(await page.locator('.gate-chip').count(),0)
})

test('보기 도구 · 끝과 처음으로 스크롤하고 현재 쪽만 다시 읽는다. 찾기와 확대는 문서를 바꾸지 않는다',{skip},async t=>{
  const transport=scripted([
    {tool:'view_scroll',input:{to:'bottom'}},{text:'맨 아래입니다.'},
    {tool:'view_scroll',input:{to:'top'}},{text:'맨 위입니다.'},
    {tool:'view_find',input:{text:'운영비'}},{text:'찾았습니다.'},
    {tool:'view_find',input:{text:'운영비'}},{tool:'view_zoom',input:{percent:125}},{text:'다음 항목입니다.'},
  ])
  const {page,frame}=await open(t,'hwp',{transport,build(d){
    for(const [i,line] of ['중간의 운영비 내역','마지막 운영비 합계'].entries()){
      d.insertPageBreak(0,i,d.getParagraphLength(0,i))
      d.insertText(0,i+1,0,line)
    }
  }})
  const {seen}=transport
  const scroll=()=>frame.$eval('#scroll-container',b=>({top:b.scrollTop,max:b.scrollHeight-b.clientHeight}))
  const output=i=>seen[i].messages.at(-1).results[0].output
  assert.equal((await ask(page,'맨 아래로 스크롤해 줘','read')).footer,null)
  const {top,max}=await scroll()
  assert.ok(max>0&&Math.abs(top-max)<=1)
  assert.match(output(1),/3\/3쪽/)
  assert.equal((await ask(page,'맨 위로','read')).footer,null)
  const last=seen[2].messages.at(-1).text
  assert.match(last,/\[현재 화면\] 3\/3쪽/)
  assert.match(last,/마지막 운영비 합계/)
  assert.doesNotMatch(last,/중간의 운영비 내역|상반기 운영 계획|fill_cells/)
  assert.equal((await scroll()).top,0)
  assert.match(output(3),/1\/3쪽/)
  await ask(page,'운영비를 찾아줘')
  assert.match(output(5),/2\/3쪽.*중간의 .*운영비.* 내역/)
  assert.ok((await scroll()).top>0)
  await ask(page,'다음 운영비를 찾아서 125%로 확대해 줘')
  assert.match(seen[6].messages.at(-1).text,/선택: "운영비"/)
  assert.match(output(7),/3\/3쪽.*합계/)
  assert.equal(await frame.evaluate(()=>window.rhwpStudio.automation.getContext().zoom),1.25)
  assert.equal(await page.isDisabled('#save'),true)
})

test('표 채우기 · 같은 열의 글꼴·크기·굵기·기울임·색을 따르고 한 번에 되돌린다',{skip},async t=>{
  const transport=scripted([
    {tool:'fill_cells',input:{table:1,cells:[{row:2,col:2,text:'홍길동'}]}},
    {text:'담당자를 적었습니다.'},
  ])
  const {page,frame}=await open(t,'hwp',{transport,build(d){
    d.splitParagraph(0,0,d.getParagraphLength(0,0))
    const {paraIdx:p,controlIdx:c}=JSON.parse(d.createTable(0,1,0,3,2))
    const format=JSON.stringify({fontName:'맑은 고딕',fontSize:1600,bold:true,italic:true,textColor:'#123456'})
    for(const [i,text] of ['기획','김철수','운영','','회계','이영희'].entries()){
      if(text)d.insertTextInCell(0,p,c,i,0,0,text)
      if(i===1||i===5)d.applyCharFormatInCell(0,p,c,i,0,0,text.length,format)
    }
  }})
  const shapes=()=>frame.evaluate(()=>window.rhwpStudio.plugins.loaded.get('ieum-agent').facade.read(d=>
    [1,3,5].map(i=>{
      const {fontFamily,fontSize,bold,italic,textColor}=JSON.parse(d.getCellCharPropertiesAt(0,1,0,i,0,0))
      return {fontFamily,fontSize,bold,italic,textColor}
    })))
  const before=await shapes()
  assert.notDeepEqual(before[0],before[1])
  const result=await ask(page,'표 1의 2행 2열에 홍길동을 써 줘')
  assert.match(result.footer,/변경 1건/)
  assert.match(transport.seen[0].messages.at(-1).text,/t1\[1,2\] 표 칸 · 맑은 고딕 16pt · 굵게 .*김철수/)
  assert.match(transport.seen[1].messages.at(-1).results[0].output,/· 글자 모양: 맑은 고딕 16pt/)
  assert.deepEqual(await shapes(),[before[0],before[0],before[2]])
  const read=()=>page.evaluate(async()=>(await window.hwpInvoke('readTable',[1,null])).cells.find(c=>c.row===2&&c.col===2).text)
  assert.equal(await read(),'홍길동')
  await page.click('.gate-changes button')
  await page.getByText('되돌렸습니다',{exact:true}).waitFor()
  assert.equal(await read(),'')
  assert.deepEqual(await shapes(),before)
})

test('PDF · 저장 전 내용까지 PDF로 만들어 문서 폴더에 저장하고 결과 창 열기',{skip},async t=>{
  const opened=[]
  const {page,root,folder}=await open(t,'hwpx',{openPDF:async(base,path)=>opened.push([base,path])})
  await page.click('#mode-edit')
  await typeAtEnd(page,' 초안')
  await page.click('#export-pdf')
  await page.getByText('PDF 저장 완료 · 운영 계획.pdf',{exact:true}).waitFor({timeout:30000})
  assert.deepEqual(opened,[[root,join(folder,'운영 계획.pdf')]])
  const {openDocument}=await import('../src/session.mjs')
  const pdf=await openDocument(root,'운영 계획/운영 계획.pdf')
  t.after(()=>pdf.close())
  assert.match(pdf.blocks.map(b=>b.text).join('').replace(/\s/g,''),/상반기운영계획초안/)
})
