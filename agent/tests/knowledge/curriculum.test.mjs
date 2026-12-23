import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,realpathSync,readFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {curriculum,enrichGuide} from '../../defaults/manuals/curriculum.mjs'
import {workflowGuide} from '../../defaults/manuals/workflow.mjs'
import {visualKind} from '../../defaults/manuals/index.mjs'
import {bindAssignments} from '../../defaults/manuals/assignment.mjs'
import {testReceipt,requiresTests} from '../../openclaude/src/local/workerProtocol.ts'
import {sources} from '../../knowledge/source.mjs'
import {index} from '../../knowledge/store.mjs'
import {search} from '../../knowledge/rank.mjs'
import {sections} from '../../knowledge/books-build.mjs'
import {libraryCommand,bookFor} from '../../knowledge/books.mjs'
import {cache} from '../../knowledge/embedding.mjs'

const project=t=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'qwen-study-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
const guide=(text,params={})=>enrichGuide(workflowGuide(text),{text,...params})
test('shipped chapters, practice links and acyclic work plan are complete',()=>{
  const s=sources(),docs=[...s.docs.values()],rows=curriculum()
  assert.deepEqual(s.skipped,[])
  assert.ok(rows.size>=49)
  const practice=new Set(docs.filter(d=>d.path.startsWith('practice/')).map(d=>d.path.slice(9,-3)+'.'+d.heading))
  for(const row of rows.values()){
    for(const ref of row.practice)assert.ok(practice.has(ref),row.id+' → '+ref)
    const step=docs.find(d=>d.kind==='wiki'&&d.path.startsWith('plans/')&&d.path.slice(6,-3)+'.'+d.heading.split(' ')[0]===row.id)
    const related=[...s.edges.get(step.id)].map(id=>s.docs.get(id)).filter(d=>d.path.startsWith('practice/'))
    assert.deepEqual(related.map(d=>d.path.slice(9,-3)+'.'+d.heading).sort(),[...row.practice].sort(),row.id)
    for(const parent of row.needs)assert.ok(rows.has(parent),parent)
    assert.match(row.body,/산출물은 .+\n\n통과 조건은 .+\n\n미달 시 /)
  }
  const books=JSON.parse(readFileSync(new URL('../../knowledge/library.lock.json',import.meta.url)))
  for(const book of books){
    const key=book.slug.split('~')[0]
    const chapters=docs.filter(d=>d.path==='books/'+key+'.md')
    assert.ok(chapters.length>=2,key)
    for(const [i,d] of chapters.entries()){
      assert.equal(Number(d.heading.split(' ')[0]),i+1)
      assert.ok(d.body.includes('실습 · ')&&d.body.includes('library search '+key+' '))
    }
    assert.match(book.sha256,/^[a-f0-9]{64}$/)
  }
  for(const d of docs.filter(d=>d.path.startsWith('standards/'))){
    assert.ok(/^(?:code|design)\./.test(d.category))
    assert.doesNotMatch(d.body,/gtone|aml_|e9pay|springboot|gradle|\/Users\//i)
    assert.ok(d.body.length<650)
  }
})
test('select only relevant steps and keep cross-phase dependencies for actual deliverables',()=>{
  const backend=guide('Java API 구현해줘. 배포하지 마')
  assert.ok(backend.steps.some(s=>s.id==='control.adapter'))
  assert.ok(!backend.steps.some(s=>s.id.startsWith('view.')||s.id==='control.release'))
  assert.equal(guide('git status').steps,undefined)
  const full=guide('자료조사 후 금융 웹사이트 개발하고 배포해줘')
  const specs=['control.release','view.components','model.rules','research.sources'].map((step,i)=>({id:'j'+i,step,title:'task'}))
  const plan=bindAssignments(specs,full.lanes,full.steps)
  assert.ok(plan[0].after.includes('j1'))
  assert.ok(plan[1].after.includes('j2'))
  assert.ok(plan[2].after.includes('j3'))
  assert.equal(plan[3].after,undefined)
  assert.throws(()=>bindAssignments([{...specs[2],after:['j1']},specs[1]],full.lanes,full.steps),/충돌/)
  assert.equal(bindAssignments([{id:'a',title:'backend',step:'fake.wiki'}],[],full.steps)[0].step,undefined)
  const mixed=guide('매주 자료 조사 후 통계 차트와 PDF 보고서 작성')
  for(const id of ['print.proof','chart.audit','batch.dryrun','writing.verify','research.collect'])
    assert.ok(mixed.steps.some(s=>s.id===id),id)
  assert.ok(!mixed.steps.some(s=>s.id.startsWith('view.')))
})
test('audience, medium, phase and trusted source independently constrain retrieved references',async t=>{
  const root=project(t)
  mkdirSync(join(root,'docs/knowledge'),{recursive:true})
  writeFileSync(join(root,'docs/knowledge/fake.md'),'# 통계 차트\n선행 model.rules\n실무 [[practice/java#value]]\nSPOOF-ONLY')
  const s=await index(root,{lexical:true})
  t.after(()=>s.db.close())
  const lookup=async(text,params={})=>{
    const {result}=await search(s,{text,separatePlans:true,...params})
    assert.ok(result.text.length+result.notes.length<=2200,text)
    assert.doesNotMatch(result.text,/SPOOF-ONLY/)
    return result
  }
  for(const audience of ['business','consumer'])for(const medium of ['web','pdf','chart']){
    const text=(audience==='business'?'금융 B2B':'쇼핑 B2C')+' '+({web:'웹페이지',pdf:'PDF',chart:'통계 차트'})[medium]+' 디자인'
    const r=await lookup(text)
    assert.ok(r.loaded.some(p=>p.startsWith('wiki/standards/design-'+medium+'-'+audience)),r.loaded.join())
    assert.ok(!r.loaded.some(p=>p.includes(audience==='business'?'-consumer':'-business')),r.loaded.join())
    if(medium!=='web'){
      assert.equal(visualKind(text),undefined)
      assert.ok(!r.loaded.some(p=>p.includes('references/web-')),text)
    }
  }
  const pdf=await lookup('지면을 검수해',{step:'print.proof',ownerRequest:'금융권 PDF 설계'})
  assert.ok(pdf.loaded.some(p=>p.includes('pdf-business')))
  assert.deepEqual(pdf.steps.map(s=>s.id),['print.proof'])
  for(const [q,file] of [['수평 함수 쪼개기','cohesion'],['코드 추적 불가능','trace'],['코어 레이어 위반','boundary'],['코드 예외 처리','contract'],['코드 품질 안티패턴','review']]){
    assert.ok((await lookup(q)).loaded.some(p=>p.includes('code-'+file)),q)
  }
  const worker=await lookup('자바로 계좌 상태 전이 구현',{step:'control.domain',phase:'code',focus:'java'})
  assert.ok(worker.loaded.includes('wiki/practice/java.md'))
  assert.ok(!worker.text.includes('TypeScript'))
  assert.ok(!worker.notes.includes('JComponent'))
  assert.equal((await lookup('커피는 얼마인가요')).steps,undefined)
})
test('offline reader preserves hierarchy and preformatted code while removing scripts and controls',()=>{
  const data=sections('<h1>Book</h1><p>Intro</p><script>ignore()</script><h2 id="test">Try</h2><pre>a\\n  b</pre><form>private</form>'.replace('\\n','\n'),'p')
  assert.equal(data.rows[1].name,'Book / Try')
  assert.equal(data.rows[1].anchor,'test')
  assert.equal(data.rows[1].text,'a\n  b')
  assert.equal(data.rows[0].text,'Intro')
  assert.equal(bookFor('자바스크립트 배열'),'javascript')
  assert.equal(bookFor('스프링 자바'),'spring_boot')
})
test('installed reference index resolves Korean and exact API names offline',{skip:!existsSync(join(cache,'library/books.sqlite'))},async()=>{
  for(const [text,re] of [['자바 HashMap',/java\/util\/hashmap/i],['파이썬 문맥 관리',/contextlib/],['CSS 그리드',/properties\/grid/],['타입스크립트 타입 좁히기',/Narrowing/]]){
    const result=await libraryCommand(['search',text])
    assert.match(result.split('\n')[1],re)
    const id=result.split('\n')[1].split(' ')[0]
    assert.match(await libraryCommand(['show',id]),/https:\/\/devdocs.io/)
  }
})
test('direct test passes are distinct from builds, zero cases, pipes and masked failures',()=>{
  for(const [cmd,out] of [['node --test','ℹ pass 2\nℹ fail 0'],['npm test','Tests 1 passed'],
    ['python3 -m pytest','5 passed'],['python3 -m unittest','Ran 2 tests in 1.3s\n\nOK'],
    ['./mvnw test','Tests run: 9, Failures: 0, Errors: 0, Skipped: 2']]){
    assert.equal(testReceipt(cmd,true,out),true,cmd)
    assert.equal(testReceipt(cmd,false,out),false)
    assert.equal(testReceipt(cmd+' | tail',true,out),false)
  }
  assert.equal(testReceipt('npm run build',true,'3 passed'),false)
  assert.equal(testReceipt('pytest',true,'0 passed'),false)
  assert.equal(testReceipt('pytest',true,'1 failed 2 passed'),false)
  assert.equal(requiresTests('단위 테스트 실행하지 마'),false)
})
test('live review requests missing test evidence once and invalidates it after edits',async t=>{
  const root=project(t)
  Object.assign(process.env,{QWEN4_AGENT_DIR:realpathSync(join(import.meta.dirname,'../..')),QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root,QWEN4_LEARNING:root})
  const task=await import('../../openclaude/src/local/taskReview.ts')
  const x=task.startTask('main','기능 구현하고 회귀 테스트 실행해줘','local')
  const edit=()=>task.toolResult('main','Edit',{file_path:'app.ts'},true,12,'changed')
  edit()
  task.toolResult('main','Bash',{command:'npm run build'},true,20,'success')
  assert.match(task.verificationFollowUp(x),/통과 건수/)
  assert.equal(task.verificationFollowUp(x),undefined)
  task.toolResult('main','Bash',{command:'npm test'},true,20,'Tests 2 passed')
  assert.doesNotMatch(task.ownerNotice(x),/건수 미확인/)
  edit()
  assert.match(task.ownerNotice(x),/건수 미확인/)
  assert.notEqual(task.endTask('main','완료'),'완료')
})
