import test from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {index} from '../../knowledge/store.mjs'
import {search} from '../../knowledge/rank.mjs'
import {workflowGuide} from '../../defaults/manuals/workflow.mjs'
import {bindAssignments,capabilityHints} from '../../defaults/manuals/assignment.mjs'
import {rememberSource,sourceHints} from '../../defaults/manuals/source-map.mjs'
import {ThreadPlan,validatePlan,jobAllowsTool} from '../../openclaude/src/local/threadPlan.ts'

const request='코드 분석, 웹사이트 디자인과 문서 작성, 구현 후 브라우저에서 검증하고 MCP 워크플로 자동화'
const spec=(id,extra={})=>({id,title:id,brief:'limited scope',...extra})
const sig=()=>new AbortController().signal
const flow=workflowGuide(request)
const make=(...jobs)=>bindAssignments(jobs,flow.lanes)

test('indexed and static plans retain horizontal dependencies past the four-card cutoff',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'lane-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const state=await index(root,{lexical:true})
  try{
    const {result,guide}=await search(state,{text:request,separatePlans:true})
    assert.deepEqual(guide.waves,flow.waves)
    assert.deepEqual(new Set(guide.waves[0]),new Set(['inspect','writing','integration','design']))
    assert.deepEqual(guide.waves.slice(1),[['build'],['gui'],['automation'],['quality']])
    assert.equal(guide.loaded.length,4)
    assert.equal(result.lanes.length,8)
    assert.ok(result.text.length+result.notes.length<=2200)
    const worker=await search(state,{text:'초안',lane:'writing',separatePlans:true})
    assert.equal(worker.guide.loaded[0],'wiki/workflows/writing.md')
    assert.deepEqual(worker.guide.waves,[['writing']])
    const idle=await search(state,{text:'안녕하세요',separatePlans:true})
    assert.deepEqual(idle.result.lanes,[])
    const inferred=workflowGuide('안녕하세요',undefined,['control'])
    assert.match(inferred.text,/검색 참고/)
    assert.deepEqual(inferred.lanes,[])
  }finally{state.db.close()}
})

test('PlanWork sibling binding enforces read scope, forks independent work and joins actual receipts',{timeout:4000},async()=>{
  const jobs=make(spec('check',{title:'검증'}),spec('feature',{lane:'build'}),
    spec('inspect',{tools:['Read','Edit','Bash']}),spec('design'),spec('writing'))
  validatePlan(jobs)
  const tree=new ThreadPlan(3)
  let start
  const rendezvous=new Promise(resolve=>{start=resolve})
  const active=new Set(),done=new Set()
  await tree.run(undefined,jobs,sig(),async (job,record,inputs)=>{
    active.add(job.id)
    if(active.size===3)start()
    await rendezvous
    if(job.id==='inspect'){
      assert.equal(jobAllowsTool(record,'Read'),true)
      assert.equal(jobAllowsTool(record,'Bash'),false)
      assert.equal(jobAllowsTool(record,'Edit'),false)
      assert.equal(jobAllowsTool(record,'PlanWork'),false)
    }
    if(job.id==='feature'){
      assert.ok(done.has('design')&&done.has('inspect'))
      assert.match(inputs,/receipt-design/)
    }
    if(job.id==='check')assert.ok(done.has('feature')&&done.has('writing'))
    active.delete(job.id)
    done.add(job.id)
    return 'receipt-'+job.id
  })
  assert.equal(done.size,5)
  assert.ok(tree.children('main').every(j=>j.phase==='완료'))
})
test('failed MCP step leaves unrelated work available and blocks its dependents',async()=>{
  const tree=new ThreadPlan(2)
  await tree.run(undefined,make(spec('integration'),spec('automation'),spec('writing')),sig(),async job=>{
    if(job.id==='integration')throw Error('unavailable')
    return 'done'
  })
  assert.equal(tree.jobs.get('main/automation').phase,'차단')
  assert.equal(tree.jobs.get('main/writing').phase,'완료')
})
test('explicit order, overlapping outputs, tool limits, TDD and nested ownership survive',()=>{
  const jobs=make(spec('quality'),spec('build',{after:['quality']}),spec('design',{tools:[]}),
    spec('red',{lane:'quality',title:'red test'}),spec('a',{writes:['src/A.ts']}),spec('b',{writes:['./src/A.ts']}))
  validatePlan(jobs)
  assert.equal(jobs[0].after?.includes('build')??false,false)
  assert.ok(jobs[1].after.includes('quality'))
  assert.deepEqual(jobs[2].tools,[])
  assert.equal(jobs[3].after,undefined)
  assert.deepEqual(jobs[5].after,['a'])
  const nested=[spec('owner',{delegate:true}),spec('build'),spec('quality')]
  assert.equal(bindAssignments(nested,flow.lanes),nested)
  assert.equal(bindAssignments([spec('bad',{lane:'inspect'})],[])[0].lane,undefined)
})
test('channel suggestions use scoped names only, never authorize a tool or start a schedule',()=>{
  const names=['mcp__local__browser','mcp__other__list','mcp__unsafe__test\ninjection','Bash']
  const allowed=capabilityHints(flow.lanes,names,request,{QWEN4_INSPECT_ENDPOINT:'local'})
  assert.match(allowed,/mcp__local__browser/)
  assert.match(allowed,/browser status/)
  assert.match(allowed,/life jobs/)
  assert.doesNotMatch(allowed,/unsafe/)
  assert.equal(capabilityHints(workflowGuide('문서 작성').lanes,names),'')
  assert.doesNotMatch(capabilityHints(flow.lanes,['Read']),/mcp__|qwen browser|life jobs/)
})
test('source context is bounded by successful reads, scoped, with no body or private paths',()=>{
  const entries=new Map()
  for(const p of ['.agent/x.ts','../test.js','secret.js','node_modules/p/a.ts','/path/to/f.py'])
    rememberSource(entries,p,'export const skip = 1')
  assert.equal(entries.size,0)
  for(let i=0;i<40;i++)rememberSource(entries,'src/m'+i+'.ts','class Example {}')
  rememberSource(entries,'src/work.ts','export function renderPanel() { /* private body */ }\nconst accessToken = 1')
  assert.equal(entries.size,32)
  const k={lanes:flow.lanes,text:'x'.repeat(2050),notes:''}
  const out=sourceHints(entries,'renderPanel',k)
  assert.ok(out.notes.length+out.text.length<=2200)
  assert.match(out.notes,/renderPanel/)
  assert.doesNotMatch(out.notes,/private body|accessToken/)
  assert.equal(sourceHints(entries,'renderPanel',{...k,lanes:[]}).notes,'')
  assert.equal(k.notes,'')
})

test('separate outputs use a coordinator, checking a single result stays direct',async()=>{
  const {requestMode}=await import('../../openclaude/src/local/requestMode.ts')
  assert.equal(requestMode('디자인과 별도 안내문 작성'),'plan')
  assert.equal(requestMode('안내문 작성하고 검수해줘'),'direct')
  assert.equal(requestMode('MCP 연결 확인'),'direct')
})

test('real tool observations integrate with fallback knowledge without replacing source receipts',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'source-handoff-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  process.env.QWEN4_WORKSPACE=root
  process.env.QWEN4_LEARNING=root
  process.env.QWEN4_OUTBOX=root
  const task=await import('../../openclaude/src/local/taskReview.ts')
  const work=task.startTask('main','코드 분석 후 기능 구현','source-test')
  task.toolResult('main','Read',{file_path:'src/view.ts'},true,3,'class ViewController {}')
  task.toolResult('main','Read',{file_path:'src/fail.ts'},false,3,'class NeverRead {}')
  const data=await task.taskKnowledge(work)
  assert.ok(work.sources instanceof Set)
  assert.match(data.notes,/ViewController/)
  assert.doesNotMatch(data.notes,/NeverRead/)
  assert.ok(data.lanes.some(l=>l.id==='inspect'))
})

