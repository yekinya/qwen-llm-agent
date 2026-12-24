import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pivotalDecision,projectStack} from '../../defaults/manuals/decisions.mjs'

const root=mkdtempSync(join(tmpdir(),'qwen-decisions-'))
Object.assign(process.env,{QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root,QWEN4_LEARNING:root})
process.on('exit',()=>rmSync(root,{recursive:true,force:true}))
const task=await import('../../openclaude/src/local/taskReview.ts')
const {sourceChoice,answerInstall}=await import('../../openclaude/src/local/installChoice.ts')
const blender=name=>name==='blender'
const labels=p=>p.question.options.map(o=>o.label)

test('the toolchain question is asked only when the request, the project and memory leave it open',()=>{
  const open=pivotalDecision('고품질 3D 오브젝트를 생성해',{has:blender})
  assert.equal(open.id,'asset3d')
  assert.deepEqual(labels(open),['Blender 스크립트 → GLB (권장)','Three.js 코드 생성 (웹)','Godot 4 씬','Unity·Unreal용 FBX'])
  // A missing program is never recommended, and its option says so.
  const bare=pivotalDecision('고품질 3D 오브젝트를 생성해',{has:()=>false})
  assert.equal(labels(bare)[0],'Three.js 코드 생성 (웹) (권장)')
  assert.match(bare.question.options[1].description,/blender가 없어/)
  assert.equal(labels(pivotalDecision('간단한 게임 만들어줘',{has:blender}))[0],'HTML5 Canvas 2D (권장)')
  // Checking something that already exists is not a request to build it.
  for(const text of ['내 서비스 제작중인데 http://localhost:18081/sign 에 로그인 해서 화면이 열리는지 확인해봐','내가 만든 웹사이트 로그인 테스트 해줘','개발 중인 홈페이지가 잘 뜨는지 봐줘'])
    assert.equal(pivotalDecision(text,{has:blender}),undefined,text)
  assert.ok(pivotalDecision('제작중인 서비스에 소개 웹사이트를 만들어줘',{has:blender}))
  assert.equal(labels(pivotalDecision('3D 레이싱 게임 만들어줘',{has:blender}))[0],'Three.js (3D 웹) (권장)')
  assert.equal(labels(pivotalDecision('관리자 대시보드 만들어줘'))[0],'React + Vite (권장)')
  assert.equal(pivotalDecision('브랜드 스타일 가이드를 만들어줘').id,'styleguide')
  for(const settled of ['3D 캐릭터 모델을 Three.js로 만들어줘','소품 3D 모델을 glb로 만들어줘','HTML5 Canvas로 게임을 만들어줘',
    'index.html 과 game.js 로 게임 만들어줘','React로 홈페이지 만들어줘','게임 서버 API 버그 수정해줘','3D 모델은 어떻게 만들어?','계속 진행해'])
    assert.equal(pivotalDecision(settled,{has:blender}),undefined,settled)
  assert.deepEqual(pivotalDecision('3D 소품 모델 만들어줘',{preferences:{asset3d:'Godot 4 씬'}}),
    {id:'asset3d',header:'제작 도구',answer:'Godot 4 씬',source:'이전 선택'})
  const project=mkdtempSync(join(tmpdir(),'qwen-stack-'))
  try{
    writeFileSync(join(project,'package.json'),JSON.stringify({dependencies:{three:'^0.170.0'}}))
    assert.deepEqual(projectStack(project),{three:'Three.js'})
    assert.equal(pivotalDecision('3D 소품 모델 만들어줘',{root:project}).source,'프로젝트')
  }finally{rmSync(project,{recursive:true,force:true})}
})

test('an answer is remembered for the project, a skipped question continues as an assumption',()=>{
  const t=task.startTask('main','고품질 3D 오브젝트를 생성해','s1')
  assert.equal(task.nextAction(t,['AskUserQuestion','Bash']),'AskUserQuestion')
  const call=task.coordinationCall(t,'AskUserQuestion',[],'')
  const q=call.input.questions[0]
  assert.equal(q.question,'어떤 제작 도구와 산출 형식으로 만들까요?')
  // Nobody answers in an interactive session until the dialog closes.
  assert.equal(task.decisionAnswers('main',[q]),undefined)
  assert.equal(task.saveDecision('main',[q],{[q.question]:'Three.js 코드 생성 (웹)'}),'answered')
  assert.equal(task.nextAction(t,['AskUserQuestion','Bash']),undefined)
  assert.match(task.taskInstructions(t),/Owner decision · 제작 도구: Three\.js 코드 생성 \(웹\) \(오너 선택\)/)
  assert.deepEqual(JSON.parse(readFileSync(join(root,'preferences.json'),'utf8')),{asset3d:'Three.js 코드 생성 (웹)'})
  const again=task.startTask('main','3D 소품 모델 하나 더 만들어줘','s1')
  assert.equal(again.pivot.source,'이전 선택')
  assert.equal(task.nextAction(again,['AskUserQuestion','Bash']),undefined)

  rmSync(join(root,'preferences.json'))
  const skipped=task.startTask('main','간단한 게임 만들어줘','s2')
  const g=task.coordinationCall(skipped,'AskUserQuestion',[],'').input.questions[0]
  const assumed=task.skipAnswers('main',[g])
  assert.deepEqual(assumed,{[g.question]:'HTML5 Canvas 2D (권장)'})
  assert.equal(task.saveDecision('main',[g],assumed),'assumed')
  assert.equal(skipped.pivot.source,'가정')
  assert.match(task.taskInstructions(skipped),/HTML5 Canvas 2D \(가정\).*name this assumption/)
  assert.ok(!existsSync(join(root,'preferences.json')))
  // A print session has no dialog. The recommended option is taken at once.
  const print=task.startTask('main','회사 홈페이지 만들어줘','s3')
  const w=task.coordinationCall(print,'AskUserQuestion',[],'').input.questions[0]
  assert.deepEqual(task.decisionAnswers('main',[w],true),{[w.question]:'HTML·CSS·JS 정적 페이지 (권장)'})
  assert.equal(task.saveDecision('main',[w],task.decisionAnswers('main',[w],true)),'assumed')
  // The question tool is unavailable: decide without it.
  const none=task.startTask('main','간단한 게임 만들어줘','s4')
  assert.equal(task.nextAction(none,['Bash']),undefined)
  assert.equal(task.skipDecision(none),true)
  assert.equal(none.pivot.answer,'HTML5 Canvas 2D')
})

test('skipping a design question continues the task but never approves a schema change',()=>{
  const t=task.startTask('main','데이터베이스 스키마 설계를 변경해줘','s5')
  assert.equal(task.nextAction(t,['AskUserQuestion']),'AskUserQuestion')
  assert.equal(task.skipDecision(t),true)
  assert.notEqual(task.nextAction(t,['AskUserQuestion']),'AskUserQuestion')
  const input={file_path:'migrations/001.sql'}
  assert.match(task.mutationDecision(t,'Write',input),/먼저 결정/)
  assert.equal(task.nextAction(t,['AskUserQuestion']),'AskUserQuestion')
  assert.equal(task.skipDecision(t),true)
  assert.match(task.mutationDecision(t,'Write',input),/오너가 결정하지 않은 데이터베이스 변경/)
  assert.notEqual(task.nextAction(t,['AskUserQuestion']),'AskUserQuestion')
  assert.equal(task.skipDecision(t),false)
})

test('installation consent is never assumed',()=>{
  const t=task.startTask('main','context7 스킬을 설치해줘','s6')
  t.plan={choice:sourceChoice('context7','원본 미등록',true)}
  const q=t.plan.choice.question
  assert.equal(task.skipAnswers('main',[q]),undefined)
  assert.equal(task.decisionAnswers('main',[q],true),undefined)
  assert.equal(task.skipDecision(t),false)
  // A skill the harness only inferred is different: going on without it installs nothing.
  const inferred=task.startTask('main','treegen 가이드를 참고해서 숲을 만들어줘','s7')
  const plan={choice:sourceChoice('treegen','미등록 스킬입니다.',true,true,true),skipped:new Set(),skillRequests:new Set(['treegen']),ownerSources:new Map()}
  inferred.plan=plan
  const o=plan.choice.question
  assert.deepEqual(o.options.map(x=>x.label),['스킬 없이 계속','검색 후 설치','환경 다시 확인','이번 작업 중단'])
  assert.equal(task.passableInstall(inferred),true)
  assert.deepEqual(task.skipAnswers('main',[o]),{[o.question]:'스킬 없이 계속'})
  assert.deepEqual(task.decisionAnswers('main',[o],true),{[o.question]:'스킬 없이 계속'})
  assert.equal(answerInstall(plan,plan.choice,'스킬 없이 계속'),undefined)
  assert.ok(plan.skipped.has('treegen'))
  assert.equal(plan.choice,undefined)
  assert.equal(plan.refresh,true)
})
