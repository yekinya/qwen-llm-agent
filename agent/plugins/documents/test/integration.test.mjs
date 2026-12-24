import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdirSync,mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {workflowGuide} from '../../../defaults/manuals/workflow.mjs'
import {enrichGuide} from '../../../defaults/manuals/curriculum.mjs'
import {openDocument} from '../src/session.mjs'
import {assistant} from '../src/assistant.mjs'

const exec=promisify(execFile)
const cwd=join(import.meta.dirname,'..')
function temp(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-dispatch-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}
test('파일 열기와 교정은 조판, 개발, 기존 표 내보내기와 구분된다',()=>{
  for(const text of ['문서.pdf 열어줘','결산표.xlsx 보여줘','데이터.json 보여줘']){
    const route=enrichGuide(workflowGuide(text),{text,planning:true})
    assert.deepEqual(route.waves,[['documents']])
    assert.ok(!route.steps?.length)
  }
  const text='계획.hwpx 제목을 수정해줘'
  const plan=enrichGuide(workflowGuide(text),{text,planning:true})
  assert.deepEqual(plan.steps.map(s=>s.id),['documents.locate','documents.patch','documents.review'])
  assert.deepEqual(plan.steps[1].needs,['documents.locate'])
  assert.deepEqual(workflowGuide('캘린더 일정 조회 후 엑셀로 저장').waves,[['agenda'],['save']])
  assert.ok(!workflowGuide('package.json 수정해줘').lanes.some(l=>l.id==='documents'))
})
test('프로젝트에서 끄면 절차와 열기 모두 비활성',async t=>{
  const root=temp(t)
  mkdirSync(join(root,'.agent/cli'),{recursive:true})
  writeFileSync(join(root,'.agent/cli/profile.json'),'{"disabledPlugins":["documents"]}')
  await assert.rejects(()=>openDocument(root,'sample.docx'),/꺼져/)
  const code="import {workflows} from '../../defaults/manuals/workflow.mjs';console.log(workflows('a.docx 보여줘'))"
  const result=await exec(process.execPath,['--input-type=module','-e',code],{cwd,env:{...process.env,QWEN4_WORKSPACE:root}})
  assert.doesNotMatch(result.stdout,/documents/)
})
test('명시적인 한글 열기 요청만 창 열기를 한 번 호출한다',async t=>{
  const root=temp(t)
  writeFileSync(join(root,'내 계획.hwpx'),'mock')
  const requests=[]
  const server=createServer(async(req,res)=>{
    let raw=''
    for await(const part of req)raw+=part
    requests.push([req.url,JSON.parse(raw)])
    res.end('{"ok":true}')
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const env={...process.env,QWEN4_WORKSPACE:root,QWEN4_INSPECT_ENDPOINT:'http://127.0.0.1:'+server.address().port+'/token/inspect/'}
  function submit(prompt){
    const child=exec(process.execPath,['src/intake.mjs'],{cwd,env})
    child.child.stdin.end(JSON.stringify({prompt}))
    return child
  }
  const {stdout}=await submit('"내 계획.hwpx"를 열어줘')
  assert.match(stdout,/중복 실행하지/)
  await submit('"내 계획.hwpx"를 열어줘 라는 예시를 분석해')
  await submit('열지 마. 내 계획.hwpx')
  assert.deepEqual(requests,[['/token/documents/',{file:'내 계획.hwpx',editor:false}]])
})
test('모델이 가리킨 항목과 원문의 일치, 읽기 모드, 버전 충돌 검사',async t=>{
  const root=temp(t)
  writeFileSync(join(root,'notes.txt'),'원문')
  const doc=await openDocument(root,'notes.txt')
  const request=async session=>{
    if(!(await session.call('open')).read_only)await session.call('apply',{revision:0,name:'propose_edits',
      input:{edits:[{id:'L1',before:'다른 내용',after:'수정'}]}})
    return {text:'읽었습니다.'}
  }
  const options={doc,question:'교정',page:0,request}
  await assert.rejects(()=>assistant({...options,edit:true}),/원문/)
  assert.deepEqual((await assistant(options)).edits,[])
  const edits=doc.replacement('원문','수정')
  const version=doc.status().version
  const info=await doc.save(edits,version)
  assert.equal(info.name,'notes.txt')
  assert.equal(info.revision,1)
  assert.equal(readFileSync(join(root,'notes','notes(원본).txt'),'utf8'),'원문')
  await assert.rejects(()=>doc.save(edits,version),/최신/)
})

test('문서 작업 단계에는 해당 확장자의 실무 위키만 불러온다',async t=>{
  const {index}=await import('../../../knowledge/store.mjs')
  const {search}=await import('../../../knowledge/rank.mjs')
  const store=await index(temp(t),{lexical:true})
  t.after(()=>store.db.close())
  for(const ext of ['hwp','hwpx','docx']){
    const manual=ext==='docx'?'documents':ext
    for(const stage of ['locate','patch','review']){
      const {result}=await search(store,{text:'이 표를 수정해줘',ownerRequest:'신청서.'+ext+' 교정',
        separatePlans:true,step:'documents.'+stage})
      assert.deepEqual(result.steps[0].practice,[manual+'.'+stage])
      assert.deepEqual(result.loaded.filter(p=>p.startsWith('wiki/practice/')),['wiki/practice/'+manual+'.md'])
    }
  }
})
