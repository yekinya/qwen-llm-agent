import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {runtime} from '../../model/model-runtime.mjs'
import {settingsPath} from '../../model/model-options.mjs'

const agent = fileURLToPath(new URL('../..', import.meta.url))
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'intake-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  return root
}

test('named prerequisites, installation scope and the dashboard snapshot regression', t => {
  const root = fixture(t)
  const program = `
    import assert from 'node:assert/strict'
    import { installRequested, namedSkills, namedPrograms } from './src/local/prerequisites.ts'
    import { packageMutation, startTask, toolResult, prerequisiteError, nextAction, coordinationCall } from './src/local/taskReview.ts'
    const request = 'Ui/ux pro max 스킬을 받아와서 /workspace/test/dashboard.html 디자인을 개선해'
    assert.deepEqual(namedSkills(request), ['ui-ux-pro-max'])
    assert.equal(installRequested(request,'ui-ux-pro-max'), true)
    assert.equal(installRequested('playwright를 설치하지 마','playwright'), false)
    assert.equal(installRequested('Install sampler then inspect playwright','playwright'), false)
    assert.equal(installRequested('왜 playwright를 설치했어?', 'playwright'), false)
    assert.deepEqual(namedPrograms("don't npm install -D playwright"), [])
    assert.deepEqual(namedPrograms('npm install -D playwright'), ['npm:playwright'])
    assert.equal(installRequested('npm install -D playwright','playwright'), true)
    assert.equal(packageMutation('echo "npm install -D playwright"'), false)
    assert.equal(packageMutation('cd src && npm install -D playwright'), true)
    const main = startTask('main', request, 'session')
    assert.equal(main.kind, '구현')
    assert.equal(nextAction(main,['PrepareTask','Agent']), 'PrepareTask')
    toolResult('main','Bash',{command:'node /workspace/test/tools/snapshot.mjs dashboard.html'},false,1)
    assert.equal(main.testsFailed, false)
    toolResult('main','Bash',{command:'node /workspace/test/tools/dashboard.test.mjs'},false,1)
    assert.equal(main.testsFailed, true)
    main.plan = {skills:['ui-ux-pro-max'], evidence:[], input:{outcome:request}, tried:new Set()}
    const worker = startTask('worker', 'dashboard', 'session', false, main)
    assert.equal(nextAction(worker,['Skill','Write']), 'Skill')
    assert.ok(prerequisiteError(worker,'Write',{}))
    assert.ok(prerequisiteError(worker,'Skill',{skill:'unslop'}))
    assert.equal(coordinationCall(worker,'Skill',[],'').input.skill,'ui-ux-pro-max')
    toolResult('worker','Skill',{skill:'ui-ux-pro-max'},true,1)
    assert.equal(prerequisiteError(worker,'Write',{}),undefined)
    assert.ok(prerequisiteError(worker,'Bash',{command:'npm init -y'}))
    assert.ok(prerequisiteError(worker,'Skill',{skill:'unslop'}))
    main.plan.setup={name:'widget',tool:'mcp__catalog__install',input:{name:'widget'}}
    const installer = startTask('install','widget','session',false,main)
    assert.equal(nextAction(installer,['mcp__catalog__install']),main.plan.setup.tool)
    assert.ok(prerequisiteError(installer,'Write',{file_path:'dashboard.html'}))
    assert.ok(prerequisiteError(installer,main.plan.setup.tool,{name:'other'}))
    assert.equal(prerequisiteError(installer,main.plan.setup.tool,{name:'widget'}),undefined)
  `
  const result = spawnSync(join(agent, 'bin/bun'), ['-e', program], {
    cwd:join(agent,'openclaude'), encoding:'utf8', env:{...process.env,QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root},
  })
  assert.equal(result.status, 0, result.stderr)
})

test('skill installer checks the declared identity before publishing', t => {
  const root = fixture(t)
  const source = join(root, 'provided')
  const skills = join(root, '.agent/cli/config/skills')
  mkdirSync(source)
  mkdirSync(skills, {recursive:true})
  writeFileSync(join(source, 'SKILL.md'), '---\nname: real-skill\n---\nInstructions.')
  const run = name => spawnSync('/usr/bin/python3', ['-IB', join(agent,'catalog/install-skill.py'), name, source], {
    env:{...process.env,QWEN4_WORKSPACE:root}, encoding:'utf8',
  })
  assert.notEqual(run('different-skill').status, 0)
  assert.equal(run('real-skill').status, 0)
  assert.equal(readFileSync(join(skills,'real-skill/SKILL.md'),'utf8'), readFileSync(join(source,'SKILL.md'),'utf8'))
  assert.notEqual(run('real-skill').status, 0)
})

test('resumed high-usage conversation compacts automatically and continues the current request', {skip: process.platform !== 'darwin', timeout: 180000}, async t => {
  const { readdirSync } = await import('node:fs')
  const root = fixture(t)
  const call = prompt => spawnSync(join(agent,'bin/qwen'), ['--shared-session','context-test','--tools','','-p',prompt], {
    cwd: root, encoding:'utf8', timeout: 75000,
  })
  const first = call('3 더하기 5의 결과를 숫자 하나만 답해.')
  assert.equal(first.status,0,first.stderr || first.error?.message || first.stdout)
  const projects = join(root,'.agent/cli/config/projects')
  const project = join(projects,readdirSync(projects)[0])
  const transcript = join(project,readdirSync(project).find(name => name.endsWith('.jsonl')))
  const read = () => readFileSync(transcript,'utf8').trim().split('\n').map(JSON.parse)
  const saved = read()
  const answer = saved.findLast(e => e.type === 'assistant' && e.message.model === runtime.model)
  assert.ok(answer, 'missing model response in the isolated fixture')
  const meterDir = join(root,'.agent/cli/usage.noindex')
  const receipts = readdirSync(meterDir).flatMap(f => readFileSync(join(meterDir,f),'utf8').trim().split('\n').map(JSON.parse))
  const measured = receipts.filter(r => r.id === answer.message.id)
  assert.equal(measured.length, 1)
  assert.ok(measured[0].input > 0 && measured[0].output > 0)
  const totals = receipts.reduce((sum,r) => sum+(r.input ?? 0)+(r.output ?? 0),0)
  assert.ok(call('/usage').stdout.includes(totals.toLocaleString('en-US') + ' ·'))
  // Same transcript shape as a full conversation without generating 32K tokens.
  writeFileSync(settingsPath(join(root,'.agent/cli')),JSON.stringify({context:32768}))
  answer.message.usage.input_tokens = 32000
  writeFileSync(transcript,saved.map(e => JSON.stringify(e)).join('\n') + '\n')
  const limit = call('메시지가 잘 전달 되었으면 "잘 들립니다" 라고 답하세요')
  assert.equal(limit.status,0,limit.stderr || limit.error?.message || limit.stdout)
  assert.equal(limit.stdout.trim(),'잘 들립니다')
  assert.deepEqual(read().filter(row => row.subtype === 'compact_boundary').map(e => e.compactMetadata.trigger), ['auto'])
  const profilePath = join(root,'.agent/cli/profile.json')
  const profile = JSON.parse(readFileSync(profilePath,'utf8'))
  profile.routes.push({prefix:'편집 시작',command:'compact'})
  writeFileSync(profilePath,JSON.stringify(profile))
  assert.match(call('편집 시작').stdout, /오너가 직접/)
  const manual = call('컨텍스트 요약해줘')
  assert.equal(manual.status,0,manual.stderr || manual.error?.message || manual.stdout)
  assert.deepEqual(read().filter(e => e.subtype === 'compact_boundary').map(e => e.compactMetadata.trigger), ['auto','manual'])
})
