import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import test from 'node:test'

const agent = fileURLToPath(new URL('../..',import.meta.url))
test('install intent, subset consent, source and architecture decisions remain separate', t => {
  const root = mkdtempSync(join(tmpdir(),'owner-choices-'))
  t.after(() => rmSync(root,{force:true,recursive:true}))
  const r = spawnSync(join(agent,'bin/bun'),['-e',`
    import assert from 'node:assert/strict'
    import { namedSkills, installRequested, emptyPlan } from './src/local/prerequisites'
    import { explicitIntake } from './src/local/explicitIntake'
    import { sourceChoice, selectChoice } from './src/local/installChoice'
    import { startTask, saveDecision, prerequisiteError, coordinationCall, nextAction } from './src/local/taskReview'
    const {catalogRoute} = await import('./src/local/catalog')
    for (const particle of ['을','를','은','는']) {
      assert.equal(catalogRoute('context7   ' + particle + ' 설치해줘'), '/catalog install context7')
      assert.ok(installRequested('context7 ' + particle + ' 설치하고 이어서 확인해줘','context7'))
    }
    assert.equal(catalogRoute('context7 을 npm 으로 설치해줘'), '/catalog install context7 npm')
    assert.equal(catalogRoute('context7 을 설치하지 마'), undefined)
    assert.equal(installRequested('context7 을 설치하지 마','context7'),false)
    assert.equal(catalogRoute('context7 설치해줘'), '/catalog install context7')
    assert.equal(catalogRoute('클로드 스킬중에 Ui/ux pro max 이거도 찾아서 설치해봐'), '/catalog install ui-ux-pro-max skill')
    assert.equal(catalogRoute('클로드에 있는 스킬 UI/UX Pro Max 찾아서 설치해줘'), '/catalog install ui-ux-pro-max skill')
    assert.equal(catalogRoute('UI/UX Pro Max 스킬을 찾아서 설치하지 마'), undefined)
    assert.equal(catalogRoute('context7 플러그인을 git으로 설치해줘'), '/catalog install context7 plugin git')
    assert.equal(catalogRoute('context7을 npm 대신 brew로 설치해줘'), '/catalog install context7 brew')
    assert.equal(catalogRoute('context7 설치해줘, git으로'), '/catalog install context7 git')
    assert.equal(catalogRoute('context7 설치 방식만 보여줘'), '/catalog search context7')
    assert.equal(catalogRoute('context7 설치하지 마'), undefined)
    const text='context7 git skill 설치해줘'
    assert.deepEqual(namedSkills(text),['context7']); assert.ok(installRequested(text,'context7'))
    assert.ok(!installRequested('context7 git skill 설치하지 마','context7'))
    const t=startTask('main',text,'session')
    const p=t.plan=emptyPlan(explicitIntake(text))
    p.blocker='원본 미등록'; p.choice=sourceChoice('context7',p.blocker,true)
    const call=coordinationCall(t,nextAction(t,['AskUserQuestion']),[],'')
    assert.equal(call.name,'AskUserQuestion')
    assert.equal(prerequisiteError(t,call.name,call.input),undefined)
    assert.ok(prerequisiteError(t,'Bash',{command:'npm install x'}))
    saveDecision('main',call.input.questions,{[p.choice.question.question]:'src/context7'})
    assert.equal(p.ownerSources.get('context7'),'src/context7'); assert.ok(p.refresh)
    assert.equal(t.decided,false)
    const npm='npm install first second third'
    assert.deepEqual(explicitIntake(npm).programs,['npm:first','npm:second','npm:third'])
    assert.ok(installRequested(npm,'third'));assert.ok(!installRequested(npm,'fourth'))
    const choice=p.choice=selectChoice(explicitIntake(npm).programs)
    assert.ok(choice.question.multiSelect)
    saveDecision('main',[choice.question],{[choice.question.question]:'npm:first (권장), npm:third'})
    assert.deepEqual([...p.confirmed],['npm:first','npm:third']);assert.deepEqual([...p.skipped],['npm:second'])
    const bare=startTask('main','설치해줘','session')
    const q=coordinationCall(bare,nextAction(bare,[]),[],'').input.questions
    saveDecision('main',q,{[q[0].question]:npm})
    assert.equal(bare.request,npm);assert.equal(nextAction(bare,['PrepareTask']),'PrepareTask')
  `],{cwd:join(agent,'openclaude'),encoding:'utf8',env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root}})
  assert.equal(r.status,0,r.stderr)
})

test('interactive terminal asks for a missing install target',{skip:process.platform!=='darwin',timeout:45000},async t=>{
  const prompt = '설치해줘'
  const expected = ['context7','npm install','1.','2.','3.']
  const root=mkdtempSync(join(tmpdir(),'qwen-choice-'))
  const name='owner-choice-'+randomUUID()
  const hardcopy=join(root,'screen.txt')
  const screen=args=>spawnSync('/usr/bin/screen',['-U','-c','/dev/null',...args],{cwd:root,encoding:'utf8',env:{...process.env,LC_ALL:'en_US.UTF-8',LANG:'en_US.UTF-8'}})
  const send=(...args)=>screen(['-S',name,'-p','0','-X',...args])
  t.after(()=>{send('quit');rmSync(root,{recursive:true,force:true})})
  writeFileSync(join(root,'package.json'),'{"name":"owner-test","private":true}')
  assert.equal(screen(['-dmS',name,join(agent,'bin/qwen')]).status,0)
  async function until(predicate) {
    let body=''
    for(let i=0;i<95;i++) {
      await delay(160)
      if(send('hardcopy',hardcopy).status!==0) continue
      try {body=readFileSync(hardcopy,'utf8')} catch {continue}
      if(predicate(body)) return body
    }
    assert.fail(body)
  }
  await until(body=>body.includes('? for shortcuts'))
  send('stuff',prompt); await delay(180); send('stuff','\r')
  const body=await until(body=>expected.every(label=>body.includes(label)))
  assert.doesNotMatch(body,/필수 작업 단계를 완료할 수 없습니다/)
  for (let i=0;i<3;i++) { send('stuff','\x1b[B'); await delay(140) }
  await until(body=>/[^\s] +4\. Chat about this/.test(body))
  send('stuff','\x1b[A')
  await until(body=>body.includes('4. Chat about this') && !/[^\s] +4\. Chat about this/.test(body))
  send('stuff','\x1b[B')
  await until(body=>/[^\s] +4\. Chat about this/.test(body))
  send('stuff','\x1b')
  await until(body=>body.includes('for shortcuts') && !body.includes('Chat about this'))
})

test('a paired phone job sees its prompt and completes from a DM choice in the built interactive CLI',
  {skip:process.platform!=='darwin',timeout:30000},async t=>{
  const {MessengerSession}=await import('../../messenger/session.mjs')
  const {serveBridge}=await import('../../messenger/gateway.mjs')
  const root=mkdtempSync(join(tmpdir(),'qwen-phone-choice-'))
  const session=new MessengerSession(['telegram'])
  const registry = join(root,'.agent-local/catalog.noindex/http')
  mkdirSync(registry,{recursive:true})
  mkdirSync(join(root,'.agent/cli'),{recursive:true})
  writeFileSync(join(root,'.agent/cli/catalogs.json'),'{"enabled":["npm"]}')
  for (const [key, value] of [['npm/-/v1/search?text=demo&size=5',{objects:[]}],
    ['npm/demo/latest',{name:'demo',version:'1.0.0',dist:{integrity:'sha512-fixture'}}]]) {
    writeFileSync(join(registry,createHash('sha256').update(key).digest('hex')), JSON.stringify(value))
  }
  const replies=[]
  let seen=0,started=false
  const send=(text,reply)=>session.receive({platform:'telegram',sender:'owner',room:'private',id:String(++seen),text,reply})
  async function start() {
    await send('subscribe',async msg=>session.control('subscribe','telegram '+msg.split(' ').at(-1)))
    await send('demo 을 설치해줘',async text=>{replies.push(text)})
    await send('설치해줘',async (text,keyboard)=>{
      replies.push(text)
      const button=keyboard?.keyboard?.flat().find(button=>/중단/.test(button.text))?.text ?? keyboard?.keyboard?.flat()[1]?.text
      if (button) await send(button,async()=>{})
    })
  }
  const {server,key,port}=await serveBridge(session,new Map(),()=>{
    if(!started){started=true; void start()}
  })
  const name='qwen-phone-'+randomUUID()
  const screen=args=>spawnSync('/usr/bin/screen',['-U','-c','/dev/null',...args],{cwd:root,encoding:'utf8',
    env:{...process.env,QWEN4_MESSENGER_KEY:key,QWEN4_MESSENGER_PORT:String(port),QWEN4_MESSENGER_DORMANT:'0'}})
  t.after(()=>{screen(['-S',name,'-X','quit']);server.close();server.closeAllConnections();rmSync(root,{recursive:true,force:true})})
  assert.equal(screen(['-dmS',name,join(agent,'bin/qwen'),'--mcp-port',String(port),'--disallowedTools','Bash(npm install:*)']).status,0)
  for(let i=0;i<100 && !replies.some(text=>text.includes('설치를 보류했습니다.'));i++) await delay(160)
  if (!replies.length) {
    const snapshot=join(root,'screen.txt');screen(['-S',name,'-p','0','-X','hardcopy',snapshot])
    assert.fail(JSON.stringify({started,grants:session.grants.size,jobs:[...session.jobs.values()].map(j=>j.state),
      screen:readFileSync(snapshot,'utf8').replace(/[^\x20-\x7e\n]/g,'').slice(-1000)}))
  }
  assert.ok(replies.some(text=>text.includes('권한 규칙에서 거절')),JSON.stringify(replies))
  assert.ok(replies.some(text=>text.includes('설치 예시')),JSON.stringify(replies))
  assert.ok(replies.includes('설치를 보류했습니다.'),JSON.stringify(replies))
})

test('compound program installs go through catalog permissions and recheck the package binary alias', t => {
  const root=mkdtempSync(join(tmpdir(),'qwen-compound-program-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const r=spawnSync(join(agent,'bin/bun'),['-e',`
    import assert from 'node:assert/strict'
    import {mkdirSync, writeFileSync, symlinkSync} from 'node:fs'
    import {join} from 'node:path'
    import {mock} from 'bun:test'
    import {emptyPlan, inspectPlan} from './src/local/prerequisites'
    import {answerInstall} from './src/local/installChoice'
    const root=process.env.QWEN4_WORKSPACE
    const row={name:'example-adk', id:'a'.repeat(16), kind:'npm', display:'npm · example-adk',origin:'npm/example-adk',ref:'1.0.0'}
    let selected=row.id, lookups=0, permission='allow'
    mock.module('./src/commands.js',()=>({clearCommandsCache(){}}))
    mock.module('./src/local/catalog.js',()=>({
      normalizeInstallText:(s)=>s.replace(' 를','를'),
      candidates:async(name,scope)=>{assert.equal(name,'example-adk');assert.deepEqual(scope,['program']);lookups++;return {rows:[row],selected,warnings:[]}},
      catalogOperations:()=>['npm install example-adk'],installCommand:id=>'catalog install '+id
    }))
    mock.module('./src/utils/permissions/permissions.js',()=>({getDenyRuleForTool:()=>null,getAskRuleForTool:()=>null,
      checkRuleBasedPermissions:async()=>({behavior:permission})}))
    mock.module('./src/services/tools/qwenWorkspace.js',()=>({validateQwenWorkspace:()=>null}))
    const ctx={getAppState:()=>({toolPermissionContext:{mode:'default'},mcp:{}}),
      options:{tools:[{name:'Agent'},{name:'Bash'}]},abortController:new AbortController()}
    const globalBin = join(root, 'custom tools')
    mkdirSync(globalBin)
    writeFileSync(join(globalBin, 'global-tool'), '#!/bin/sh', {mode:0o755})
    writeFileSync(join(globalBin, 'locked-tool'), '#!/bin/sh', {mode:0o644})
    process.env.PATH = globalBin + ':' + process.env.PATH
    const probe = programs => emptyPlan({outcome:'versions', skills:[], programs, tools:['Bash'], sources:[]})
    const globalPlan = probe(['npm:global-tool'])
    await inspectPlan(globalPlan, 'global-tool --version 실행해줘', ctx)
    assert.equal(globalPlan.blocker, undefined)
    assert.ok(globalPlan.evidence.some(line => line.includes(join(globalBin,'global-tool'))))
    const blockedPlan = probe(['locked-tool'])
    await inspectPlan(blockedPlan, 'locked-tool 실행해줘', ctx)
    assert.match(blockedPlan.blocker, /실행 권한/)
    assert.equal(blockedPlan.setup, undefined)
    assert.equal(lookups, 0)
    const input={outcome:'site',skills:[],programs:['example-adk'],tools:['Bash'],sources:[]}
    const request='홈페이지 제작. example adk 를 설치하고 스펙을 적용해'
    const plan=emptyPlan(input)
    await inspectPlan(plan,request,ctx)
    assert.equal(lookups,1);assert.equal(plan.choice,undefined);assert.equal(plan.blocker,undefined)
    assert.equal(plan.setup.input.command,'catalog install '+row.id)
    permission='deny'
    const denied=emptyPlan(input)
    await inspectPlan(denied,request,ctx)
    assert.equal(denied.setup,undefined);assert.match(denied.blocker,/권한 거절/)
    permission='allow';selected=null
    const ambiguous=emptyPlan(input)
    await inspectPlan(ambiguous,request,ctx)
    assert.equal(ambiguous.choice.kind,'catalog')
    answerInstall(ambiguous,ambiguous.choice,row.display)
    await inspectPlan(ambiguous,request,ctx);assert.ok(ambiguous.setup)
    const unasked=emptyPlan(input),before=lookups
    await inspectPlan(unasked,'홈페이지에서 example-adk 설치 여부만 확인해',ctx)
    assert.equal(lookups,before);assert.equal(unasked.setup,undefined)
    const bin=join(root,'node_modules/.bin')
    const pkg=join(root,'node_modules/example-adk')
    mkdirSync(bin,{recursive:true});mkdirSync(pkg,{recursive:true})
    writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'example-adk',version:'1.0.0',bin:{example:'cli.js'}}))
    writeFileSync(join(pkg,'cli.js'),'#!/usr/bin/env node',{mode:0o755})
    symlinkSync('../example-adk/cli.js',join(bin,'example'))
    plan.refresh=true;plan.tried.add(row.name)
    await inspectPlan(plan,request,ctx)
    assert.equal(lookups,before);assert.equal(plan.setup,undefined);assert.equal(plan.blocker,undefined)
    assert.ok(plan.evidence.some(line=>line.includes(join(bin,'example'))))
  `],{cwd:join(agent,'openclaude'),encoding:'utf8',env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_CATALOG_ENDPOINT:'http://fixture'}})
  assert.equal(r.status,0,r.stderr)
})

test('replays the homepage intake, verifies each direct dependency and resumes free-text consent', t => {
  const root = mkdtempSync(join(tmpdir(), 'qwen-homepage-deps-'))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const r = spawnSync(join(agent, 'bin/bun'), ['-e', `
    import assert from 'node:assert/strict'
    import {join} from 'node:path'
    import {mkdirSync,writeFileSync} from 'node:fs'
    import {mock} from 'bun:test'
    import {emptyPlan,inspectPlan} from './src/local/prerequisites'
    import {projectDependencies} from './src/local/projectDependencies'
    import {startTask,saveDecision,nextAction} from './src/local/taskReview'
    const root = process.env.QWEN4_WORKSPACE
    const owner = 'react로 홈페이지를 만들거야. vite 를 이용해 home 페이지제작을 하는데 https://www.example.org/ 이게 내 원래 홈페이지야.\\n1. 메뉴는 저 홈페이지의 기본 요소를 가져와서 제작\\n2. UI/UX 는 unslop, ui ux pro max 를 적용해서 품질을 좀 높여봐\\n3. moai adk 를 설치하고 스펙 주도 방법론을 적용할거야'
    const input = {outcome:'site',skills:['unslop','ui-ux-pro-max'],programs:['npm:vite','npm:react','npm:moai-adk'],tools:['Bash'],sources:[]}
    const checked = []
    let denied = false
    mock.module('./src/commands.js', () => ({clearCommandsCache(){},getSkillToolCommands:async()=>input.skills.map(name=>({name})),getMcpSkillCommands:()=>[]}))
    mock.module('./src/local/catalog.js', () => ({
      normalizeInstallText:s=>s,
      candidates:async(name,scope)=>{
        assert.deepEqual(scope,['npm']);checked.push(name)
        return {selected:name,rows:[{id:name,name,kind:'npm',display:name}],warnings:[]}
      },
      catalogOperations:(row,dev)=>['npm install '+(dev?'--save-dev ':'')+row.name],
      installCommand:(id,dev)=>'catalog '+id+(dev?' --save-dev':'')
    }))
    mock.module('./src/utils/permissions/permissions.js',()=>({getDenyRuleForTool:()=>null,getAskRuleForTool:()=>null,
      checkRuleBasedPermissions:async(tool,input)=>({behavior:denied && input.command?.startsWith('npm install')?'deny':'allow'})}))
    mock.module('./src/services/tools/qwenWorkspace.js',()=>({validateQwenWorkspace:()=>null}))
    const ctx = {getAppState:()=>({toolPermissionContext:{mode:'default'},mcp:{commands:[]}}),options:{tools:['Skill','Agent','Bash'].map(name=>({name}))},abortController:new AbortController()}
    const manifest = {dependencies:{'moai-adk':'1.0.0'},devDependencies:{}}
    function packageFile(name) {
      const dir=join(root,'node_modules',name);mkdirSync(dir,{recursive:true})
      writeFileSync(join(dir,'package.json'),JSON.stringify({name,version:'1.0.0'}))
    }
    packageFile('moai-adk');packageFile('react') // present transitively, still needs a direct declaration
    const save=()=>writeFileSync(join(root,'package.json'),JSON.stringify(manifest))
    save()
    const plan=emptyPlan(input)
    for (const [pkg,dev] of [['react',false],['react-dom',false],['vite',true]]) {
      await inspectPlan(plan,owner,ctx)
      assert.equal(plan.choice,undefined);assert.equal(plan.blocker,undefined)
      assert.equal(plan.setup.name,'npm:'+pkg)
      assert.equal(plan.setup.input.command,'catalog '+pkg+(dev?' --save-dev':''))
      plan.tried.add(plan.setup.name);plan.refresh=true
      manifest[dev?'devDependencies':'dependencies'][pkg]='1.0.0';packageFile(pkg);save()
    }
    await inspectPlan(plan,owner,ctx)
    assert.equal(plan.setup,undefined);assert.equal(plan.blocker,undefined);assert.equal(plan.choice,undefined)
    assert.deepEqual(checked,['react','react-dom','vite'])
    assert.deepEqual([...projectDependencies('React로 홈페이지 만드는 방법을 설명해',[])],[])
    assert.deepEqual([...projectDependencies('React로 홈페이지를 만들어. 설치하지 마.',[])],[])
    assert.deepEqual([...projectDependencies('React 홈페이지를 CDN으로 구현해',[])],[])
    assert.deepEqual([...projectDependencies('React로 홈페이지를 만들어. Playwright를 설치하지 마',['npm:playwright']).keys()],['react','react-dom'])
    assert.deepEqual([...projectDependencies('Build a dashboard with svelte and esbuild',[],[{name:'svelte',role:'runtime'},{name:'esbuild',role:'dev'},{name:'playwright',role:'dev'}])],[['svelte','runtime'],['esbuild','dev']])
    const task=startTask('main','프로젝트 상태를 확인해','fixture')
    const waiting=task.plan=emptyPlan({...input,programs:['npm:one','npm:two'],skills:[]})
    await inspectPlan(waiting,task.request,ctx)
    function reply(text) {
      const q=waiting.choice.question;saveDecision('main',[q],{[q.question]:text})
    }
    assert.deepEqual(waiting.choice.names,['npm:one','npm:two'])
    reply('one만 설치할까?')
    assert.equal(task.escalate,undefined);assert.equal(nextAction(task,['AskUserQuestion']),'AskUserQuestion')
    assert.equal(waiting.approvedDependencies.size,0)
    reply('npm 설치를 하면 되잖아. 순차적으로 프로젝트 의존성을 설치해')
    assert.equal(task.escalate,undefined);assert.equal(waiting.refresh,true)
    assert.deepEqual([...waiting.approvedDependencies],['npm:one','npm:two'])
    await inspectPlan(waiting,task.request,ctx)
    assert.equal(waiting.setup.name,'npm:one')
    waiting.tried.add('npm:one');waiting.refresh=true
    await inspectPlan(waiting,task.request,ctx)
    assert.equal(waiting.setup,undefined);assert.match(waiting.blocker,/설치 후/)
    denied=true
    await inspectPlan(waiting,task.request,ctx)
    assert.equal(waiting.setup,undefined);assert.match(waiting.blocker,/권한 거절/)
  `], {cwd:join(agent,'openclaude'),encoding:'utf8',env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root,QWEN4_CATALOG_ENDPOINT:'http://fixture'}})
  assert.equal(r.status,0,r.stderr)
})

test('declared Vitest dependencies need consent, use a single restricted restore and recheck',t=>{
  const root=mkdtempSync(join(tmpdir(),'test-restore-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const r=spawnSync(join(agent,'bin/bun'),['-e',`
    import assert from 'node:assert/strict'
    import {mock} from 'bun:test'
    import {mkdirSync,writeFileSync} from 'node:fs'
    import {join} from 'node:path'
    import {emptyPlan,inspectPlan} from './src/local/prerequisites.ts'
    import {answerInstall} from './src/local/installChoice.ts'
    import {packageMutation} from './src/local/taskReview.ts'
    const root=process.env.QWEN4_WORKSPACE
    const request='SPEC-001의 스펙을 구현해줘'
    const plan=emptyPlan({outcome:request,skills:[],tools:['Bash'],programs:['node','npm'],sources:[]})
    let denied=true
    mock.module('./src/commands.js',()=>({clearCommandsCache(){},getSkillToolCommands:async()=>[],getMcpSkillCommands:()=>[]}))
    mock.module('./src/utils/permissions/permissions.js',()=>({getDenyRuleForTool:()=>null,getAskRuleForTool:()=>null,
      checkRuleBasedPermissions:async()=>({behavior:denied?'deny':'allow'})}))
    mock.module('./src/services/tools/qwenWorkspace.js',()=>({validateQwenWorkspace:()=>null}))
    const ctx={getAppState:()=>({toolPermissionContext:{mode:'default'},mcp:{commands:[]}}),options:{tools:[{name:'Agent'},{name:'Bash'}]},abortController:new AbortController()}
    writeFileSync(join(root,'package-lock.json'),'{}')
    writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{test:'vitest run'},devDependencies:{vitest:'3.2.4',jsdom:'27.4.0'}}))
    assert.equal(packageMutation('npm ci --offline | tail -3'),true)
    await inspectPlan(plan,request,ctx)
    assert.equal(plan.setup,undefined)
    assert.deepEqual(plan.choice.names,['npm:vitest','npm:jsdom'])
    answerInstall(plan,plan.choice,'프로젝트 의존성 설치')
    await inspectPlan(plan,request,ctx)
    assert.match(plan.blocker,/권한/)
    denied=false
    await inspectPlan(plan,request,ctx)
    assert.match(plan.setup.input.command,/^npm install --include=dev --ignore-scripts/)
    assert.equal(plan.choice,undefined)
    plan.tried.add(plan.setup.name)
    await inspectPlan(plan,request,ctx)
    assert.match(plan.blocker,/누락/)
    for(const name of ['vitest','jsdom']){
      const dir=join(root,'node_modules',name)
      mkdirSync(dir,{recursive:true})
      writeFileSync(join(dir,'package.json'),'{}')
    }
    await inspectPlan(plan,request,ctx)
    assert.equal(plan.setup,undefined)
    assert.equal(plan.choice,undefined)
    assert.equal(plan.blocker,undefined)
  `],{cwd:join(agent,'openclaude'),encoding:'utf8',env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root}})
  assert.equal(r.status,0,r.stderr)
})
