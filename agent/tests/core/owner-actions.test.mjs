import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,mkdirSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {MainRecovery} from '../../openclaude/src/local/mainRecovery.ts'
import {ownerReport} from '../../openclaude/src/local/ownerReport.mjs'
import {verification} from '../../openclaude/src/local/ownerActions.ts'

const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-owner-actions-')))
after(()=>rmSync(root,{recursive:true,force:true}))
process.env.QWEN4_WORKSPACE=root
process.env.QWEN4_OUTBOX=root
process.env.QWEN4_LEARNING=root
const tasks=await import('../../openclaude/src/local/taskReview.ts')
const start=title=>tasks.startTask('main',title,'actions')
const finish=()=>tasks.endTask('main','완료')
const tool=(name,input,ok,output,native)=>tasks.toolResult('main',name,input,ok,3,output,native)
const verify=(page,pass=true)=>tool('Bash',{command:'cd /tmp && qwen verify http://127.0.0.1:8091/'+page+'/ detail 2>&1 | head -2'},true,
  '브라우저 검사 '+(pass?'통과 · detail · .agent-local/quality/fixture':'실패 · detail · Fragment shader is not compiled.'))
const scores='품질 점수 2/3/2/2\n근접 · 바위의 표면과 지면의 접합 상태가 분명합니다.\n변화 · 시점 차이는 보이지만 물결의 움직임은 미검증'

test('piped verifier errors are real, and a different successful route cannot clear or retarget them',async()=>{
  const t=start('three.js 조경 만들어줘')
  tool('Edit',{file_path:'scene.js'},true,'ok')
  verify('first',false)
  assert.equal(t.failed,1)
  assert.match(tasks.ownerNotice(t),/브라우저 검사 실패/)
  verify('second')
  assert.match(tasks.ownerNotice(t),/브라우저 검사 실패/)
  verify('first')
  assert.equal(t.unresolved.size,0)
  assert.equal(t.visualTarget,'http://127.0.0.1:8091/first/')
  verify('third')
  assert.equal(t.visualTarget,'http://127.0.0.1:8091/first/')
  const agent=join(root,'test-agent')
  mkdirSync(join(agent,'visual'),{recursive:true})
  writeFileSync(join(agent,'visual/client.mjs'),"export async function verify({target}){return {ok:true,summary:'검증 대상 '+target,images:['1','2','3','4']}}")
  process.env.QWEN4_AGENT_DIR=agent
  process.env.QWEN4_INSPECT_ENDPOINT='test'
  try{
    const check=await tasks.checkVisual(t,new AbortController().signal)
    assert.match(check.prompt,/검증 대상 http:\/\/127.0.0.1:8091\/first\//)
    tasks.recordVisualReview(t,scores.replace('미검증','좌우로 바뀐다'))
    assert.equal(finish(),'완료')
  }finally{delete process.env.QWEN4_AGENT_DIR;delete process.env.QWEN4_INSPECT_ENDPOINT}
})

test('no target comes from external URLs, arbitrary output, background tools, or shell substitution',()=>{
  for(const command of ['echo hi','qwen verify https://example.org/ detail','qwen verify http://127.0.0.1@evil.org/ detail',
    'qwen verify http://127.0.0.1:8080/$TARGET detail','qwen verify http://127.0.0.1:8080/?key=token detail']){
    assert.equal(verification({command},'브라우저 검사 실패 · detail · error'),undefined)
  }
  assert.equal(verification({command:'qwen verify http://localhost:8000/ detail',run_in_background:true},'브라우저 검사 실패 · detail · error'),undefined)
})

test('a missing observation remains an actionable handoff, never a false pass or a score-only retry',()=>{
  const t=start('3D 조경 만들기')
  t.visualReview=true;t.visualReceipt='브라우저 검사 통과'
  tasks.recordVisualReview(t,scores)
  assert.match(tasks.continueAfterIncident(t),/별도 검증 방법/)
  assert.equal(tasks.continueAfterIncident(t),undefined)
  tasks.recordVisualReview(t,scores.replace('미검증','확인했습니다'))
  const notice=tasks.ownerNotice(t)
  assert.match(notice,/오너 조치 · 화면 검수.*물결/)
  const summary=ownerReport('성공했다고 보고합니다.\n'+'임시 내용입니다.\n'.repeat(200)+notice,'3D 작업 한 줄 요약',{columns:85,rows:12,width:s=>s.length})
  assert.match(summary,/오너 조치 · 화면 검수.*물결/)
  assert.equal(finish(),'오너 조치')
  assert.equal(tasks.currentRunOutcome('actions',0).unverified,true)
  assert.match(tasks.latestOutcome('actions'),/오너 조치.*화면 검수/)
  const record=readdirSync(root).filter(x=>x.endsWith('.event')).map(x=>JSON.parse(readFileSync(join(root,x)))).find(x=>x.run===t.run&&x.outcome)
  assert.equal(record.outcome.ownerActions.length,1)
  assert.deepEqual(record.notes,[])
})

test('only reading a matching before/after pair reopens the review, without bypassing scoring',()=>{
  const t=start('3D 공간 구현')
  t.visualReview=true;t.visualReceipt='브라우저 검사 통과';t.verifiedTargetId='target-a'
  tasks.recordVisualReview(t,scores)
  assert.match(tasks.continueAfterIncident(t),/qwen browser capture/)
  const capture=(suffix,targetId)=>{
    const dir='.agent-local/quality/'+suffix.repeat(36)
    mkdirSync(join(root,dir),{recursive:true})
    writeFileSync(join(root,dir,'report.json'),JSON.stringify({kind:'capture',targetId,ok:true,shots:[{id:'start'},{id:'step1'}]}))
    tool('Bash',{command:'qwen browser capture --wait 400'},true,'브라우저 촬영 완료 · '+dir+'\n')
    return (name,type='image')=>tool('Read',{file_path:join(root,dir,name+'.png')},true,[{type}])
  }
  const wrong=capture('b','target-b')
  wrong('start');wrong('step1')
  assert.equal(t.visualReview,false)
  const read=capture('a','target-a')
  read('start');read('start');read('step1','text');wrong('step1')
  assert.equal(t.visualReview,false)
  read('step1')
  assert.equal(t.visualReview,true)
  assert.ok(tasks.pendingOwnerActions(t).length)
  tasks.recordVisualReview(t,scores.replace('미검증','같은 카메라에서 물결 끝의 반사 위치가 오른쪽으로 바뀌었다'))
  assert.equal(tasks.pendingOwnerActions(t).length,0)
  assert.equal(finish(),'완료')
})

test('blocked calls remain blocked, independent jobs progress, dependencies wait, and the follow-up is bounded',()=>{
  const t=start('모듈 확인과 별도 문서 작성')
  for(const id of ['1','2','3'])tool('TaskCreate',{},true,'',{task:{id}})
  tool('TaskUpdate',{taskId:'1',status:'in_progress'},true,'',{success:true})
  tool('TaskUpdate',{taskId:'2',addBlockedBy:['1']},true,'',{success:true})
  const arg={command:'npm ci'}
  tool('Bash',arg,false,'EACCES')
  const refused=t.recovery.before('Bash',arg)
  assert.match(refused,/오너 조치/)
  tool('Bash',arg,false,refused)
  assert.equal(t.recovery.stopped,'')
  assert.equal(t.recovery.before('Read',{file_path:'guide.md'}),undefined)
  assert.deepEqual(t.remaining.ready(),['3'])
  assert.match(tasks.continueAfterIncident(t),/작업 후보 ID 3/)
  assert.equal(tasks.continueAfterIncident(t),undefined)
  tool('Write',{file_path:'guide.md'},true,'ok')
  tool('TaskUpdate',{taskId:'3',status:'completed'},true,'',{success:true})
  assert.deepEqual(t.remaining.ready(),[])
  assert.match(tasks.ownerNotice(t),/오너 조치 · 설치.*권한 거부/)
  assert.equal(finish(),'오너 조치')
})

test('a blocked replay does not poison the next unrelated action or allow an endless model loop',()=>{
  const r=new MainRecovery({root,channel:'',send:()=>{}})
  const cmd={command:'private-tool'}
  for(let i=0;i<2;i++)r.result('main','Bash',cmd,false,'not found',null,'')
  assert.match(r.before('Bash',cmd),/해당 호출 중단/)
  assert.equal(r.before('Bash',{command:'pwd'}),undefined)
  r.result('main','Bash',{command:'pwd'},true,'ok',null,'')
  assert.ok(r.ownerActions().length)
  for(let i=0;i<5;i++)r.before('Bash',cmd)
  assert.match(r.stopped,/반복 5회/)
  assert.doesNotMatch(r.ownerActions().join(),/private-tool/)
})
