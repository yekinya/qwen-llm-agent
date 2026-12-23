import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ThreadTranscript, visibleText } from '../../openclaude/src/local/threadTranscript.ts'

const delta = text => ({type:'stream_event', event:{type:'content_block_delta', delta:{type:'text_delta', text}}})
const message = (...content) => ({type:'assistant', message:{content}})
const text = text => ({type:'text', text})

test('live draft is replaced once, only public text and tool summaries reach peers', () => {
  const log = new ThreadTranscript()
  log.observe(delta('파일을 '))
  log.observe(delta('확인 중'))
  assert.match(log.tail(), /파일을 확인 중/)
  log.observe({type:'stream_event', event:{type:'content_block_delta', delta:{type:'thinking_delta', thinking:'PRIVATE'}}})
  log.observe(message({type:'thinking', thinking:'PRIVATE'}, text('파일을 확인 중'), text(''),
    {type:'tool_use', name:'Bash', id:'1', input:{command:'printf LOCAL_COMMAND'}}))
  log.observe({type:'user', message:{content:[
    text('HIDDEN_INPUT'), {type:'tool_result', tool_use_id:'1', content:'LOCAL_RESULT', is_error:true},
  ]}})
  assert.equal(log.tail(true), '응답 · 파일을 확인 중\n실행 · Bash\n실패 · Bash')
  assert.match(log.tail(), /LOCAL_COMMAND[\s\S]*LOCAL_RESULT/)
  assert.doesNotMatch(log.tail(), /PRIVATE|HIDDEN_INPUT/)
  log.observe(message(text('api_key=credential')))
  log.observe(delta('Bearer secret'))
  assert.doesNotMatch(log.tail(), /credential|secret/)
  assert.equal(visibleText('\x1b[32m한글\x1b[0m\n확인\u202e'), '한글\n확인')
  assert.doesNotMatch(visibleText('data:image/jpeg;base64,AAAA'), /AAAA/)
})

test('per-worker tails survive completion, turn changes reset main, shared status fits the host limit', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen-thread-')))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const channel = 'a'.repeat(32)
  const dir = join(root, channel)
  mkdirSync(dir)
  process.env.QWEN4_THREAD_DIR = dir
  process.env.QWEN4_OUTBOX = root
  const {startJob, finishJob, listThreads, threadTranscript} = await import('../../openclaude/src/local/threadStatus.ts')
  startJob('main', '첫 작업')
  threadTranscript('main').observe(message(text('MAIN_ONLY')))
  for (let i = 0; i < 15; i++) {
    startJob('worker-' + i, '작업 ' + i, 'main')
    threadTranscript('worker-' + i).observe(message(text('검사'.repeat(12000) + '끝' + i)))
  }
  finishJob('worker-5', '완료')
  const record = readFileSync(join(root, channel + '.status'))
  assert.ok(record.length <= 128 * 1024)
  const worker = JSON.parse(record).jobs.find(j => j.id === 'worker-5')
  assert.equal(worker.phase, '완료')
  assert.match(worker.preview, /끝5$/)
  assert.ok(listThreads().find(t => t.id === 'worker-5').preview.length <= 16000)
  finishJob('main', '완료')
  startJob('main', '다음 작업')
  assert.equal(threadTranscript('main').tail(), '')
  assert.match(threadTranscript('worker-4').tail(), /끝4$/)
})
