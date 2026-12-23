import type {DeckAccess,createSlidesSkill} from '../../.local/ieum-cli/apps/slides/src/renderer/ai/slides-skill'
import type {SlidesApi} from '../../.local/ieum-cli/apps/slides/src/shared/ipc'
import {encode} from '../shim/codec.js'
import {readsDocument} from '../../gate/formats/live.mjs'
import {formatText,slideElements,styleSummary,type Edit} from './slides-format'
import {slidesView,type SlidesView} from './slides-view'

interface SlidesApp extends SlidesView{
  path:string
  opened:number
  fitWidthPx:number
  commentSummary:{total:number,pages:number[]}
  dirty:boolean
  editing:boolean
  commentsChanged():void
  normal():void
  flush():Promise<void>
  save():Promise<boolean>
  createSkill:typeof createSlidesSkill
  applyDeck:DeckAccess['applyDeck']
  applySlide:DeckAccess['applySlide']
}

const writes=new Set(['apply_ops','execute_slide_script','edit_chart','reply_comment'])
const paint=()=>new Promise(requestAnimationFrame)
const stop=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation()}

export function slidesAgent(){
  const frame=window as typeof window & {__qwenSlides?:SlidesApp,slidesApi:SlidesApi}
  const api=frame.slidesApi
  function app(){
    if(!frame.__qwenSlides)throw Error('슬라이드 편집기를 준비하고 있습니다.')
    return frame.__qwenSlides
  }
  let previous=0,locked=window!==window.parent,saving=false,draft=false,held=false
  api.onOpened(()=>{previous=app().opened;draft=false})
  const style=document.createElement('style')
  style.textContent=`
    html.office-read .ribbon, .ribbon .autosave-toggle { display:none !important }
    html.office-read .stage-rel { cursor:default }
    html.office-read .slide-text-editor { caret-color:transparent }
  `
  document.head.append(style)
  function setReadOnly(on:boolean){
    locked=on
    document.documentElement.classList.toggle('office-read',on)
    if(on&&frame.__qwenSlides){
      if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
      app().normal()
    }
  }
  setReadOnly(locked)

  // Normal view has no document-wide lock. Stop edits at capture before
  // Konva, React and global shortcuts. Keep scrolling, thumbnail selection
  // and zoom controls live. The gate has its own independent 질문만 policy.
  for(const type of ['pointerdown','mousedown','touchstart','click','dblclick','contextmenu',
    'dragstart','drop','beforeinput','paste','cut','compositionstart']){
    window.addEventListener(type,event=>{
      if(!locked)return
      const el=event.target instanceof Element?event.target:null
      if(el?.closest('.zoom-btn,.zoom-slider')&&['pointerdown','mousedown','touchstart','click'].includes(type))return
      if(type==='click'&&el?.closest('.thumb[role=option],.section-header'))return
      stop(event)
    },{capture:true,passive:false})
  }
  window.addEventListener('input',e=>{
    if(e.target instanceof Element&&e.target.closest('.slide-text-editor'))draft=true
  },true)
  const isDirty=()=>app().dirty||draft&&app().editing
  async function flush(){
    await app().flush()
    // A click on the outer header can already have started blur→commitEdit.
    for(let i=0;app().editing&&i<120;i++)await paint()
    if(app().editing)throw Error('글상자 편집을 마친 뒤 다시 시도하세요.')
    draft=false
  }
  async function save(){
    if(saving)return false
    saving=true
    try{
      await flush()
      const ok=await app().save()
      await paint()
      return ok
    }finally{saving=false}
  }
  window.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&(e.code==='KeyS'||e.key.toLowerCase()==='s')){
      stop(e)
      if(frame.__qwenSlides&&(isDirty()||app().editing)&&!saving)void save()
      return
    }
    // An AI run holds manual keys back; the page overlay holds the mouse.
    if(held&&!locked){stop(e);return}
    if(!locked||e.key==='Tab')return
    stop(e)
    if(!frame.__qwenSlides||!app().slides.length)return
    const keys:Record<string,string>={ArrowRight:'next',ArrowDown:'next',PageDown:'next',' ':'next',
      ArrowLeft:'prev',ArrowUp:'prev',PageUp:'prev',Home:'top',End:'bottom'}
    if(keys[e.key])void slidesView(app,'view_scroll',{to:keys[e.key]})
  },true)

  async function bytes(){
    await flush()
    const data=await api.templateBytes?.()
    if(!data?.bytes)throw Error('슬라이드 내용을 읽지 못했습니다.')
    return new Uint8Array(data.bytes)
  }
  // Same live DeckAccess as AiPanel, with the desktop network, file,
  // generation and template services omitted.
  function createSkill(){
    const access:DeckAccess & {formatText(ops:Edit[],index?:number):Edit[]}={
      fitWidthPx:app().fitWidthPx,
      getSlides:()=>app().slides,getCurrent:()=>app().current,getSelectedIds:()=>app().selectedIds,
      getAllComments:()=>api.getAllComments(),getCommentSummary:()=>app().commentSummary,
      replyComment:{
        getSlideComments:i=>api.getComments(i),fitWidthPx:()=>app().fitWidthPx,
        async addComment({slideIndex,text}){
          if(!await api.addComment({slideIndex,text}))throw Error('메모에 답글을 달지 못했습니다.')
          app().commentsChanged()
        },
      },
      applySlide:(i,slide)=>app().applySlide(i,slide),
      applyDeck:(slides,i)=>app().applyDeck(slides,i),
      imageGenAvailable:()=>false,mediaAnalysisAvailable:()=>false,
      formatText:(ops,index)=>formatText(app().slides,ops,index),
    }
    return app().createSkill(access)
  }
  let skill:ReturnType<typeof createSlidesSkill>|undefined
  const currentSkill=()=>skill??=createSkill()
  const tools=()=>currentSkill().tools.filter(t=>writes.has(t.name)||readsDocument(t.name,'slides'))
    .map(({name,description,inputSchema})=>({name,description,inputSchema}))
  return {
    kind:'slides',
    ready(){
      const host=frame.__qwenSlides
      if(!host||host.opened===previous)return false
      if(!host.path)throw Error('슬라이드를 열지 못했습니다. 파일 형식과 내용을 확인해 주세요.')
      return !!host.slides[host.current]
    },
    setReadOnly,isDirty,isSaving:()=>saving,save,bytes,
    snapshot:async()=>encode(await bytes()).__qwenBytes,
    hold(on:boolean){held=on},
    focus(){if(!locked)window.focus()},
    selection(){
      const {current,selectedIds}=app()
      return selectedIds.length?{index:current,ids:selectedIds}:null
    },
    select({index,ids}:{index:number,ids:string[]}){
      if(app().slides[index]&&(index!==app().current||ids.join()!==app().selectedIds.join()))app().select(index,ids)
    },
    tools,
    systemPrompt:()=>currentSkill().systemPrompt,
    async buildContext(){
      await flush()
      skill=createSkill()
      return skill.buildContext?.()
    },
    state:()=>JSON.stringify(app().slides.map(slideElements)),
    view:(name:string,input?:Record<string,unknown>)=>slidesView(app,name,input),
    async execute(name:string,input:Record<string,unknown>){
      if(!tools().some(t=>t.name===name))
        return {output:'사용할 수 없는 슬라이드 도구입니다.',isError:true,mutated:false,summary:name}
      const before=app().slides
      const result=await currentSkill().executeTool({id:crypto.randomUUID(),name,input})
      if(!result.mutated)return result
      await paint()
      if(name==='reply_comment')return {...result,summary:'메모 답글 추가'}
      const note=styleSummary(before,app().slides)
      return {...result,output:result.output+note,summary:result.summary+note}
    },
  }
}
