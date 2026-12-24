import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {realpathSync} from 'node:fs'
import {testStage, missingTestEvidence, observedTest, textToolCall} from '../../openclaude/src/local/workerProtocol.ts'
import {missingProjectPackages, restoreCommand} from '../../openclaude/src/local/projectRestore.ts'
import {ThreadPlan} from '../../openclaude/src/local/threadPlan.ts'
import {repairJobs} from '../../openclaude/src/local/planInput.ts'

test('PICKLE TDD stages need positive tool evidence, not DONE or an unavailable runner',()=>{
  assert.equal(testStage({id:'implement-red',title:'RED 단계: 테스트 코드 작성',brief:''}),'red')
  assert.equal(testStage({id:'implement-green',title:'GREEN 단계: 구현 코드 작성',brief:'모든 테스트가 통과해야 한다.'}),'green')
  assert.equal(testStage({id:'redesign',title:'theme',brief:'test'}),undefined)
  assert.equal(observedTest('/opt/homebrew/bin/node --test sum.test.mjs',false,'AssertionError [ERR_ASSERTION]'),'red')
  assert.equal(observedTest('npm test',false,'vitest: command not found'),'environment')
  assert.equal(observedTest('npx vitest run',false,'Failed to resolve import "@testing-library/react"'),'environment')
  assert.equal(observedTest('npm test',false,'Failed to resolve import "../src/Widget"'),'red')
  assert.equal(observedTest('node --test',false,[{type:'text',text:'AssertionError: expected 0 to equal 5'}]),'red')
  assert.equal(observedTest('node --test sum.test.mjs',true,'ℹ tests 1\nℹ pass 1\nℹ fail 0'),'green')
  assert.equal(observedTest('npm test',true,'Tests  6 passed'),'green')
  assert.equal(observedTest('npm test | tail -3',true,'6 passed'),'unverified')
  assert.equal(observedTest('npm test',true,'no test files found'),'environment')
  assert.equal(observedTest('npm run build',true,'built'),undefined)
  assert.ok(missingTestEvidence('red',undefined))
  assert.ok(missingTestEvidence('green','environment'))
  assert.equal(missingTestEvidence('red','red'),undefined)
  assert.equal(missingTestEvidence('green','green'),undefined)
})

test('unexecuted XML after text or in place of a receipt is not a result',()=>{
  const xml='<tool_call>\n<function=Bash>\n<parameter=command>ls</parameter>\n</function>\n</tool_call>'
  assert.ok(textToolCall(xml))
  assert.ok(textToolCall('Now verifying. '+xml))
  assert.ok(textToolCall('<function=Bash>'))
  assert.equal(textToolCall('DONE: 테스트 성공'),false)
})

test('a blocked successor retains its own first attempt and correction after a RED repair',async()=>{
  const tree=new ThreadPlan(1), signal=new AbortController().signal
  const red={id:'red',title:'RED 테스트',brief:'test'},green={id:'green',title:'GREEN 테스트',brief:'test',after:['red']}
  const run=jobs=>tree.run(undefined,jobs,signal,async(_,j)=>{
    if(j.attempt===1)throw Error('first attempt')
    return 'verified'
  })
  await run([red,green])
  await run(repairJobs([red,green],tree.children('main')))
  assert.equal(tree.jobs.get('main/green').attempt,1)
  assert.equal(tree.jobs.get('main/green').phase,'실패')
  await run(repairJobs([{...green,title:'retry'}],tree.children('main')))
  assert.equal(tree.jobs.get('main/green').testStage,'green')
  assert.ok(tree.children('main').every(j=>j.phase==='완료'))
  assert.throws(()=>repairJobs([green],tree.children('main')))
})

test('npm restore only for an implementation with a declared test stack and missing direct packages', t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'restore-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const request='SPEC-001 스펙을 구현해줘'
  writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{test:'vitest run'},devDependencies:{vitest:'3.2.4',jsdom:'27'}}))
  assert.deepEqual(missingProjectPackages(root,request),[])
  writeFileSync(join(root,'package-lock.json'),'{}')
  assert.deepEqual(missingProjectPackages(root,request),['npm:vitest','npm:jsdom'])
  assert.deepEqual(missingProjectPackages(root,'구현 상태 확인만 해줘'),[])
  assert.deepEqual(missingProjectPackages(root,'설치 없이 구현해줘'),[])
  mkdirSync(join(root,'node_modules/vitest'),{recursive:true})
  writeFileSync(join(root,'node_modules/vitest/package.json'),'{}')
  assert.deepEqual(missingProjectPackages(root,request),['npm:jsdom'])
  assert.match(restoreCommand,/--ignore-scripts/)
  assert.match(restoreCommand,/--prefer-online/)
  writeFileSync(join(root,'pnpm-lock.yaml'),'')
  assert.deepEqual(missingProjectPackages(root,request),[])
})

test('the project integration receipt requires a successful build and rejects broken test setup',()=>{
  assert.equal(observedTest('npm test',false,'ReferenceError: React is not defined\nAssertionError: later failure'),'environment')
  assert.equal(missingTestEvidence('red','green',true),undefined)
  assert.match(missingTestEvidence('green','green',true,false),/빌드/)
  assert.equal(missingTestEvidence('green','green',true,true),undefined)
  assert.ok(missingTestEvidence('green','red',true,true))
})
