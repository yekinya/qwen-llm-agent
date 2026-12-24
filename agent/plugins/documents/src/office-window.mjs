import {existsSync,statSync} from 'node:fs'
import {basename,extname,join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {iconPath} from '../../../branding/brand.mjs'
import {appWindow} from '../../../visual/runtime.mjs'
import {enabled,locate,read,requireThat as check} from './workspace.mjs'
import {saveCopy,sourceRevision,documentOf,versions,originalOf,saveVersion,saveBeside} from './versions.mjs'
import {findDocument} from './library.mjs'
import {archive} from '../formats/common.mjs'
import {workingSession,engineSession} from '../mcp/session.mjs'
import {panelClient} from '../mcp/panel.mjs'
import {contentSkill} from '../gate/formats/content.mjs'
import {liveSkill} from '../gate/formats/live.mjs'
import {officeView,officeScreen} from '../gate/formats/view-docs.mjs'
import {asDocx,docsHandlers} from '../office/docs-host.mjs'
import {asPptx,slidesHost} from '../office/slides-host.mjs'
import {attachIpc} from '../office/ipc-host.mjs'
import {protocolHandler} from '../office/shim/main.mjs'

const origin='https://office.local'
const favicon=iconPath('documents','favicon')
const web=fileURLToPath(new URL('../web/',import.meta.url))
const ui=fileURLToPath(new URL('../../../ui/',import.meta.url))
const office=fileURLToPath(new URL('../.local/office/',import.meta.url))
export const docsReady=()=>existsSync(join(office,'docs/index.html'))
export const slidesReady=()=>existsSync(join(office,'slides/index.html'))&&existsSync(join(office,'slides-main/index.mjs'))
const isDeck=file=>/\.(pptx?|odp)$/i.test(file)
export const officeReady=file=>isDeck(file)?slidesReady():/\.(docx?|odt)$/i.test(file)&&docsReady()

const pagePolicy="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const editorPolicy="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: genoffice-slide-media:; font-src 'self' data: blob:; media-src 'self' data: blob: genoffice-slide-media:; connect-src 'self' data: blob: genoffice-slide-media:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2',
  '.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf','.png':'image/png','.svg':'image/svg+xml'}
const shared=new Set(['/gate-panel.js','/gate-panel.css','/marks.js','/office/app.js','/office/app.css'])

export function officeRoute(handlers){
  return route=>{
    const url=new URL(route.request().url())
    // Slide pictures stay in the deck and are served by the slides main code
    // (office/entry/media-scheme.js maps their URLs to /__slide-media/).
    const media=url.origin===origin&&url.pathname.startsWith('/__slide-media/')?decodeURIComponent(url.pathname.slice(15)):url.href
    if(media.startsWith('genoffice-slide-media://'))return (async()=>{
      const serve=protocolHandler('genoffice-slide-media')
      const res=serve&&await serve(new Request(media))
      if(!res?.ok)return route.fulfill({status:404,body:''})
      return route.fulfill({status:200,body:Buffer.from(await res.arrayBuffer()),
        headers:{'Content-Type':res.headers.get('Content-Type')??'application/octet-stream','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}})
    })()
    if(url.origin!==origin)return route.abort()
    const missing=()=>route.fulfill({status:404,body:''})
    let name
    try{name=decodeURIComponent(url.pathname)}catch{return missing()}
    if(name.includes('\\')||name.includes('\0')||name.split('/').includes('..'))return missing()
    const editor=/^\/editor\/(docs|slides)\//.test(name)
    const headers={'Content-Security-Policy':editor?editorPolicy:pagePolicy,
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
    if(name.startsWith('/__file/')){
      const body=handlers.takeFile?.(name.slice('/__file/'.length))
      return body?route.fulfill({body,headers,contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}):missing()
    }
    let path
    if(name==='/')path=join(web,'office/index.html')
    else if(name==='/brand/favicon.png')path=favicon
    else if(shared.has(name))path=join(web,name.slice(1))
    else if(name==='/ui/tokens.css'||name==='/ui/components.css')path=join(ui,basename(name))
    else if(editor)path=join(office,name.slice('/editor/'.length))
    if(!path||!statSync(path,{throwIfNoEntry:false})?.isFile())return missing()
    return route.fulfill({path,headers,contentType:mime[extname(path)]??'application/octet-stream'})
  }
}

function versionList(root,source,ext){
  const doc=documentOf(root,source.path)
  const entry=findDocument(root,relative(root,join(doc.dir,doc.stem+'.'+ext)))
  const notes=new Map(entry?.versions.map(v=>[v.n,v]))
  const list=versions(doc).reverse().map(({n,name})=>{
    const {at,action,request,tasks=[]}=notes.get(n)??{}
    return {n,name,at,action,request,tasks}
  })
  const original=originalOf(doc)
  return {versions:list,original:original&&basename(original),folder:relative(root,doc.folder)}
}

function checkedBytes(bytes,ext){
  check(bytes.length>0&&bytes.length<=32*1024*1024,'저장할 문서 크기를 확인하세요.')
  check(archive(bytes)[ext==='pptx'?'ppt/presentation.xml':'word/document.xml'],'문서의 본문을 찾지 못했습니다.')
  return bytes
}

// The browser supplies snapshots of the live document. Only the located source
// and its own versions can supply filesystem paths.
export function wordSession(options){
  const {root,file,emit}=options
  const source=locate(root,file)
  check(['docx','odt','doc'].includes(source.ext),'DOCX, ODT 또는 DOC 문서가 필요합니다.')
  const {onSaved,...session}=officeSession(options,source,'docs',bytes=>emit('docs:opened',handlers.opened(bytes)))
  const handlers=docsHandlers({root,source,onSaved})
  return {...session,handlers}
}

export async function slidesSession(options,bundle){
  const {root,file,emit,sender}=options
  const source=locate(root,file)
  const {onSaved,...session}=officeSession(options,source,'slides',async bytes=>{
    const opened=await host.opened(bytes,sender())
    await emit('slides:opened',opened)
  })
  const host=await slidesHost({root,file,onSaved},bundle)
  return {...session,handlers:host.handlers}
}

function officeSession({root,transport,openPDF,onVersion,progress,page,frame},source,kind,reopen){
  check(enabled(root),'이 프로젝트에서 문서 플러그인이 꺼져 있습니다.')
  const slides=kind==='slides'
  const ext=slides?'pptx':'docx',convert=slides?asPptx:asDocx
  let saved=null,undo=null,running=null,busy=false,focusAI=false,expected=sourceRevision(root,source.path)
  const request=panelClient({root,source,transport,emit:progress})
  const status=()=>({name:source.name,saved:saved?.name??null,version:saved?.version??null})
  async function commit(bytes,how,reload=true){
    const save=how.action==='ai'||how.copy?saveCopy:saveVersion
    saved=await save(root,source.path,ext,checkedBytes(bytes,ext),{...how,expected})
    expected=sourceRevision(root,source.path)
    undo=null
    const {name,version,notes}=saved
    if(reload)await reopen(bytes)
    await onVersion?.({name,version,notes})
    return {name,version,notes}
  }
  // The editor saves from inside an exclusive ask. Admit just
  // that one nested save, with host-owned metadata, and never reopen it.
  let aiSave=null
  function onSaved(bytes){
    const pending=aiSave
    if(!pending)return exclusive(()=>commit(bytes,{action:'edit'},false))
    aiSave=null
    return commit(bytes,pending.how,false).then(out=>{pending.out=out})
  }

  async function exclusive(fn){
    check(!busy,'진행 중인 작업을 기다려 주세요.')
    busy=true
    try{return await fn()}finally{busy=false}
  }
  async function ask(op,{question,mode,images=[],markdown,base64}){
    check(typeof question==='string'&&question.trim()&&question.length<=4000,'요청은 1~4,000자로 입력하세요.')
    const {signal}=running=new AbortController()
    const readOnly=mode==='read'
    const options={readOnly,images:images.slice(0,4),signal,emit:progress,
      verify:()=>check(expected===sourceRevision(root,source.path),'문서가 변경되었습니다. 다시 확인하세요.')}
    try{
      if(op==='ask-content'){
        const text={value:markdown}
        const session=await workingSession({...options,skill:contentSkill(text),preview:true})
        const result=await request(session,question,signal)
        if(result.changes.length)focusAI=true
        return {...result,markdown:text.value}
      }
      let before
      const live=frame&&await liveSkill(frame,{readOnly,async beforeWrite(){
        before??=snapshot(await frame().evaluate(()=>window.qwenAgent.snapshot()))
      }})
      const how=tasks=>({action:'ai',request:question,tasks,signal})
      const session=live?await workingSession({...options,skill:live,kind,view:officeView(frame,kind),
        screen:names=>officeScreen(page,frame(),names,kind),
        async save(tasks){
          const pending={how:how(tasks)}
          aiSave=pending
          try{
            const ok=await frame().evaluate(()=>window.qwenAgent.save())
            check(ok&&pending.out,'변경 내용을 저장하지 못했습니다. 편집기에서 저장을 다시 시도하세요.')
            return pending.out
          }finally{aiSave=null}
        }}):await engineSession({...options,bytes:before=snapshot(base64),ext,
          persist:({bytes},tasks)=>commit(bytes,how(tasks))})
      const result=await request(session,question,signal)
      if(!session.saved)return result
      undo={run:session.saved.version,bytes:before}
      return {...result,...session.saved,run:undo.run}
    }finally{running=null}
  }
  function snapshot(base64){
    check(typeof base64==='string'&&base64.length<=45_000_000,'문서 내용을 확인하세요.')
    return checkedBytes(Buffer.from(base64,'base64'),ext)
  }
  async function dispatch({op,...args}){
    if(op==='open')return {name:source.name,ext:source.ext,kind,output:ext}
    if(op==='versions')return versionList(root,source,ext)
    if(op==='cancel'){running?.abort();return true}
    if(op==='ask-content'||op==='apply-content')
      check(typeof args.markdown==='string'&&args.markdown.length<=2_000_000,'반영할 내용을 확인하세요.')
    return exclusive(async()=>{
      if(op==='ask'||op==='ask-content')return ask(op,args)
      if(op==='undo'){
        if(!undo||undo.run!==args.run)return {ok:false,reason:'그 뒤에 저장한 내용이 있습니다.'}
        await commit(undo.bytes,{action:'restore',copy:true,request:'AI 편집 되돌리기'})
        return {ok:true}
      }
      if(op==='restore'){
        const doc=documentOf(root,source.path)
        const original=args.n==='original'
        const path=original?originalOf(doc):versions(doc).find(v=>v.n===args.n)?.path
        check(path,'그 버전을 찾지 못했습니다.')
        const target=locate(root,path)
        const bytes=await convert(read(target.path),target.ext)
        return commit(bytes,{action:'restore',request:original?'원본으로 되돌리기':`v${args.n}으로 되돌리기`})
      }
      if(op==='content'){
        focusAI=false
        const {toMarkdown}=await import('./focus.mjs')
        return {markdown:await toMarkdown(snapshot(args.base64),ext,{name:source.name})}
      }
      if(op==='apply-content'){
        const {applyMarkdown}=await import('./focus.mjs')
        const {bytes,tasks}=await applyMarkdown(snapshot(args.base64),ext,args.markdown)
        if(!bytes)return {changed:false,tasks}
        const out=await commit(bytes,{action:'focus',copy:focusAI,request:'집중 편집 반영',tasks})
        return {...out,tasks,changed:true}
      }
      if(op==='pdf'){
        const {printOfficePDF}=await import('../formats/print.mjs')
        const {bytes,count}=await printOfficePDF(snapshot(args.base64),ext)
        const out=saveBeside(root,source.path,'pdf',bytes)
        let opened=true
        try{await (openPDF??(await import('./open.mjs')).openWindow)(root,out.path)}catch{opened=false}
        return {name:out.name,count,opened}
      }
      throw Error('지원하지 않는 동작입니다.')
    })
  }
  return {onSaved,dispatch,status}
}

export async function showOffice({root,file,browser,viewport=null,transport,openPDF}){
  check(officeReady(file),'문서 편집기를 설치해 주세요.')
  const options={viewport,locale:'ko-KR',acceptDownloads:false,serviceWorkers:'block'}
  const context=browser?await browser.newContext(options):await appWindow(origin,options)
  browser??=context.browser()
  try{
    await context.addInitScript(()=>{try{delete window.queryLocalFonts;delete Window.prototype.queryLocalFonts}catch{}})
    const page=context.pages()[0]??await context.newPage()
    for(const extra of context.pages().slice(1))await extra.close()
    context.on('page',other=>other.close().catch(()=>{}))
    const progress=event=>page.evaluate(e=>window.gateEvent?.(e),event).catch(()=>{})
    const slides=isDeck(file)
    const editorFrame=()=>page.frame({url:origin+'/editor/'+(slides?'slides':'docs')+'/index.html'})
    const createSession=slides?slidesSession:wordSession
    const session=await createSession({root,file,transport,openPDF,page,frame:editorFrame,sender:()=>ipc.webContents,progress,
    onVersion:result=>page.evaluate(r=>window.officeSaved(r),result),
    async emit(channel,data){
      await ipc.emit(channel,data)
      await editorFrame().waitForFunction(hash=>window.qwenAgent.ready(hash),data.hash,{timeout:60000})
    }})
    page.on('close',()=>{session.dispatch({op:'cancel'});browser.close().catch(()=>{})})
    await context.route('**/*',officeRoute(session.handlers))
    const ipc=await attachIpc(page,{handlers:session.handlers})
    await page.exposeBinding('documentAction',async({frame},args)=>{
      if(frame!==page.mainFrame()||frame.url()!==origin+'/')return {error:'요청 경로를 확인하세요.'}
      try{
        if(args?.op==='capture'){
          const {x,y,w,h}=args
          check([x,y,w,h].every(Number.isFinite)&&w>4&&h>4,'캡처 영역을 확인하세요.')
          const png=await page.screenshot({clip:{x,y,width:w,height:h},type:'png',animations:'disabled'})
          return {value:'data:image/png;base64,'+png.toString('base64')}
        }
        return {value:await session.dispatch(args??{})}
      }catch(e){return {error:e.message||'문서 작업을 마치지 못했습니다.'}}
    })
    await page.goto(origin+'/')
    await page.waitForFunction(()=>document.body.dataset.ready,null,{timeout:60000})
    check(await page.getAttribute('body','data-ready')==='true',await page.textContent('#notice')||'편집기를 열지 못했습니다.')
    return {browser,page,status:session.status}
  }catch(e){
    await browser?.close().catch(()=>{})
    throw e
  }
}
