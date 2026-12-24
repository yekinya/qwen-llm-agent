import type {Node as DocNode} from '@tiptap/pm/model'
import type {TableMap} from '@tiptap/pm/tables'
import {encode} from '../shim/codec.js'
import {readsDocument} from '../../gate/formats/live.mjs'
import {slidesAgent} from './slides-agent'
import {docsView,type DocsView} from './docs-view'
import {followFormatting} from './docs-format'
import {navigateToBlock} from '../../.local/ieum-cli/apps/docs/src/renderer/ai/doc-nav'

declare const __QWEN_APP__: 'docs' | 'slides'

type Input=Record<string,unknown>
type Execution={output:string,isError?:boolean,mutated:boolean,summary:string}
interface DocsApp extends DocsView {
  lock(on: boolean): void
  current(): { hash: string } | null
  dirty(): boolean
  saving(): boolean
  save(): Promise<boolean>
  bytes(): Promise<Uint8Array | null>
  waitForFullContent():Promise<void>
  canWrite():boolean
  capture():DocNode
  markSeen():void
  tableMap(table:DocNode):TableMap
  trackIgnore:string
  createSkill():{
    tools:{name:string,description:string,inputSchema:Input}[]
    systemPrompt:string
    buildContext():string
    executeTool(call:{id:string,name:string,input:Input}):Execution|Promise<Execution>
  }
}

// The local host has no Electron network, file-creation or media handlers.
const desktopOnly=new Set(['web_search','read_url','image_search','insert_image','insert_picture','create_document','generate_mindmap'])
// Upstream's mutated flag covers the PM document only. These also write
// stores that the normal save serializes into the same DOCX.
const sideEdits=new Set(['resolve_comment','set_header_footer','set_page_setup','define_style','set_watermark'])

function docsAgent(){
  const frame=window as typeof window & {__aidocs?: DocsApp,desktop:{
    claimContextMenu:()=>void
    onOpenDocx(listener:()=>void):void
  }}
  const app=()=>{
    if(!frame.__aidocs?.editor)throw Error('문서 편집기를 준비하고 있습니다.')
    return frame.__aidocs
  }
  const style=document.createElement('style')
  style.textContent=`
    html.office-read .ribbon { display: none !important }
    html.office-read .editor-scroll { caret-color: transparent }
    ::highlight(word-find) { background-color: #ffe28a; color: #151515 }
    .autosave-toggle:has(input:disabled) { opacity: .55; cursor: default }
  `
  document.head.append(style)
  let locked=window!==window.parent
  // During an AI run manual input is held back without touching the selection.
  let held=false
  document.documentElement.classList.toggle('office-read',locked)
  // The browser has no native spell-menu claim (Electron sendSync).
  frame.desktop.claimContextMenu=()=>{}
  window.addEventListener('contextmenu',event=>{
    if(!locked&&event.target instanceof Element&&event.target.closest('.doc-page'))event.preventDefault()
  },true)

  // Nested cell/textbox editors have their own editing surfaces. Keep native
  // selection, copy, scrolling and zoom available while the body is locked.
  for(const type of ['beforeinput','paste','cut','drop']){
    window.addEventListener(type,event=>{
      if(!(locked||held)||!(event.target instanceof Element)||!event.target.closest('.editor-scroll'))return
      event.preventDefault()
      event.stopImmediatePropagation()
    },true)
  }
  window.addEventListener('keydown',e=>{
    if(!(locked||held)||e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)return
    if(e.key==='F5'||((e.ctrlKey||e.metaKey)&&!['a','c','f','+','-','='].includes(e.key.toLowerCase()))){
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  },true)

  // A restore can have the same hash as the document already on screen.
  let previous: ReturnType<DocsApp['current']>=null
  let skill:ReturnType<DocsApp['createSkill']>|undefined
  let keepFrame=0
  frame.desktop.onOpenDocx(()=>{previous=frame.__aidocs?.current()??null;skill=undefined})
  const currentSkill=()=>skill??=app().createSkill()
  const tools=()=>currentSkill().tools
    .filter(({name})=>!desktopOnly.has(name)&&(app().canWrite()||readsDocument(name)))
    .map(({name,description,inputSchema})=>({name,description,inputSchema}))
  const bytes=async()=>{
    const data=await app().bytes()
    if(!data)throw Error('문서 내용을 읽지 못했습니다.')
    return data
  }
  let found:{doc:unknown,from:number,to:number}|undefined
  return {
    kind:'docs',
    ready(hash?:string){
      const doc=frame.__aidocs?.current()
      if(!hash&&doc?.hash==='')throw Error('문서를 열지 못했습니다. 파일 형식과 내용을 확인해 주세요.')
      if(!doc?.hash||doc===previous||(hash&&doc.hash!==hash))return false
      previous=null
      return true
    },
    setReadOnly(on:boolean){
      cancelAnimationFrame(keepFrame)
      // Turning editing on makes the editor scroll to its selection. Keep the
      // page where the reader was, for a few frames until that settles.
      const box=document.querySelector<HTMLElement>('.editor-scroll')
      const top=box?.scrollTop??0,left=box?.scrollLeft??0
      locked=on
      document.documentElement.classList.toggle('office-read',on)
      app().lock(on)
      if(!box)return
      box.style.scrollBehavior='auto'
      let frames=0
      const keep=()=>{
        box.scrollTo({top,left,behavior:'instant'})
        if(++frames<12)keepFrame=requestAnimationFrame(keep)
        else box.style.scrollBehavior=''
      }
      keep()
    },
    // Switching to 편집 keeps the page where the reader left it.
    /** Scroll to and select the block an answer cited (docnav://block/N). */
    navigate(index:number){
      if(Number.isInteger(index)&&index>=0)navigateToBlock(app().editor as never,index)
    },
    hold(on:boolean){held=on},
    selection(){
      const {state}=app().editor,{from,to}=state.selection
      if(from!==to)return {from,to}
      // The locked page can drop the DOM selection that a find just made.
      return found?.doc===state.doc?{from:found.from,to:found.to}:null
    },
    select({from,to}:{from:number,to:number}){
      const {editor}=app(),size=editor.state.doc.content.size
      if(Number.isInteger(from)&&Number.isInteger(to)&&0<=from&&from<to&&to<=size)editor.commands.setTextSelection({from,to})
    },
    focus(){if(!locked&&app().editor.isEditable)app().editor.commands.focus(null,{scrollIntoView:false})},
    isDirty:()=>app().dirty(),
    isSaving:()=>app().saving(),
    bytes,
    snapshot:async()=>encode(await bytes()).__qwenBytes,
    // The renderer serializes and commits through docs:save, then updates its
    // parsed baseline and dirty flags without dropping the current selection.
    save:()=>app().save(),
    tools,
    systemPrompt:()=>currentSkill().systemPrompt,
    async buildContext(){
      await app().waitForFullContent()
      skill=app().createSkill()
      return skill.buildContext()
    },
    state:()=>JSON.stringify(app().capture().toJSON()),
    async execute(name:string,input:Input){
      if(!tools().some(t=>t.name===name))
        return {output:'사용할 수 없는 문서 도구입니다.',isError:true,mutated:false,summary:name}
      const host=app()
      const before=host.capture()
      const result=await currentSkill().executeTool({id:crypto.randomUUID(),name,input})
      const isError=!!result.isError
      const mutated=result.mutated||(!isError&&sideEdits.has(name))
      let note=''
      if(mutated&&!isError){
        if(['insert_content','replace_blocks','replace_selection'].includes(name)||
          name==='apply_ops'&&Array.isArray(input.ops)&&input.ops.some(op=>op.op==='findReplace'))
          note=followFormatting(host,before,name)
        // Give React-owned stores a chance to commit before the next tool or save.
        await new Promise(requestAnimationFrame)
      }
      return {output:result.output+note,isError,mutated,summary:result.summary+note}
    },
    async view(name:string,input?:Input){
      cancelAnimationFrame(keepFrame)
      const box=document.querySelector<HTMLElement>('.editor-scroll')
      if(box)box.style.scrollBehavior=''
      // The locked page drops the selection a find made: bring it back for the
      // next find and for the screen context of the next request.
      const {editor}=app()
      if((name==='view_find'||name==='screen')&&editor.state.selection.empty&&found?.doc===editor.state.doc)
        editor.commands.setTextSelection({from:found.from,to:found.to})
      const result=await docsView(app(),name,input)
      // Upstream freezes the user's selection in buildContext. A successful
      // find deliberately changes that target for the next tool in this run.
      if(name==='view_find'&&'range' in result&&result.range){
        skill=undefined
        // Use the range find chose: the locked page may already have dropped the selection.
        const {range,...rest}=result as typeof result&{range:{from:number,to:number}}
        found={doc:app().editor.state.doc,...range}
        if(app().editor.state.selection.empty)app().editor.commands.setTextSelection(range)
        return rest
      }
      return result
    },
  }
}

Object.assign(window,{qwenAgent:__QWEN_APP__==='docs'?docsAgent():slidesAgent()})
