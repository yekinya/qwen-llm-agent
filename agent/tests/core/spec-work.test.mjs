import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {specTarget,homepageJobs,homepageReceipt} from '../../openclaude/src/local/specWork.ts'
import {createPlanSchema,normalizeJobs,checkImplementationPlan} from '../../openclaude/src/local/planInput.ts'
import {ThreadPlan} from '../../openclaude/src/local/threadPlan.ts'
const id='SPEC-20261213-LBD-PICKLE-HOMEPAGE-001'
const request=id+' 의 스펙을 구현해줘'
test('literal spec lookup preserves constraints and does not follow external links',t=>{
  const root=mkdtempSync(join(tmpdir(),'spec-target-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  assert.equal(specTarget(request,root),undefined)
  const dir=join(root,'.moai/specs',id)
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'spec.md'),'# SPEC')
  assert.equal(specTarget(request,root).web,false)
  for(const name of ['src/styles','src/pages/home/components','src/components/layout','tests'])mkdirSync(join(root,name),{recursive:true})
  for(const name of ['package.json','package-lock.json','vitest.config.ts','src/pages/Home.tsx'])writeFileSync(join(root,name),'')
  assert.equal(specTarget(request,root).web,true)
  assert.equal(specTarget(request+' 빌드하지 마',root),undefined)
  assert.equal(specTarget(request.replace(id,'SPEC-../a'),root),undefined)
  symlinkSync(dir,join(root,'.moai/specs/SPEC-link'))
  assert.equal(specTarget('SPEC-link 구현해줘',root),undefined)
})
test('homepage MVP fans out, joins only after receipts and blocks on broken prerequisites',async()=>{
  const jobs=normalizeJobs(createPlanSchema().parse({jobs:homepageJobs('.moai/specs/'+id+'/spec.md')}).jobs)
  checkImplementationPlan(request,jobs)
  const tree=new ThreadPlan(2),started=[],finished=[]
  let active=0,peak=0
  await tree.run(undefined,jobs,new AbortController().signal,async (s,j,inputs)=>{
    for(const dep of s.after){
      assert.ok(finished.includes(dep))
      assert.ok(inputs.includes('main/'+dep+' · '+dep))
    }
    started.push(s.id)
    peak=Math.max(++active,peak)
    await new Promise(done=>setImmediate(done))
    active--
    finished.push(s.id)
    return s.id
  })
  assert.equal(peak,2)
  assert.equal(started.at(-1),'green')
  assert.equal(tree.children('main').length,7)
  assert.ok(tree.children('main').every(j=>j.phase==='완료'&&j.reported))
  const ready = tree.children('main')
  assert.equal(homepageReceipt(ready),undefined)
  Object.assign(tree.jobs.get('main/green'),{projectChecks:true,testEvidence:'green',buildPassed:true,testCount:17})
  assert.match(homepageReceipt(ready),/7\/7.*\n.*\n.*17개.*build 성공/)
  const broken=new ThreadPlan(2)
  await broken.run(undefined,jobs,new AbortController().signal,async s=>{
    if(s.id==='red')throw Error('runner unavailable')
    return s.id
  })
  assert.equal(broken.jobs.get('main/green').phase,'차단')
  assert.equal(broken.children('main').filter(j=>j.phase==='차단').length,5)
})
