import {readFileSync,statSync} from 'node:fs'
import {iconPath} from '../../../branding/brand.mjs'
import {appWindow} from '../../../visual/runtime.mjs'
import {openWindow} from './open.mjs'
import {openDocument} from './session.mjs'
import {assistant} from './assistant.mjs'
import {locate,requireThat as check} from './workspace.mjs'
import {showHangul,editorReady} from './hangul-window.mjs'
import {showOffice,officeReady} from './office-window.mjs'
import {AI_FORMATS} from '../gate/headless.mjs'
import {engineSession} from '../mcp/session.mjs'
import {panelClient} from '../mcp/panel.mjs'

const origin='https://documents.local'
const favicon=iconPath('documents','favicon')
const assets={'/':'text/html','/app.js':'text/javascript','/tools.js':'text/javascript','/app.css':'text/css',
  '/ui/tokens.css':'text/css','/ui/components.css':'text/css',
  '/pages.js':'text/javascript','/inline.js':'text/javascript','/hangul.js':'text/javascript','/lines.js':'text/javascript'}
const csp="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export function documentRoute(route){
  const url=new URL(route.request().url())
  if(url.origin!==origin)return route.abort()
  const headers={'Content-Security-Policy':csp,'Cache-Control':'no-store'}
  if(url.pathname==='/brand/favicon.png'){
    if(!statSync(favicon,{throwIfNoEntry:false})?.isFile())return route.fulfill({status:404,body:''})
    return route.fulfill({path:favicon,contentType:'image/png',headers})
  }
  if(!Object.hasOwn(assets,url.pathname))return route.abort()
  const base=url.pathname.startsWith('/ui/')?'../../../':'../web/'
  const body=readFileSync(new URL(base+(url.pathname==='/'?'index.html':url.pathname.slice(1)),import.meta.url))
  return route.fulfill({contentType:assets[url.pathname]+'; charset=utf-8',body,headers})
}

export async function show({root,file,editor=false,browser,ask=assistant,openPDF=openWindow,viewport=null,transport,legacy=false}){
  // Hangul documents open in the editor with the AI gate; the page viewer stays for a plugin without it.
  if(/\.hwpx?$/i.test(file)&&editorReady()){
    const opened=await showHangul({root,file,browser,viewport,transport,openPDF})
    return {...opened,doc:{status:()=>({name:opened.status().name,count:null})}}
  }
  if(!legacy&&officeReady(file)){
    const opened=await showOffice({root,file,browser,viewport,transport,openPDF})
    return {...opened,doc:{status:()=>({name:opened.status().name,count:null})}}
  }
  const doc=await openDocument(root,file)
  try{
    const options={viewport,locale:'ko-KR',acceptDownloads:false,serviceWorkers:'block'}
    const context=browser?await browser.newContext(options):await appWindow(origin,options)
    browser??=context.browser()
    await context.route('**/*',documentRoute)
    const page=context.pages()[0]??await context.newPage()
    for(const extra of context.pages().slice(1))await extra.close()
    context.on('page',other=>other.close().catch(()=>{}))
    page.on('close',()=>browser.close().catch(()=>{}))
    browser.once('disconnected',()=>doc.close())
    const history=[]
    let busy=false,pending,running
    const emit=event=>page.evaluate(e=>window.gateEvent?.(e),event).catch(()=>{})
    const request=panelClient({root,source:locate(root,file),transport,emit})
    page.on('close',()=>running?.abort())
    const safeStatus=({path,...rest})=>rest
    async function dispatch({op,n,version,query='',offset=0,id,edits,question,edit,ref,x,y,pages,focus}){
      if(op==='status')return {...doc.status(),editor}
      check(version===doc.status().version,'현재 버전으로 다시 시도하세요.')
      if(op==='page')return doc.render(n)
      if(op==='layout')return doc.layout(n)
      if(op==='compose')return doc.compose(edits,pages,focus)
      if(op==='pdf-draft')return doc.pdfDraft(edits,n)
      if(op==='place')return doc.place(n,x,y)
      if(op==='clear-places'){doc.clearPlaces();return true}
      if(op==='merge')return safeStatus(await doc.save([],version,edits))
      if(op==='export-pdf'){
        const result=await doc.exportPDF(version)
        try{await openPDF(root,result.path)}
        catch{return {name:result.name,opened:false}}
        return {name:result.name,opened:true}
      }
      if(op==='search'){
        const matches=doc.blocks.filter(b=>!b.locked&&(!query||b.text.toLowerCase().includes(query.toLowerCase())||b.id===query||b.label.includes(query)))
        return {total:matches.length,items:matches.slice(offset,offset+60)}
      }
      if(op==='save')return safeStatus(await doc.save(edits,version))
      if(op==='apply'){
        check(pending&&pending.version===version,'최신 수정 제안을 확인하세요.')
        const result=await doc.save(pending.edits,version,null,pending.revision)
        history.push({saved:result.name})
        pending=null
        return safeStatus(result)
      }
      if(op==='cancel'){pending=null;return true}
      check(Number.isInteger(n)&&n>=0&&n<doc.status().count,'페이지를 다시 확인하세요.')
      if(['reference','chat','thumbnail'].includes(op)){
        const url=ref?await page.evaluate(png=>window.renderReference(png),op==='reference'):null
        if(op==='thumbnail')return url
        const image=url?Buffer.from(url.split(',')[1],'base64'):null
        if(op==='reference')return doc.saveReference(n,image)
        pending=null
        const {signal}=running=new AbortController()
        let revision=edit?doc.copyRevision():null
        const {ext}=doc.status()
        if(AI_FORMATS[ext]&&ext!=='hwp'&&ext!=='hwpx'){
          check(typeof question==='string'&&question.trim()&&question.length<=4000,'요청은 1~4,000자로 입력하세요.')
          let applied
          const session=await engineSession({bytes:doc.bytes(version).data,ext,signal,emit,readOnly:!edit,
            images:image?[{base64:image.toString('base64'),mime:'image/jpeg'}]:[],
            async persist(out,tasks){
              applied=safeStatus(await doc.adopt(out.bytes,out.ext,doc.status().version,
                {action:'ai',request:question,tasks,expected:revision,signal}))
              revision=doc.copyRevision()
              return {name:applied.name,version:applied.revision}
            }})
          const result=await request(session,question,signal,{page:n+1,selection:id})
          return {answer:result.stopped?'':result.text,edits:[],applied,tasks:result.tasks}
        }
        const result=await ask({doc,question,page:n,selected:id,edit,history,request,signal,emit,reference:url})
        history.push({question,answer:result.answer.slice(0,700)})
        if(history.length>6)history.shift()
        if(result.edits.length&&edit)pending={version,revision,edits:result.edits}
        return result
      }
      throw Error('지원하지 않는 동작입니다.')
    }
    await page.exposeBinding('documentAction',async({frame},args)=>{
      if(frame!==page.mainFrame()||frame.url()!==origin+'/')return {error:'요청 경로를 확인하세요.'}
      if(args?.op==='cancel'){running?.abort();pending=null;return {value:true}}
      if(busy)return {error:'진행 중인 요청을 기다려 주세요.'}
      busy=true
      try{return {value:await dispatch(args)}}
      catch(e){return {error:e?.message||'문서 처리를 마치지 못했습니다.'}}
      finally{busy=false;running=null}
    })
    await page.goto(origin+'/')
    await page.waitForSelector('body[data-ready]',{timeout:15000})
    if(await page.getAttribute('body','data-ready')!=='true')
      throw Error(await page.textContent('#notice')||'첫 페이지를 표시할 수 없습니다.')
    return {browser,page,doc}
  }catch(e){
    await browser?.close().catch(()=>{})
    doc.close()
    throw e
  }
}
