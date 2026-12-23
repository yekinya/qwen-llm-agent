import {scripted} from './panel-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {existsSync,mkdtempSync,realpathSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {docsHandlers} from '../office/docs-host.mjs'
import {wordSession,officeRoute} from '../src/office-window.mjs'
import {hangulRoute} from '../src/hangul-window.mjs'
import {documentRoute} from '../src/window.mjs'
import {digest} from '../src/workspace.mjs'
import {fromMarkdown,toMarkdown} from '../src/focus.mjs'
import {convert} from '../formats/convert.mjs'

const origin='https://office.local'
const skip=existsSync(new URL('../.local/engine/cli/engine.mjs',import.meta.url))?false:'문서 엔진 빌드가 필요합니다.'
const source={name:'문서.docx',path:'/w/문서.docx',ext:'docx'}
const request=(route,url)=>route({request:()=>({url:()=>url}),abort:()=>({aborted:true}),fulfill:r=>r})
const routeFor=handlers=>url=>request(officeRoute(handlers),url)

for(const [window,route,host,id] of [
  ['오피스',officeRoute({}),origin,'documents'],
  ['한글',hangulRoute,'https://documents.local','hangul'],
  ['기본 뷰어',documentRoute,'https://documents.local','documents'],
])test(window+' · 공통 파비콘만 허용하고 생성 전에는 404로 응답한다',()=>{
  const page=request(route,host+'/')
  const html=page.body??readFileSync(page.path)
  assert.match(html.toString(),/<link rel="icon" href="\/brand\/favicon\.png">/)
  assert.match(page.headers['Content-Security-Policy'],/img-src 'self'/)
  assert.ok(request(route,'https://example.org/brand/favicon.png').aborted)
  const other=request(route,host+'/brand/icon-64.png')
  assert.ok(other.aborted||other.status===404)
  const icon=request(route,host+'/brand/favicon.png')
  const file=new URL(`../../../branding/dist/${id}/favicon.png`,import.meta.url)
  if(!existsSync(file))return assert.equal(icon.status,404)
  assert.equal(icon.contentType,'image/png')
  assert.deepEqual(icon.body??readFileSync(icon.path),readFileSync(file))
})

test('Docs IPC · 한국어 설정, 글꼴과 맞춤법 응답, 내부 AI 끔',{
  skip:!existsSync(new URL('../.local/ieum-cli/packages',import.meta.url))&&'편집기 소스가 필요합니다.',
},async()=>{
  const handlers=docsHandlers({root:'/w',source})
  const call=(key,...args)=>handlers[key]({},...args)
  assert.equal(call('app:get-language'),'ko')
  assert.equal(call('app:get-theme'),'light')
  assert.equal(call('app:get-document-theme'),'follow')
  assert.equal(call('app:get-author-name'),'')
  assert.deepEqual(call('docs:recent'),[])
  assert.equal(await call('app:get-doc-default-zoom'),100)
  const settings=await call('ai:get-settings')
  assert.equal(settings.provider,'auto')
  assert.ok(settings.providers.openai.model)
  assert.ok(Object.values(settings.providers).every(p=>p.apiKey===''))
  assert.equal((await call('app:get-ai-panel-prefs')).showAiSidebar,false)
  assert.deepEqual(await call('app:font-family-info',null),[])
  const fonts=await call('app:font-family-info',['Apple SD Gothic Neo','Malgun Gothic','NanumGothic'])
  for(const [name,info] of fonts){
    assert.equal(typeof name,'string')
    assert.equal(typeof info.hangul,'boolean')
  }
  assert.deepEqual(call('docs:spell-set-languages',['ko-KR']),{active:[],available:[]})
  assert.equal(call('docs:confirm-document-replace'),true)
  assert.equal(Object.hasOwn(handlers,'takeFile'),false)
  assert.equal(Object.hasOwn(handlers,'docs:unknown'),false)
})

test('Docs IPC · 저장과 다른 이름으로 저장, 자동 저장은 건너뛴다',async()=>{
  const writes=[]
  const handlers=docsHandlers({root:'/w',source,onSaved:(...args)=>writes.push(args)})
  const data=Uint8Array.of(1,2,3).buffer
  const save=(channel,...args)=>handlers['docs:'+channel]({},...args)
  assert.deepEqual(await save('save',source.path,data,true),{ok:true})
  assert.equal(writes.length,0)
  assert.deepEqual(await save('save',source.path,data,false),{ok:true})
  assert.deepEqual(await save('save-as-pick','other.docx',null,'docx'),{path:source.path,kind:'docx'})
  for(const name of ['save-as','save-new','save-to'])
    assert.deepEqual(await save(name,'/outside.docx',data,true),{ok:true,path:source.path})
  assert.deepEqual(await save('save-into-project','other.docx','docx',data),{ok:true,path:source.path})
  assert.equal(writes.length,5)
  for(const entry of writes)assert.deepEqual(entry,[Buffer.from(data),{auto:false}])
  assert.equal((await save('save',source.path,'invalid')).ok,false)
  assert.equal(writes.length,5)
})

test('문서 창 경로 · 외부 요청과 경로 이탈 차단, 한 번만 열리는 파일 URL',async()=>{
  const data=Buffer.from('내용')
  const handlers=docsHandlers({root:'/w',source,getBytes:()=>data})
  const route=routeFor(handlers)
  for(const path of ['/','/office/app.js','/office/app.css','/gate-panel.js','/gate-panel.css','/marks.js','/ui/tokens.css','/ui/components.css']){
    const {headers,path:file}=route(origin+path)
    assert.ok(existsSync(file),path)
    assert.match(headers['Content-Security-Policy'],/frame-ancestors 'none'/)
  }
  for(const path of ['/ui/STYLE.md','/editor/docs/..%2Fslides/index.html','/office/../window.mjs','/%FF','/__file/none'])
    assert.equal(route(origin+path).status,404)
  for(const url of ['https://example.invalid/','https://office.local:333/','http://office.local/'])
    assert.equal(route(url).aborted,true)
  const first=await handlers['docs:consume-pending-open']({})
  assert.equal(first.hash,digest(data))
  assert.equal(first.path,source.path)
  assert.match(first.dataUrl,/^https:\/\/office\.local\/__file\/[\w-]+$/)
  assert.equal(await handlers['docs:consume-pending-open']({}),null)
  assert.deepEqual(route(first.dataUrl).body,data)
  assert.equal(route(first.dataUrl).status,404)
  const next=handlers.opened(data)
  assert.notEqual(next.dataUrl,first.dataUrl)
  assert.deepEqual(route(next.dataUrl).body,data)
})

async function setup(t,ext='docx',options={}){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'word-host-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const file='운영 계획.'+ext,folder=join(root,'운영 계획')
  const md='# 운영 계획\n\n상반기 보고서'
  const docx=await fromMarkdown(md,'docx')
  const data=ext==='docx'?docx:Buffer.from((await convert(docx,'docx',[ext]))[ext])
  writeFileSync(join(root,file),data)
  const opened=[]
  const session=wordSession({root,file,...options,emit:(channel,meta)=>{
    assert.equal(channel,'docs:opened')
    const {body}=routeFor(session.handlers)(meta.dataUrl)
    assert.equal(meta.hash,digest(body))
    opened.push(body)
  }})
  const first=await session.handlers['docs:consume-pending-open']({})
  const current=routeFor(session.handlers)(first.dataUrl).body
  return {...session,current,opened,root,file,data,folder,top:join(root,'운영 계획.docx')}
}

for(const ext of ['docx','odt','doc'])test(ext+' · 열기, 명시적 저장, 원본 복원과 버전 기록',{skip},async t=>{
  const {root,file,data,current,folder,handlers,dispatch,opened,top}=await setup(t,ext)
  assert.match(await toMarkdown(current,'docx'),/상반기 보고서/)
  const bytes=await fromMarkdown('# 확정본','docx')
  const save=auto=>handlers['docs:save']({},'/outside.docx',bytes,auto)
  assert.deepEqual(await save(true),{ok:true})
  assert.ok(!existsSync(folder))
  assert.deepEqual(await save(false),{ok:true})
  assert.deepEqual(readFileSync(top),bytes)
  assert.deepEqual(readFileSync(join(folder,'운영 계획(원본).'+ext)),data)
  assert.deepEqual(readFileSync(join(folder,'운영 계획 v1.docx')),bytes)
  assert.match(readFileSync(join(folder,'운영 계획.md'),'utf8'),/확정본/)
  if(ext!=='docx')assert.deepEqual(readFileSync(join(root,file)),data)
  assert.equal((await dispatch({op:'restore',n:'original'})).version,2)
  assert.match(await toMarkdown(opened.at(-1),'docx'),/상반기 보고서/)
  assert.deepEqual((await dispatch({op:'versions'})).versions.map(v=>v.action),['restore','edit'])
})

test('집중 편집 · 문단 적용, 직접 바꾸기 전의 문서와 결과를 구분한다',{skip},async t=>{
  const {dispatch,current,opened,top}=await setup(t)
  const base64=current.toString('base64')
  const {markdown}=await dispatch({op:'content',base64})
  assert.match(markdown,/<!-- @b1 /)
  const result=await dispatch({op:'apply-content',base64,markdown:markdown.replace('상반기 보고서','새 보고서')})
  assert.equal(result.version,1)
  assert.deepEqual(opened[0],readFileSync(top))
  assert.match(await toMarkdown(opened[0],'docx'),/새 보고서/)
})

test('AI · 저장 전 바이트를 고치고 목록과 함께 보관, 실행 취소도 새 버전',{skip},async t=>{
  const transport=scripted([{tool:'findReplace',input:{find:'초안',replace:'최종안'}},{text:'바꿨습니다.'}])
  const {dispatch,opened,top,data,folder}=await setup(t,'docx',{transport})
  const before=await fromMarkdown('보고서 초안','docx')
  const result=await dispatch({op:'ask',question:'초안을 최종안으로 바꿔줘',base64:before.toString('base64')})
  assert.equal(result.version,1)
  assert.deepEqual(result.tasks,[{title:'찾아 바꾸기',status:'done'}])
  assert.match(await toMarkdown(opened[0],'docx'),/보고서 최종안/)
  const record=(await dispatch({op:'versions'})).versions[0]
  assert.equal(record.action,'ai')
  assert.deepEqual(record.tasks,result.tasks)
  assert.equal(record.request,'초안을 최종안으로 바꿔줘')
  assert.deepEqual(await dispatch({op:'undo',run:result.run}),{ok:true})
  assert.deepEqual(readFileSync(top),data)
  assert.deepEqual(readFileSync(join(folder,'운영 계획 v2.docx')),before)
  assert.deepEqual(opened[1],before)
  assert.equal((await dispatch({op:'undo',run:result.run})).ok,false)
})

test('AI · 질문만 모드에서 중지하면 요청을 취소하고 버전을 만들지 않는다',{skip,timeout:10000},async t=>{
  const started=Promise.withResolvers()
  const transport=async({session,signal})=>{
    started.resolve(await session.call('tools'))
    await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('취소했습니다.')),{once:true}))
  }
  const {dispatch,current,folder}=await setup(t,'docx',{transport})
  const result=dispatch({op:'ask',mode:'read',question:'보고서 내용을 알려 주세요',base64:current.toString('base64')})
  const request=await started.promise
  assert.ok(!request.tools.some(tool=>tool.name==='findReplace'))
  await dispatch({op:'cancel'})
  await assert.rejects(result,/취소/)
  assert.ok(!existsSync(folder))
})

test('PDF · 저장 전 내용으로 문서 폴더에 PDF 생성',{skip},async t=>{
  const paths=[]
  const {dispatch,root,folder,top,data}=await setup(t,'docx',{openPDF:(...args)=>paths.push(args)})
  const base64=(await fromMarkdown('Draft text','docx')).toString('base64')
  const result=await dispatch({op:'pdf',base64})
  assert.equal(result.count,1)
  const path=join(folder,'운영 계획.pdf')
  assert.deepEqual(paths,[[root,path]])
  assert.deepEqual(readFileSync(top),data)
  const {pdf}=await import('../formats/pdf.mjs')
  const doc=pdf(readFileSync(path))
  try{assert.match(doc.blocks.map(b=>b.text).join('').replace(/\s/g,''),/Drafttext/)}
  finally{doc.close()}
})
