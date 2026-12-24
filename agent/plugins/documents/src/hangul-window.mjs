// The Hangul document window: IeumOffice's build of rhwp-studio as the editor,
// the shared AI panel beside it, marks with screen capture over both. The AI
// session exposes the visible editor through its plugin.
import {existsSync,readFileSync,statSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs'
import {dirname,extname,join,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {iconPath} from '../../../branding/brand.mjs'
import {appWindow} from '../../../visual/runtime.mjs'
import {locate,read,enabled,parse,requireThat as check} from './workspace.mjs'
import {saveCopy,sourceRevision,saveVersion,saveBeside,documentOf,versions,originalOf} from './versions.mjs'
import {workingSession} from '../mcp/session.mjs'
import {panelClient} from '../mcp/panel.mjs'
import {contentSkill} from '../gate/formats/content.mjs'
import {loadEngine,engineEnv} from '../gate/gate.mjs'
import {liveHwpSkill} from '../gate/formats/hwp.mjs'
import {viewHwp,hwpScreen} from '../gate/formats/view-hwp.mjs'

const origin='https://documents.local'
const favicon=iconPath('hangul','favicon')
const web=fileURLToPath(new URL('../web/',import.meta.url))
const ui=fileURLToPath(new URL('../../../ui/',import.meta.url))
const editorDir=fileURLToPath(new URL('../.local/editor/',import.meta.url))
export const editorReady=()=>existsSync(join(editorDir,'studio','index.html'))&&existsSync(join(editorDir,'sdk','index.js'))&&
  existsSync(fileURLToPath(new URL('../.local/engine/cli/engine.mjs',import.meta.url)))

const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.svg':'image/svg+xml',
  '.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf','.txt':'text/plain; charset=utf-8',
  '.md':'text/plain; charset=utf-8','.sksl':'text/plain; charset=utf-8'}
const PAGE_CSP="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
// The studio compiles WebAssembly, runs workers and loads its bundled fonts; still nothing leaves the window.
const STUDIO_CSP="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; base-uri 'self'; form-action 'none'; frame-ancestors 'self'"
const SHARED=['/gate-panel.js','/gate-panel.css','/marks.js']

function fileFor(pathname){
  if(pathname.includes('\\')||pathname.includes('\0')||pathname.split('/').includes('..'))return null
  if(pathname==='/')return {path:join(web,'hwp','index.html'),csp:PAGE_CSP}
  if(pathname==='/brand/favicon.png')return {path:favicon,csp:PAGE_CSP}
  if(pathname==='/ui/tokens.css'||pathname==='/ui/components.css')return {path:join(ui,basename(pathname)),csp:PAGE_CSP}
  if(pathname.startsWith('/hwp/')||SHARED.includes(pathname))return {path:join(web,pathname.slice(1)),csp:PAGE_CSP}
  // the ribbon shell runs inside the editor frame, served next to the studio's files
  if(pathname.startsWith('/editor/studio/qwen/'))return {path:join(web,'hwp','shell',pathname.slice('/editor/studio/qwen/'.length)),csp:STUDIO_CSP}
  if(pathname.startsWith('/editor/'))return {path:join(editorDir,pathname.slice('/editor/'.length)),csp:STUDIO_CSP,
    shell:pathname==='/editor/studio/index.html'}
  return null
}

export function hangulRoute(route){
  const url=new URL(route.request().url())
  if(url.origin!==origin)return route.abort()
  let pathname
  try{pathname=decodeURIComponent(url.pathname)}catch{return route.fulfill({status:404,body:''})}
  const hit=fileFor(pathname)
  if(!hit||!statSync(hit.path,{throwIfNoEntry:false})?.isFile())return route.fulfill({status:404,body:''})
  let body=readFileSync(hit.path)
  if(hit.shell)body=Buffer.from(body.toString('utf8')
    .replace('</head>','<link rel="stylesheet" href="./qwen/shell.css"></head>')
    .replace('</body>','<script type="module" src="./qwen/shell.js"></script></body>'))
  return route.fulfill({body,contentType:TYPES[extname(hit.path).toLowerCase()]??'application/octet-stream',
    headers:{'Content-Security-Policy':hit.csp,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
}

export async function showHangul({root,file,browser,viewport=null,transport,openPDF}){
  check(enabled(root),'이 프로젝트에서 documents 플러그인이 꺼져 있습니다.')
  check(editorReady(),'한글 편집기가 설치되지 않았습니다. 세션 밖에서 qwen doc setup을 실행하세요.')
  const source=locate(root,file)
  check(['hwp','hwpx'].includes(source.ext),'HWP 또는 HWPX 문서가 필요합니다.')
  const original=read(source.path)
  let expected=sourceRevision(root,source.path)
  const options={viewport,locale:'ko-KR',acceptDownloads:false,serviceWorkers:'block'}
  const context=browser?await browser.newContext(options):await appWindow(origin,options)
  browser??=context.browser()
  try{
    // the studio's local-font prompt would wait for a click; it measures fonts by drawing instead
    await context.addInitScript(()=>{try{delete window.queryLocalFonts;delete Window.prototype.queryLocalFonts}catch{}})
    await context.route('**/*',hangulRoute)
    const page=context.pages()[0]??await context.newPage()
    for(const extra of context.pages().slice(1))await extra.close()
    context.on('page',other=>other.close().catch(()=>{}))
    page.on('close',()=>browser.close().catch(()=>{}))

    const frame=()=>page.frame({url:/\/editor\/studio\/index\.html/})
    const {bridge,skill}=await liveHwpSkill({
      invoke:(method,args)=>page.evaluate(([m,a])=>window.hwpInvoke(m,a),[method,args]),
      write:(method,args)=>frame().evaluate(([m,a])=>window.qwenShell.writeHwp(m,a),[method,args]),
    })
    const emit=event=>page.evaluate(e=>window.gateEvent?.(e),event).catch(()=>{})
    const ask=panelClient({root,source,transport,emit})
    page.on('close',()=>running?.abort())
    const runs=new Map()
    let running=null,saved=null,focusAI=false

    async function dispatch({op,...args}){
      if(op==='open')return {name:source.name,ext:source.ext,base64:original.toString('base64')}
      if(op==='save'){
        check(typeof args.base64==='string','저장할 내용이 없습니다.')
        const bytes=Buffer.from(args.base64,'base64')
        check(bytes.length>0&&bytes.length<=64*1024*1024,'저장할 문서 크기를 확인하세요.')
        // what goes to disk must open again in the engine
        const E=await loadEngine()
        const check2=await E.openHwpForEdit(bytes,engineEnv())
        E.closeHwpSession(check2)
        const how={action:args.action==='ai'?'ai':'edit',request:typeof args.request==='string'?args.request.slice(0,4000):undefined,
          tasks:Array.isArray(args.tasks)?args.tasks.slice(0,40):undefined}
        const save=how.action==='ai'?saveCopy:saveVersion
        const result=await save(root,source.path,source.ext,bytes,{...how,expected})
        expected=sourceRevision(root,source.path)
        saved=result
        return {name:result.name,version:result.version,versionName:result.versionName,notes:result.notes}
      }
      if(op==='versions'){
        // the versions beside this document, and what was done at each (from the owner's records)
        const doc=documentOf(root,source.path)
        const {findDocument}=await import('./library.mjs')
        const rel=p=>p.slice(root.length+1)
        const entry=findDocument(root,rel(doc.top))
        const notes=new Map((entry?.versions??[]).filter(v=>v.n!=null).map(v=>[v.n,v]))
        const list=versions(doc).map(v=>{const r=notes.get(v.n);return {n:v.n,name:v.name,at:r?.at??null,action:r?.action??null,request:r?.request??null,
          tasks:r?.tasks??[]}})
        const original=originalOf(doc)
        return {versions:list.reverse(),original:original?original.split('/').pop():null,folder:rel(doc.folder)}
      }
      if(op==='restore'){
        // an earlier version (or the original) becomes the newest version; nothing is overwritten
        const doc=documentOf(root,source.path)
        const target=args.n==='original'?originalOf(doc):versions(doc).find(v=>v.n===Number(args.n))?.path
        check(target,'그 버전을 찾지 못했습니다.')
        const bytes=read(target)
        const out=await saveVersion(root,source.path,source.ext,bytes,{action:'restore',request:args.n==='original'?'원본으로 되돌리기':`v${args.n}으로 되돌리기`})
        expected=sourceRevision(root,source.path)
        saved=out
        return {name:out.name,version:out.version,base64:bytes.toString('base64')}
      }
      if(op==='content'){
        focusAI=false
        // the document's content as Markdown, from what the editor holds now
        check(typeof args.base64==='string','내용을 만들 문서가 없습니다.')
        const {toMarkdown}=await import('./focus.mjs')
        return {markdown:await toMarkdown(Buffer.from(args.base64,'base64'),source.ext,{name:source.name})}
      }
      if(op==='apply-content'){
        // write edited content back into the document; the result is the next version
        check(typeof args.base64==='string'&&typeof args.markdown==='string'&&args.markdown.length<=2_000_000,'반영할 내용을 확인하세요.')
        const {applyMarkdown}=await import('./focus.mjs')
        const result=await applyMarkdown(Buffer.from(args.base64,'base64'),source.ext,args.markdown)
        if(!result.bytes)return {tasks:result.tasks,changed:false}
        const save=focusAI?saveCopy:saveVersion
        const out=await save(root,source.path,source.ext,result.bytes,{action:'focus',expected,request:args.request,tasks:result.tasks})
        expected=sourceRevision(root,source.path)
        saved=out
        return {tasks:result.tasks,changed:true,name:out.name,version:out.version,base64:result.bytes.toString('base64')}
      }
      if(op==='pdf'){
        // what the editor shows now, saved or not; the original and earlier PDFs stay
        check(typeof args.base64==='string','PDF로 만들 내용이 없습니다.')
        const doc=await parse(Buffer.from(args.base64,'base64'),source.ext)
        try{
          const {printPDF}=await import('../formats/print.mjs')
          const {verifyPrint}=await import('../formats/pdf.mjs')
          const pdf=await printPDF(doc)
          verifyPrint(pdf,doc)
          const out=saveBeside(root,source.path,'pdf',pdf)
          let opened=true
          try{await (openPDF??(await import('./open.mjs')).openWindow)(root,out.path)}catch{opened=false}
          return {name:out.name,count:doc.count,opened}
        }finally{doc.close?.()}
      }
      if(op==='capture'){
        const {x,y,w,h}=args
        check([x,y,w,h].every(Number.isFinite)&&w>4&&h>4,'캡처 영역을 확인하세요.')
        const png=await page.screenshot({clip:{x,y,width:w,height:h},type:'png',animations:'disabled'})
        return 'data:image/png;base64,'+png.toString('base64')
      }
      if(op==='ask'||op==='ask-content'){
        check(!running,'진행 중인 요청을 기다려 주세요.')
        check(typeof args.question==='string'&&args.question.trim()&&args.question.length<=4000,'요청은 1~4,000자로 입력하세요.')
        const {signal}=running=new AbortController()
        const options={signal,emit,images:(args.images??[]).slice(0,4),readOnly:args.mode==='read'}
        try{
          if(op==='ask-content'){
            check(typeof args.markdown==='string'&&args.markdown.length<=2_000_000,'내용을 확인하세요.')
            const text={value:args.markdown}
            const session=await workingSession({...options,skill:contentSkill(text),preview:true})
            const result=await ask(session,args.question,signal)
            if(result.changes.length)focusAI=true
            return {...result,markdown:text.value}
          }
          const foreign=await bridge.foreignChanges()
          const session=await workingSession({...options,skill,view:viewHwp(frame),
            screen:names=>hwpScreen(page,frame(),names),
            async verify(){
              check(expected===sourceRevision(root,source.path)&&foreign===await bridge.foreignChanges(),'문서가 변경되었습니다. 다시 확인하세요.')
            },
            async save(tasks){
              const bytes=Buffer.from(await page.evaluate(()=>window.documentSnapshot()),'base64')
              const engine=await loadEngine()
              const validated=await engine.openHwpForEdit(bytes,engineEnv())
              engine.closeHwpSession(validated)
              signal.throwIfAborted()
              saved=await saveCopy(root,source.path,source.ext,bytes,{request:args.question,tasks,expected,signal})
              expected=sourceRevision(root,source.path)
              await page.evaluate(out=>window.documentSaved(out),{name:saved.name,version:saved.version})
              return saved
            }})
          const result=await ask(session,args.question,signal)
          const run=runs.size+1
          if(result.changes.length)runs.set(run,{steps:result.changes.length,foreign:await bridge.foreignChanges()})
          return {...result,run,version:session.saved?.version}
        }finally{running=null}
      }
      if(op==='cancel'){running?.abort();return true}
      if(op==='undo'){
        const entry=runs.get(args.run)
        check(entry,'되돌릴 변경을 찾지 못했습니다.')
        const result=await bridge.undo(entry.steps,entry.foreign)
        runs.delete(args.run)
        return result.ok?{ok:true}:{ok:false,reason:result.reason==='changed'?'그 뒤에 문서를 직접 고쳤습니다. 편집기의 실행 취소(Cmd/Ctrl+Z)를 쓰세요.':'일부만 되돌렸습니다.'}
      }
      throw Error('지원하지 않는 동작입니다.')
    }
    await page.exposeBinding('documentAction',async({frame},args)=>{
      if(frame!==page.mainFrame()||new URL(frame.url()).pathname!=='/')return {error:'요청 경로를 확인하세요.'}
      try{return {value:await dispatch(args??{})}}
      catch(e){return {error:e?.message||'문서 작업을 마치지 못했습니다.'}}
    })
    await page.goto(origin+'/')
    await page.waitForFunction(()=>document.body.dataset.ready,null,{timeout:60000})
    if(await page.getAttribute('body','data-ready')!=='true')throw Error(await page.textContent('#notice')||'편집기를 열지 못했습니다.')
    return {browser,page,status:()=>({name:source.name,saved:saved?.name??null,version:saved?.version??null})}
  }catch(e){
    await browser?.close().catch(()=>{})
    throw e
  }
}
