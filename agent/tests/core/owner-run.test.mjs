import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-owner-run-')))
process.on('exit',()=>rmSync(root,{recursive:true,force:true}))
// The key is handed over in a file. Reading it must also remove it.
const keyFile=join(root,'owner-run.key')
writeFileSync(keyFile,'k'.repeat(43))
Object.assign(process.env,{QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root,QWEN4_LEARNING:root,
  QWEN4_RUN_KEY_FILE:keyFile,QWEN4_CATALOG_ENDPOINT:'http://127.0.0.1:9/catalog-key'})
const run=await import('../../openclaude/src/local/ownerRun.ts')
const task=await import('../../openclaude/src/local/taskReview.ts')

test('the owner-run key is read once, deleted, and kept out of the environment',()=>{
  assert.equal(run.ownerRunAvailable(),true)
  assert.ok(!existsSync(keyFile))
  assert.equal(process.env.QWEN4_RUN_KEY_FILE,undefined)
})

test('only a failure the sandbox caused is offered to the owner',()=>{
  assert.equal(run.sandboxStopped(1,'rm: /Users/a/doc.txt: Operation not permitted'),true)
  assert.equal(run.sandboxStopped(1,'npm error code EPERM'),true)
  assert.equal(run.sandboxStopped(134,'FATAL:mach_port_rendezvous_mac.cc(159)] Check failed'),true)
  assert.equal(run.sandboxStopped(0,'Operation not permitted'),false)
  assert.equal(run.sandboxStopped(1,'SyntaxError: Unexpected token'),false)
  assert.equal(run.sandboxStopped(127,'command not found: foo'),false)
})

test('an install outside the plan becomes an owner approval when an owner is present',()=>{
  const t=task.startTask('main','대시보드 페이지를 만들어줘','o1')
  t.plan={setup:true}
  const input={command:'npm install chart.js'}
  // Nobody to ask: the refusal stays.
  assert.match(task.prerequisiteError(t,'Bash',input),/오너의 설치 요청/)
  assert.equal(task.installApproval('npm install chart.js'),undefined)
  // An owner is present: no refusal, and the permission check asks about this exact command once.
  assert.equal(task.prerequisiteError(t,'Bash',input,true),undefined)
  assert.equal(task.installApproval('npm install other'),undefined)
  assert.equal(task.installApproval(' npm install chart.js '),task.installAskReason)
  assert.equal(task.installApproval('npm install chart.js'),undefined)
  // A command that is not an install is not handed over.
  assert.equal(task.prerequisiteError(t,'Bash',{command:'npm test'},true),undefined)
  assert.equal(task.installApproval('npm test'),undefined)
})

const python='/Library/Developer/CommandLineTools/usr/bin/python3'
function host(data,extra=''){
  const log=join(root,'owner-runs.jsonl')
  const script=`
import sys, json, threading, os
sys.path.insert(0, ${JSON.stringify(join(agent,'catalog'))})
import bridge
class S: pass
s=S(); s.running=threading.Lock(); s.run_env={'PATH':'/usr/bin:/bin','HOME':${JSON.stringify(root)}}; s.run_log=${JSON.stringify(log)}
${extra}
try: print(json.dumps(bridge.run_outside(s, json.loads(sys.argv[1]))))
except ValueError: print(json.dumps({'invalid':True}))
`
  const r=spawnSync(python,['-IB','-c',script,JSON.stringify(data)],{encoding:'utf8',timeout:30000})
  assert.equal(r.status,0,r.stderr)
  return JSON.parse(r.stdout)
}

test('the host runs one approved command, records it, and refuses the vault and the keychain',{skip:process.platform!=='darwin'},()=>{
  const ok=host({command:'echo out; echo err >&2; exit 3',cwd:root})
  assert.deepEqual(ok,{code:3,timedOut:false,stdout:'out\n',stderr:'err\n'})
  const record=JSON.parse(readFileSync(join(root,'owner-runs.jsonl'),'utf8').trim().split('\n').pop())
  assert.equal(record.command,'echo out; echo err >&2; exit 3')
  assert.equal(record.code,3)
  // Session variables do not reach the command: it runs like the owner's terminal.
  assert.equal(host({command:'echo "[$QWEN4_SANDBOX_MODE]"',cwd:root}).stdout,'[]\n')
  assert.match(host({command:'cat ~/.qwen4-private/vault.db',cwd:root}).refused,/보관소/)
  assert.match(host({command:'security find-generic-password -s x -w',cwd:root}).refused,/키체인/)
  for(const bad of [{command:'',cwd:root},{command:'ls',cwd:'relative'},{command:'ls',cwd:join(root,'missing')},
      {command:'ls',cwd:root,timeout:0},{command:'ls',cwd:root,timeout:601},{command:'ls',cwd:root,shell:'zsh'},{command:'x'.repeat(8001),cwd:root}])
    assert.deepEqual(host(bad),{invalid:true})
  const slow=host({command:'sleep 20; echo late',cwd:root,timeout:1})
  assert.equal(slow.timedOut,true)
  assert.equal(slow.stdout,'')
  // One approved command at a time.
  assert.match(host({command:'ls',cwd:root},'s.running.acquire()').refused,/실행 중/)
})

test('/yolo answers questions with the recommended option and installs with yes, but not everything',async()=>{
  const {setYolo,yolo,removesFiles}=await import('../../openclaude/src/local/yolo.ts')
  const {catalogChoice,selectChoice,sourceChoice}=await import('../../openclaude/src/local/installChoice.ts')
  assert.equal(yolo(),false)
  // Off: an interactive session shows the question.
  const game=task.startTask('main','간단한 게임 만들어줘','y1')
  const q=task.coordinationCall(game,'AskUserQuestion',[],'').input.questions[0]
  assert.equal(task.decisionAnswers('main',[q]),undefined)
  setYolo(true)
  try{
    assert.deepEqual(task.decisionAnswers('main',[q]),{[q.question]:'HTML5 Canvas 2D (권장)'})
    // An install the harness planned goes ahead.
    const install=task.startTask('main','three 패키지를 설치해줘','y2')
    install.plan={choice:selectChoice(['three'])}
    const s=install.plan.choice.question
    assert.deepEqual(task.decisionAnswers('main',[s]),{[s.question]:'설치 진행 (권장)'})
    // A skill the owner asked for is searched and installed. A blocked item has no forward option.
    install.plan={choice:sourceChoice('context7','원본 미등록',true)}
    assert.deepEqual(task.decisionAnswers('main',[install.plan.choice.question]),{[install.plan.choice.question.question]:'검색 후 설치'})
    install.plan={choice:sourceChoice('ffmpeg','설치 불가',false)}
    assert.equal(task.decisionAnswers('main',[install.plan.choice.question]),undefined)
    // Unverified skill candidates are a choice between sources, not a yes.
    install.plan={choice:catalogChoice('pdf','pdf',[{kind:'skill',id:'a/pdf',origin:'skills.sh',ref:'main',name:'pdf'},{kind:'skill',id:'b/pdf',origin:'skills.sh',ref:'main',name:'pdf'}])}
    assert.equal(task.decisionAnswers('main',[install.plan.choice.question]),undefined)
  }finally{setYolo(false)}
  for(const command of ['rm -rf ~/Documents/x','cd /tmp && mv ~/a.txt .','sudo rm /etc/hosts','find ~ -name "*.log" -delete','git clean -fdx',
      'python3 -c "import shutil; shutil.rmtree(\'/Users/x/Documents\')"','rsync -a --delete a/ b/'])
    assert.equal(removesFiles(command),true,command)
  for(const command of ['echo hello > ~/note.txt','npm install -g typescript','brew install ffmpeg','cp a.txt ~/b.txt','git config --global user.name x','mkdir -p ~/out/format'])
    assert.equal(removesFiles(command),false,command)
})

test('a flow that names an unstored login is recognised, and a short request to store one opens /login',async()=>{
  const {missingLogins,loginAlias,loginRequest}=await import('../../openclaude/src/local/ownerRun.ts')
  const output='브라우저 흐름 실패 · 0/4단계\n오류 · 보관된 로그인 없음 · admin · 오너가 이 세션에서 /login admin 을 입력하거나 …\nexit=1'
  assert.deepEqual(missingLogins(output),['admin'])
  assert.deepEqual(missingLogins('브라우저 흐름 통과 · 12/12단계'),[])
  assert.deepEqual(missingLogins('보관된 로그인 없음 · ../x · '),[])
  assert.ok(loginAlias.test('admin')&&!loginAlias.test('1a')&&!loginAlias.test('a b'))
  assert.equal(loginRequest('로그인 등록'),'/login')
  assert.equal(loginRequest('admin 로그인 정보 보관해줘'),'/login admin')
  assert.equal(loginRequest('테스트 계정 등록해줘.'),'/login')
  for(const text of ['로그인 정보 저장 기능을 만들어줘','로그인 페이지 디자인','관리자 페이지 로그인 테스트 해줘','회원 계정 등록 API 구현해'])
    assert.equal(loginRequest(text),undefined,text)
})
