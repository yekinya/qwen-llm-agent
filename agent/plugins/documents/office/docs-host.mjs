// One document per window. The renderer can name a file, but only the host
// chooses a save destination. Binary opens never go through the JSON bridge.
import {randomUUID} from 'node:crypto'
import {basename,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {digest,read,requireThat as check} from '../src/workspace.mjs'
import {documentOf} from '../src/versions.mjs'
import {loadEngine} from '../gate/gate.mjs'

const packages=fileURLToPath(new URL('../.local/ieum-cli/packages/',import.meta.url))
let services
// Use the pinned defaults and font readers directly. The upstream TS modules
// have extensionless imports, so bundle just these exports once in memory.
// No settings file, provider credentials or persistent font cache are loaded.
async function loadServices(){
  const {build}=await import('esbuild')
  const {outputFiles}=await build({platform:'node',format:'esm',bundle:true,write:false,
    stdin:{resolveDir:packages,contents:`
      export {defaultAiSettings} from './ai-provider/src/providers'
      export {DEFAULT_AI_PANEL_PREFS} from './ui/src/ai-panel-prefs'
      export {DEFAULT_DOC_ZOOM} from './ui/src/doc-zoom-pref'
      export {familyInfoFor} from './font-metrics/src/family-info'
      export {familyVerticalMetrics} from './font-metrics/src/metrics'
    `}})
  return import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
}
const defaults=()=>services??=loadServices()

// All editing, including the renderer's own Save/Save As, targets DOCX.
// Keep the input in its original format for versions.commitVersion.
export async function asDocx(bytes,ext){
  const data=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes)
  if(ext==='docx'||(ext==='odt'&&!data.length))return data
  check(ext==='doc'||ext==='odt','문서 형식을 확인하세요.')
  const engine=await loadEngine()
  return ext==='doc'?Buffer.from((await engine.convertLegacyDoc(data)).bytes):
    Buffer.from((await engine.openOdtBytes(data)).docxBytes)
}

const languages=()=>({active:[],available:[]})
const panelPrefs=async()=>({...(await defaults()).DEFAULT_AI_PANEL_PREFS,
  openInNewDocs:false,showAiSidebar:false,spellcheck:false})

// Only own properties are IPC handlers (attachIpc). The host-only methods on
// the prototype issue and consume a single-use URL, also for docs:opened.
class DocsHost{
  #file
  #path
  constructor({root,source,getBytes=()=>read(source.path),onSaved}){
    const home=documentOf(root,source.path)
    this.#path=join(home.dir,home.stem+'.docx')
    let pending=true
    const save=async(data,auto=false)=>{
      if(auto===true)return {ok:true}
      try{
        check((data instanceof ArrayBuffer||data instanceof Uint8Array)&&data.byteLength>0&&data.byteLength<=32*1024*1024,
          '저장할 문서 크기를 확인하세요.')
        await onSaved(Buffer.from(data),{auto:false})
        return {ok:true,path:this.#path}
      }catch(e){return {ok:false,error:e.message}}
    }
    Object.assign(this,{
      'app:get-language':()=>'ko',
      'app:get-theme':()=>'light',
      'app:get-document-theme':()=>'follow',
      'app:get-author-name':()=>'',
      'app:get-auto-save-default':()=>({on:false,updatedAt:0}),
      'app:get-doc-default-zoom':async()=>(await defaults()).DEFAULT_DOC_ZOOM,
      'ai:get-settings':async()=>(await defaults()).defaultAiSettings(),
      'app:get-ai-panel-prefs':panelPrefs,
      'app:set-ai-panel-prefs':panelPrefs,
      'app:font-family-info':async(_,families)=>(await defaults()).familyInfoFor(families),
      'docs:font-metrics':async(_,family)=>typeof family==='string'?(await defaults()).familyVerticalMetrics(family):null,
      'docs:system-locale':()=>'ko-KR',
      'docs:recent':()=>[],
      'docs:spell-languages':languages,
      'docs:spell-set-languages':languages,
      'docs:spell-add-word':()=>false,
      'docs:spell-ignore-word':()=>false,
      'docs:spell-replace':()=>{},
      'docs:spell-diag':()=>{},
      'docs:respell-kick':()=>{},
      'docs:consume-new-blank':()=>false,
      'docs:consume-pending-open':async()=>{
        if(!pending)return null
        pending=false
        return this.opened(await asDocx(await getBytes(),source.ext),source.ext==='docx'?source.path:this.#path)
      },
      'docs:confirm-document-replace':()=>true,
      'docs:write-recovery':()=>({ok:false}),
      'docs:save':async(_,path,data,auto)=>{
        const {ok,error}=await save(data,auto)
        return ok?{ok}:{ok,error}
      },
      'docs:save-as-pick':()=>({path:this.#path,kind:'docx'}),
      'docs:save-as':(_,path,data)=>save(data),
      'docs:save-new':(_,name,data)=>save(data),
      'docs:save-into-project':(_,name,format,data)=>save(data),
      'docs:save-to':(_,path,data)=>save(data),
    })
  }
  opened(bytes,path=this.#path){
    const token=randomUUID()
    this.#file={token,bytes}
    return {path,name:basename(path),dataUrl:'https://office.local/__file/'+token,hash:digest(bytes)}
  }
  takeFile(token){
    if(!this.#file||token!==this.#file.token)return null
    const {bytes}=this.#file
    this.#file=null
    return bytes
  }
}

export const docsHandlers=options=>new DocsHost(options)
