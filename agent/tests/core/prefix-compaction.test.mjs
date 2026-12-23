import assert from 'node:assert/strict'
import test from 'node:test'
import {PrefixJobs} from '../../openclaude/src/services/compact/prefixJob.ts'
import {checkLocalSummary, summaryFailure} from '../../openclaude/src/services/compact/localSummary.ts'

const rows = (...ids) => ids.map(uuid => ({uuid}))
const nextTick = () => new Promise(resolve => setImmediate(resolve))

test('soft pressure lets foreground append a tool result; hard pressure joins the same summary', async () => {
  const jobs = new PrefixJobs()
  const signal = new AbortController().signal
  const history = rows('old', 'recent')
  const key = 'session/main'
  const work = Promise.withResolvers()
  let calls = 0
  const poll = hard => jobs.poll(key, history, hard, signal,
    () => history.slice(0, 1), async prefix => {
      calls++
      assert.deepEqual(prefix, rows('old'))
      return work.promise
    })
  assert.equal(await poll(false), undefined)
  history.push(...rows('tool-use', 'tool-result', 'next-user'))
  const waiting = poll(true)
  assert.equal(await poll(false), undefined)
  work.resolve('summary')
  const ready = await waiting
  assert.equal(ready.value, 'summary')
  assert.deepEqual(history.slice(ready.count), rows('recent', 'tool-use', 'tool-result', 'next-user'))
  assert.equal(await poll(true), undefined)
  assert.equal(calls, 1)
  jobs.cancelSession('session')
})

test('a rewind, changed prefix or clear cannot publish an obsolete draft', async () => {
  const jobs = new PrefixJobs()
  const scope = new AbortController()
  const key = 'project/main'
  const work = Promise.withResolvers()
  let observed
  const poll = (history, hard) => jobs.poll(key, history, hard, scope.signal, () => history.slice(0, 1),
    (_, controller) => { observed = controller.signal; return work.promise })
  await poll(rows('old', 'tail'), false)
  assert.equal(await poll(rows('replaced', 'tail'), false), undefined)
  assert.equal(observed.aborted, true)
  work.resolve('stale')
  await nextTick()
  const waiting = jobs.poll(key, rows('fresh'), true, scope.signal, () => rows('fresh'), () => new Promise(() => {}))
  jobs.cancelSession('project')
  assert.equal(await waiting, undefined)
  assert.equal(jobs.has(key), false)
})

test('an unrelated worker cannot occupy a second summary lane or block cancellation', async () => {
  const jobs = new PrefixJobs()
  const task = Promise.withResolvers()
  const scope = new AbortController()
  const messages = rows('source')
  await jobs.poll('S/one', messages, false, scope.signal, () => messages, () => task.promise)
  let starts = 0
  const other = new AbortController()
  const poll = hard => jobs.poll('S/two', messages, hard, other.signal, () => messages, async () => ++starts)
  assert.equal(await poll(false), undefined)
  const pending = poll(true)
  other.abort()
  assert.equal(await pending, undefined)
  assert.equal(starts, 0)
  jobs.cancelSession('S')
  task.resolve(1)
})

test('failed summary retains the original rows and avoids retrying on every new message', async () => {
  const jobs = new PrefixJobs()
  const signal = new AbortController().signal
  const history = rows('past', 'new')
  let calls = 0
  const poll = () => jobs.poll('s/main', history, true, signal, () => history.slice(0, 1), async () => {
    calls++
    throw Error('inference failed')
  })
  assert.equal(await poll(), undefined)
  history.push(...rows('newer'))
  assert.equal(await poll(), undefined)
  assert.equal(calls, 1)
  assert.deepEqual(history, rows('past','new','newer'))
  assert.equal(jobs.failure('s/main').message,'inference failed')
  assert.equal(summaryFailure(jobs.failure('s/main')), '요약 생성 또는 적용 실패')
  jobs.cancelSession('s')
  assert.equal(jobs.failure('s/main'),undefined)
})

test('incomplete summaries never replace the history and report the actual cap', () => {
  checkLocalSummary({message:{stop_reason:'end_turn'}})
  assert.throws(() => checkLocalSummary({message:{stop_reason:'max_tokens',usage:{output_tokens:50000}}}),
    error => summaryFailure(error) === '요약 출력 상한 도달 · 50,000토큰')
  assert.throws(() => checkLocalSummary({isApiErrorMessage:true,apiError:'max_output_tokens',message:{}}),
    /요약 출력 상한 도달/)
  assert.throws(() => checkLocalSummary({message:{stop_reason:null}}), /미완료/)
})

test('a timed out job reports its cause and never commits a late summary', async () => {
  const jobs = new PrefixJobs(10)
  const scope = new AbortController()
  const work = Promise.withResolvers()
  const poll = () => jobs.poll('s/main',rows('first'),true,scope.signal,()=>rows('first'),()=>work.promise)
  const keepAlive = setTimeout(() => work.resolve('unexpected'), 2000)
  try {
    assert.equal(await poll(),undefined)
    assert.equal(summaryFailure(jobs.failure('s/main')),'요약 요청 시간 초과')
    work.resolve('late')
    await nextTick()
    assert.equal(await poll(),undefined)
  } finally {
    clearTimeout(keepAlive)
    jobs.cancelSession('s')
  }
})
