import {scripted} from './panel-fixture.mjs'
import test,{after,before,mock} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {PNG} from 'pngjs'
import {launch} from '../../../visual/runtime.mjs'
import {fromMarkdown,toMarkdown} from '../src/focus.mjs'
import {buildSlidesMain} from '../scripts/build-office.mjs'
import {app,ipcMain} from '../office/shim/main.mjs'
import {encode,decode} from '../office/shim/codec.js'
import {attachIpc} from '../office/ipc-host.mjs'
import {slidesHost} from '../office/slides-host.mjs'

const plugin=fileURLToPath(new URL('../',import.meta.url))
const origin='https://office.local'
const renderer=join(plugin,'.local/office/slides')
const skip=!existsSync(join(plugin,'.local/ieum-cli'))&&'이음오피스 소스가 필요합니다.'
const title='Orbit'
const typed='Telemetry'
let root,bundle

// Keep both the build and fake Electron's app data out of the installed editor.
before(async()=>{
  if(skip)return
  root=realpathSync(mkdtempSync(join(tmpdir(),'office-slides-')))
  mock.method(app,'getPath',key=>{
    const path=join(root,'app-data',key)
    mkdirSync(path,{recursive:true})
    return path
  })
  await buildSlidesMain(root)
  bundle=pathToFileURL(join(root,'slides-main/index.mjs'))
})
after(()=>{
  mock.restoreAll()
  if(root)rmSync(root,{recursive:true,force:true})
})

async function fixture(onSaved){
  const file='orbit.pptx'
  const bytes=await fromMarkdown('# '+title+'\n\n## Launch\n\n## Return','pptx')
  writeFileSync(join(root,file),bytes)
  const host=await slidesHost({root,file,onSaved},bundle)
  return {host,path:join(root,file),bytes}
}

test('Slides Node · pinned ESM bundle registers real main handlers once',{skip},async t=>{
  const metadata=JSON.parse(readFileSync(join(root,'slides-main/build.json'),'utf8'))
  const manifest=JSON.parse(readFileSync(join(plugin,'vendor/ieumoffice/manifest.json'),'utf8'))
  assert.equal(metadata.app,'slides-main')
  assert.equal(metadata.commit,manifest.source.commit)
  const main=await import(bundle)
  main.registerSlidesIpc()
  const channels=ipcMain.handlerNames()
  t.diagnostic(channels.length+' registered IPC handlers')
  assert.ok(channels.filter(ch=>ch.startsWith('slides:')).length>100)
  for(const ch of ['consume-pending-open','edit-text','save'])assert.equal(typeof ipcMain.handlerFor('slides:'+ch),'function')
  main.registerSlidesIpc()
  assert.deepEqual(ipcMain.handlerNames(),channels)
})

async function nodePage(t,host){
  const page=new EventEmitter()
  page.mainFrame=()=>page
  page.url=()=>origin+'/'
  page.exposeBinding=(key,fn)=>{page[key]=fn}
  page.evaluate=()=>{}
  const {webContents}=await host.attach(page)
  const close=()=>page.emit('close')
  t.after(close)
  const invoke=async(channel,...args)=>{
    const result=await page.qwenIpc({frame:page},{kind:'invoke',channel,args:encode(args)})
    assert.ok(!result.error,channel+' · '+result.error)
    return decode(result.value)
  }
  return {invoke,close,id:webContents.id}
}

test('Slides Node · isolated sessions, remount, explicit save and retry through attachIpc',{skip},async t=>{
  const writes=[]
  let fail=true
  const {host,path,bytes}=await fixture(async(data,options)=>{
    if(fail)throw Error('write failed')
    writes.push({data,options})
  })
  const page=await nodePage(t,host)
  const {invoke}=page
  assert.equal(await invoke('app:get-language'),'ko')
  assert.equal(await invoke('app:get-theme'),'light')
  assert.equal((await invoke('app:get-ai-panel-prefs')).showAiSidebar,false)
  assert.equal((await invoke('app:get-auto-save-default')).on,false)
  assert.equal((await invoke('ai:get-settings')).provider,'auto')
  assert.equal(await invoke('slides:clipboard-probe'),false)
  assert.equal(await invoke('slides:consume-headless-export'),null)
  assert.deepEqual(await invoke('slides:recent'),[])
  assert.equal(await invoke('slides:open',1200),null)
  assert.equal(await invoke('slides:open-path',path,1200),null)
  for(const ch of ['ai:generate-image','slides:local-page-generate','slides:files-read','slides:save'])
    assert.equal(ipcMain.handlerFor(ch),undefined)

  const [opened,duplicate]=await Promise.all([invoke('slides:consume-pending-open',1200),invoke('slides:consume-pending-open',1200)])
  assert.equal(opened.path,path)
  assert.deepEqual(duplicate,opened)
  assert.equal(opened.slides.length,3)
  const first=opened.slides[0].nodes[0]
  assert.equal(first.text.lines[0].runs[0].text,title)
  assert.equal(await invoke('slides:is-dirty'),false)
  assert.ok((await invoke('slides:get-layouts')).layouts.length)
  for(const ch of ['get-notes','get-animations','get-transition','get-comments','get-all-comments','get-sections','private-font-faces'])
    await invoke('slides:'+ch,0)
  const other=await nodePage(t,host)
  await other.invoke('slides:consume-pending-open',1200)
  assert.ok(await invoke('slides:edit-text',{slideIndex:0,sourceId:first.sourceId,paragraphs:[{runs:[{text:typed}]}]}))
  const restored=await invoke('slides:consume-pending-open',960)
  assert.equal(restored.slides[0].nodes[0].text.lines[0].runs[0].text,typed)
  assert.equal((await other.invoke('slides:get-render-slides'))[0].nodes[0].text.lines[0].runs[0].text,title)
  assert.deepEqual(await invoke('slides:save',true),{ok:false,reason:'external-modified'})
  assert.equal((await invoke('slides:save-as','copy.pptx')).ok,false)
  assert.equal((await invoke('slides:save-into-project')).skipped,true)
  assert.equal(await invoke('slides:is-dirty'),true)
  assert.equal(writes.length,0)
  assert.deepEqual(await invoke('slides:save',false),{ok:false,error:'write failed'})
  assert.equal(await invoke('slides:is-dirty'),true)
  fail=false
  const saved=await invoke('slides:save',false)
  assert.equal(saved.ok,true)
  assert.equal(saved.path,path)
  assert.equal(saved.slides.length,3)
  assert.equal(await invoke('slides:is-dirty'),false)
  assert.equal(writes.length,1)
  assert.deepEqual(writes[0].options,{auto:false})
  assert.ok(Buffer.isBuffer(writes[0].data))
  assert.ok((await toMarkdown(writes[0].data,'pptx')).includes(typed))
  assert.deepEqual(readFileSync(path),bytes)
  page.close()
  const {sessions}=await import(bundle)
  assert.equal(sessions.has(page.id),false)
  assert.equal(sessions.has(other.id),true)
})

test('Slides Node · edits during a version write stay dirty',{skip},async t=>{
  const writes=[]
  const {host}=await fixture(async data=>{
    writes.push(data)
    if(writes.length===1){
      await edit('Later')
      // A snapshot request can serialize the newer state during the write.
      await invoke('slides:template-bytes')
    }
  })
  const {invoke}=await nodePage(t,host)
  const {slides}=await invoke('slides:consume-pending-open',1200)
  const edit=text=>invoke('slides:edit-text',{
    slideIndex:0,sourceId:slides[0].nodes[0].sourceId,paragraphs:[{runs:[{text}]}],
  })
  await edit(typed)
  assert.equal((await invoke('slides:save',false)).ok,true)
  assert.equal(await invoke('slides:is-dirty'),true)
  assert.equal((await invoke('slides:save',false)).ok,true)
  assert.equal(await invoke('slides:is-dirty'),false)
  assert.ok((await toMarkdown(writes[0],'pptx')).includes(typed))
  assert.ok((await toMarkdown(writes[1],'pptx')).includes('Later'))
})

test('Slides browser · three thumbnails, visible title, type and save',{skip,timeout:60000},async t=>{
  assert.ok(existsSync(join(renderer,'index.html')),'Run node scripts/build-office.mjs slides first')
  const writes=[]
  const {host}=await fixture((data,options)=>writes.push({data,options}))
  const {browser}=await launch()
  const errors=[],external=[],unhandled=[]
  t.after(async()=>{
    await browser.close()
    assert.deepEqual({errors,external,unhandled},{errors:[],external:[],unhandled:[]})
  })
  const page=await browser.newPage({locale:'ko-KR',serviceWorkers:'block',viewport:{width:1440,height:940}})
  page.setDefaultTimeout(20000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.context().route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin){external.push(url.href);return route.abort()}
    const file=join(renderer,url.pathname==='/'?'index.html':url.pathname)
    return route.fulfill(existsSync(file)?{path:file}:{status:404,body:''})
  })
  await page.context().routeWebSocket('**/*',ws=>{external.push(ws.url());return ws.close()})
  await attachIpc(page,{handlers:host.handlers,onUnhandled:ch=>{
    t.diagnostic('Unhandled IPC '+ch)
    unhandled.push(ch)
  }})
  await page.goto(origin+'/')
  const thumbs=page.locator('.thumb[role=option]')
  await thumbs.nth(2).locator('canvas').waitFor()
  assert.equal(await thumbs.count(),3)
  for(const thumb of await thumbs.all())assert.ok(await thumb.locator('canvas').isVisible())
  await page.locator('.thumb.active[data-index="0"]').waitFor()
  const stage=page.locator('.stage-rel')
  await stage.locator('canvas').first().waitFor()
  // Text is painted by Konva. Click inside the rendered first run, accounting
  // for the editor's fit zoom, then check its visible DOM editing overlay.
  const point=await stage.evaluate(async element=>{
    await document.fonts.ready
    const [slide]=await window.slidesApi.getRenderSlides()
    const {box,text}=slide.nodes[0]
    const [line]=text.lines
    const [run]=line.runs
    const rect=element.getBoundingClientRect()
    const zoom=rect.width/slide.widthPx
    const x=rect.x+(box.x+text.insets.l+run.x)*zoom
    const y=rect.y+(box.y+text.insets.t+line.top)*zoom
    const w=run.widthPx*zoom,h=line.height*zoom
    // The title is the only ink on this slide. The canvas extends beyond the
    // slide on every side, so use its own origin and backing pixel ratio.
    const canvas=element.querySelector('canvas')
    const bounds=canvas.getBoundingClientRect()
    const scale=canvas.width/bounds.width
    const {data}=canvas.getContext('2d').getImageData((x-bounds.x)*scale,(y-bounds.y)*scale,w*scale,h*scale)
    const ink=data.some((v,i)=>i%4===0&&v<100&&data[i+3]>200)
    return {x:x+w/2,y:y+h/2,ink,text:run.text}
  })
  assert.equal(point.text,title)
  assert.ok(point.ink,'Expected title pixels on the first slide')
  await page.mouse.click(point.x,point.y)
  const editor=page.locator('.slide-text-editor[contenteditable=true]')
  await editor.waitFor()
  assert.equal((await editor.innerText()).trim(),title)
  await page.keyboard.press('End')
  await page.keyboard.type(typed)
  await page.keyboard.press('Escape')
  await editor.waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>window.slidesApi.isDirty()),true)
  assert.equal(writes.length,0)
  assert.equal(await page.evaluate(async()=>(await window.slidesApi.save(false)).ok),true)
  assert.equal(writes.length,1)
  assert.deepEqual(writes[0].options,{auto:false})
  assert.ok((await toMarkdown(writes[0].data,'pptx')).includes(typed))
})

// The real preload, renderer skill and main IPC, with only the React state
// setters and screenshot supplied by the test. All build output stays in tmp.
async function liveWindow(t,transport,ext='pptx'){
  const {build}=await import('esbuild')
  const {JSDOM}=await import('jsdom')
  const {slidesSkillSource}=await import('../office/vite.config.mjs')
  const {slidesSession}=await import('../src/office-window.mjs')
  const dir=join(root,'window-'+ext),file='운항.'+ext
  mkdirSync(dir)
  const data=await fromMarkdown('# Orbit\n\n## Launch\n\n일정\n\n## Return\n\n결산','pptx')
  const {convert}=await import('../formats/convert.mjs')
  const original=ext==='pptx'?data:Buffer.from((await convert(data,'pptx',[ext]))[ext])
  writeFileSync(join(dir,file),original)
  const dom=new JSDOM('',{url:origin+'/editor/slides/index.html',runScripts:'outside-only',pretendToBeVisual:true})
  t.after(()=>dom.window.close())
  const win=dom.window
  Object.assign(win,{TextEncoder,TextDecoder,structuredClone})
  const {outputFiles}=await build({write:false,bundle:true,platform:'browser',format:'iife',
    alias:{electron:join(plugin,'office/shim/renderer.js')},loader:{'.md':'text','.css':'empty'},
    define:{'process.env.NODE_ENV':'"production"',__QWEN_APP__:'"slides"'},
    plugins:[{name:'slides-skill',setup(b){
      b.onLoad({filter:/\/ai\/slides-skill\.ts$/},({path})=>({loader:'ts',contents:slidesSkillSource(readFileSync(path,'utf8'))}))
    }}],
    stdin:{resolveDir:plugin,contents:`
      import './.local/ieum-cli/apps/slides/src/preload/index.ts'
      import './office/entry/qwen-adapter.ts'
      import {createSlidesSkill} from './.local/ieum-cli/apps/slides/src/renderer/ai/slides-skill.ts'
      import {setModuleLang} from './.local/ieum-cli/apps/slides/src/renderer/i18n/locale.tsx'
      setModuleLang('ko')
      window.createSkill=createSlidesSkill
    `}})
  const frame=()=>({evaluate:(fn,args)=>win.eval('('+fn+')')(args)})
  const page=new EventEmitter()
  page.url=()=>win.location.href
  page.mainFrame=()=>page
  page.exposeBinding=(_,fn)=>{win.qwenIpc=message=>fn({frame:page},message)}
  page.evaluate=()=>{}
  page.locator=()=>({boundingBox:()=>({x:0,y:0,width:1,height:1})})
  page.screenshot=async()=>PNG.sync.write(new PNG({width:1,height:1}))
  const opens=[],pdf=[]
  const session=await slidesSession({root:dir,file,page,frame,transport,sender:()=>ipc.webContents,
    openPDF:(_,path)=>pdf.push(path),
    emit:(channel,data)=>{
      assert.equal(channel,'slides:opened')
      opens.push(data)
      win.__qwenIpcEmit(channel,encode([data]))
      assert.equal(agent.ready(),true)
    }},bundle)
  const ipc=await attachIpc(page,{handlers:session.handlers})
  t.after(()=>ipc.close())
  win.eval(outputFiles[0].text)
  const api=win.slidesApi,agent=win.qwenAgent
  const state=win.__qwenSlides={createSkill:win.createSkill,fitWidthPx:1280,opened:0,zoom:1,
    flush:async()=>{},normal(){},commentsChanged(){state.dirty=true},
    select(current,selectedIds){Object.assign(state,{current,selectedIds})},
    zoomTo(percent){state.zoom=typeof percent==='number'?percent/100:.6},
    applyDeck(slides,current){Object.assign(state,{slides,current,selectedIds:[],dirty:true})},
    applySlide(i,slide){state.slides=state.slides.map((s,n)=>n===i?slide:s);state.dirty=true},
    async save(){
      const saved=await api.save(false)
      assert.ok(saved.ok,saved.error)
      state.dirty=false
      state.slides=saved.slides
      return true
    }}
  function adopt(result){
    Object.assign(state,result,{current:0,selectedIds:[],dirty:false,opened:state.opened+1})
  }
  api.onOpened(result=>{
    assert.equal(agent.ready(),false)
    adopt(result)
  })
  adopt(await api.consumePendingOpen(1280))
  assert.equal(agent.ready(),true)
  assert.equal(agent.kind,'slides')
  return {session,frame,agent,api,state,opens,dir,file,pdf,original,win}
}

test('Slides Node · live view, peer formatting, one AI version and undo',{skip},async t=>{
  const {liveSkill}=await import('../gate/formats/live.mjs')
  const {findDocument}=await import('../src/library.mjs')
  const steps=[],seen=[]
  const transport=scripted(steps,seen)
  const {session,frame,api,agent,state,opens,dir,file,win}=await liveWindow(t,transport)
  const type=()=>win.document.body.dispatchEvent(new win.KeyboardEvent('keydown',{key:'x',bubbles:true,cancelable:true}))
  agent.setReadOnly(true)
  assert.equal(type(),false)
  agent.setReadOnly(false)
  assert.equal(type(),true)
  agent.setReadOnly(true)
  const read=await liveSkill(frame,{readOnly:true})
  assert.deepEqual(Array.from(read.tools,t=>t.name).sort(),['load_guide','read_comments','read_slide'])
  for(const name of ['execute_slide_script','apply_ops','web_search','edit_chart','reply_comment'])
    assert.ok((await read.executeTool({name,input:{}})).isError)
  assert.match((await read.executeTool({name:'read_slide',input:{slideIndex:1}})).output,/Launch/)
  const ask=(question,mode='read')=>session.dispatch({op:'ask',question,mode})
  steps.push({name:'view_scroll',input:{to:'bottom'}})
  await ask('맨 아래로')
  assert.equal(state.current,2)
  const user=seen[0].messages.find(m=>m.role==='user')
  assert.match(user.text,/\[현재 화면\] 1\/3쪽/)
  assert.match(user.text,/제목 .*44pt.*굵게.*크기 \d+×\d+px.*Orbit/)
  assert.ok(user.text.includes('[쓸 수 있는 도구] '+seen[0].tools.map(t=>t.name).join(', ')))
  assert.equal(user.images[0].mime,'image/png')
  assert.ok(!seen[0].tools.some(t=>t.name==='apply_ops'))
  steps.push({name:'view_find',input:{text:'launch'}})
  await ask('Launch 찾아줘')
  assert.match(seen.at(-1).messages.at(-1).results[0].output,/처음부터 다시 찾음/)
  assert.equal(state.current,1)
  assert.equal((await agent.view('screen')).selection,'Launch')
  assert.match((await agent.view('view_zoom',{percent:125})).output,/125%/)
  assert.equal(await api.isDirty(),false)
  assert.equal(existsSync(join(dir,'운항')),false)

  // Give the neighboring title a distinctive style which the target lacks.
  const donor=state.slides[2].nodes[0],target=state.slides[1].nodes[0]
  const style={fontFamily:'Arial',fontSize:27,bold:false,color:'#284672'}
  const updated=await api.editText({slideIndex:2,sourceId:donor.sourceId,paragraphs:[{runs:[{text:'Return',...style}]}]})
  state.applySlide(2,updated)
  const setTitle={op:'setText',target:{slide:1,el:target.durableId},paragraphs:[{runs:[{text:'Departure'}]}]}
  steps.push({name:'apply_ops',input:{ops:[setTitle]}})
  const change=await ask('Launch 제목 변경','edit')
  assert.equal(change.version,1,JSON.stringify(change))
  assert.match(change.changes[0].summary,/· 글자 모양: Arial 27pt/)
  assert.match(seen.at(-2).messages.find(m=>m.role==='user').text,/선택: "Launch"/)
  assert.equal(opens.length,0)
  assert.equal(findDocument(dir,file).versions[0].action,'ai')
  const top=join(dir,file)
  assert.match(await toMarkdown(readFileSync(join(dir,'운항','운항 v1.pptx')),'pptx'),/Departure/)
  const checkTitle=async text=>{
    const e=(await agent.view('screen')).elements[0]
    assert.deepEqual([e.text,e.font,e.size,e.bold,e.color],[text,'Arial',27,false,'#284672'])
  }
  await checkTitle('Departure')
  assert.equal(await api.isDirty(),false)
  assert.ok((await session.dispatch({op:'undo',run:change.run})).ok)
  assert.equal(opens.length,1)
  assert.match(await toMarkdown(readFileSync(top),'pptx'),/Launch/)
  await agent.view('view_scroll',{to:'page',page:2})
  for(const [to,n] of [['top',1],['prev',1],['next',2],['bottom',3],['prev',2]]){
    assert.equal((await agent.view('view_scroll',{to})).output,`현재 ${n}/3쪽입니다.`)
    assert.equal(state.current,n-1)
  }
  assert.ok((await agent.view('view_scroll',{to:'page',page:4})).isError)
  assert.ok((await agent.view('view_zoom',{percent:401})).isError)
  assert.ok((await agent.view('view_zoom',{percent:100,fit:'page'})).isError)
  assert.ok((await agent.view('view_find',{text:'Missing'})).isError)
  assert.equal(await api.isDirty(),false)
  const script=await agent.execute('execute_slide_script',{slideIndex:1,code:'setText(els[0].id,"Revised")'})
  assert.match(script.summary,/· 글자 모양: Arial 27pt/,script.output)
  await checkTitle('Revised')
  const add=await agent.execute('apply_ops',{ops:[{op:'addElement',kind:'textbox',target:{slide:1},
    offset:{x:300000,y:3500000,cx:4000000,cy:700000},paragraphs:[{runs:[{text:'본문 추가'}]}]}]})
  assert.match(add.summary,/· 글자 모양: .* 20pt/,add.output)
  assert.equal((await agent.view('screen')).elements.find(e=>e.text==='본문 추가').size,20)
  // Reparse the saved bytes to prove the style survived serialization.
  await session.dispatch({op:'restore',n:1})
  await agent.view('view_scroll',{to:'page',page:2})
  await checkTitle('Departure')
})

for(const ext of ['ppt','odp'])test('Slides Node · '+ext+' import, explicit save, focus, PDF and restore',{skip},async t=>{
  const {session,agent,state,api,dir,file,pdf,original}=await liveWindow(t,null,ext)
  const top=join(dir,'운항.pptx'),folder=join(dir,'운항')
  const sourceId=state.slides[0].nodes.find(n=>n.text?.lines.length).sourceId
  state.applySlide(0,await api.editText({sourceId,slideIndex:0,paragraphs:[{runs:[{text:'확정'}]}]}))
  assert.equal((await api.save(true)).ok,false)
  assert.equal(existsSync(folder),false)
  assert.ok(await agent.save())
  assert.deepEqual(readFileSync(join(dir,file)),original)
  assert.deepEqual(readFileSync(join(folder,'운항(원본).'+ext)),original)
  assert.deepEqual(readFileSync(join(folder,'운항 v1.pptx')),readFileSync(top))
  assert.match(readFileSync(join(folder,'운항.md'),'utf8'),/확정/)
  const base64=await agent.snapshot()
  const {markdown}=await session.dispatch({op:'content',base64})
  assert.match(markdown,/@s1\./)
  assert.equal((await session.dispatch({op:'apply-content',base64,markdown:markdown.replace('확정','최종')})).version,2)
  assert.match(await toMarkdown(readFileSync(top),'pptx'),/최종/)
  assert.ok((await agent.view('screen')).elements.some(e=>e.text==='최종'))
  if(ext==='odp'){
    const result=await session.dispatch({op:'pdf',base64:await agent.snapshot()})
    assert.equal(result.count,3)
    assert.deepEqual(pdf,[join(folder,'운항.pdf')])
  }
  await session.dispatch({op:'restore',n:'original'})
  assert.match(await toMarkdown(readFileSync(top),'pptx'),/Orbit/)
  assert.deepEqual((await session.dispatch({op:'versions'})).versions.map(v=>v.action),['restore','focus','edit'])
})
