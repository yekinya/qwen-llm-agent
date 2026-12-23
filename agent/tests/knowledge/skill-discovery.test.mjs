import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { manualCommand } from '../../defaults/manuals/index.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))

test('skill install guidance appears for an unregistered skill, without asking for a system package',()=>{
  const docs=manualCommand('새 장면을 구현해. 나무도구라는 스킬을 다운받아서 사용해줘')
  assert.match(docs,/스킬 준비/)
  assert.doesNotMatch(docs,/packages\/SKILL.md/)
})

test('compound skill requests, spoken labels and follow-up answers use verified candidates then resume', t=>{
  const root=mkdtempSync(join(tmpdir(),'skill-intent-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const run=spawnSync(join(agent,'bin/bun'),['-e',`
    import assert from 'node:assert/strict'
    import {mock} from 'bun:test'
    import {emptyPlan, inspectPlan, namedSkills, installRequested} from './src/local/prerequisites'
    import {answerInstall, sourceChoice} from './src/local/installChoice'
    import {startTask,saveDecision,nextAction,publishIntake,decisionAnswers} from './src/local/taskReview'
    const row={kind:'skill',name:'treegen',id:'a'.repeat(16),origin:'fixture/treegen',display:'git · fixture/treegen',ref:'b'.repeat(40)}
    let rows=[row], calls=[], registry=[], rule='allow'
    mock.module('./src/commands.js',()=>({clearCommandsCache(){},getSkillToolCommands:async()=>registry,getMcpSkillCommands:()=>[]}))
    const catalog=await import('./src/local/catalog.js')
    const normalizeInstallText=catalog.normalizeInstallText
    let local=[],remote=[]
    mock.module('./src/local/catalog.js',()=>({
      normalizeInstallText, candidates:async(n,filter)=>{
        if(filter[1]){
          calls.push(filter[1]+'/'+n)
          const result=filter[1]==='local'?local:remote
          return {rows:result,selected:result[0]?.id,warnings:[]}
        }
        assert.deepEqual(filter,['skill']);calls.push(n);return {rows,selected:row.id,warnings:[]}
      },
      installCommand:id=>'catalog install '+id,catalogOperations:()=>['git fetch fixture']
    }))
    mock.module('./src/utils/permissions/permissions.js',()=>({getDenyRuleForTool:()=>null,getAskRuleForTool:()=>null,checkRuleBasedPermissions:async()=>({behavior:rule})}))
    mock.module('./src/services/tools/qwenWorkspace.js',()=>({validateQwenWorkspace:()=>null}))
    const ctx={getAppState:()=>({toolPermissionContext:{mode:'default'},mcp:{commands:[]}}),options:{tools:['Bash','Agent','Skill'].map(name=>({name}))},abortController:new AbortController()}
    const make=()=>emptyPlan({outcome:'initial goal',skills:['treegen'],programs:[],tools:[],sources:[]})
    for(const s of ['treegen 스킬을 찾아서 설치후 진행해줘','treegen이란 스킬을 다운받아서 이어서 해','treegen 스킬을 다운받아 줘','download treegen skill','treegen 스킬을 검색해서 설치한 뒤 제작해']){
      assert.deepEqual(namedSkills(s),['treegen'],s)
      assert.ok(installRequested(s,'treegen'),s)
    }
    for(const s of ['treegen 스킬 설치 여부만 확인','treegen 스킬은 설치하지 마','treegen 스킬을 다운받지 마','treegen 스킬을 설치해도 돼?','install helper then use treegen skill','설치하고 진행해야지','treegen 스킬을 찾아서 설치후 진행하지 못하고 멈춰버림'])
      assert.ok(!installRequested(s,'treegen'),s)
    const long='참고 문서 '.repeat(650)+'\\n트리젠이란 스킬을 다운받아서 나무도 더 리얼하게 표현해.'
    const main=startTask('main',long,'check')
    const plan=main.plan=make()
    plan.input.sources.push({name:'treegen',path:'guessed/location'})
    await inspectPlan(plan,long,ctx)
    assert.deepEqual(calls,['treegen'])
    assert.equal(plan.setup,undefined)
    assert.equal(plan.choice.kind,'catalog')
    assert.match(plan.choice.question.question,/트리젠 → treegen/)
    const q=plan.choice.question
    saveDecision('main',[q],{[q.question]:'설치하고 진행해야지'})
    await inspectPlan(plan,long,ctx)
    assert.equal(plan.setup.input.command,'catalog install '+row.id)
    assert.equal(plan.choice,undefined)
    assert.equal(plan.ownerSources.size,0)
    assert.deepEqual(calls,['treegen'])
    plan.tried.add('treegen')
    plan.refresh=true
    registry=[{name:'treegen'}]
    await inspectPlan(plan,long,ctx)
    assert.equal(plan.setup,undefined)
    assert.equal(plan.blocker,undefined)
    publishIntake(main)
    const worker=startTask('child','original job','check',false,main)
    assert.equal(nextAction(worker,['Skill']),'Skill')
    assert.equal(worker.skillsToLoad[0],'treegen')
    assert.equal(main.request,long)
    registry=[]
    const raw='treegen 스킬로 작업해줘'
    const other=make()
    await inspectPlan(other,raw,ctx)
    assert.equal(other.choice.kind,'source')
    assert.equal(calls.length,1)
    answerInstall(other,other.choice,'환경 다시 확인')
    await inspectPlan(other,raw,ctx)
    assert.equal(calls.length,1)
    answerInstall(other,other.choice,'설치하고 진행해야지')
    await inspectPlan(other,raw,ctx)
    assert.equal(other.ownerSources.size,0)
    assert.equal(other.setup.input.command,'catalog install '+row.id)
    assert.equal(calls.length,2)
    rule='deny'
    const refused=make()
    await inspectPlan(refused,'treegen 스킬 설치하고 진행해줘',ctx)
    assert.match(refused.blocker,/권한 거절/)
    assert.equal(refused.setup,undefined)
    rule='allow'
    const none=make()
    rows=[{...row,name:'other-skill'}]
    await inspectPlan(none,raw,ctx)
    answerInstall(none,none.choice,'검색 후 설치')
    await inspectPlan(none,raw,ctx)
    assert.equal(none.choice.kind,'source')
    assert.equal(none.setup,undefined)
    assert.ok(!none.choice.question.options.some(o=>o.label==='검색 후 설치'))
    assert.match(answerInstall(none,none.choice,'설치하고 진행해야지'),/반복하지/)
    const cancelled=make()
    assert.match(answerInstall(cancelled,sourceChoice('treegen','missing',true),'취소'),/보류/)
    assert.equal(cancelled.skillRequests.size,0)
    const alternate=make()
    alternate.input.skills=['data-lens']
    const alternateRow={...row,name:'data-lens',origin:'fixture/data-lens',display:'git · fixture/data-lens'}
    rows=[alternateRow]
    await inspectPlan(alternate,'데이터렌즈라는 스킬을 찾아서 설치하고 작업해',ctx)
    assert.equal(calls.at(-1),'data-lens')
    assert.equal(alternate.choice.kind,'catalog')
    assert.equal(alternate.setup,undefined)
    const multi=startTask('main','treegen 스킬을 찾아서 설치하고 설계를 변경해','check',true)
    assert.equal(nextAction(multi,['AskUserQuestion','PrepareTask']),'PrepareTask')
    const multiple=multi.plan=make()
    multiple.input.sources=[{name:'treegen',path:'treegen'}]
    rows=[row,{...row,ref:'d'.repeat(40),id:'e'.repeat(16)}]
    await inspectPlan(multiple,multi.request,ctx)
    const proposal=multiple.choice.question
    assert.equal(multiple.setup,undefined)
    assert.notEqual(proposal.options[0].label,proposal.options[1].label)
    assert.equal(decisionAnswers('main',[proposal])[proposal.question],'이번 작업 중단')
    answerInstall(multiple,multiple.choice,'설치 후 진행')
    assert.equal(multiple.selectedCatalog.size,0)
    answerInstall(multiple,multiple.choice,proposal.options[1].label)
    await inspectPlan(multiple,multi.request,ctx)
    assert.equal(multiple.setup.input.command,'catalog install '+rows[1].id)
    process.env.QWEN4_AGENT_DIR='fixture'
    const copy={...row,id:'f'.repeat(16),local:true,origin:'~/.codex/skills/treegen',display:'local · ~/.codex/skills/treegen'}
    local=[copy]
    calls=[]
    const simple=startTask('main','treegen 스킬을 설치하고 열어줘','check')
    const simplePlan=simple.plan=make()
    await inspectPlan(simplePlan,simple.request,ctx)
    assert.deepEqual(calls,['local/treegen'])
    assert.equal(simplePlan.setup.input.command,'catalog install '+copy.id)
    registry=[{name:'treegen'}]
    simplePlan.refresh=true
    await inspectPlan(simplePlan,simple.request,ctx)
    publishIntake(simple)
    assert.equal(nextAction(simple,['PlanWork','Agent','Skill']),'Skill')
    registry=[]
    const use=make()
    await inspectPlan(use,raw,ctx)
    assert.equal(use.setup,undefined)
    assert.equal(use.choice.kind,'catalog')
    const git='treegen 스킬을 깃 체크아웃으로 설치하고 열어줘'
    assert.ok(installRequested(git,'treegen'))
    assert.ok(!installRequested('treegen 스킬을 git checkout으로 설치하지 마','treegen'))
    assert.deepEqual(namedSkills(git),['treegen'])
    const alt=make()
    await inspectPlan(alt,git,ctx)
    assert.equal(alt.setup,undefined)
    assert.match(alt.choice.question.question,/GitHub.*로컬/)
    answerInstall(alt,alt.choice,copy.display)
    await inspectPlan(alt,git,ctx)
    assert.equal(alt.setup.input.command,'catalog install '+copy.id)
    const urlPlan=make()
    await inspectPlan(urlPlan,'깃 체크아웃 설치',ctx)
    answerInstall(urlPlan,urlPlan.choice,'https://github.com/example/kit.git')
    remote=[{...row,origin:'example/kit'}]
    await inspectPlan(urlPlan,'깃 체크아웃 설치',ctx)
    assert.equal(calls.at(-1),'git/example/kit#treegen')
    assert.equal(urlPlan.setup.input.command,'catalog install '+row.id)
    local=[];remote=[];calls=[]
    const missing=make()
    await inspectPlan(missing,raw,ctx)
    answerInstall(missing,missing.choice,'깃 검색 후 해당 깃의 내용을 읽어서 깃 체크아웃 및 설치')
    assert.equal(missing.ownerSources.size,0)
    await inspectPlan(missing,raw,ctx)
    answerInstall(missing,missing.choice,'환경 다시 확인')
    await inspectPlan(missing,raw,ctx)
    assert.deepEqual(calls,['local/treegen','git/treegen','local/treegen'])
    assert.equal(missing.choice,undefined)
    assert.match(missing.blocker,/오너 조치/)
  `],{cwd:join(agent,'openclaude'),encoding:'utf8',timeout:18000,env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root,QWEN4_CATALOG_ENDPOINT:'http://fixture'}})
  assert.equal(run.status,0,run.stderr)
})
