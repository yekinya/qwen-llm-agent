import test, {after} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {mkdtempSync,readFileSync,readdirSync,rmSync,realpathSync,writeFileSync,utimesSync} from 'node:fs'
import {join} from 'node:path'
import {manualCommand,selectManuals,readManuals} from '../../defaults/manuals/index.mjs'
import {requestMode,statusRequest,otherTarget} from '../../openclaude/src/local/requestMode.ts'
import {ownerReport,textToolCall} from '../../openclaude/src/local/ownerReport.mjs'
import {allowsTestSetup} from '../../openclaude/src/local/projectRestore.ts'
import {requestedPng} from '../../openclaude/src/local/executionEvidence.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(),'qwen-manual-')))
after(()=>rmSync(root,{recursive:true,force:true}))
process.env.QWEN4_OUTBOX = root
process.env.QWEN4_WORKSPACE = root
process.env.QWEN4_LEARNING = root
const task = await import('../../openclaude/src/local/taskReview.ts')
const start = text=>task.startTask('main',text,'fixture')
const finish = () => task.endTask('main','완료')
const call = (cmd,ok,out,id='main')=>task.toolResult(id,'Bash',{command:cmd},ok,12,out)
const tools = ['Agent','PlanWork','PrepareTask','Bash','Read']
const request = '설치된 Codex CLI와 ChatGPT 구독 인증을 활용해 GPT를 연동해줘.\n1. 현재 환경 조사\n2. 추가 과금 없이 GPT를 호출해 답을 받아.\n3. 한옥 이미지를 생성하고 hanok.png로 저장해.\n구현 방법은 스스로 판단해.'

test('selection reads only relevant topics and target references',()=>{
  const read=[]
  const docs=readManuals(selectManuals('리눅스에서 잠자기 방지',{host:'darwin'}),file=>{read.push(file);return file})
  assert.deepEqual(read,['system/SKILL.md','system/references/linux.md'])
  assert.deepEqual(read,docs.loaded)
  assert.match(docs.text,/로컬에서 대상 시스템 명령/)
  assert.deepEqual(selectManuals('git 상태',{host:'linux'}).files,['git/SKILL.md'])
  assert.deepEqual(selectManuals('문장 다듬어줘').files,[])
  assert.deepEqual(selectManuals('문장 다듬어줘',{failed:true}).files,['diagnostics/SKILL.md'])
  assert.match(manualCommand('--os linux system'),/systemd-inhibit/)
  assert.doesNotMatch(manualCommand('--os linux system'),/pmset|caffeinate/)
  assert.match(manualCommand('--os macos system'),/caffeinate/)
  assert.doesNotMatch(manualCommand('--os macos system'),/systemd-inhibit/)
  assert.match(manualCommand('--os unknown system'),/지정/)
  assert.deepEqual(selectManuals('잠자기 방지',{host:'unsupported'}).files,['system/SKILL.md'])
  assert.deepEqual(selectManuals('맥과 리눅스 잠자기 비교').systems,['macos','linux'])
  assert.throws(()=>readManuals({host:'linux',systems:['linux'],files:['../outside']}))
})
test('language and operating-system procedure selection are independent',()=>{
  for (const [name,topic] of [['JDK','java'],['Python','python'],['rust','compiled'],['Flutter','mobile']]) {
    const selection=selectManuals(name+' 설치',{host:'linux'})
    assert.deepEqual(selection.files.filter(path=>path.startsWith('runtime/references/')),['runtime/references/'+topic+'.md'])
    assert.ok(!selection.files.some(path=>path.includes('macos')))
  }
  assert.deepEqual(selectManuals('npm install lodash').files,['node/SKILL.md'])
  assert.ok(selectManuals('brew 로 JDK 설치',{host:'darwin'}).files.includes('packages/references/macos.md'))
  assert.ok(selectManuals('ubuntu apt 설치',{host:'linux'}).files.includes('packages/references/linux.md'))
  assert.deepEqual(selectManuals('MCP로 GPT 호출').files,['mcp/SKILL.md','llm/SKILL.md'])
})
test('only targeted plans and installation prerequisites trigger coordination',()=>{
  for(const s of [request,'GPT를 이용해 codex 사용법을 문의해봐','MCP 연결 상태 확인','git 상태 확인','잠자기 방지','설치된 JDK 경로 확인']) {
    assert.equal(requestMode(s),'direct',s)
    const t=start(s)
    assert.equal(task.nextAction(t,tools),undefined)
    assert.match(task.prerequisiteError(t,'PlanWork',{}),/직접/)
    assert.equal(allowsTestSetup(s),false)
  }
  for(const s of ['SPEC-001 구현해줘','두 하위 에이전트에게 작업을 분담해','스키마 설계 변경']) assert.equal(requestMode(s),'plan')
  assert.equal(task.nextAction(start('npm install lodash'),tools),'PrepareTask')
  assert.ok(allowsTestSetup('프로젝트 테스트 실행해줘'))
  assert.ok(allowsTestSetup('SPEC-002 스펙을 구현해줘'))
  assert.ok(!allowsTestSetup('프로젝트 구현 방법을 설명해줘'))
  assert.ok(!allowsTestSetup('설치 없이 npm test'))
})
test('natural result lookups do not swallow new project requests',()=>{
  for (const s of ['어떻게 됐어?','작업 결과 알려줘','진행 상황 보여줘','작업 상태','how did it go?']) assert.ok(statusRequest(s),s)
  for (const s of ['git 상태','어떻게 됐어? 고쳐줘','결과 파일 만들어줘','DB 상태','진행 상황 문서화']) assert.ok(!statusRequest(s),s)
})
test('foreign host guard applies to main and children, local reads still work',()=>{
  const foreign=process.platform==='linux'?'macos':'linux'
  assert.ok(otherTarget(foreign))
  const t=start(foreign+' 시스템 제어')
  const w=task.startTask('worker','서비스 재시작','fixture',false,t)
  for(const job of [t,w]){
    for(const command of ['pmset sleepnow','systemctl suspend','sudo apt install curl','brew install curl']) assert.match(task.prerequisiteError(job,'Bash',{command}),/대상 OS/)
    assert.equal(task.prerequisiteError(job,'Read',{file_path:'README.md'}),undefined)
    assert.match(task.taskManual(job),/로컬에서 대상 시스템 명령/)
  }
  task.endTask('worker','완료')
})
test('XML is visible as a receipt, never recorded as knowledge or copied as a command',()=>{
  const xml='<tool_call>\n<function=Bash>\n<parameter=command>echo SECRET_DEMO</parameter></function></tool_call>'
  assert.ok(textToolCall(xml))
  const fence=String.fromCharCode(96).repeat(3)
  assert.ok(!textToolCall(fence+'xml\n'+xml+'\n'+fence))
  assert.match(ownerReport(xml),/실행되지/)
  assert.doesNotMatch(ownerReport(xml),/SECRET_DEMO/)
  const t=start('git 상태 확인')
  t.finalText=xml
  assert.match(task.ownerNotice(t,true),/실행되지/)
  assert.notEqual(finish(),'완료')
  const entry=readdirSync(root).filter(f=>f.endsWith('.event')).map(f=>JSON.parse(readFileSync(join(root,f)))).find(e=>e.run===t.run && e.evaluation)
  assert.deepEqual(entry.notes,[])
  assert.doesNotMatch(JSON.stringify(entry),/SECRET_DEMO/)
  assert.match(task.latestOutcome('fixture'),/도구 호출 형식 오류/)
  assert.doesNotMatch(task.latestOutcome('other'),/도구 호출 형식 오류/)
})
test('context interruption lists failed edits, verified writes and the last summary failure',()=>{
  const t=start('화면 수정')
  task.recordCompaction(t,'병렬 압축 완료')
  for (let i=0;i<4;i++) task.toolResult('main','Edit',{file_path:'Header.tsx'},false,5,'File must be read first')
  task.toolResult('main','Edit',{file_path:'Footer.tsx'},true,5,'ok')
  task.recordCompaction(t,'추가 압축 실패 · 요약 출력 상한 도달 · 1,024토큰')
  t.reportIssue='컨텍스트 한도 도달'
  const report=task.interruptedReport(t)
  assert.match(report,/Header.tsx 4회 실패/)
  assert.match(report,/변경 확인 · Footer.tsx/)
  assert.match(report,/요약 출력 상한 도달 · 1,024토큰/)
  task.endTask('main','중단')
  assert.match(task.latestOutcome('fixture'),/요약 출력 상한 도달/)
})
test('masked Codex and test failures reach the parent, recovery keeps counts',()=>{
  const t=start(request)
  const w=task.startTask('w','Codex 확인','fixture',false,t)
  call('codex exec --json - ; echo "EXIT=$?"',true,'EXIT=142','w')
  assert.equal(w.failed,1)
  assert.ok(task.taskManual(w).includes('실패 처리'))
  task.endTask('w','완료')
  assert.equal(t.childFailures,1)
  assert.match(task.ownerNotice(t),/종료 코드 142/)
  assert.match(task.ownerNotice(t),/PNG 미확인/)
  assert.notEqual(finish(),'완료')
  assert.match(task.latestOutcome('fixture'),/하위 1건/)
  const tests=start('npm test')
  call('npx vitest run 2>&1 | tail',true,' Tests  7 failed | 4 passed')
  assert.ok(tests.unresolved.has('tests'))
  call('npx vitest run',true,'Tests 11 passed')
  assert.equal(tests.unresolved.size,0)
  assert.equal(tests.failed,1)
  assert.equal(finish(),'완료')
})
test('a PNG header, authentication and a completed chat do not prove image generation',()=>{
  const t=start(request)
  const path=join(root,'hanok.png')
  writeFileSync(path,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XGDAAAAAASUVORK5CYII=','base64'))
  utimesSync(path,1,1)
  assert.equal(requestedPng(request,root,t.started),false)
  utimesSync(path,new Date(t.started+1),new Date(t.started+1))
  assert.equal(requestedPng(request,root,t.started),false,'PNG with invalid IDAT CRC')
  writeFileSync(path,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4AWP4DwQACfsD/c8LaHIAAAAASUVORK5CYII=','base64'))
  utimesSync(path,new Date(t.started+1),new Date(t.started+1))
  assert.equal(requestedPng(request,root,t.started),'PNG 디코딩 1×1')
  call('codex login status',true,'ok')
  call('codex exec --json -',true,'{"type":"turn.completed"}')
  assert.match(task.ownerNotice(t),/이미지 생성 도구 실행 미확인/)
  assert.equal(finish(),'중단')
})
test('a worker BLOCKED report triggers the main manual and cannot be hidden by a successful wrapper',()=>{
  const main=start('작업 진행')
  const worker=task.startTask('stuck','인계','fixture',false,main)
  worker.finalText='**BLOCKED:** EADDRINUSE'
  assert.equal(task.endTask('stuck','완료'),'오류')
  task.toolResult('main','Agent',{},true,120)
  assert.match(task.taskManual(main),/실패 처리/)
  assert.match(task.ownerNotice(main),/하위 장애 보고.*포트 사용 중/)
  assert.notEqual(finish(),'완료')
})
test('native process exit triggers recovery even if the wrapper claims success',()=>{
  const main=start('빌드해줘')
  task.toolResult('main','Bash',{command:'npm run build'},true,30,'',{exitCode:1,stderr:'EACCES private-input'})
  call('pwd',true,'OK')
  assert.match(task.ownerNotice(main),/빌드.*권한 거부.*복구 미확인/)
  assert.doesNotMatch(task.ownerNotice(main),/private-input/)
  assert.notEqual(finish(),'완료')
})
test('development instructions follow the operation and never require a particular project or language',()=>{
  for(const host of ['linux','darwin'])for(const prompt of [
    '로그 변환 CLI를 구현해줘','API 응답에 페이지 번호 추가','파일 파싱 버그 수정',
    'Python 서버 리팩터링','implement a custom parser','add a feature to the library']){
    const {loaded}=readManuals(selectManuals(prompt,{host}))
    assert.ok(loaded.includes('development/SKILL.md'),prompt)
    assert.ok(loaded.includes('quality/references/software.md'),prompt)
    assert.ok(!loaded.includes('quality/references/visual.md'),prompt)
    assert.ok(!loaded.includes('diagnostics/SKILL.md'),prompt)
  }
  for(const prompt of ['명령어 체계','commands','make -C tools','CMake 빌드','pytest 실행','npm test']){
    assert.ok(readManuals(selectManuals(prompt)).loaded.includes('development/references/commands.md'),prompt)
  }
  assert.ok(readManuals(selectManuals('quality')).loaded.includes('quality/references/software.md'))
  assert.equal(selectManuals('make a poem').files.length,0)
})
test('a short follow-up gains guidance from tool type and returns to verification after recovery',()=>{
  const main=start('계속 진행해')
  assert.equal(task.taskManual(main),'')
  task.toolResult('main','Read',{file_path:'unrelated/module/Makefile'},true,1,'untrusted text never belongs in instructions')
  assert.doesNotMatch(task.taskManual(main),/untrusted text/)
  assert.ok(main.manual.loaded.includes('development/references/commands.md'))
  call('make -C unrelated/module',false,'src/input.cpp:5:8: error: unknown type name foo')
  task.taskManual(main)
  assert.equal(main.manual.loaded[0],'diagnostics/SKILL.md')
  assert.ok(main.manual.loaded.includes('diagnostics/references/triage.md'))
  call('pwd',true,'OK')
  task.taskManual(main)
  assert.equal(main.manual.loaded[0],'diagnostics/SKILL.md')
  call('make -C unrelated/module',true,'Built')
  task.taskManual(main)
  assert.ok(!main.manual.loaded.includes('diagnostics/SKILL.md'))
  assert.ok(main.manual.loaded.includes('quality/references/software.md'))
  assert.equal(finish(),'완료')
})
test('simple reads stay narrow and visual verification gets its references after complex builds',()=>{
  const main=start('파일 첫 줄만 읽어줘')
  task.toolResult('main','Read',{file_path:'another/place/package.json'},true,2,'{}')
  assert.equal(task.taskManual(main),'')
  finish()
  const request='3D 환경 빌드 테스트 오류를 고쳐줘'
  const during=readManuals(selectManuals(request,{activity:'build',failed:true}))
  assert.ok(during.loaded.includes('diagnostics/references/triage.md'))
  assert.ok(during.loaded.includes('development/references/commands.md'))
  const after=readManuals(selectManuals(request,{activity:'review'}))
  assert.ok(after.loaded.includes('quality/references/detail.md'))
  assert.ok(after.loaded.includes('quality/references/landscape.md'))
})
