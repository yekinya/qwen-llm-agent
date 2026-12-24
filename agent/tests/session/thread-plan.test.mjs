import assert from 'node:assert/strict'
import test from 'node:test'
import {ThreadPlan, validatePlan, nestOwnedJobs, separateParentJoin, jobAllowsTool, workerScope} from '../../openclaude/src/local/threadPlan.ts'
import {coordinatorContext} from '../../openclaude/src/local/coordinatorContext.ts'

const spec = (id, extra = {}) => ({id, title:id, brief:id, ...extra})
const sig = () => new AbortController().signal
function gate() {
  let open
  const wait = new Promise(resolve => {open = resolve})
  return {open, wait}
}

test('dependency validation is atomic; rejected plans do not dispatch', async () => {
  const tree = new ThreadPlan(1)
  assert.throws(() => validatePlan([spec('a'), spec('a')]))
  await assert.rejects(tree.run(undefined, [spec('a',{after:['b']}),spec('b',{after:['a']})], sig(), assert.fail), /순환/)
  await assert.rejects(tree.run(undefined,[spec('a',{after:['missing']})],sig(),assert.fail), /선행/)
  assert.equal(tree.jobs.size,0)
})

test('a nested join releases its only slot and receipts follow immediate parents', {timeout:2000}, async () => {
  const events = [], tree = new ThreadPlan(1, event => events.push(event))
  const order = []
  await tree.run(undefined, [spec('check',{after:['parent']}),spec('parent')], sig(), async (s,j,inputs) => {
    assert.equal(workerScope().job,j)
    if (s.id === 'parent') {
      await tree.run(j, [spec('low'),spec('high',{priority:9})],sig(),async spec => {order.push(spec.id);return spec.title})
      assert.deepEqual(tree.children(j.key).map(x => x.spec.id), ['high','low'])
      return 'parent handoff'
    }
    assert.match(inputs,/parent handoff/)
    return 'verified'
  })
  assert.deepEqual(order,['high','low'])
  for (const j of tree.jobs.values()) {
    const stops = events.filter(e => e.key === j.key && e.phase === '완료')
    assert.deepEqual(stops.map(e => e.reported), [false,true])
    assert.ok(stops.every(e => e.parent === j.parent))
  }
  assert.ok(events.findIndex(e=>e.key === 'main/parent' && e.reported) < events.findIndex(e=>e.key === 'main/check' && e.phase === '진행'))
})

test('root routes only relevant peer details, all workers see counts', async () => {
  const tree = new ThreadPlan(3), a = gate(), b = gate(), c = gate()
  await tree.run(undefined, [spec('api',{topics:['schema']}),spec('client',{topics:['schema']}),spec('unrelated')],sig(),
    async (s, j) => {
      if (s.id === 'api') {
        await Promise.all([b.wait, c.wait])
        tree.update(j,'interface v3')
        a.open()
      } else {
        ;(s.id === 'client' ? b : c).open()
        await a.wait
        const news = tree.messages(j)
        assert.match(news, /전체 3/)
        assert.equal(news.includes('interface v3'), s.id === 'client')
      }
      return s.id
    })
  assert.ok([...tree.jobs.values()].every(j => j.phase === '완료'))
})

test('blocked dependents rerun only after correction; successful independent work is retained', async () => {
  const tree = new ThreadPlan(2), calls = []
  const specs = [spec('verify',{after:['api']}),spec('report',{after:['verify']}),spec('api'),spec('docs')]
  await tree.run(undefined,specs,sig(),async s => {calls.push(s.id); if (s.id === 'api') throw Error('bad input');return 'done'})
  assert.deepEqual(tree.children('main').map(j=>j.phase).sort(),['완료','실패','차단','차단'].sort())
  await tree.run(undefined,[spec('api')],sig(),async s=>{calls.push(s.id);return 'fixed'})
  assert.ok(tree.children('main').every(j=>j.phase === '완료'))
  assert.equal(calls.filter(x=>x === 'docs').length,1)
  assert.equal(calls.filter(x=>x === 'verify').length,1)
})

test('cancellation cleans running, queued and waiting parent at one-slot depth', {timeout:2000},async () => {
  const control = new AbortController(), s = control.signal, tree = new ThreadPlan(1)
  await assert.rejects(tree.run(undefined,[spec('root'),spec('verify',{after:['root']})],s,async (_,job) => {
    await tree.run(job,[spec('first'),spec('queued')],s,async () => {control.abort();s.throwIfAborted()})
    return 'unreachable'
  }))
  assert.ok([...tree.jobs.values()].every(j => j.phase === '취소' && j.reported && !j.release))
})

test('root projection retains owner requirements and attachments, tool errors and handoffs, excludes worker payloads', () => {
  const user = content => ({type:'user',message:{content}})
  const owner = user([{type:'text',text:'make homepage'},{type:'image',source:{data:'input image'}}])
  const result = content => user([{type:'tool_result',content}])
  const error = user([{type:'tool_result',is_error:true,content:'cycle error'}])
  const view = coordinatorContext([user('previous topic'),result('private file contents'),owner,result('raw worker output'),error], 'make homepage','main/spec done',user)
  assert.equal(view.at(-2),owner)
  const json = JSON.stringify(view)
  assert.match(json,/previous topic/); assert.match(json,/main\/spec done/); assert.match(json,/cycle error/)
  assert.doesNotMatch(json,/private file contents|raw worker output/)
})

test('a requested worker count and direct-only leaf survive re-delegation', async () => {
  const tree = new ThreadPlan(2)
  await tree.run(undefined,[spec('pair',{delegate:true,childCount:2})],sig(),async (_,parent) => {
    await assert.rejects(tree.run(parent,[spec('combined')],sig(),assert.fail), /2개/)
    await tree.run(parent,[spec('a',{delegate:false}),spec('b',{delegate:false})],sig(),async (_,leaf) => {
      await assert.rejects(tree.run(leaf,[spec('unexpected')],sig(),assert.fail),/직접/)
      return 'read'
    })
    return 'combined results'
  })
  assert.equal(tree.jobs.size,3)
  assert.ok([...tree.jobs.values()].every(job => job.phase === '완료'))
})

test('a sole verified terminal result covers the joined graph; independent outputs cannot be dropped',async () => {
  const tree = new ThreadPlan(2)
  await tree.run(undefined,[spec('a'),spec('b'),spec('verify',{after:['a','b']})],sig(),async (_,job) => {
    job.handoffLine = job.spec.id === 'verify' ? 'aa-1 bb-2' : job.title
    return job.handoffLine
  })
  assert.equal(tree.combinedHandoff(),'aa-1 bb-2')
  await tree.run(undefined,[spec('other')],sig(),async ()=>'also done')
  assert.equal(tree.combinedHandoff(),undefined)
})

test('an extra all-child join becomes the parent assignment; independent work is preserved', () => {
  const a = spec('a'), b = spec('b'), join = spec('verify',{after:['a','b'],brief:'check both handoffs'})
  assert.deepEqual(separateParentJoin([a,b,join],2),{jobs:[a,b],join:'check both handoffs'})
  assert.deepEqual(separateParentJoin([a,b,spec('c')],2).jobs.map(j=>j.id),['a','b','c'])
})

test('per-job tool limits distinguish readers, message-only joins and nested coordinators', () => {
  const reader = {spec:spec('read',{tools:['Read'], delegate:false}),depth:2}
  assert.equal(jobAllowsTool(reader,'Read'),true)
  assert.equal(jobAllowsTool(reader,'Bash'),false)
  assert.equal(jobAllowsTool(reader,'PlanWork'),false)
  assert.equal(jobAllowsTool({spec:spec('join',{tools:[]}),depth:1},'Read'),false)
  assert.equal(jobAllowsTool({spec:spec('group',{tools:[],delegate:true}),depth:2},'PlanWork'),true)
  assert.equal(jobAllowsTool({spec:spec('group',{tools:[],delegate:true}),depth:3},'PlanWork'),false)
})

test('explicitly owned jobs execute only under their parent; a conflicting cross-tree edge is rejected', () => {
  const specs = [spec('a'),spec('b'),spec('pair',{childIds:['a','b'],after:['a','b']}),spec('verify',{after:['pair']})]
  const jobs = nestOwnedJobs(specs)
  assert.deepEqual(jobs.map(s => s.id),['pair','verify'])
  assert.deepEqual(jobs[0].plannedChildren.map(s => s.id),['a','b'])
  assert.deepEqual(jobs[0].after,[])
  const wrapped = nestOwnedJobs([spec('main',{childIds:['pair','verify']}), ...specs],true)
  assert.deepEqual(wrapped.map(s=>s.id),['pair','verify'])
  assert.deepEqual(wrapped[0].plannedChildren.map(s=>s.id),['a','b'])
  assert.throws(() => nestOwnedJobs([...specs,spec('wrong',{after:['a']})]),/의존성/)
  assert.throws(() => nestOwnedJobs([spec('x',{childIds:['y']}),spec('y',{childIds:['x']})]),/순환/)
})
