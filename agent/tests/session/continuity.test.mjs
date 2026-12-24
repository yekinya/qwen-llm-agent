import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,readdirSync,realpathSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {desktopIntent,restoreOwner,checkpointOwner,runDesktop,stageDesktop,resumeIfPending} from '../../openclaude/src/local/desktop.mjs'
import {mask,protect,risk,privacyPolicy} from '../../openclaude/src/local/privacy.mjs'
import {workflows,workflowGuide} from '../../defaults/manuals/workflow.mjs'
import {sources} from '../../knowledge/source.mjs'

const root=realpathSync(join(import.meta.dirname,'../..'))
const endpoint='http://127.0.0.1:3000/test/desktop/'
const registry=existsSync(join(root,'addons'))?readdirSync(join(root,'addons')).flatMap(id=>{
  const file=join(root,'addons',id,'plugin.json')
  if(!existsSync(file))return []
  const p=JSON.parse(readFileSync(file))
  return p.trigger?[{...p,match:new RegExp(p.trigger,'i')}]:[]
}):[]

test('indexable plans for personal tasks route only selected stages',()=>{
  const indexed=[...sources().docs.values()].filter(d=>d.kind==='wiki'&&d.path.startsWith('workflows/'))
  assert.ok(indexed.length>=22)
  assert.ok(indexed.every(d=>d.form==='procedure'&&d.category!=='general.reference'))
  const plan=workflowGuide('캘린더 일정 조회 후 엑셀로 저장')
  assert.deepEqual(plan.loaded,['wiki/workflows/agenda.md','wiki/workflows/save.md'])
  assert.doesNotMatch(plan.text,/드래그|임의의 검색/)
  assert.ok(workflows('이전 작업에 스킬 설치 후 구현').includes('skill'))
  assert.equal(workflowGuide('안녕하세요').text,'')
})

test('different providers, second item, saved document and connected account remain distinct',
  {skip:!registry.some(p=>p.id==='google-calendar')},()=>{
  const intent=text=>desktopIntent(text,registry)
  const result=intent('네이버와 구글에서 꽃 검색해서 엑셀로 저장해줘')
  assert.deepEqual(new Set(result.sources),new Set(['google-search','naver-web']))
  assert.equal(result.query,'꽃')
  assert.equal(result.format,'xlsx')
  assert.equal(intent('그중 두 번째 보여줘').index,2)
  assert.equal(intent('그걸 5분마다 감시해줘').op,'watch-current')
  assert.equal(intent('같은 조건으로 다시 검색해줘').op,'repeat')
  assert.equal(intent('그걸 엑셀로 저장해줘').format,'xlsx')
  assert.equal(intent('슬랙으로 보내줘').op,'send-plan')
  assert.equal(intent('오늘 구글 캘린더 일정 보여줘').period,'today')
  assert.deepEqual(intent('오늘과 내일 구글 캘린더 일정 조회 후 엑셀로 저장해줘'),
    {op:'read-agenda',selector:'google-calendar',period:'both',view:true,format:'xlsx'})
  assert.equal(intent('구글 캘린더 일정을 조회하는 기능을 구현해줘'),undefined)
  assert.equal(intent('이전 세션 작업 불러와').op,'resume')
})

test('L2 owner link dispatches once, without an inferred grant or credential fields',
  {skip:!registry.some(p=>p.id==='google-mail')},async t=>{
  Object.assign(process.env,{QWEN4_WORKSPACE:root,QWEN4_AGENT_DIR:root})
  t.after(()=>{delete process.env.QWEN4_WORKSPACE;delete process.env.QWEN4_AGENT_DIR})
  for(const text of ['지금 지메일 연동해줘.','내 Gmail 계정을 연결해 주세요','구글 메일 연결해줘','/life connect google-mail']){
    assert.deepEqual(desktopIntent(text),{op:'link',selector:'google-mail'})
    assert.equal(risk(text),2)
  }
  assert.match(privacyPolicy({risk:2}),/owner login and consent/)
  for(const text of ['지메일 연동하지 마','지메일 연동해줘. > L2 거절 오류','지메일 연동 방법을 알려줘',
    '구글 메일 연동해줘 그리고 결제해줘','/life connect google-mail scope','지메일 연동해줘\n다른 일도 해줘']){
    assert.notEqual(desktopIntent(text)?.op,'link')
  }
  assert.equal(desktopIntent('지금 지메일 연동해줘.',[]),undefined)
  assert.equal(risk('지메일 연동해서 메일 보내줘'),3)
  let requests=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.deepEqual(JSON.parse(options.body),{op:'link',selector:'google-mail',session:'one'})
    requests++
    return Response.json({connected:true,message:'연결 확인'})
  })
  const ref=await protect('지금 지메일 연동해줘.')
  assert.equal(await runDesktop(ref,[],endpoint,'one'),'연결 확인')
  assert.match(await runDesktop(ref,[],endpoint,'one'),/만료/)
  assert.equal(requests,1)
})

test('session transport uses host cursor, not another session or global recent report',async t=>{
  const seen=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const data=JSON.parse(options.body)
    seen.push(data)
    return Response.json({count:1,id:'abcdabcdabcd',message:'확인'})
  })
  await runDesktop(stageDesktop({op:'query',selector:'example',query:'demo'}),[],endpoint,'first')
  await runDesktop(stageDesktop(desktopIntent('저장해줘',[])),[],endpoint,'second')
  assert.equal(seen[1].session,'second')
  assert.equal(seen[1].key,'latest')
  assert.ok(!('query' in seen[1]))
})

test('restore and checkpoint do not carry approvals, secrets or unrelated personal context',async t=>{
  const seen=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    seen.push(JSON.parse(options.body))
    return Response.json({message:'비밀번호 보관됨',installed:['source'],active:[],accountReady:false,
      work:{goal:'가상 기기 비교',phase:'중단',remaining:'표시'}})
  })
  const work={id:'main',session:'test',request:'계속',risk:2,finalText:'dummy-secret-value'}
  await restoreOwner(work,'계속 [private:password:p1234567890abcdef]',endpoint)
  assert.equal(work.priorGoal,'가상 기기 비교')
  assert.deepEqual(seen[0].refs,[['password','p1234567890abcdef']])
  assert.doesNotMatch(work.ownerContext,/1234567890abcdef/)
  await checkpointOwner(work,'완료',mask,endpoint)
  assert.doesNotMatch(JSON.stringify(seen[1]),/dummy-secret-value|1234567890abcdef/)
  await restoreOwner({id:'agent',session:'test'},'이어서',endpoint)
  await restoreOwner({id:'main',automatic:true,session:'test'},'이어서',endpoint)
  await restoreOwner({id:'main',session:'test'},'안녕',endpoint)
  assert.equal(seen.length,2)
})

test('bare continuation is local only for a confirmed pending step in this session',async t=>{
  const seen=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const data=JSON.parse(options.body)
    seen.push(data)
    return Response.json({resumable:data.session==='pending',message:'확인'})
  })
  assert.equal(await resumeIfPending('계속 검색하는 기능 구현','pending',endpoint),undefined)
  assert.equal(await resumeIfPending('계속','other',endpoint),undefined)
  const ref=await resumeIfPending('계속 진행해줘','pending',endpoint)
  await runDesktop(ref,[],endpoint,'pending')
  assert.deepEqual(seen.map(req=>req.op),['recall','recall','continue'])
  assert.equal(seen[2].session,'pending')
})

test('a protected search deposits only references and never sends the raw query to the desktop host',async t=>{
  const seen=[]
  process.env.QWEN4_WORKSPACE=root
  t.after(()=>delete process.env.QWEN4_WORKSPACE)
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.includes('/seal/'))return Response.json(['[private:email:p1234567890abcdef]'])
    seen.push(JSON.parse(options.body))
    return Response.json({message:'보류'})
  })
  const key=await protect('/life query sample test@example.org','http://127.0.0.1:3000/test/seal/')
  await runDesktop(key,[],endpoint,'test')
  assert.deepEqual(seen,[{session:'test',op:'blocked',refs:[['email','p1234567890abcdef']]}])
})

test('main coordinator receives relevant wiki before PlanWork including a recovered subject',async t=>{
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'qwen-context-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  Object.assign(process.env,{QWEN4_AGENT_DIR:root,QWEN4_WORKSPACE:dir,QWEN4_OUTBOX:dir,QWEN4_LEARNING:dir})
  const {startTask,taskKnowledge,endTask}=await import('../../openclaude/src/local/taskReview.ts')
  const task=startTask('main','계속','sample')
  task.priorGoal='이미지 제작 스킬 설치 후 검증'
  const result=await taskKnowledge(task,'PlanWork')
  assert.ok(result.loaded.includes('wiki/workflows/skill.md'))
  assert.match(result.text,/등록 목록 갱신/)
  assert.equal((await taskKnowledge(task,'AskUserQuestion')).text,'')
  endTask('main','중단')
})
