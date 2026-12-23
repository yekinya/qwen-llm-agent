import test from 'node:test'
import assert from 'node:assert/strict'
import {chmodSync,linkSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {sdk} from '../../../hub/spoke-server.mjs'
import {createServer,Engine,uri} from '../mcp/server.mjs'
import {register} from '../mcp/register.mjs'
import {record,libraryOf} from '../src/library.mjs'

const {InMemoryTransport}=await sdk('inMemory.js')
const {Client}=await sdk('client/index.js')
const {ResourceUpdatedNotificationSchema}=await sdk('types.js')
const channel='a'.repeat(32)
function setup(t){
  const temp=realpathSync(mkdtempSync(join(tmpdir(),'doc-spoke-')))
  const preview=join(temp,'preview'),dir=join(temp,'engine'),calls=[]
  const root=join(temp,'project')
  mkdirSync(join(root,'.agent','threads',channel),{recursive:true,mode:0o700})
  mkdirSync(join(root,'.agent/cli'),{recursive:true,mode:0o700})
  const profile=join(root,'.agent/cli/profile.json')
  writeFileSync(profile,'{}')
  const options={dir,preview,launch:async(...args)=>calls.push(args)}
  const engine=new Engine(options)
  const scope={workspace:root,channel}
  const save=(version=0,body='private-body',title='계획.txt')=>{
    const path=join(root,title),bytes=Buffer.from(body)
    writeFileSync(path,bytes)
    const result=record(root,{path,bytes,ext:'txt',version,action:version?'save':'create',request:'private-request'})
    assert.ok(result.id)
    return path
  }
  t.after(()=>{engine.close();rmSync(temp,{recursive:true,force:true})})
  return {engine,options,calls,root,profile,preview,temp,save,scope}
}
async function connect(t,engine){
  const client=new Client({name:'qwen-hub',version:'1'})
  const server=createServer(engine)
  const [left,right]=InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(left),client.connect(right)])
  t.after(()=>client.close())
  const run=(name,args={})=>client.callTool({name,arguments:args})
  const call=async(name,args)=>{
    const r=await run(name,args)
    assert.ok(!r.isError,JSON.stringify(r.content))
    assert.equal(r._meta['qwen/sensitive'],true)
    return r.structuredContent
  }
  return {run,call,client}
}

test('문서 계약, 도구 승인·민감 표시, 구독·해지와 설정',async t=>{
  const {engine,scope,save,calls}=setup(t)
  const {client,call,run}=await connect(t,engine)
  const tools=(await client.listTools()).tools
  assert.deepEqual(tools.map(t=>t.name),['spoke_info','spoke_health','settings_get','settings_set','sync_run',
    'watch_start','watch_renew','watch_stop','changes_list','window_show','documents_list','documents_search',
    'document_read','document_versions','document_open','document_session_open','document_session_tools',
    'document_session_read','document_session_view','document_session_apply','document_session_save','document_session_close','assistant_reply'])
  for(const tool of tools){
    assert.equal(tool._meta['qwen/approval'],tool.name==='settings_set'?'owner':/^document_session_(apply|save)$/.test(tool.name)?'session':'none')
    assert.equal(tool._meta['qwen/sensitive'],true)
    assert.equal(tool.annotations.destructiveHint,false)
    if(/^documents_|^document_(read|versions)$/.test(tool.name))assert.equal(tool.annotations.readOnlyHint,true)
  }
  const info=await call('spoke_info')
  assert.equal(info.contract,'qwen-spoke/1')
  assert.equal(info.id,'documents')
  assert.deepEqual(info.capabilities,['sync','watch','changes','window','assistant'])
  assert.equal(info.settings_schema.properties.sync_interval_minutes.default,5)
  assert.equal((await run('settings_set',{sync_interval_minutes:-1})).isError,true)
  await call('settings_set',{sync_interval_minutes:15})
  assert.equal((await call('settings_get')).sync_interval_minutes,15)
  assert.equal((await client.listResources()).resources[0].uri,uri)
  const notices=[]
  client.setNotificationHandler(ResourceUpdatedNotificationSchema,e=>notices.push(e.params.uri))
  await client.subscribeResource({uri})
  const path=save()
  assert.ok((await call('sync_run',{scope})).job_id)
  assert.deepEqual(notices,[uri])
  const resource=await client.readResource({uri})
  assert.equal(resource._meta['qwen/sensitive'],true)
  assert.ok(JSON.parse(resource.contents[0].text).changes.some(e=>e.kind==='document.created'))
  await client.unsubscribeResource({uri})
  const {id}=(await call('documents_list')).documents[0]
  assert.equal((await call('document_read',{id})).text,'private-body')
  assert.ok((await call('spoke_health')).last_sync_at)
  assert.equal((await run('document_open',{id,path})).isError,true)
  await call('window_show',{view:'document',id})
  assert.deepEqual(calls,[[scope.workspace,path,false]])
  assert.equal((await call('changes_list')).changes.at(-1).kind,'document.opened')
  assert.deepEqual(notices,[uri])
  const lease=await call('watch_start',{lease_seconds:5})
  await call('watch_renew',{id:lease.id})
  await call('watch_stop',{id:lease.id})
  assert.equal((await call('spoke_health')).watching,0)
})

test('버전 누락·중복 없는 재시작, 페이지 순번과 reset, 피드에 본문과 개인 경로 제외',async t=>{
  const {engine,scope,save,options,root}=setup(t)
  save()
  await engine.call('sync_run',{scope})
  const first=engine.changes({limit:1})
  assert.ok(first.has_more)
  const next=engine.changes({cursor:String(first.next_cursor)})
  assert.ok(next.changes.every(row=>row.seq>first.next_cursor))
  engine.close()
  save(1);save(2)
  const resumed=new Engine(options)
  try{
    await resumed.call('sync_run')
    await resumed.call('sync_run')
    const {changes}=resumed.changes({})
    const events=changes.filter(e=>e.kind.startsWith('document.'))
    assert.deepEqual(events.map(e=>[e.kind,e.fields.version]),[
      ['document.created',0],['document.version',1],['document.version',2]])
    assert.deepEqual(Object.keys(events[0].fields).sort(),['format','id','title','version','workspace'])
    assert.equal(events[0].fields.workspace,'project')
    assert.ok(events[1].seq>next.next_cursor)
    assert.doesNotMatch(JSON.stringify(changes),/private-body|private-request|files\/|content\//)
    assert.ok(!JSON.stringify(changes).includes(root))
    assert.equal(resumed.changes({cursor:changes.at(-1).seq+1}).reset,true)
    assert.equal(resumed.changes({cursor:changes.at(-1).seq}).changes.length,0)
  }finally{resumed.close()}
})

test('임대 중 첫 라이브러리 생성과 원자적 교체 감시, 만료 뒤 변경은 sync_run까지 보류',async t=>{
  const {engine,scope,save}=setup(t)
  await engine.call('sync_run',{scope})
  const {id}=await engine.call('watch_start',{lease_seconds:1})
  const seen=()=>engine.changes({}).changes.filter(e=>e.kind.startsWith('document.')).length
  for(let i=0;i<2;i++){
    save(i)
    for(let n=0;n<40&&seen()<=i;n++)await delay(20)
    assert.equal(seen(),i+1)
    await engine.call('watch_renew',{id})
  }
  await delay(1100)
  assert.equal((await engine.call('spoke_health')).watching,0)
  await assert.rejects(engine.call('watch_renew',{id}),/만료/)
  save(2)
  await delay(75)
  assert.equal(seen(),2)
  await engine.call('sync_run')
  assert.equal(seen(),3)
})

test('등록된 쓰기 가능 세션만 허용하고 프로필 비활성·읽기 전용·경로 주입을 차단한다',async t=>{
  const {engine,scope,root,profile,save}=setup(t)
  const path=save()
  const env={QWEN4_PROJECT:root,QWEN4_WORKSPACE:root,QWEN4_THREAD_DIR:join(root,'.agent/threads',channel),QWEN4_CHANNEL:channel}
  const send=p=>engine.call(p.args.tool,p.args.input)
  await register({...env,QWEN4_SANDBOX_MODE:'read-only'},send)
  assert.deepEqual(engine.roots(),[])
  await assert.rejects(engine.call('sync_run',{scope:{...scope,channel:'b'.repeat(32)}}))
  await engine.call('sync_run',{scope:root})
  await assert.rejects(engine.call('document_open',{path}))
  assert.deepEqual((await engine.call('documents_list',{workspace:root})).documents,[])
  await register(env,send)
  assert.deepEqual(engine.roots(),[root])
  chmodSync(root,0o500)
  try{assert.deepEqual(engine.roots(),[])}finally{chmodSync(root,0o700)}
  writeFileSync(profile,'{"disabledPlugins":["documents"]}')
  assert.deepEqual(engine.roots(),[])
})

test('일반 문서와 메일 미리보기만 열고 링크·상위 이동·범위 밖·폴더를 거부한다',async t=>{
  const {engine,root,scope,save,preview,temp,calls}=setup(t)
  const path=save()
  await engine.call('sync_run',{scope})
  const folder=join(preview,'B'.repeat(24))
  mkdirSync(folder,{recursive:true,mode:0o700})
  const mail=join(folder,'편지.txt')
  writeFileSync(mail,'메일 미리보기')
  const open=path=>engine.call('document_open',{path})
  await open(path)
  await open(mail)
  assert.deepEqual(calls,[[root,path,false],[folder,mail,false]])
  const outside=join(temp,'outside.txt')
  writeFileSync(outside,'outside')
  symlinkSync(path,join(root,'link.txt'))
  symlinkSync(root,join(root,'alias'))
  symlinkSync(outside,join(folder,'escape.txt'))
  mkdirSync(join(root,'dir.txt'))
  for(const bad of [outside,root+'/alias/계획.txt',root+'/link.txt',root+'/dir.txt/../계획.txt',root+'/dir.txt',
    folder+'/escape.txt',folder+'/../'+folder.split('/').at(-1)+'/편지.txt','계획.txt'])await assert.rejects(open(bad))
  linkSync(outside,join(root,'hard.txt'))
  await assert.rejects(open(join(root,'hard.txt')))
  assert.equal(calls.length,2)
})

test('제목·본문·기간·형식·폴더 필터, 쪽·문단·버전 범위, 라이브러리 링크 거부',async t=>{
  const {engine,scope,save,root,temp}=setup(t)
  save(0,'이전 내용')
  save(1,Array.from({length:48},(_,i)=>'본문 '+(i+1)).join('\n'))
  save(0,'다른 기록','메모.txt')
  await engine.call('sync_run',{scope})
  const {call,run}=await connect(t,engine)
  const list=args=>call('documents_list',args)
  assert.equal((await list({workspace:root,format:'TXT',since:0})).total,2)
  assert.equal((await list({until:'2001-01-01'})).total,0)
  assert.equal((await list({workspace:'other'})).total,0)
  assert.equal((await list({format:'pdf'})).total,0)
  const search=query=>call('documents_search',{query})
  const {id}=(await search('계획')).documents[0]
  assert.equal((await search('본문 46')).documents[0].id,id)
  assert.equal((await search('private-request')).total,0)
  assert.equal((await call('document_read',{id,version:0})).text,'이전 내용')
  assert.equal((await call('document_read',{id,page_from:2,page_to:2,paragraph_to:46})).text,'본문 45\n본문 46')
  assert.equal((await call('document_read',{id,paragraph_from:3,paragraph_to:3})).text,'본문 3')
  assert.deepEqual((await call('document_versions',{id})).versions.map(v=>v.version),[0,1])
  const dir=libraryOf(root)
  const index=JSON.parse(readFileSync(join(dir,'index.json')))
  const file=join(dir,index.documents[id.split(':').at(-1)].versions[1].file)
  rmSync(file)
  const outside=join(temp,'outside.txt')
  writeFileSync(outside,'숨긴 정보')
  symlinkSync(outside,file)
  assert.equal((await run('document_read',{id})).isError,true)
  assert.equal((await search('숨긴 정보')).total,0)
})

test('합성 문서의 추출 본문 검색은 편집 안내를 제외하고 Word 문단과 한글 쪽을 읽는다',async t=>{
  const {engine,scope,root}=setup(t)
  const {buildDocument}=await import('../formats/hangul-build.mjs')
  const {zipSync}=await import('fflate')
  const xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+
    '<w:p><w:r><w:t>word one</w:t></w:r></w:p><w:p><w:r><w:t>word two</w:t></w:r></w:p></w:body></w:document>'
  const docx=Buffer.from(zipSync({'word/document.xml':Buffer.from(xml)}))
  const content='<!-- 문서 내용 · 편집 안내 -->\n<!-- @p0 문단 -->\nword one\n<!-- @p1 문단 -->\nword two'
  const hwp=buildDocument({blocks:[{type:'paragraph',text:'회의 준비'}]})
  for(const [ext,bytes,md] of [['docx',docx,content],['hwp',hwp]]){
    const path=join(root,'기록.'+ext)
    writeFileSync(path,bytes)
    assert.ok(record(root,{path,action:'create',version:0,ext,bytes,content:md}).id)
  }
  await engine.call('sync_run',{scope})
  const search=async query=>(await engine.call('documents_search',{query})).documents
  assert.equal((await search('편집 안내')).length,0)
  const [word]=await search('word two')
  assert.equal((await engine.call('document_read',{id:word.id,paragraph_from:2})).text,'word two')
  const [hangul]=await search('회의 준비')
  assert.match((await engine.call('document_read',{id:hangul.id,page_from:1,page_to:1})).text,/회의 준비/)
})

for(const format of ['hwp','docx','pptx','focus'])test('세션 · '+format+' 읽기, 적용, 새 버전, 원본 보존과 닫기',async t=>{
  const {engine,scope,root,calls}=setup(t)
  const {fromMarkdown,toMarkdown}=await import('../src/focus.mjs')
  const {buildDocument}=await import('../formats/hangul-build.mjs')
  const ext=format==='focus'?'hwp':format
  const bytes=ext==='hwp'?buildDocument({blocks:[{type:'paragraph',text:'초안'}]}):await fromMarkdown('# 초안\n\n제목',ext)
  const path=join(root,'운영.'+ext)
  writeFileSync(path,bytes)
  assert.ok(record(root,{path,ext,bytes,version:0,action:'create'}).id)
  const {run,call}=await connect(t,engine)
  await call('sync_run',{scope})
  const {id}=(await call('documents_list')).documents[0]
  const {session_id,revision,guide,sections}=await call('document_session_open',{id,mode:format==='focus'?'focus':'edit'})
  assert.ok(guide)
  const use=(name,args={})=>call('document_session_'+name,{session_id,...args})
  const reject=async(name,args={})=>assert.equal((await run('document_session_'+name,{session_id,...args})).isError,true)
  if(format==='hwp'){
    assert.match(guide,/한국 공문서/)
    assert.ok((await use('tools',{section:sections[0].section})).guide)
    await reject('read',{name:'check_boxes',input:{}})
    await reject('read',{name:'list_templates',input:{format:'../../..'}})
  }
  const [reader,name,input]={
    hwp:['read_document','replace_text',{find:'초안',replace:'최종안'}],
    docx:['read_document','findReplace',{find:'초안',replace:'최종안'}],
    pptx:['read_deck','findReplace',{target:{slide:0},find:'초안',replace:'최종안'}],
    focus:['read_content','replace_in_content',{find:'초안',replace:'최종안'}]
  }[format]
  const {tools}=await use('tools',{name})
  assert.ok(tools[0].inputSchema)
  assert.equal(tools[0].approval,'session')
  const read=()=>use('read',{name:reader,input:{}})
  assert.match((await read()).output,/초안/)
  await reject('read',{name,input})
  await reject('read',{name:'read_unknown',input:{}})
  await reject('apply',{revision:revision+1,name,input})
  assert.match((await read()).output,/초안/)
  const change=await use('apply',{revision,name,input})
  assert.ok(change.mutated,JSON.stringify(change))
  assert.match((await read()).output,/최종안/)
  await reject('save',{revision})
  const saved=await use('save',{revision:change.revision})
  assert.equal(saved.version,1)
  assert.deepEqual(readFileSync(path),Buffer.from(bytes))
  assert.match(await toMarkdown(readFileSync(join(root,'운영',saved.name)),ext),/최종안/)
  assert.equal((await call('document_open',{id})).id,id)
  assert.equal(calls.at(-1)[1],join(root,'운영',saved.name))
  await reject('save',{revision:saved.revision})
  assert.ok((await use('close')).closed)
  await reject('tools')
  const ro=await call('document_session_open',{id,mode:'read'})
  assert.ok(!ro.tools.includes(name))
  await reject('apply',{session_id:ro.session_id,revision:0,name,input})
})

test('세션 · 등록되지 않은 경로와 변경된 원본 거부, 신규 문서 저장은 명시적으로 한 번',async t=>{
  const {engine,scope,root}=setup(t)
  const {call,run}=await connect(t,engine)
  const args={workspace:root,create:{blank:'docx',name:'문서'}}
  assert.ok((await run('document_session_open',args)).isError)
  await call('sync_run',{scope})
  const {session_id,revision}=await call('document_session_open',args)
  assert.equal((await call('documents_list')).total,0)
  const made=await call('document_session_save',{session_id,revision})
  const path=join(root,made.name)
  const open=await call('document_session_open',{path})
  const applied=await call('document_session_apply',{session_id:open.session_id,revision:open.revision,name:'insert_content',input:{html:'<p>문단</p>'}})
  writeFileSync(path,'외부 변경')
  assert.ok((await run('document_session_save',{session_id:open.session_id,revision:applied.revision})).isError)
  assert.equal(readFileSync(path,'utf8'),'외부 변경')
})
