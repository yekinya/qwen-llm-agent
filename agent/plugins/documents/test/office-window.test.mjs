import {scripted} from './panel-fixture.mjs'
// Rebuild the renderer with node scripts/build-office.mjs docs before this suite.
import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {existsSync,mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync,readdirSync} from 'node:fs'
import {PNG} from 'pngjs'
import {launch} from '../../../visual/runtime.mjs'
import {show} from '../src/window.mjs'
import {docsReady,wordSession} from '../src/office-window.mjs'
import {loadEngine} from '../gate/gate.mjs'
import {liveSkill} from '../gate/formats/live.mjs'
import {openWord,saveWord} from '../gate/formats/docx.mjs'
import {fromMarkdown,toMarkdown} from '../src/focus.mjs'
import {convert} from '../formats/convert.mjs'
import {findDocument} from '../src/library.mjs'

const skip=docsReady()&&existsSync(new URL('../.local/engine/cli/engine.mjs',import.meta.url))?false:'문서 엔진과 편집기 빌드가 필요합니다.'
const origin='https://office.local'
const stem='운영 계획'
const body='상반기 운영 보고서'
const markdown='# 운영 계획\n\n'+body+'\n\n예산과 일정은 금요일 회의에서 확정합니다.'
async function open(t,{ext='docx',transport,openPDF,md=markdown}={}){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'word-window-')))
  let browser
  const errors=[],external=[],opens=[]
  t.after(async()=>{
    await browser?.close().catch(()=>{})
    rmSync(root,{recursive:true,force:true})
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])
  })
  const folder=join(root,stem),file=stem+'.'+ext,top=join(root,stem+'.docx')
  const docx=await fromMarkdown(md,'docx')
  const data=ext==='docx'?docx:Buffer.from((await convert(docx,'docx',[ext]))[ext])
  writeFileSync(join(root,file),data)
  browser=(await launch()).browser
  // Install before show() creates or navigates the page, including boot and workers.
  browser.on('context',context=>{
    context.on('weberror',e=>errors.push(e.error().message))
    context.on('request',req=>{
      const url=new URL(req.url())
      if(url.origin!==origin)external.push(req.url())
      if(url.pathname.startsWith('/__file/'))opens.push(url.pathname)
    })
  })
  const view=await show({root,file,browser,viewport:{width:1440,height:960},transport,openPDF})
  const {page}=view
  page.setDefaultTimeout(15000)
  const frame=page.frame({url:origin+'/editor/docs/index.html'})
  assert.ok(frame)
  const editor=frame.locator('.editor-scroll .doc-live .ProseMirror.doc-page').first()
  await editor.getByText(body,{exact:true}).first().waitFor()
  return {...view,frame,editor,root,file,folder,top,data,opens}
}

async function typeAtEnd({editor,page},text){
  const paragraph=editor.locator('p').filter({hasText:body}).first()
  const {width,height}=await paragraph.boundingBox()
  // Clicks on the same spot in quick succession count as a double/triple click
  // and select the paragraph; leave the double-click interval between them.
  await page.waitForTimeout(600)
  await paragraph.click({position:{x:width-8,y:height/2}})
  await page.keyboard.press('End')
  await page.keyboard.insertText(text)
}
const saved=(page,n)=>page.getByText('v'+n+' 저장됨',{exact:true}).and(page.locator('#state')).waitFor()
const onDisk=path=>toMarkdown(readFileSync(path),'docx')

test('문서 창 · 합성 문서를 한국어로 열고 외부 요청과 오류가 없다',{skip},async t=>{
  const {page,frame,editor,opens}=await open(t)
  assert.equal(page.url(),origin+'/')
  assert.match(await page.title(),/운영 계획\.docx/)
  for(const title of [await page.title(),await frame.title()])assert.doesNotMatch(title,/ieumoffice|rhwp|qwen|이음오피스/i)
  assert.equal(await frame.getAttribute('html','lang'),'ko-KR')
  assert.equal(await frame.evaluate(()=>window.qwenAgent.kind),'docs')
  assert.match(await editor.innerText(),/예산과 일정/)
  assert.equal(opens.length,1)
  assert.equal(await page.evaluate(url=>fetch(url).then(r=>r.status),opens[0]),404)
})

async function crop({frame,page}){
  await frame.evaluate(async()=>{
    document.querySelector('.editor-scroll').scrollTo(0,0)
    await document.fonts.ready
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  // The ribbon opens over a few frames: wait until the page stops moving.
  const wrap=frame.locator('.editor-scroll .doc-live .page-wrap').first()
  let paper=await wrap.boundingBox()
  for(let i=0;i<20;i++){
    await page.waitForTimeout(100)
    const next=await wrap.boundingBox()
    if(next.y===paper.y&&next.x===paper.x)break
    paper=next
  }
  assert.ok(paper.width>=600&&paper.height>=320)
  const clip={x:Math.round(paper.x)+8,y:Math.round(paper.y)+8,width:Math.floor(paper.width)-16,height:300}
  const image=PNG.sync.read(await page.screenshot({clip,animations:'disabled',caret:'hide',scale:'css'}))
  let ink=0
  for(let i=0;i<image.data.length;i+=4)if(image.data[i]<160)ink++
  assert.ok(ink>200,'비어 있는 영역을 비교하지 않습니다.')
  return image
}

test('보기와 편집 · 같은 첫 쪽, 리본과 입력 가능 여부만 전환',{skip},async t=>{
  const view=await open(t)
  const {page,frame,editor}=view
  assert.equal(await page.getAttribute('body','data-mode'),'read')
  assert.equal(await frame.isVisible('.ribbon'),false)
  assert.ok(await frame.isVisible('.status-bar'))
  assert.equal(await editor.getAttribute('contenteditable'),'false')
  // Compare the untouched page first: a click leaves a caret line that edit mode shows.
  const read=await crop(view)
  const before=await editor.innerText()
  await typeAtEnd(view,' 보기 입력')
  assert.equal(await editor.innerText(),before)
  assert.equal(await page.isDisabled('#save'),true)
  await page.click('#mode-edit')
  await frame.locator('.ribbon-tab').filter({hasText:/^삽입$/}).waitFor()
  assert.equal(await editor.isEditable(),true)
  assert.ok(await frame.isVisible('.status-bar'))
  const edit=await crop(view)
  assert.deepEqual([edit.width,edit.height],[read.width,read.height])
  let diff=0
  for(let i=0;i<read.data.length;i+=4){
    if([0,1,2].some(k=>Math.abs(read.data[i+k]-edit.data[i+k])>12))diff++
  }
  const ratio=diff/(read.width*read.height)
  assert.ok(ratio<.02,'첫 쪽 픽셀 차이 '+(ratio*100).toFixed(2)+'%')
  await typeAtEnd(view,' 편집 입력')
  assert.match(await editor.innerText(),/편집 입력/)
  await page.click('#mode-read')
  assert.equal(await editor.getAttribute('contenteditable'),'false')
  await typeAtEnd(view,' 잠금')
  assert.doesNotMatch(await editor.innerText(),/잠금/)
})

test('Cmd+S, 머리줄과 리본 저장 · 각각 새 버전을 만들고 원본과 내용을 보관',{skip},async t=>{
  const view=await open(t)
  const {page,frame,folder,top,data}=view
  await page.click('#mode-edit')
  await typeAtEnd(view,' 확정본')
  await page.waitForSelector('#save:enabled')
  await page.keyboard.press('Meta+s')
  await saved(page,1)
  assert.deepEqual(readdirSync(folder).filter(n=>!n.startsWith('.')).sort(),[stem+' v1.docx',stem+'(원본).docx',stem+'.md'])
  assert.deepEqual(readFileSync(join(folder,stem+'(원본).docx')),data)
  assert.deepEqual(readFileSync(join(folder,stem+' v1.docx')),readFileSync(top))
  assert.match(await onDisk(top),/상반기 운영 보고서 확정본/)
  assert.match(readFileSync(join(folder,stem+'.md'),'utf8'),/확정본/)
  await typeAtEnd(view,' 수정')
  await page.click('#save')
  await saved(page,2)
  await typeAtEnd(view,' 추가')
  await frame.locator('.ribbon-tabs .qa-btn').first().click()
  await saved(page,3)
  assert.match(await onDisk(top),/수정 추가/)
  await page.click('#versions')
  await page.click('#history-list .original button')
  await saved(page,4)
  assert.doesNotMatch(await view.editor.innerText(),/확정본/)
  assert.deepEqual(readFileSync(top),data)
})

async function ask(page,question,mode='edit'){
  const messages=page.locator('.gate-msg.assistant')
  const index=await messages.count()
  await page.selectOption('.gate-row select',mode)
  await page.fill('.gate-composer textarea',question)
  await page.click('.gate-row button.primary')
  const reply=messages.nth(index)
  await reply.waitFor()
  await page.waitForSelector('.gate-composer textarea:enabled')
  assert.ok(!await reply.evaluate(el=>el.classList.contains('failed')),await reply.innerText())
  return reply
}

const replace={tool:'apply_ops',input:{ops:[{op:'findReplace',find:'상반기',replace:'하반기'}]}}
test('AI · 현재 쪽과 스크린샷, 즉시 편집과 작업 목록, 다시 열지 않고 버전 저장',{skip},async t=>{
  const transport=scripted([
    replace,
    {text:'하반기로 바꿨습니다.'},
  ])
  const {page,root,file,editor,top,opens}=await open(t,{transport})
  const question='상반기를 하반기로 바꿔줘'
  await ask(page,question)
  const first=transport.seen[0],user=first.messages.find(m=>m.role==='user')
  assert.match(user.text,/\[현재 화면\] 1\/1쪽/)
  assert.match(user.text,/- #1 문단 .*pt.*\(\d+,\d+\).*"상반기 운영 보고서"/)
  assert.ok(user.text.includes('[쓸 수 있는 도구] '+first.tools.map(t=>t.name).join(', ')))
  assert.ok(first.tools.some(t=>t.name==='apply_ops'))
  assert.equal(user.images[0].mime,'image/png')
  assert.ok(PNG.sync.read(Buffer.from(user.images[0].base64,'base64')).width>0)
  await page.waitForSelector('.gate-msg.assistant:not(.working) .task.done')
  assert.ok(await page.textContent('.gate-tasks .task-title'))
  await saved(page,1)
  assert.match(await editor.innerText(),/하반기 운영 보고서/)
  assert.match(await onDisk(join(root,stem,stem+' v1.docx')),/하반기 운영 보고서/)
  assert.equal(opens.length,1)
  const record=findDocument(root,file).versions[0]
  assert.equal(record.action,'ai')
  assert.equal(record.request,question)
  assert.equal(record.tasks[0].status,'done')
  await page.click('.gate-changes button')
  await saved(page,2)
  assert.match(await editor.innerText(),/상반기 운영 보고서/)
  assert.match(await onDisk(top),/상반기 운영 보고서/)
  assert.equal(findDocument(root,file).versions.at(-1).action,'restore')
})

test('보기 도구 · 현재 쪽에서 이동, 찾아 선택과 순환, 배율 변경은 저장하지 않는다',{skip},async t=>{
  const md=[body,...Array.from({length:175},(_,i)=>'검토 문단 '+i),'마지막 쪽 결산자료'].join('\n\n')
  const steps=[
    {tool:'view_scroll',input:{to:'bottom'}},
    {tool:'view_scroll',input:{to:'top'}},
    {tool:'view_find',input:{text:'결산자료'}},
    {tool:'view_find',input:{text:'결산자료'}},
    {tool:'view_zoom',input:{percent:125}},
    {tool:'view_scroll',input:{to:'page',page:2}},
    {tool:'view_scroll',input:{to:'next'}},
    {tool:'view_scroll',input:{to:'prev'}},
    {tool:'view_zoom',input:{fit:'page'}},
    {tool:'view_zoom',input:{fit:'width'}},
  ]
  const transport=scripted(steps.flatMap(step=>[step,{text:'확인했습니다.'}]))
  const {page,frame,folder}=await open(t,{md,transport})
  await frame.waitForFunction(()=>window.__aidocs.pageInfo().pages>=3)
  const scroll=()=>frame.$eval('.editor-scroll',b=>({top:b.scrollTop,max:b.scrollHeight-b.clientHeight}))
  const move=async question=>{
    await ask(page,question,'read')
    assert.equal(await page.isDisabled('#save'),true)
    const r=transport.seen.at(-1).messages.at(-1).results[0]
    assert.ok(!r.isError,r.output)
    return r.output
  }
  const last=await move('맨 아래로')
  const {top,max}=await scroll()
  assert.ok(max>0&&Math.abs(top-max)<=1)
  const pages=await frame.evaluate(()=>window.__aidocs.pageInfo().pages)
  assert.equal(last,`현재 ${pages}/${pages}쪽입니다.`)
  assert.equal(await move('맨 위로'),`현재 1/${pages}쪽입니다.`)
  assert.equal((await scroll()).top,0)
  const screen=transport.seen[2].messages.find(m=>m.role==='user').text.split('[쓸 수 있는 도구]')[0]
  assert.ok(screen.includes(`[현재 화면] ${pages}/${pages}쪽`))
  assert.match(screen,/마지막 쪽 결산자료/)
  assert.ok(!screen.includes(body))
  assert.ok(!transport.seen[0].tools.some(t=>t.name==='apply_ops'))
  {const out=await move("결산자료를 찾아줘");assert.ok(out.includes(`${pages}/${pages}쪽`),out)}
  assert.ok((await scroll()).top>0)
  await frame.waitForFunction(()=>{
    const {doc,selection}=window.__aidocs.editor.state
    return doc.textBetween(selection.from,selection.to)==='결산자료'
  },null,{timeout:3000})
  assert.match(await move('다음 결산자료를 찾아줘'),/처음부터 다시 찾음/)
  assert.match(transport.seen[6].messages.find(m=>m.role==='user').text,/선택: "결산자료"/)
  assert.match(await move('확대해줘'),/125%/)
  assert.equal((await frame.textContent('.status-bar .zoom-value')).trim(),'125%')
  assert.match(await move('2쪽으로'),/현재 2\//)
  assert.match(await move('다음 쪽'),/현재 3\//)
  assert.match(await move('이전 쪽'),/현재 2\//)
  await move('한 쪽에 맞춰줘')
  const fitPage=await frame.evaluate(()=>window.__aidocs.pageInfo().zoom)
  await move('폭에 맞춰줘')
  assert.ok(await frame.evaluate(()=>window.__aidocs.pageInfo().zoom)>fitPage)
  assert.equal(existsSync(folder),false)
})

const tableMd=body+'\n\n| 구분 | 담당 |\n|---|---|\n| 기획 | 하나 |\n| 제작 | |\n| 검토 | 둘 |'
const range={startBlockIndex:1,endBlockIndex:1}
const fill=[
  {tool:'read_blocks',input:range},
  {tool:'replace_blocks',input:{...range,html:'<table><tr><th>구분</th><th>담당</th></tr><tr><td>기획</td><td>하나</td></tr><tr><td>제작</td><td>새담당</td></tr><tr><td>검토</td><td>둘</td></tr></table>'}},
]
function stylePeers(){
  const ed=window.__aidocs.editor
  const tr=ed.state.tr
  tr.doc.descendants((n,p)=>{
    if(!n.isText||!['하나','둘'].includes(n.text))return
    tr.addMark(p,p+n.nodeSize,ed.schema.marks.docTextStyle.create({font:'궁서',sizeHalfPoints:31,color:'284672'}))
    tr.addMark(p,p+n.nodeSize,ed.schema.marks.bold.create())
  })
  ed.view.dispatch(tr)
}
function columnMarks(){
  const table=window.__aidocs.editor.state.doc.child(1)
  return [1,2,3].map(row=>table.child(row).child(1).firstChild.firstChild.marks.map(m=>m.toJSON()))
}
function checkColumn([first,filled,last]){
  assert.ok(first.some(m=>m.type==='docTextStyle'&&m.attrs.font==='궁서'&&m.attrs.sizeHalfPoints===31&&m.attrs.color==='284672'))
  assert.ok(first.some(m=>m.type==='bold'))
  assert.deepEqual(filled,first)
  assert.deepEqual(filled,last)
}
test('표 채우기 · 빈 칸은 같은 열의 글꼴·크기·굵기·색을 따른다',{skip},async t=>{
  const transport=scripted([...fill,{text:'담당자를 채웠습니다.'}])
  const {page,frame,folder}=await open(t,{md:tableMd,transport})
  await frame.evaluate(stylePeers)
  await ask(page,'제작 담당 칸에 새담당을 적어줘')
  await saved(page,1)
  checkColumn(await frame.evaluate(columnMarks))
  assert.match(transport.seen[2].messages.at(-1).results[0].output,/· 글자 모양: 궁서 15\.5pt/)
  assert.match(await onDisk(join(folder,stem+' v1.docx')),/새담당/)
})

for(const ext of ['doc','odt'])test(ext+' · 문서를 열고 DOCX로 저장',{skip},async t=>{
  const view=await open(t,{ext})
  await view.page.click('#mode-edit')
  await typeAtEnd(view,' 변경')
  await view.page.click('#save')
  await saved(view.page,1)
  assert.match(await onDisk(view.top),/상반기 운영 보고서 변경/)
  assert.deepEqual(readFileSync(join(view.root,view.file)),view.data)
  assert.deepEqual(readFileSync(join(view.folder,stem+'(원본).'+ext)),view.data)
})

test('집중 편집 · 내용 반영과 PDF 내보내기',{skip},async t=>{
  const opened=[]
  const {page,root,editor,top,folder}=await open(t,{openPDF:(...args)=>opened.push(args)})
  await page.click('#mode-focus')
  const block=page.locator('.block textarea').nth(1)
  await block.fill('변경된 보고서')
  assert.doesNotMatch(await onDisk(top),/변경된 보고서/)
  await page.click('#focus-apply')
  await page.waitForSelector('body[data-mode=read]')
  await saved(page,1)
  assert.match(await editor.innerText(),/변경된 보고서/)
  await page.click('#export-pdf')
  await page.getByText('PDF 저장 완료 · 운영 계획.pdf',{exact:true}).waitFor({timeout:30000})
  assert.deepEqual(opened,[[root,join(folder,stem+'.pdf')]])
})

// Exercise the real adapter, renderer skill and PM transactions in the
// engine's DOM. Only layout, the screenshot and Electron's app hook are fakes.
test('Word Node · 실시간 도구, 읽기 제한, 모양 상속과 한 번의 저장·되돌리기',{
  skip:!existsSync(new URL('../.local/engine/cli/engine.mjs',import.meta.url))||
    !existsSync(new URL('../.local/ieum-cli/apps/docs/src/renderer/ai/docs-skill.ts',import.meta.url)),
},async t=>{
  const {build}=await import('esbuild')
  const {fileURLToPath}=await import('node:url')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'word-live-'))),file=stem+'.docx'
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const E=await loadEngine()
  const bytes=await fromMarkdown(tableMd+'\n\n## 차례\n\n### 하위 제목\n\n- 첫 항목\n\n1. 번호 항목','docx')
  writeFileSync(join(root,file),bytes)
  const word=await openWord(bytes,'docx'),{editor,numIds}=word.doc
  t.after(()=>E.closeDocument(word.doc))
  const {outputFiles}=await build({write:false,bundle:true,format:'esm',platform:'browser',loader:{'.css':'empty'},
    define:{__QWEN_APP__:'"docs"','process.env.NODE_ENV':'"production"'},
    stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
      import './office/entry/qwen-adapter.ts'
      export {createDocsSkill} from './.local/ieum-cli/apps/docs/src/renderer/ai/docs-skill.ts'
      export {markDocSeen} from './.local/ieum-cli/apps/docs/src/renderer/ai/tools.ts'
      export {findMatches} from './.local/ieum-cli/apps/docs/src/renderer/components/FindPanel.tsx'
      export {TableMap} from '@tiptap/pm/tables'
    `}})
  window.desktop={onOpenDocx(){}}
  const {createDocsSkill,markDocSeen,TableMap,findMatches}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
  const frame=()=>({evaluate:(fn,args)=>fn(args)})
  const page={locator:()=>({boundingBox:()=>({x:0,y:0,width:1,height:1})}),
    screenshot:async()=>PNG.sync.write(new PNG({width:1,height:1}))}
  let reopened,stored=0
  const transport=scripted([replace,...fill,{tool:'insert_content',input:{afterBlockIndex:5,
    html:'<p>추가 문단</p><h2>새 제목</h2><ul><li>추가 항목</li></ul>'}},{text:'완료'}])
  const session=wordSession({root,file,transport,frame,page,emit:(_,data)=>{reopened=session.handlers.takeFile(data.dataUrl.split('/').at(-1))}})
  window.__aidocs={editor,canWrite:()=>true,capture:()=>editor.state.doc,markSeen:()=>markDocSeen(editor),waitForFullContent:async()=>{},
    pageInfo:()=>({page:1,pages:1,zoom:100}),frames:()=>[{top:0,left:0,bottom:900,width:600}],
    find:text=>findMatches(editor,text,{matchCase:false,wholeWord:false}),
    createSkill:()=>createDocsSkill(()=>editor,()=>numIds),tableMap:table=>TableMap.get(table),trackIgnore:'trackIgnore',
    bytes:()=>saveWord(word),async save(){
      stored++
      return (await session.handlers['docs:save']({},file,await saveWord(word),false)).ok
    }}
  const box=editor.view.dom.parentElement
  box.className='editor-scroll page-wrap'
  box.scrollBy=()=>{}
  editor.view.coordsAtPos=()=>({top:15,left:20,bottom:30,right:25})
  editor.state.doc.descendants((n,p)=>{
    if(n.isTextblock)editor.view.nodeDOM(p).getBoundingClientRect=()=>({top:15,bottom:30})
  })
  editor.setEditable(false,false)
  stylePeers()
  const tr=editor.state.tr
  const fonts=new Map([[body,'명조'],['차례','돋움'],['첫 항목','바탕']])
  tr.doc.descendants((n,p)=>{
    if(fonts.has(n.text))tr.addMark(p,p+n.nodeSize,editor.schema.marks.docTextStyle.create({font:fonts.get(n.text),sizeHalfPoints:24}))
  })
  editor.view.dispatch(tr)
  const read=await liveSkill(frame,{readOnly:true})
  assert.deepEqual(read.tools.map(t=>t.name).sort(),['get_document_context','list_styles','read_blocks','read_comments','read_notes','read_revisions'])
  assert.ok((await read.executeTool({name:'apply_ops',input:replace.input})).isError)
  assert.match(editor.state.doc.textContent,/상반기/)
  const agent=window.qwenAgent
  assert.match((await agent.view('view_find',{text:'보고서'})).output,/1\/1쪽/)
  const screen=await agent.view('screen')
  assert.equal(screen.selection,'보고서')
  assert.ok(screen.elements.some(e=>e.kind==='표 칸'&&e.text==='둘'&&e.font==='궁서'&&e.size===15.5&&e.bold))
  assert.match((await agent.view('view_find',{text:'보고서'})).output,/처음부터 다시 찾음/)
  const result=await session.dispatch({op:'ask',question:'보고서와 담당을 수정해 줘'})
  assert.equal(stored,1)
  assert.equal(reopened,undefined)
  assert.equal(result.version,1)
  assert.match(transport.seen[0].messages[0].text,/\[현재 화면\] 1\/1쪽/)
  assert.deepEqual(result.changes.map(c=>c.tool),['apply_ops','replace_blocks','insert_content'])
  assert.match(result.changes[1].summary,/글자 모양: 궁서 15\.5pt/)
  assert.match(result.changes[2].summary,/글자 모양: 명조 12pt, 돋움 12pt, 바탕 12pt/)
  assert.deepEqual([6,7,8].map(i=>editor.state.doc.child(i).firstChild.marks[0].attrs.font),['명조','돋움','바탕'])
  const versionFile=join(root,file.slice(0,-5),file.slice(0,-5)+' v1.docx')
  assert.match(await onDisk(versionFile),/하반기/)
  assert.match(await onDisk(versionFile),/새담당/)
  const storedDoc=await openWord(readFileSync(versionFile),'docx')
  try{
    const table=storedDoc.doc.editor.state.doc.child(1)
    checkColumn([1,2,3].map(row=>table.child(row).child(1).firstChild.firstChild.marks.map(m=>m.toJSON())))
  }finally{E.closeDocument(storedDoc.doc)}
  assert.equal(findDocument(root,file).versions[0].action,'ai')
  assert.deepEqual(await session.dispatch({op:'undo',run:result.run}),{ok:true})
  assert.match(await toMarkdown(reopened,'docx'),/상반기/)
  assert.doesNotMatch(await toMarkdown(reopened,'docx'),/새담당|추가 문단/)
  assert.equal(session.status().version,2)
})
