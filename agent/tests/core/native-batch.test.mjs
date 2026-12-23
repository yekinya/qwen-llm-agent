import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const agent = fileURLToPath(new URL('../..', import.meta.url))
const require = createRequire(join(agent, 'openclaude/package.json'))
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agent-native-test-')))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  return root
}

test('native replacement hunks match jsdiff including boundaries and ambiguous repeated lines', () => {
  const native = require(join(agent, 'bin/agent-native.node'))
  const {structuredPatch} = require('diff')
  let accepted = 0
  function verify(before, after, context) {
    const nativeHunks = native.replacementHunks(before, after, context)
    if (nativeHunks) {
      assert.deepEqual(nativeHunks, structuredPatch('x','x',before,after,undefined,undefined,{context}).hunks)
      accepted++
    }
    return nativeHunks
  }
  const lines = Array.from({length:40}, (_,i) => '행 & $ 😀 ' + i + '\r\n')
  for (const gap of [0,1,5,6,7,8]) {
    const after = lines.map((s,i) => i===0 || i===1+gap || i===39 ? 'changed '+i+'\n' : s).join('').trimEnd()
    for (const ctx of [0,3,100000]) assert.ok(verify(lines.join(''), after, ctx))
  }
  assert.ok(verify('old1\nold2\n','new\n',3))
  assert.equal(verify('a\nb\na\n', 'b\na\na\n', 3), null)
  let seed = 471
  function rand(n) { seed = (Math.imul(seed,1664525) + 1013904223) >>> 0; return seed % n }
  function sample() {
    return Array.from({length:rand(12)+1}, () => ['','a','b','가','$&','😀','\t'][rand(7)]).join('\n') + (rand(3) ? '\r\n' : '')
  }
  for(let i=0; i<1500; i++) verify(sample(), sample(),rand(5))
  assert.ok(accepted > 100)
})

test('native lifecycle records exactly one event and preserves goal and shared-context hooks', t => {
  const root = fixture(t)
  const env = {...process.env,QWEN4_STATE_DIR:root,QWEN4_WORKSPACE:root}
  const goal = join(root,'goal-s1.json')
  const call = (name, extra={}) => {
    const run = spawnSync(join(agent,'bin/agent-hook'), [process.execPath,join(agent,'core/events.mjs')], {
      input:JSON.stringify({session_id:'s1',hook_event_name:name,...extra}),encoding:'utf8',env,
    })
    assert.equal(run.status,0,run.stderr)
    return run.stdout && JSON.parse(run.stdout)
  }
  assert.equal(call('PermissionRequest',{tool_name:'Edit'}),'')
  assert.equal(call('UserPromptSubmit'),'')
  writeFileSync(join(root,'shared.jsonl'), JSON.stringify({text:'공유 메모'})+'\n')
  assert.match(call('UserPromptSubmit').hookSpecificOutput.additionalContext,/공유 메모/)
  assert.equal(call('Stop',{last_assistant_message:'<␊Read>\n{"path":"a"}'}).decision,'block')
  writeFileSync(goal,JSON.stringify({status:'active',text:'테스트',retries:0}))
  assert.equal(call('Stop').decision,'block')
  assert.equal(JSON.parse(readFileSync(goal)).retries,1)
  assert.equal(call('Stop',{last_assistant_message:'GOAL_COMPLETE: 테스트 통과'}),'')
  assert.equal(JSON.parse(readFileSync(goal)).status,'reported-complete')
  const audit = readFileSync(join(root,'events.jsonl'),'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(audit.map(e=>e.event),['PermissionRequest','UserPromptSubmit','UserPromptSubmit','Stop','Stop','Stop'])
  assert.ok(audit.every(e => e.session==='s1' && new Date(e.at).toISOString()===e.at))
  assert.equal(audit[0].tool,'Edit')
})

test('installed CLI submits two Read calls in one turn and honors a Read denial', {skip: process.platform !== 'darwin', timeout: 180000}, t => {
  const root = fixture(t)
  writeFileSync(join(root, 'first.md'), '승인 기준은 3회 검사다.')
  writeFileSync(join(root, 'second.md'), '승인 기준은 5회 검사다.')
  const run = (...args) => spawnSync(join(agent,'bin/qwen'), ['-p','first.md와 second.md를 비교해줘',...args],
    {cwd: root, encoding:'utf8',timeout:80000})
  const compared = run()
  assert.equal(compared.status,0,compared.stderr)
  assert.match(compared.stdout,/3/)
  assert.match(compared.stdout,/5/)
  const sessions = join(root,'.agent/cli/config/projects')
  const transcripts = readdirSync(sessions,{recursive:true}).filter(p => /agent-[^/]+\.jsonl$/.test(p))
  const rows = transcripts.flatMap(p => readFileSync(join(sessions,p),'utf8').trim().split('\n').map(JSON.parse))
  assert.ok(rows.some(r => r.message?.model === '<synthetic>' && Array.isArray(r.message.content) &&
    r.message.content.filter(b => b.type==='tool_use' && b.name==='Read').length === 2))
  const denied = run('--disallowedTools','Read')
  assert.equal(denied.status,0,denied.stderr)
  assert.match(denied.stdout,/Read 도구 사용 불가/)
})

test('only explicit, bounded reads share a tool turn and generated patches are optional for edit comparison', t => {
  const root = fixture(t)
  for (const file of ['a.md','b.md']) writeFileSync(join(root,file),file)
  const program = `
    import assert from 'node:assert/strict'
    import {writeFileSync} from 'node:fs'
    import {join} from 'node:path'
    import {explicitIntake} from './src/local/explicitIntake.ts'
    import {emptyPlan} from './src/local/prerequisites.ts'
    import {startTask, initialReadBatch} from './src/local/taskReview.ts'
    import {applyEditsToContents, areFileEditsEquivalent, getPatchForEdits} from './src/tools/FileEditTool/utils.ts'
    const root=process.env.QWEN4_WORKSPACE
    const ask='a.md와 b.md를 비교해줘'
    const main=startTask('main',ask,'session')
    const plan=explicitIntake(ask)
    assert.deepEqual(plan.files.map(f=>f.path),['a.md','b.md'])
    main.plan=emptyPlan(plan)
    const worker=()=>startTask('w','비교','session',false,main)
    const w=worker()
    assert.equal(initialReadBatch(w, 'Skill', ['Read']),undefined)
    assert.equal(initialReadBatch(w, undefined, ['Write']),undefined)
    assert.deepEqual(initialReadBatch(w, undefined, ['Read']), ['a.md','b.md'].map(p=>({name:'Read',input:{file_path:join(root,p)}})))
    assert.equal(initialReadBatch(w, undefined, ['Read']),undefined)
    main.request='a.md와 b.md의 오류 코드 표기 차이를 설명해줘'
    assert.equal(explicitIntake(main.request),undefined)
    assert.equal(initialReadBatch(worker(),undefined,['Read']).length,2)
    main.request='a.md를 먼저 읽고 그 결과에 따라 b.md를 읽어줘'
    assert.equal(initialReadBatch(worker(),undefined,['Read']),undefined)
    main.request=ask
    writeFileSync(join(root,'a.md'),'x'.repeat(8192))
    assert.equal(initialReadBatch(worker(), undefined, ['Read']),undefined)
    assert.equal(explicitIntake('compare a.md and b.md if the owner approves'),undefined)
    assert.equal(explicitIntake('a.md를 읽고 결과에 따라 b.md를 읽어줘'),undefined)
    assert.equal(explicitIntake('vendor/ux 에서 ux 스킬을 설치하고 작업해줘'),undefined)
    const edits=[{old_string:'b',new_string:'B'}]
    assert.equal(applyEditsToContents('abc',edits),'aBc')
    assert.equal(getPatchForEdits({filePath:'x',fileContents:'abc',edits}).updatedFile,'aBc')
    assert.deepEqual(getPatchForEdits({filePath:'x',fileContents:'',edits:[{old_string:'',new_string:''}]}),{updatedFile:'',patch:[]})
    assert.ok(areFileEditsEquivalent(edits,[{old_string:'abc',new_string:'aBc'}],'abc'))
    assert.throws(()=>applyEditsToContents('abc',[{old_string:'missing',new_string:'M'}]))
  `
  const r = spawnSync(join(agent,'bin/bun'),['-e',program],{cwd:join(agent,'openclaude'), encoding:'utf8',
    env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root}})
  assert.equal(r.status,0,r.stderr)
})
