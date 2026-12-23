// The AI gate without a window: transport, op schemas, every format's session,
// new documents from the template wiki, and the routing of creation requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {existsSync,mkdtempSync,realpathSync,readFileSync,writeFileSync,rmSync,readdirSync} from 'node:fs'
import {scripted,exercise} from './panel-fixture.mjs'
import {schemaFromSignature,coerce} from '../gate/formats/ops.mjs'
import {readOnlySkill} from '../gate/gate.mjs'
import {openSession} from '../gate/headless.mjs'
import {createDocument,templates} from '../src/create.mjs'
import {loadEngine,engineEnv} from '../gate/gate.mjs'
import {workflows} from '../../../defaults/manuals/workflow.mjs'

const built=existsSync(new URL('../.local/engine/cli/engine.mjs',import.meta.url))
const skip=built?false:'문서 엔진 빌드가 필요합니다 (node scripts/build.mjs engine)'

function workspace(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-gate-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}

test('스키마 · 시그니처에서 타입을 만들고 자리표시자는 열거형으로 만들지 않는다',()=>{
  const s=schemaFromSignature('{ target, bold?, align?: "left"|"center"|null, color?: "#RRGGBB"|null, fontSize?: pt|null } — remark {x}')
  assert.deepEqual(s.required,['target'])
  assert.equal(s.properties.target.type,'object')
  assert.equal(s.properties.bold.type,'boolean')
  assert.deepEqual(s.properties.align.enum,['left','center'])
  assert.equal(s.properties.color.enum,undefined)
  assert.equal(s.properties.fontSize.type,'number')
  assert.deepEqual(coerce({target:'{"blockIndexes":[0]}',bold:'true',fontSize:'14',text:'{그대로}'},s),
    {target:{blockIndexes:[0]},bold:true,fontSize:14,text:'{그대로}'})
})

test('질문만 모드 · 읽기 도구만 보이고 쓰기 호출은 실행하지 않는다',async()=>{
  let ran=false
  const skill={id:'hwp',systemPrompt:'P',tools:[{name:'read_table'},{name:'fill_cells'}],executeTool(){ran=true;return {output:'done'}}}
  const ro=readOnlySkill(skill)
  assert.deepEqual(ro.tools.map(t=>t.name),['read_table'])
  assert.match(ro.systemPrompt,/^P[\s\S]*질문만/)
  assert.equal((await ro.executeTool({name:'fill_cells',input:{}})).isError,true)
  assert.equal(ran,false)
  await ro.executeTool({name:'read_table',input:{}})
  assert.equal(ran,true)
})

test('HWP 헤드리스 · 창과 같은 기술(한국어 표시, 서식 요령)로 표를 채우고 저장',{skip},async()=>{
  const E=await loadEngine()
  const {buildDocument}=await import('../formats/hangul-build.mjs')
  const base=buildDocument({blocks:[{type:'table',rows:[[{text:'성명',label:true},'']]}]})
  const seen=[]
  const result=await exercise({bytes:base,ext:'hwp',instruction:'성명 옆 칸에 홍길동',
    transport:scripted([{tool:'fill_cells',input:{table:1,cells:[{row:1,col:2,text:'홍길동'}]}},{text:'넣었습니다.'}],seen)})
  assert.match(seen[0].system,/한국 공문서 서식 채우기/)
  assert.deepEqual(result.changes.map(c=>c.summary),['표 1 · 칸 1개 채움'])
  assert.equal(result.saved.ext,'hwp')
  const again=await E.openHwpForEdit(result.saved.bytes,engineEnv())
  assert.match((await E.applyHwpOps(again,[{op:'read_table',table:1}],'best_effort')).results[0].output,/홍길동/)
  E.closeHwpSession(again)
})

test('Word 헤드리스 · 목록 종류와 순번을 보여 주고 같은 목록에 항목을 넣는다',{skip},async()=>{
  const E=await loadEngine()
  const d=await E.blankDocument()
  await E.applyDocOps(d,[{op:'insert_content',html:'<h2>안건</h2><ul><li>예산</li><li>일정</li></ul>'}],{mode:'best_effort'})
  const base=Buffer.from(await E.saveDocument(d))
  const seen=[]
  const result=await exercise({bytes:base,ext:'docx',instruction:'세 번째 항목으로 인력 충원',transport:scripted([
    {tool:'read_document'},
    {tool:'insert_content',input:{html:'<ul><li>인력 충원</li></ul>',afterBlockIndex:'2'}},
    {tool:'setFont',input:{target:'{"blockIndexes":[0]}',bold:'true'}},
    {text:'넣었습니다.'}],seen)})
  assert.match(seen[1].messages.at(-1).results[0].output,/#1 \[글머리표 목록 · 1번째 항목\] 예산/)
  for(const r of seen.slice(1))for(const x of r.messages.at(-1).results??[])assert.ok(!x.isError,x.name+': '+x.output)
  const out=await E.openDocument(result.saved.bytes)
  assert.deepEqual(E.describeDocument(out).map(b=>b.text),['안건','예산','일정','인력 충원'])
  assert.doesNotMatch(E.documentHtml(out).html,/<\/ul>\s*<ul>/)
})

test('PowerPoint 헤드리스 · 슬라이드 공통 target을 받고 결과를 저장',{skip},async()=>{
  const E=await loadEngine()
  const base=Buffer.from(await E.saveDeck(await E.blankDeck()))
  const seen=[]
  const result=await exercise({bytes:base,ext:'pptx',instruction:'제목 넣어줘',transport:scripted([
    {tool:'addElement',input:{target:{slide:0},kind:'textbox',offset:{x:914400,y:914400,cx:6000000,cy:900000},paragraphs:[{runs:[{text:'2027 사업계획'}]}]}},
    {text:'넣었습니다.'}],seen)})
  const add=seen[0].tools.find(t=>t.name==='addElement')
  assert.ok(add.inputSchema.required.includes('target'))
  assert.match(JSON.stringify(E.describeDeck(await E.openDeck(result.saved.bytes),undefined,true)),/2027 사업계획/)
})

test('질문만 · 바뀐 것이 없으면 저장하지 않는다',{skip},async()=>{
  const s=await openSession(null,'docx')
  const {bytes}=await s.save();s.close()
  const result=await exercise({bytes,ext:'docx',instruction:'무슨 문서야?',readOnly:true,transport:scripted([{text:'빈 문서입니다.'}])})
  assert.equal(result.saved,null)
  assert.equal(result.text,'빈 문서입니다.')
})

test('서식 위키 · 7종 매뉴얼과 항목, 값만 채워 새 파일을 만들고 덮어쓰지 않는다',{skip},async t=>{
  const list=templates('hwp')
  assert.deepEqual(list.map(x=>x.name).sort(),['견적서','경력증명서','사직서','위임장','재직증명서','회의록','휴가신청서'].sort())
  assert.ok(list.every(x=>x.fields.length&&x.summary))
  const root=workspace(t)
  const a=await createDocument({root,template:'재직증명서',values:{성명:'홍길동',회사명:'한빛상사'},today:new Date(2026,11,18)})
  const b=await createDocument({root,template:'재직 증명서',format:'hwpx'})
  const c=await createDocument({root,template:'재직증명서'})
  assert.deepEqual([a.name,b.name,c.name],['재직증명서.hwp','재직증명서.hwpx','재직증명서-01.hwp'])
  const E=await loadEngine()
  const s=await E.openHwpForEdit(readFileSync(a.path),engineEnv())
  const text=(await E.applyHwpOps(s,[{op:'read_document'}],'best_effort')).results[0].output
  E.closeHwpSession(s)
  assert.match(text,/홍길동/)
  assert.match(text,/2026년 12월 18일/)
  await assert.rejects(createDocument({root,template:'재직증명서',values:{이름:'x'}}),/없는 항목입니다: 이름/)
  await assert.rejects(createDocument({root,template:'없는서식'}),/서식을 찾지 못했습니다/)
  await assert.rejects(createDocument({root,template:'재직증명서',dir:'..'}),/프로젝트 폴더 안에만/)
  const blank=await createDocument({root,blank:'pptx',name:'발표'})
  assert.equal(blank.name,'발표.pptx')
  assert.equal(readdirSync(root).filter(n=>!n.startsWith('.')).length,4)
  // what was made is in the owner's records, with its content
  const {documents,versionContent}=await import('../src/library.mjs')
  const made=documents(root)
  assert.equal(made.length,4)
  assert.ok(made.every(d=>d.versions[0].action==='create'))
  assert.match(versionContent(root,made.find(d=>d.path==='재직증명서.hwp'),0)??'',/홍길동/)
})

test('서식 위키 · 코드 없는 페이지는 spec 블록의 {{항목}}을 채운다',{skip},async t=>{
  const dir=new URL('../wiki/templates/hwp/',import.meta.url)
  const page=new URL('시험용-안내문.md',dir)
  writeFileSync(page,'---\nname: 시험용 안내문\nfields: [대상]\nsummary: 테스트\n---\n# 안내\n```spec\n{"blocks":[{"type":"title","text":"안내문"},{"type":"paragraph","text":"{{대상}} 귀하"}]}\n```\n')
  t.after(()=>rmSync(page))
  const root=workspace(t)
  const made=await createDocument({root,template:'시험용 안내문',values:{대상:'주민 여러분'}})
  const E=await loadEngine()
  const s=await E.openHwpForEdit(readFileSync(made.path),engineEnv())
  assert.match((await E.applyHwpOps(s,[{op:'read_document'}],'best_effort')).results[0].output,/주민 여러분 귀하/)
  E.closeHwpSession(s)
})

test('요청 분류 · 서식 문서 만들기는 문서 작업, 코드 작업은 제외',()=>{
  for(const text of ['재직증명서 만들어줘','홍길동 경력증명서 작성해줘','한글 문서로 견적서 만들어줘','워드로 보고서 만들어줘'])
    assert.deepEqual(workflows(text),['documents'],text)
  for(const text of ['새로 만들 플러그인 구현해줘','회의록 서식 코드 수정해줘'])
    assert.ok(!workflows(text).includes('documents'),text)
})
