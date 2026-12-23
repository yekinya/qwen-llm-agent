import {scripted} from './panel-fixture.mjs'
// Rebuild with node scripts/build-office.mjs slides before the browser suite.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PNG} from 'pngjs'
import {launch} from '../../../visual/runtime.mjs'
import {show} from '../src/window.mjs'
import {slidesReady} from '../src/office-window.mjs'
import {fromMarkdown,toMarkdown} from '../src/focus.mjs'
import {findDocument} from '../src/library.mjs'

const skip=slidesReady()&&existsSync(new URL('../.local/engine/cli/engine.mjs',import.meta.url))?false:'문서 엔진과 슬라이드 편집기 빌드가 필요합니다.'
const origin='https://office.local'
const stem='운항 계획',file=stem+'.pptx'
const saved=(page,n)=>page.locator('#state').and(page.getByText('v'+n+' 저장됨',{exact:true})).waitFor()
const onDisk=path=>toMarkdown(readFileSync(path),'pptx')

async function open(t,transport){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'slides-window-')))
  const folder=join(root,stem),top=join(root,file),errors=[],external=[],opens=[],pdf=[]
  let browser
  t.after(async()=>{
    await browser?.close().catch(()=>{})
    rmSync(root,{recursive:true,force:true})
    assert.deepEqual({errors,external},{errors:[],external:[]})
  })
  const data=await fromMarkdown('# Orbit\n\n## Launch\n\n일정 검토\n\n## Return\n\n결산 보고','pptx')
  writeFileSync(top,data)
  browser=(await launch()).browser
  browser.on('context',context=>{
    context.on('weberror',e=>errors.push(e.error().message))
    context.on('request',req=>{
      const url=new URL(req.url())
      if(url.origin!==origin)external.push(url.href)
      if(url.pathname==='/editor/slides/index.html')opens.push(url.pathname)
    })
    context.on('page',page=>page.on('websocket',ws=>external.push(ws.url())))
  })
  const {page}=await show({root,file,browser,viewport:{width:1440,height:960},transport,openPDF:(_,path)=>pdf.push(path)})
  page.setDefaultTimeout(15000)
  const frame=page.frame({url:origin+'/editor/slides/index.html'})
  assert.ok(frame)
  const stage=frame.locator('.stage-rel')
  await stage.locator('canvas').first().waitFor()
  const thumbs=frame.locator('.thumb[role=option]')
  await thumbs.nth(2).locator('canvas').first().waitFor()
  return {page,frame,stage,thumbs,root,top,folder,data,opens,pdf}
}

async function stable({frame,page,stage}){
  await frame.evaluate(async()=>{
    await document.fonts.ready
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  let box=await stage.boundingBox(),still=0
  for(let i=0;i<25;i++){
    await page.waitForTimeout(100)
    const next=await stage.boundingBox()
    if(JSON.stringify(next)===JSON.stringify(box))still++
    else still=0
    box=next
    if(still>=3)return box
  }
  assert.fail('슬라이드 배치가 안정되지 않았습니다.')
}

async function crop(view){
  const box=await stable(view)
  const clip={x:Math.round(box.x)+4,y:Math.round(box.y)+4,width:Math.floor(box.width)-8,height:Math.floor(box.height)-8}
  assert.ok(clip.width>500&&clip.height>280)
  const image=PNG.sync.read(await view.page.screenshot({clip,animations:'disabled',caret:'hide',scale:'css'}))
  let ink=0
  for(let i=0;i<image.data.length;i+=4)if(image.data[i]<160)ink++
  assert.ok(ink>200,'제목이 보이는 영역을 비교합니다.')
  return image
}

async function clickTitle(view){
  const {page,frame}=view
  // Repeated clicks at the same point would select words or paragraphs.
  await page.waitForTimeout(600)
  const rect=await stable(view)
  const {x,y,text}=await frame.evaluate(async()=>{
    const [slide]=await window.slidesApi.getRenderSlides()
    const {box,text}=slide.nodes[0]
    const [line]=text.lines,[run]=line.runs
    return {text:run.text,x:(box.x+text.insets.l+run.x+run.widthPx/2)/slide.widthPx,
      y:(box.y+text.insets.t+line.top+line.height/2)/slide.heightPx}
  })
  // Playwright boundingBox is already relative to the outer viewport.
  await page.mouse.click(rect.x+x*rect.width,rect.y+y*rect.height)
  return text
}

async function type(view,text,commit=true){
  const {frame,page}=view
  await clickTitle(view)
  const editor=frame.locator('.slide-text-editor[contenteditable=true]')
  await editor.waitFor()
  await page.keyboard.press('End')
  await page.keyboard.type(text)
  if(commit){
    await page.keyboard.press('Escape')
    await editor.waitFor({state:'detached'})
  }
  await page.waitForSelector('#save:enabled')
}

test('슬라이드 창 · 한국어로 열고 보기와 편집에서 같은 화면과 선택한 쪽을 유지한다',{skip},async t=>{
  const view=await open(t)
  const {page,frame,thumbs}=view
  assert.equal(page.url(),origin+'/')
  assert.ok((await page.title()).includes(file))
  for(const title of [await page.title(),await frame.title()])assert.doesNotMatch(title,/ieum|genoffice|qwen|rhwp|이음오피스/i)
  assert.equal(await frame.getAttribute('html','lang'),'ko-KR')
  assert.equal(await frame.evaluate(()=>window.qwenAgent.kind),'slides')
  assert.equal(await thumbs.count(),3)
  for(const thumb of await thumbs.all())assert.ok(await thumb.locator('canvas').first().isVisible())
  assert.equal(await frame.isVisible('.ribbon'),false)
  const read=await crop(view)
  assert.equal(await clickTitle(view),'Orbit')
  await page.keyboard.type('Locked')
  await page.keyboard.press('Delete')
  assert.equal(await frame.locator('.slide-text-editor').count(),0)
  assert.equal(await frame.evaluate(()=>window.slidesApi.isDirty()),false)
  assert.equal(await page.isDisabled('#save'),true)
  await page.click('#mode-edit')
  await frame.locator('.ribbon-tab').filter({hasText:/^삽입$/}).waitFor()
  const edit=await crop(view)
  assert.deepEqual([edit.width,edit.height],[read.width,read.height])
  let diff=0
  for(let i=0;i<read.data.length;i+=4)if([0,1,2].some(k=>Math.abs(read.data[i+k]-edit.data[i+k])>12))diff++
  const ratio=diff/(read.width*read.height)
  assert.ok(ratio<.02,'슬라이드 픽셀 차이 '+(ratio*100).toFixed(2)+'%')
  await clickTitle(view)
  assert.equal((await frame.locator('.slide-text-editor').innerText()).trim(),'Orbit')
  await page.keyboard.press('Escape')
  await page.click('#mode-read')
  await thumbs.nth(1).click()
  await frame.locator('.thumb.active[data-index="1"]').waitFor()
  await page.click('#mode-edit')
  await frame.locator('.ribbon').waitFor()
  assert.equal(await thumbs.nth(1).getAttribute('aria-selected'),'true')
  assert.equal((await frame.evaluate(()=>window.qwenAgent.view('screen'))).page,2)
})

test('슬라이드 창 · 단축키, 머리줄, 리본 저장과 원본 복원',{skip},async t=>{
  const view=await open(t)
  const {page,frame,folder,top,data}=view
  await page.click('#mode-edit')
  await type(view,' First',false)
  await page.keyboard.press('Meta+s')
  await saved(page,1)
  assert.deepEqual(readdirSync(folder).filter(n=>!n.startsWith('.')).sort(),[stem+' v1.pptx',stem+'(원본).pptx',stem+'.md'])
  assert.deepEqual(readFileSync(join(folder,stem+'(원본).pptx')),data)
  assert.deepEqual(readFileSync(join(folder,stem+' v1.pptx')),readFileSync(top))
  assert.match(await onDisk(top),/Orbit First/)
  assert.match(readFileSync(join(folder,stem+'.md'),'utf8'),/Orbit First/)
  await type(view,' Second')
  await page.click('#save')
  await saved(page,2)
  await type(view,' Third')
  await frame.locator('.ribbon-tabs .qa-btn').first().click()
  await saved(page,3)
  assert.match(await onDisk(top),/First Second Third/)
  await page.click('#versions')
  await page.click('#history-list .original button')
  await saved(page,4)
  assert.deepEqual(readFileSync(top),data)
  assert.equal((await frame.evaluate(()=>window.qwenAgent.view('screen'))).elements[0].text,'Orbit')
})

async function ask(page,question,mode='read'){
  const replies=page.locator('.gate-msg.assistant'),n=await replies.count()
  await page.selectOption('.gate-row select',mode)
  await page.fill('.gate-composer textarea',question)
  await page.click('.gate-row button.primary')
  const reply=replies.nth(n)
  await reply.waitFor()
  await page.waitForSelector('.gate-composer textarea:enabled')
  assert.ok(!await reply.evaluate(el=>el.classList.contains('failed')),await reply.innerText())
}

test('슬라이드 창 · 현재 화면, 이동과 순환 찾기, 실시간 편집과 한 번의 저장',{skip},async t=>{
  const steps=[
    {name:'view_scroll',input:{to:'bottom'}},null,
    {name:'view_find',input:{text:'Launch'}},null,
    {name:'view_zoom',input:{percent:110}},null,
    {name:'execute_slide_script',input:{slideIndex:1,code:'setText(els[0].id,"Departure")'}},null,
  ]
  const seen=[]
  const transport=scripted(steps,seen)
  const {page,frame,root,top,opens,folder}=await open(t,transport)
  await ask(page,'맨 아래로')
  const first=seen[0],user=first.messages.find(m=>m.role==='user')
  assert.match(user.text,/\[현재 화면\] 1\/3쪽/)
  assert.match(user.text,/제목 .*44pt.*굵게.*\(\d+,\d+\).*크기 \d+×\d+px.*Orbit/)
  assert.ok(user.text.includes('[쓸 수 있는 도구] '+first.tools.map(t=>t.name).join(', ')))
  assert.equal(user.images[0].mime,'image/png')
  const png=PNG.sync.read(Buffer.from(user.images[0].base64,'base64'))
  assert.ok(png.width>500&&png.height>400)
  assert.ok(!first.tools.some(t=>t.name==='execute_slide_script'))
  await frame.locator('.thumb.active[data-index="2"][aria-selected=true]').waitFor()
  await ask(page,'Launch를 찾아줘')
  await frame.locator('.thumb.active[data-index="1"][aria-selected=true]').waitFor()
  assert.match(seen.at(-1).messages.at(-1).results[0].output,/처음부터 다시 찾음/)
  assert.equal((await frame.evaluate(()=>window.qwenAgent.view('screen'))).selection,'Launch')
  await ask(page,'110%로 확대해줘')
  assert.match(seen.at(-2).messages.find(m=>m.role==='user').text,/선택: "Launch"/)
  assert.equal(await frame.textContent('.status-bar .zoom-value'),'110%')
  assert.equal(existsSync(folder),false)
  await ask(page,'선택한 제목을 Departure로 바꿔줘','edit')
  await saved(page,1)
  assert.equal(opens.length,1)
  assert.equal(await frame.evaluate(()=>window.__qwenSlides.opened),1)
  assert.equal((await frame.evaluate(()=>window.qwenAgent.view('screen'))).elements[0].text,'Departure')
  assert.match(await onDisk(join(folder,stem+' v1.pptx')),/Departure/)
  assert.equal(findDocument(root,file).versions[0].action,'ai')
  assert.match(seen.at(-1).messages.at(-1).results[0].output,/· 글자 모양: .* 30pt/)
  await page.click('.gate-changes button')
  await saved(page,2)
  assert.match(await onDisk(top),/Launch/)
})

test('슬라이드 창 · 집중 편집과 PDF 내보내기',{skip},async t=>{
  const {page,top,folder,pdf}=await open(t)
  await page.click('#mode-focus')
  await page.locator('.block textarea').first().fill('수정 제목')
  await page.click('#focus-apply')
  await saved(page,1)
  assert.match(await onDisk(top),/수정 제목/)
  assert.match(await onDisk(top),/Launch/)
  await page.click('#export-pdf')
  await page.getByText('PDF 저장 완료 · '+stem+'.pdf',{exact:true}).waitFor({timeout:30000})
  assert.deepEqual(pdf,[join(folder,stem+'.pdf')])
})
