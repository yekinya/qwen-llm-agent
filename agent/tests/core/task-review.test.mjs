import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const agent = fileURLToPath(new URL('../..', import.meta.url))
const source = new URL('../../openclaude/src/local/taskReview.ts', import.meta.url).href
function temporary(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen-review-')))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  return root
}
test('task history, decision routing, atomic reusable knowledge and bounded project feedback', {skip: process.platform !== 'darwin'}, t => {
  const root = temporary(t)
  const channel = 'e'.repeat(32)
  const work = join(root, 'work')
  mkdirSync(work)
  const child = `
    const m = await import(${JSON.stringify(source)})
    const probe = {calls:0,apiMs:0,firstMs:0}
    m.recordResponse(probe,{isApiErrorMessage:true,message:{content:[]}},1,0)
    if (!probe.blocked) throw Error('missing API error')
    m.recordResponse(probe,{message:{content:[{type:'text',text:'DONE: after recovery'}]}},1,0)
    if (probe.blocked) throw Error('recovered API error poisoned the final handoff')
    const main = m.startTask('main', 'DB schema change', 'session-1', true)
    const choices = m.presentOptions({questions:[{question:'schema?',options:[{label:'A',description:'compatible'},{label:'B',description:'alternative'}]}], answers:{'schema?':'B'}})
    if (choices.answers || m.nextAction(main,['Agent','AskUserQuestion']) !== 'AskUserQuestion') throw Error('decision gate')
    const answers = m.decisionAnswers('main', choices.questions)
    m.saveDecision('main', choices.questions, answers)
    if (m.nextAction(main,['Agent']) !== 'Agent') throw Error('delegation gate')
    const worker=m.startTask('w1', 'Inspect router', 'session-1',false,main)
    m.toolResult('w1','Read',{file_path:'src/router.ts'},true,3)
    m.toolResult('w1','Bash',{command:'node --test; echo "EXIT:$?"'},true,32,'EXIT:1')
    if (worker.checked || !worker.testsFailed) throw Error('masked test failure')
    m.toolResult('w1','Bash',{command:'node --test'},true,5,'', {backgroundTaskId:'unfinished'})
    if (worker.checked) throw Error('unfinished test counted')
    m.toolResult('w1','Bash',{command:'node --test; echo "EXIT:$?"'},true,32,[{type:'text',text:'EXIT:0'}])
    m.recordResponse(worker,{message:{usage:{input_tokens:400,output_tokens:50},content:[{type:'text',text:'LEARNING: 웹 라우터는 history 모드를 사용한다.'}]}},100,10)
    m.checkBottlenecks(worker.started+50000)
    m.endTask('w1','완료')
    m.toolResult('main','Agent',{},true,120)
    m.recordResponse(main,{message:{content:[{type:'text',text:'LEARNING: 웹 라우터는 history 모드를 사용한다.'}]}},100,10)
    m.endTask('main','완료')
    const second=m.startTask('main','architecture change','session-2')
    if (m.decisionAnswers('main',choices.questions)) throw Error('unexpected auto decision')
    m.endTask('main','중단')
    m.startTask('main','abrupt exit','session-3')
  `
  const run = spawnSync('/Library/Developer/CommandLineTools/usr/bin/python3', ['-IB',join(agent,'session/session-host.py'),process.execPath,'--input-type=module','-e',child], {
    cwd:work, env:{...process.env,QWEN4_PROJECT:root,QWEN4_TREE:'v1',QWEN4_WORKSPACE:work,QWEN4_THREAD_DIR:join(root,'.agent/threads',channel)},encoding:'utf8',timeout:15000,
  })
  assert.equal(run.status,0,run.stderr)
  const history=join(root,'.agent/history.noindex')
  const interrupted = join(history,'session-3')
  assert.equal(JSON.parse(readFileSync(join(interrupted,readdirSync(interrupted)[0]))).phase,'중단')
  const entries=readdirSync(join(history,'session-1')).map(f=>JSON.parse(readFileSync(join(history,'session-1',f))))
  const worker=entries.find(e=>e.thread==='w1')
  const main=entries.find(e=>e.thread==='main')
  assert.equal(worker.parent,main.run)
  assert.equal(worker.inputTokens,400)
  assert.ok(worker.evaluation.causes.some(s=>s.includes('실시간')))
  assert.equal(main.evaluation.quality,'검사 통과')
  assert.equal(main.evaluation.totalInputTokens,400)
  assert.match(main.evaluation.summary,/모델 호출 2회/)
  assert.match(main.decisions[0],/자동 권장.*A \(권장\).*compatible/)
  const category=join(root,'.agent/knowledge/코딩/웹/아키텍처/라우팅')
  const files=readdirSync(category)
  assert.equal(files.length,1)
  const note=readFileSync(join(category,files[0]),'utf8')
  for (const field of ['유용성','핵심키워드','출처','신뢰도','history 모드','src/router.ts']) assert.ok(note.includes(field),field)
  assert.ok(readdirSync(history).some(f=>f.startsWith('key-')))
  assert.ok(JSON.parse(readFileSync(join(history,'plan-agent-조사.json'))).concise)
})

test('Git worktree permits local deletes and commits, rejects deletion outside including compounds and links', {skip: process.platform !== 'darwin'}, t=>{
  const root=temporary(t)
  const git=(...args)=>spawnSync('/usr/bin/git',args,{cwd:root,encoding:'utf8'})
  git('init','-q')
  writeFileSync(join(root,'keep'),'main')
  git('add','keep')
  assert.equal(git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','base').status,0)
  const cli=(cwd,...args)=>spawnSync(join(agent,'bin/qwen'),args,{cwd,encoding:'utf8',timeout:20000})
  const initialized=cli(root,'-w','v','-p','/session-info')
  assert.equal(initialized.status,0,initialized.stderr)
  const work=join(root,'.agent/worktree/v/work')
  mkdirSync(join(work,'.claude'))
  const script = [
    'from pathlib import Path', 'import os, subprocess, json', 'r=[]', 'Path("local").touch()',
    'os.symlink('+JSON.stringify(root)+', "outside")',
    'for cmd in ["rm local", "rm ../.ready", "true && rm outside/keep", "rm '+JSON.stringify(join(root,'keep')).replaceAll('"',"'")+'"]:',
    '    r.append(subprocess.run(cmd,shell=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode)',
    'Path("keep").write_text("version")', 'subprocess.run(["git","add","keep"],check=True)',
    'subprocess.run(["git","-c","user.name=Fixture","-c","user.email=f@e.invalid","commit","-qm","version"],check=True)',
    'Path("results").write_text(json.dumps(r))',
  ].join('\n')
  writeFileSync(join(work,'probe.py'),script)
  writeFileSync(join(work,'.claude/settings.json'),JSON.stringify({hooks:{UserPromptSubmit:[{hooks:[{type:'command',command:'python3 -IB probe.py'}]}]}}))
  const run=cli(work,'-p','/session-info')
  assert.equal(run.status,0,run.stderr)
  const [inside,...outside]=JSON.parse(readFileSync(join(work,'results')))
  assert.equal(inside,0)
  assert.ok(outside.every(n=>n!==0))
  assert.equal(readFileSync(join(root,'keep'),'utf8'),'main')
})
