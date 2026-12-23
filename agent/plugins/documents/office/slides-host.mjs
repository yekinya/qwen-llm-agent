import {locate,read,requireThat as check} from '../src/workspace.mjs'
import {attachIpc} from './ipc-host.mjs'
import {ipcMain} from './shim/main.mjs'
import {convert} from '../formats/convert.mjs'
import {archive} from '../formats/common.mjs'

const bundle=new URL('../.local/office/slides-main/index.mjs',import.meta.url)
let ready

// Only remove channels owned by the pinned slides main. In particular, never
// remove an unrelated editor's AI handlers from the shared registry.
const desktopOnly=new Set([
  'ai:generate-image','ai:analyze-media','ai:insert-image-url','ai:replace-picture-url',
  'ai:save-sidecar','ai:save-style-template','ai:load-style-template','ai:list-style-templates',
  'slides:ai-tool-capabilities','slides:local-page-generate','slides:land-generated-pages',
  'slides:save','slides:open-path','slides:recent','slides:request-password',
  'slides:export-images','slides:export-pdf','slides:print','slides:show-fullscreen',
])

async function register(url){
  const main=await import(url)
  main.setUiLang('ko')
  main.registerSlidesIpc()
  // attachIpc falls back to the process-wide registry, including in other
  // editors. Don't expose desktop file writers, AI/network or native windows
  // there. The page-specific handlers below own the document and its saves.
  for(const channel of ipcMain.handlerNames()){
    if(desktopOnly.has(channel)||/^slides:(files-|print-layout-|presenter-)/.test(channel))
      ipcMain.removeHandler(channel)
  }
  return main
}

// Use the same in-memory import filters as the legacy preview. The original
// path remains the version source even when the editor receives a PPTX.
export async function asPptx(bytes,ext){
  if(bytes[0]===80)archive(bytes,false)
  if(ext==='pptx')return Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes)
  check(ext==='ppt'||ext==='odp','프레젠테이션 형식을 확인하세요.')
  const data=Buffer.from((await convert(bytes,ext,['pptx'])).pptx)
  check(data.length>0&&data.length<=32*1024*1024,'변환한 프레젠테이션의 크기를 확인하세요.')
  return data
}

export async function slidesHost({root,file,onSaved},url=bundle){
  const {path,ext}=locate(root,file)
  const bytes=await asPptx(read(path),ext)
  const main=await (ready??=register(url))
  const consume=ipcMain.handlerFor('slides:consume-pending-open')
  const opening=new WeakMap()

  async function seed(event,width,data){
    const {sender}=event
    main.queueSlidesSeedFor(sender,data)
    const result=await consume(event,width)
    if(sender.isDestroyed()){
      main.sessions.delete(sender.id)
      return null
    }
    // A seed normally represents an untitled, dirty conversion. Here its
    // bytes are exactly the baseline we read from the workspace.
    const session=main.sessions.get(sender.id)
    check(result&&session,'프레젠테이션을 열지 못했습니다.')
    session.path=path
    session.metaDirty=false
    return {...result,path}
  }

  async function open(event,width){
    const {sender}=event
    if(opening.has(sender))return opening.get(sender)
    // A remount must restore the live deck, including edits since the last save.
    if(main.sessions.has(sender.id))return consume(event,width)
    main.trackSlidesWebContents(sender)
    const pending=seed(event,width,bytes)
    opening.set(sender,pending)
    try{
      return await pending
    }finally{opening.delete(sender)}
  }

  async function save({sender},auto){
    // The renderer treats this result as a silent deferral and keeps dirty.
    if(auto===true)return {ok:false,reason:'external-modified'}
    const session=main.sessions.get(sender.id)
    if(session?.path!==path)return {ok:false,error:'저장할 프레젠테이션이 없습니다.'}
    const {opened,metaRev,opSeq}=session
    try{
      const data=await main.savePptx(opened)
      check(data.byteLength>0&&data.byteLength<=32*1024*1024,'저장할 문서 크기를 확인하세요.')
      await onSaved(Buffer.from(data),{auto:false})
      // The engine remembers just the last serialization, which could now be
      // a template-bytes request for a newer edit. Only commit our revision.
      const current=session.opened===opened&&session.metaRev===metaRev&&session.opSeq===opSeq
      if(current){
        main.commitSaved(opened)
        session.metaDirty=false
      }
      const slides=main.buildAllRenderSlides(session.opened,session.fitWidthPx)
      // A successful save clears the ribbon's dirty flag. A deck notification
      // makes it recheck the session if another edit landed during onSaved.
      if(!current)setImmediate(()=>{
        if(!sender.isDestroyed())sender.send('slides:deck-changed',{slides,size:session.opened.deck.size})
      })
      return {ok:true,path,passwordPending:false,slides}
    }catch(e){return {ok:false,error:e.message}}
  }

  const prefs=()=>({...main.DEFAULT_AI_PANEL_PREFS,openInNewDocs:false,showAiSidebar:false,spellcheck:false})
  const handlers={
    'app:get-theme':()=>'light',
    'app:get-split-role':()=>null,
    'app:get-auto-save-default':()=>({on:false,updatedAt:0}),
    'app:get-ai-panel-prefs':prefs,
    'app:set-ai-panel-prefs':prefs,
    'ai:get-settings':()=>main.defaultAiSettings(),
    'print-layout:printers':()=>[],
    'slides:show-fullscreen':()=>{},
    'slides:recent':()=>[],
    'slides:open-path':()=>null,
    'slides:consume-pending-open':open,
    'slides:save':save,
    // The outer host records versions via onSaved. No second history store.
    'version-timeline:list':()=>[],
    'version-timeline:record':()=>({ok:false,skipped:true}),
  }
  // Only the host can replace the live session (restore, undo, focus).
  // Queue against the window that requested it, including with multiple decks open.
  async function opened(data,sender){
    const session=main.sessions.get(sender.id)
    check(session?.path===path,'프레젠테이션 창을 확인하세요.')
    return seed({sender},session.fitWidthPx,data)
  }
  return {handlers,opened,attach:page=>attachIpc(page,{handlers})}
}
