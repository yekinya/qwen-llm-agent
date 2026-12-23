import test from 'node:test'
import assert from 'node:assert/strict'
import {createPlanSchema, normalizeJobs, repairJobs, checkImplementationPlan} from '../../openclaude/src/local/planInput.ts'
import {ThreadPlan, workerBudget, interruptWorker, jobAllowsTool, nestOwnedJobs} from '../../openclaude/src/local/threadPlan.ts'

const schema = createPlanSchema()
const plan = (...jobs) => normalizeJobs(schema.parse({jobs}).jobs)
const spec = (id, data = {}) => ({id, title:id, brief:id, ...data})
const request = '다시 스펙의 구현을 진행해'
const signal = new AbortController().signal

test('zero-child leaf plan runs inspection, implementation, verification in order', async () => {
  const tree = new ThreadPlan(2)
  const leaf = {childCount:0,delegate:false}
  const jobs = plan(spec('ctx',leaf),spec('impl',{...leaf, after:['ctx'],tools:['Write']}),spec('verify',{...leaf,after:['impl']}))
  checkImplementationPlan(request,jobs)
  const order = []
  await tree.run(undefined,jobs,signal,async(s,j,inputs)=>{
    assert.equal(jobAllowsTool(j,'PlanWork'),false)
    if (s.after) assert.match(inputs,new RegExp('main/'+s.after[0]))
    order.push(s.id)
    return s.id
  })
  assert.deepEqual(order,['ctx','impl','verify'])
  assert.ok(tree.children('main').every(j=>j.phase==='완료'))
})

test('explicit false wins over a stale count, verification cannot replace requested implementation', () => {
  const jobs = plan(spec('verify-impl',{title:'스펙 구현 검증', brief:'파일 수정 금지',tools:['Read','Bash'],delegate:false,childCount:1}))
  assert.equal(jobs[0].delegate,false)
  assert.equal(jobs[0].childCount,undefined)
  assert.throws(()=>checkImplementationPlan(request,jobs),/구현 단계/)
  for (const prompt of ['구현을 확인해','구현 검증만 해줘','구현을 진행하지 마']) checkImplementationPlan(prompt,jobs)
  assert.throws(()=>plan(spec('x',{childCount:0,childIds:['y']})),/childIds/)
  assert.throws(()=>plan(spec('x',{childCount:-1})))
  assert.equal(plan(spec('x',{childCount:2}))[0].delegate,true)
})

test('root prefixes normalize before dependency and ownership validation, traversal never passes',()=>{
  const jobs=plan(spec('main/x',{childIds:['main/y'],after:['main/z']}),spec('main/y'),spec('z'))
  const roots=nestOwnedJobs(jobs,true)
  assert.deepEqual(roots[0].after,['z'])
  assert.equal(roots[0].plannedChildren[0].id,'y')
  for(const id of ['main/../x','main/child/grandchild','../x','x'.repeat(33)]) assert.throws(()=>plan(spec(id)))
  assert.throws(()=>nestOwnedJobs(plan(spec('x'),spec('main/x'))),/고유/)
})

test('recovery preserves tools and predecessors, rejects made-up references, reuses successful work',async()=>{
  const tree = new ThreadPlan(2)
  await tree.run(undefined,plan(spec('ctx'),spec('impl',{after:['ctx'],tools:['Edit'],delegate:false}),spec('verify',{after:['impl']})),signal,async s=>{
    if(s.id==='impl') throw Error('failure')
    return 'previous handoff'
  })
  const prior = tree.children('main')
  assert.throws(()=>repairJobs(plan(spec('main/reconcile-impl',{after:['main/inspect-state']})),prior),/ID.*impl/)
  assert.throws(()=>repairJobs(plan(spec('impl',{after:['other']})),prior),/의존 관계/)
  const fixed=repairJobs(plan(spec('main/impl',{tools:['Bash'],brief:'narrow retry'})),prior)
  const order=[]
  await tree.run(undefined,fixed,signal,async(s,j,inputs)=>{
    order.push(s.id)
    if(s.id==='impl'){
      assert.match(inputs,/previous handoff/)
      assert.deepEqual(s.tools,['Edit'])
      assert.equal(s.brief,'narrow retry')
    }
    return 'OK'
  })
  assert.deepEqual(order,['impl','verify'])
  assert.ok(tree.children('main').every(j=>j.phase==='완료'))
})

test('last turn is a tool-free handoff and nested failure reasons survive empty reports',async()=>{
  const tree=new ThreadPlan(1)
  await tree.run(undefined,[spec('parent')],signal,async(_,parent)=>{
    await tree.run(parent,[spec('child')],signal,async(_,job)=>{
      tree.update(job,'Read · spec.md')
      interruptWorker(job,'컨텍스트 한도 도달')
      throw Error('워커 인계 누락')
    })
    assert.match(workerBudget(parent,23,24),/1 tool/)
    assert.equal(jobAllowsTool(parent,'Read'),true)
    assert.match(workerBudget(parent,24,24),/BLOCKED/)
    assert.equal(jobAllowsTool(parent,'Read'),false)
    assert.equal(jobAllowsTool(parent,'PlanWork'),false)
    interruptWorker(parent,'워커 호출 한도 24턴 도달')
    throw Error('워커 인계 누락')
  })
  const [root]=tree.children('main')
  assert.equal(root.phase,'실패')
  assert.match(root.detail,/24턴.*main\/parent\/child.*컨텍스트.*spec.md/)
  assert.doesNotMatch(root.detail,/인계 누락/)
})
