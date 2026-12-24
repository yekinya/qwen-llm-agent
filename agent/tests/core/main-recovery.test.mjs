import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,readFileSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {MainRecovery,newRecovery} from '../../openclaude/src/local/mainRecovery.ts'
import {OwnerProgress} from '../../openclaude/src/local/ownerProgress.ts'
import {inspectLog,reasonOf,requestCheck,takeCheck,toolKind,liveThreads,lastRecord} from '../../openclaude/src/local/incidentEvidence.mjs'
const id='f02c6b7b66904ef8ae77f643bafa1440'
const signal=new AbortController().signal
const pending=()=>new Promise(()=>{})
function make(t,health=async()=>'활성 요청 없음'){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-recovery-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const notices=[]
  const r=new MainRecovery({root,channel:id,send:(s)=>notices.push(s),health})
  return {root,r,notices}
}
function fixture(){
  const state={changed:1000,job:'main',key:'call:main:r',label:'Read',waiting:false}
  return {state,snap:()=>({...state})}
}
test('five minutes from the last activity; early manual probe does not replace the idle trigger',async t=>{
  const {r,notices}=make(t)
  const {snap}=fixture()
  const read=r.read('main','r','Read',signal,pending)
  const failed=assert.rejects(read,/Read timeout/)
  await r.poll(snap,0,120000,true)
  assert.match(notices[0],/기준 미도달/)
  await r.poll(snap,0,300999)
  assert.equal(notices.length,1)
  await r.poll(snap,0,301000)
  await failed
  assert.match(notices.at(-1),/무진척 300초.*장애 판정/)
  await r.poll(snap,0,410000)
  assert.equal(notices.length,2)
  r.close()
  await r.poll(snap,0,600000,true)
  assert.equal(notices.length,2)
})
test('approval suspends diagnosis and grants a fresh idle interval on resumption',async t=>{
  const {r,notices}=make(t)
  const p=new OwnerProgress()
  p.begin(0)
  p.tool('main','1','AskUserQuestion',300)
  await r.poll(()=>p.snapshot(true,400000),0,400000)
  await r.poll(()=>p.snapshot(false,800000),0,800000)
  assert.equal(notices.length,0)
  await r.poll(()=>p.snapshot(false,1100000),0,1100000)
  assert.equal(notices.length,1)
})
test('live worker does not mask a stalled sibling; a changed snapshot cancels the diagnosis',async t=>{
  const p=new OwnerProgress()
  p.begin(0)
  p.tool('old','r','Read',100)
  p.phase('live','모델 응답 대기',500)
  p.modelDelta('live',300000)
  assert.equal(p.snapshot().job,'old')
  const {r,notices}=make(t,async()=>{p.stop('old');return '활성 요청 없음'})
  await r.poll(()=>p.snapshot(),0,300100)
  assert.match(notices[0],/상태가 바뀌어/)
})
test('model request with work in progress is preserved; lost empty request may be retried once',async t=>{
  let checks=0
  const {r}=make(t,async()=>++checks===1?'처리 또는 대기 요청 있음':'활성 요청 없음')
  const lease=r.model('main',signal)
  const snap=()=>({key:'phase:main',label:'모델 응답 대기',changed:0,job:'main',waiting:false})
  await r.poll(snap,0,300000)
  assert.equal(lease.signal.aborted,false)
  await r.poll(snap,0,359999)
  assert.equal(checks,1)
  await r.poll(snap,0,360000)
  assert.equal(lease.signal.aborted,true)
  assert.equal(signal.aborted,false)
  assert.equal(r.retryModel('worker'),false)
  assert.equal(r.retryModel('main'),true)
  assert.equal(r.retryModel('main'),false)
  lease.done()
})
test('unknown completion of a shell never kills or replays it; duplicate polls coalesce',async t=>{
  let done
  const {r,notices}=make(t)
  const result=r.read('main','r','Bash',signal,()=>new Promise(res=>{done=res}))
  const {state,snap}=fixture()
  state.label='Bash'
  await Promise.all([r.poll(snap,0,301000),r.poll(snap,0,301000)])
  assert.equal(notices.length,1)
  assert.match(notices[0],/장애 미확정/)
  assert.equal(await r.take('main',['Bash'],signal),undefined)
  done(42)
  assert.equal(await result,42)
})
test('read retry is root only, respects tool selection and success is verified with the same operation',async t=>{
  const {r,notices}=make(t)
  const input={file_path:'a.txt'}
  r.result('main','Read',input,false,'ETIMEDOUT',null,'')
  assert.equal(await r.take('child',['Read'],signal),undefined)
  assert.deepEqual(await r.take('main',['Read'],signal),{name:'Read',input})
  assert.equal(await r.take('main',['Read'],signal),undefined)
  r.result('main','Read',{file_path:'b.txt'},true,'',null,'')
  assert.equal(notices.some(s=>s.includes('복구 확인')),false)
  r.result('main','Read',input,true,'',null,'')
  assert.match(notices.at(-1),/복구 확인/)
  r.result('main','Edit',input,false,'File must be read first',null,'')
  assert.deepEqual(await r.take('main',['Edit','Read'],signal),{name:'Read',input})
  r.result('main','Edit',{file_path:'b.txt'},false,'File must be read first',null,'')
  assert.equal(await r.take('main',['Edit'],signal),undefined)
})
test('worker errors are reported once, not directly replayed; permission denials and installs never blindly repeat',async t=>{
  const {r,notices}=make(t)
  r.worker('a','BLOCKED: EPERM')
  r.worker('a','BLOCKED: EPERM')
  assert.equal(notices.length,1)
  assert.match(notices[0],/하위 장애 보고.*권한 거부/)
  r.result('child','Read',{file_path:'x'},false,'ETIMEDOUT',null,'')
  assert.equal(await r.take('main',['Read'],signal),undefined)
  for(const cmd of ['npm ci','brew install test','node --version && touch x','npm test']){
    const {r}=make(t)
    r.result('main','Bash',{command:cmd},false,'ECONNRESET',null,'')
    assert.equal(await r.take('main',['Bash'],signal),undefined)
    if(toolKind('Bash',{command:cmd})==='설치'){
      // The model may try once more after a dropped connection. Nothing replays it automatically.
      assert.equal(r.before('Bash',{command:cmd}),undefined)
      r.result('main','Bash',{command:cmd},false,'ECONNRESET',null,'')
      assert.match(r.before('Bash',{command:cmd}),/반복 금지/)
      const denied=make(t).r
      denied.result('main','Bash',{command:cmd},false,'EPERM',null,'')
      assert.match(denied.before('Bash',{command:cmd}),/반복 금지/)
    }
  }
  r.result('main','Bash',{command:'git status'},false,'EPERM',null,'')
  assert.match(r.before('Bash',{command:'git status',description:'changed'}),/반복 금지/)
})
test('two failed attempts stop the same action; five consecutive failures stop rotating commands',async t=>{
  const {r}=make(t)
  for(let i=0;i<2;i++)r.result('main','Bash',{command:'npm test'},false,'test failed',null,'')
  assert.match(r.before('Bash',{command:'npm test',timeout:30000}),/중단/)
  const other=make(t).r
  for(let i=0;i<5;i++)other.result('main','Bash',{command:'cmd '+i},false,'ENOENT',null,'')
  // The first streak asks for a different approach. Only a second streak ends the task.
  assert.equal(other.stopped,'')
  assert.match(other.policy,/접근 전환 요구/)
  for(let i=5;i<10;i++)other.result('main','Bash',{command:'cmd '+i},false,'ENOENT',null,'')
  assert.match(other.stopped,/연속 실패 5회/)
  assert.equal(await other.take('main',['Bash'],signal),undefined)
  const once=newRecovery('','한 번만 읽어줘',()=>{})
  once.result('main','Read',{file_path:'file'},false,'시간 초과',null,'')
  assert.equal(await once.take('main',['Read'],signal),undefined)
})
test('diagnostics read bounded regular project logs and never persist raw output or tokens',async t=>{
  const {r,root,notices}=make(t)
  writeFileSync(join(root,'server.log'),'rawSecret '+ 'a'.repeat(50000)+'\nEADDRINUSE rawSecret')
  symlinkSync('server.log',join(root,'alias.log'))
  assert.equal(inspectLog(root,'server.log'),'포트 사용 중')
  assert.equal(inspectLog(root,'alias.log'),'열람 불가')
  assert.equal(inspectLog(root,'/tmp/private.log'),'로그 경로 거절')
  assert.equal(reasonOf('npm ERR! ERESOLVE'),'의존성 충돌')
  r.result('main','Bash',{command:'npm i rawSecret'},false,'EPERM rawSecret',null,'')
  await r.poll(fixture().snap,0,305000)
  assert.match(lastRecord(root),/포트 사용 중/)
  assert.doesNotMatch(notices.join(' ')+readFileSync(join(root,'.agent-local/diagnostics',id+'.jsonl'),'utf8'),/rawSecret/)
})
test('manual request is scoped to one active run and a stale request cannot affect its successor',t=>{
  const {root}=make(t)
  const dir=join(root,'.agent/threads',id)
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'status.json'),JSON.stringify({at:200,jobs:[{id:'main',start:150,phase:'진행',diagnostics:true}]}))
  const [row]=liveThreads(root,202)
  assert.equal(requestCheck(root,row),true)
  assert.equal(takeCheck(root,id,151),false)
  assert.equal(requestCheck(root,row),true)
  assert.equal(takeCheck(root,id,150),true)
  assert.equal(takeCheck(root,id,150),false)
  assert.equal(liveThreads(root,40000).length,0)
})
test('a long shell and a later stuck worker are both diagnosed, exactly once',async t=>{
  const {r,notices}=make(t)
  const p=new OwnerProgress()
  p.begin(0)
  p.tool('main','cmd','Bash',100)
  p.tool('w','r','Read',200)
  const pendingRead=assert.rejects(r.read('w','r','Read',signal,pending),/Read timeout/)
  for(const time of [301000,305000,309000])await r.poll(select=>p.snapshot(false,time,select),0,time)
  assert.equal(notices.length,2)
  assert.match(notices[0],/Bash.*미확정/)
  assert.match(notices[1],/하위 Read.*장애 판정/)
  await pendingRead
})
test('an explicit single attempt covers the model, scheduler, worker and direct tool calls',async()=>{
  const r=newRecovery('','재시도 금지',()=>{})
  const arg={file_path:'x'}
  r.result('main','Read',arg,false,'ETIMEDOUT',null,'')
  assert.equal(r.retryModel('main'),false)
  assert.equal(r.canReassign,false)
  assert.match(r.before('Read',arg),/반복 금지/)
})
test('failed install or build is not cleared by an unrelated success or a background job',t=>{
  const {r}=make(t)
  const cmd={command:'npm run build'}
  r.result('main','Bash',cmd,false,'ENOENT',null,'')
  r.result('main','Bash',{command:'pwd'},true,'',null,'')
  r.result('main','Bash',cmd,true,'',{backgroundTaskId:'x'},'')
  assert.match(r.unverified().join(),/빌드.*복구 미확인/)
  r.result('main','Bash',cmd,true,'',{exitCode:0},'')
  assert.deepEqual(r.unverified(),[])
  assert.match(r.result('child','Bash',{command:'npm ci'},false,'ERESOLVE',null,''),/BLOCKED.*설치.*충돌/)
  assert.equal(r.unverified().length,1)
})
test('allowance applies across requests for different tools in a single turn, including model retries',async t=>{
  const {r}=make(t)
  assert.equal(r.retryModel('main'),true)
  for (let i=0;i<3;i++){
    r.result('main','Edit',{file_path:'p'+i},false,'File must be read first',null,'')
    const scheduled=await r.take('main',['Read'],signal)
    assert.equal(scheduled?.name,i<2?'Read':undefined)
  }
  const other=make(t).r
  // One success between failures: twelve failures earn three more, so the fifteenth ends it.
  for(let i=0;i<14;i++){
    other.result('main','Bash',{command:'check '+i},false,'ENOENT',null,'')
    other.result('main','Read',{file_path:'file'},true,'',null,'')
  }
  assert.equal(other.stopped,'')
  other.result('main','Bash',{command:'check 14'},false,'ENOENT',null,'')
  assert.match(other.stopped,/예산 15회/)
})
test('no speculative retry on a long Retry-After or cancel; scopes distinguish different searches',async t=>{
  const {r}=make(t)
  const input={pattern:'abc',path:'.'}
  r.result('main','Grep',input,false,'HTTP 429 Retry-After: 60',null,'')
  assert.equal(await r.take('main',['Grep'],signal),undefined)
  r.result('main','Grep',{...input,pattern:'def'},true,'',null,'')
  assert.equal(r.unverified().length,1)
  r.result('main','Grep',{path:'.',pattern:'abc'},true,'',null,'')
  assert.equal(r.unverified().length,0)
  r.result('main','Read',{file_path:'x'},false,'ETIMEDOUT',null,'')
  assert.equal(await r.take('main',['Read'],AbortSignal.abort()),undefined)
})
test('HTTP codes are separated and a successful model response is visible after an error',t=>{
  const {r,notices}=make(t)
  assert.equal(reasonOf('401'),'인증 필요')
  assert.equal(reasonOf('403'),'권한 거부')
  assert.equal(reasonOf('429'),'연결 일시 장애')
  r.modelResult('main',false,[{type:'text',text:'HTTP 403 secret-header'}])
  assert.match(notices[0],/모델 응답 실패.*권한 거부/)
  r.modelResult('main',true,[])
  r.modelResult('main',true,[])
  assert.equal(notices.length,2)
  assert.match(notices[1],/복구 확인.*응답 수신/)
  assert.doesNotMatch(notices.join(' '),/secret-header/)
})
test('the latest incident survives journal rotation and malformed CLI arguments cannot trigger a request',async t=>{
  const {r,root}=make(t)
  const {diagnose}=await import('../../openclaude/src/local/incidentEvidence.mjs')
  assert.match(await diagnose(root,['--log']),/사용법/)
  const dir=join(root,'.agent-local/diagnostics')
  mkdirSync(dir,{recursive:true})
  const path=join(dir,id+'.jsonl')
  writeFileSync(path,'a'.repeat(512*1024+1))
  r.worker('child','EADDRINUSE')
  assert.match(lastRecord(root),/포트 사용 중/)
  assert.equal(readFileSync(path+'.old').length,512*1024+1)
})

const cppError="src/texture_gen.h:20:5: error: unknown type name 'PerlinNoise3D'; did you mean 'shading::PerlinNoise3D'?"
const noMakefile='make: *** No targets specified and no makefile found. Stop.'
const buildCmd={command:'make -C grass-tool'}
const bare={command:'make 2>&1'}
const editHeader=(r,path='grass-tool/src/texture_gen.h',ok=true)=>r.result('main','Edit',
  {file_path:path,old_string:'unqualified',new_string:'qualified'},ok,'',null,'')

test('replay: two real header corrections and two wrong-directory attempts permit the final make',t=>{
  const {root,r,notices}=make(t)
  const nested={command:'cd '+root+'/grass-tool && make 2>&1'}
  r.result('main','Bash',nested,false,'Exit code 2\n'+cppError+'\n'+'rawSecret'.repeat(1600),null,'')
  assert.match(notices[0],/컴파일 선언 오류.*texture_gen.h:20/)
  assert.doesNotMatch(notices[0],/rawSecret|PerlinNoise/)
  editHeader(r)
  r.result('main','Bash',bare,false,noMakefile,null,'')
  assert.match(r.policy,/Makefile 위치 오류.*make -C/)
  assert.equal(r.before('Bash',nested),undefined)
  r.result('main','Bash',nested,false,"src/texture_gen.h:68:12: error: use of undeclared identifier 'write_png'",null,'')
  editHeader(r,join(root,'grass-tool/src/texture_gen.h'))
  const hold=r.before('Bash',bare)
  assert.match(hold,/재실행 보류/)
  r.result('main','Bash',bare,false,hold,undefined,'')
  assert.equal(r.stopped,'')
  assert.equal(r.before('Bash',nested),undefined)
  assert.match(r.latest,/재검증 2\/3/)
  r.result('main','Bash',nested,true,'Built: grass_shading_tool',{exitCode:0},'')
  assert.deepEqual(r.unverified(),[])
  assert.match(r.latest,/복구 확인/)
})
test('failed, unrelated and unchanged edits do not refresh the build or bypass the repeat guard',t=>{
  const {r}=make(t)
  for(let i=0;i<2;i++)r.result('main','Bash',buildCmd,false,cppError,null,'')
  editHeader(r,'grass-tool/src/other.h')
  editHeader(r,'cave-tool/src/texture_gen.h')
  editHeader(r,undefined,false)
  r.result('main','Write',{file_path:'grass-tool/src/texture_gen.h',content:'same'},true,'',{originalFile:'same'},'')
  assert.match(r.before('Bash',{command:'cd grass-tool && make 2>&1'}),/보류/)
  assert.match(r.before('Bash',buildCmd),/중단/)
})
test('bounded corrected builds do not bypass an explicit ban, authorization failure or install restrictions',t=>{
  const {r}=make(t)
  for(let n=0;n<4;n++){
    assert.equal(r.before('Bash',buildCmd),undefined)
    r.result('main','Bash',buildCmd,false,cppError,null,'')
    editHeader(r)
  }
  assert.match(r.before('Bash',buildCmd),/재검증 3회 소진/)
  for(const [cmd,err,allow] of [['make -C grass-tool',cppError,false],['make -C grass-tool','EACCES',true],['make -C grass-tool install',cppError,true]]){
    const other=new MainRecovery({root:make(t).root,channel:'',allowReplay:allow,send:()=>{}})
    other.result('main','Bash',{command:cmd},false,err,null,'')
    editHeader(other)
    assert.match(other.before('Bash',{command:cmd}),/반복 금지/)
  }
})
test('directory and target distinctions survive recovery and unrelated successes',t=>{
  const {r}=make(t)
  r.result('main','Bash',buildCmd,false,cppError,null,'')
  r.result('main','Bash',bare,false,noMakefile,null,'')
  for(const command of ['make -C cave-tool','make -C grass-tool all','make -C grass-tool && echo done']){
    r.result('main','Bash',{command},true,'',null,'')
    assert.equal(r.unverified().length,2)
  }
  r.result('main','Bash',{command:'cd "grass-tool" && make'},true,'',null,'')
  assert.deepEqual(r.unverified(),[])
  r.result('main','Bash',bare,false,noMakefile,null,'')
  r.result('main','Bash',buildCmd,true,'',null,'')
  assert.deepEqual(r.unverified(),[])
  assert.equal(reasonOf('foo.cpp:4:3: error: expected expression'),'컴파일 오류')
  assert.equal(reasonOf('Undefined symbols for architecture arm64:'),'링크 오류')
})
test('a mismatched Edit string is not a missing file and does not block other edits of that file',t=>{
  const {r}=make(t)
  const miss=s=>'<tool_use_error>String to replace not found in file.\nString: '+s+'</tool_use_error>'
  assert.equal(reasonOf(miss('<svg>')),'편집 문자열 불일치')
  assert.equal(reasonOf(miss('permission denied')),'편집 문자열 불일치')
  const edit=old_string=>({file_path:'index.html',old_string,new_string:'x'})
  r.result('main','Edit',edit('a'),false,miss('a'),null,'Edit · 편집 문자열 불일치')
  r.result('main','Edit',edit('a'),false,miss('a'),null,'Edit · 편집 문자열 불일치')
  assert.match(r.before('Edit',edit('a')),/해당 호출 중단/)
  assert.equal(r.before('Edit',edit('b')),undefined)
  assert.equal(r.ownerActions().length,1)
  r.result('main','Edit',edit('b'),true,'',null,'')
  assert.deepEqual(r.ownerActions(),[])
  assert.equal(r.before('Edit',edit('a')),undefined)
})
