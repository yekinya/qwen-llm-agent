import test from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync,readFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {JSDOM} from 'jsdom'
import {gatePanel} from '../web/gate-panel.js'
import {workingSession} from '../mcp/session.mjs'
import {askPanel} from '../mcp/panel.mjs'
import {contentSkill} from '../gate/formats/content.mjs'

test('패널 · 상태, 답변 조각, 완료·실패 목록, 접힌 과정과 취소',async t=>{
  const dom=new JSDOM('<main></main>')
  const {window}=dom
  for(const k of ['window','document','Option'])globalThis[k]=window[k]
  t.after(()=>{dom.window.close();for(const k of ['window','document','Option'])delete globalThis[k]})
  const root=document.querySelector('main')
  const end=Promise.withResolvers()
  const panel=gatePanel({root,request:op=>{assert.equal(op,'cancel');end.resolve();return Promise.resolve()},
    async ask(){
      const text={value:'<!-- @p0 제목 -->\n상반기'}
      const session=await workingSession({skill:contentSkill(text),emit:window.gateEvent,preview:true})
      return askPanel({question:'제목 수정',session,emit:window.gateEvent,transport:async({reply})=>{
        reply({status:'문서 읽는 중'})
        assert.equal(root.querySelector('summary').textContent,'문서 읽는 중')
        reply({delta:'첫 '});reply({delta:'조각'})
        assert.equal(root.querySelector('.gate-text').textContent,'첫 조각')
        await session.call('apply',{name:'set_block',input:{id:'p0',text:'하반기'},revision:0})
        await session.call('apply',{name:'set_block',input:{id:'p9',text:'없음'},revision:1})
        await end.promise
        reply({done:true})
      }})
    }})
  const sent=panel.send('제목을 고쳐 줘')
  assert.equal(root.querySelector('.stop').textContent,'중지')
  root.querySelector('form').dispatchEvent(new window.Event('submit'))
  await sent
  assert.equal(root.querySelector('.task.done .task-mark').textContent,'완료')
  assert.equal(root.querySelector('.task.failed .task-mark').textContent,'실패')
  assert.match(root.querySelector('.task-reason').textContent,/p9/)
  assert.equal(root.querySelector('details').open,false)
  assert.equal(panel.busy,false)
})

test('중첩 호출 차단 · ai와 new는 입력을 읽거나 파일을 만들기 전에 도구 안내만 출력',()=>{
  for(const action of ['ai','new']){
    const output=execFileSync(process.execPath,['src/cli.mjs',action],{encoding:'utf8',env:{...process.env,QWEN4_CHANNEL:'test'}})
    assert.match(output,/문서 세션 도구를 직접 쓰세요/)
    for(const name of ['open','read','view','tools','apply','save','close'])assert.ok(output.includes('document_session_'+name))
  }
})

test('정적 검사 · 문서 플러그인은 모델 엔드포인트나 모델 루프를 사용하지 않는다',()=>{
  const forbidden=['404'+'01','chat/'+'completions','auxiliary'+'Request','model-'+'runtime.mjs','Agent'+'Loop','create'+'Gate']
  const walk=dir=>{
    for(const f of readdirSync(dir,{withFileTypes:true})){
      if(['vendor','.local','node_modules'].includes(f.name))continue
      const file=new URL(f.name+(f.isDirectory()?'/':''),dir)
      if(f.isDirectory())walk(file)
      else if(/\.(?:[cm]?[jt]sx?|py|md|patch|json)$/.test(f.name)){
        const src=readFileSync(file,'utf8')
        for(const name of forbidden)assert.ok(!src.includes(name),file.pathname)
      }
    }
  }
  walk(new URL('../',import.meta.url))
  assert.ok(!existsSync(new URL('../gate/transport.mjs',import.meta.url)))
})

test('오너 터미널 · 서식과 빈 문서를 확인한 후 저장하고 ai 편집은 입력 파일을 보존한다',async t=>{
  const {mkdtempSync,realpathSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const {terminalRequest}=await import('../gate/headless.mjs')
  const {locate}=await import('../src/workspace.mjs')
  const {scripted}=await import('./panel-fixture.mjs')
  const {toMarkdown}=await import('../src/focus.mjs')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-terminal-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  for(const create of [{blank:'docx'},{template:'재직증명서',values:{회사명:'한빛상사'}}]){
    const transport=scripted([{tool:'read_document'},{text:'저장했습니다.'}])
    const result=await terminalRequest({root,create,transport,instruction:'새 문서'})
    assert.equal(result.saved.version,0)
    assert.equal(result.text,'저장했습니다.')
    const bytes=readFileSync(result.saved.path)
    if(create.template){
      assert.match(await toMarkdown(bytes,'hwp'),/한빛상사/)
      continue
    }
    const edited=await terminalRequest({root,source:locate(root,result.saved.name),instruction:'제목 추가',
      transport:scripted([{tool:'insert_content',input:{html:'<p>운영 계획</p>'}},{text:'추가했습니다.'}])})
    assert.equal(edited.saved.version,1)
    assert.match(await toMarkdown(readFileSync(edited.saved.path),'docx'),/운영 계획/)
    assert.deepEqual(readFileSync(result.saved.path),bytes)
  }
})

test('문서 대화 · 선택한 문단을 읽고 제안한 후 다른 창의 저장과 충돌하면 거절한다',async t=>{
  const {mkdtempSync,realpathSync,writeFileSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const {openDocument}=await import('../src/session.mjs')
  const {assistant}=await import('../src/assistant.mjs')
  const {panelClient}=await import('../mcp/panel.mjs')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-proposal-')))
  const path=join(root,'회의록.txt')
  writeFileSync(path,'검토 전')
  const doc=await openDocument(root,path)
  t.after(()=>{doc.close();rmSync(root,{recursive:true,force:true})})
  const revision=doc.copyRevision()
  const selected=doc.blocks[0].id
  const request=panelClient({root,source:{path},async transport({session,fields,reply}){
    assert.equal(fields.context.selection,selected)
    assert.equal(fields.context.page,1)
    const {preview,revision}=await session.call('open')
    assert.ok(preview)
    const {output}=await session.call('read',{name:'read_excerpts',input:{}})
    const [b]=JSON.parse(output).blocks
    await session.call('apply',{name:'propose_edits',revision,input:{
      edits:[{id:b.id,before:b.text,after:'검토 완료'}]}})
    reply({delta:'제안했습니다.',done:true})
  }})
  const result=await assistant({doc,question:'검토 완료로 고쳐 줘',page:0,selected,request,edit:true})
  assert.equal(result.answer,'제안했습니다.')
  assert.equal(result.edits[0].after,'검토 완료')
  const {saveCopy}=await import('../src/versions.mjs')
  await saveCopy(root,path,'txt',Buffer.from('다른 창'),{expected:revision})
  await assert.rejects(doc.save(result.edits,doc.status().version,null,revision),/변경/)
  assert.equal(readFileSync(path,'utf8'),'검토 전')
  assert.equal(existsSync(join(root,'회의록','회의록 v2.txt')),false)
})

test('문서 패널 · 요청이 중지되면 세션을 닫고 늦은 저장을 거부한다',async()=>{
  const controller=new AbortController()
  let saved=false
  const session=await workingSession({skill:contentSkill({value:'<!-- @p0 문단 -->\n초안'}),
    signal:controller.signal,save:async()=>{saved=true}})
  await assert.rejects(askPanel({session,question:'제목 수정',signal:controller.signal,async transport({reply}){
    await session.call('apply',{revision:0,name:'set_block',input:{id:'p0',text:'최종안'}})
    controller.abort()
    await assert.rejects(session.call('save',{revision:1}),{name:'AbortError'})
    reply({done:true})
  }}),{name:'AbortError'})
  assert.equal(saved,false)
  await assert.rejects(session.call('open'),/종료/)
})
