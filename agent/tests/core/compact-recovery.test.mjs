import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'

import {runtime} from '../../model/model-runtime.mjs'
import {settingsPath} from '../../model/model-options.mjs'

const agent = fileURLToPath(new URL('../..',import.meta.url))
test('parallel calls count new results exactly once; a post-summary hard stop includes the last completed batch',()=>{
  const script = `
    import assert from 'node:assert/strict'
    import {summaryPrefix,completedPrefix,getAutoCompactThreshold,getEffectiveContextWindowSize} from './src/services/compact/autoCompact.ts'
    import {tokenCountWithEstimation,tokenCountFromLastAPIResponse} from './src/utils/tokens.ts'
    const threshold=getAutoCompactThreshold('qwen4')
    assert.equal(threshold,23347)
    const before=[
      {type:'system',subtype:'compact_boundary',compactMetadata:{}},
      {type:'user',isCompactSummary:true,message:{content:'s'.repeat(2690)}}
    ]
    const call=(i,measured=false)=>({type:'assistant',message:{
      model:'qwen4',id:'parallel',usage:{input_tokens:measured?15826:0,output_tokens:measured?258:0},
      content:[{type:'tool_use',id:'read-'+i,name:'Read',input:{file_path:'page-'+i+'.css'}}]}})
    const results=[151,2441,4076,17130,4926].map((length,i)=>({type:'user',message:{content:[
      {type:'tool_result',tool_use_id:'read-'+i,content:'x'.repeat(length)}]}}))
    const calls=results.map((_,i)=>call(i,i===4))
    const rows=[...before,...calls,...results]
    const interleaved=[...before,...calls.flatMap((m,i)=>[m,results[i]])]
    assert.equal(tokenCountFromLastAPIResponse(rows),16084)
    assert.equal(tokenCountWithEstimation(rows),23266)
    assert.equal(tokenCountWithEstimation(interleaved),23266)
    assert.equal(summaryPrefix(rows,1229).length,0)
    assert.equal(completedPrefix(rows.slice(0,-1),1229).length,0)
    results[4].message.content[0].content+='x'.repeat(1024)
    assert.ok(tokenCountWithEstimation(rows)>threshold)
    const next={type:'user',message:{content:'Keep my new request exactly.'}}
    assert.deepEqual(completedPrefix([...rows,next],1229),rows)
    assert.deepEqual(completedPrefix(interleaved,1229),interleaved)
    assert.deepEqual(completedPrefix([...before,next],1229),[])
    process.env.QWEN4_AGENT_CONTEXT='500000'
    assert.equal(getEffectiveContextWindowSize('qwen4'),450000)
    assert.equal(getAutoCompactThreshold('qwen4'),447000)
    process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS='81920'
    process.env.QWEN4_MANAGED_MODEL='model-id'
    process.env.OPENAI_MODEL='qwen4'
    for (const engine of ['splash','llama']) {
      process.env.QWEN4_ENGINE=engine
      assert.equal(getEffectiveContextWindowSize('qwen4'),418080)
      assert.equal(getAutoCompactThreshold('qwen4'),415080)
    }
    process.env.OPENAI_MODEL='another-alias'
    assert.equal(getEffectiveContextWindowSize('another-alias'),418080)
    process.env.QWEN4_ENGINE='openai-local'
    assert.equal(getEffectiveContextWindowSize('qwen4'),436000)
  `
  const r=spawnSync(join(agent,'bin/bun'),['-e',script],{cwd:join(agent,'openclaude'),encoding:'utf8',
    env:{...process.env,QWEN4_AGENT_CONTEXT:'32768',CLAUDE_CODE_MAX_OUTPUT_TOKENS:'8192'}})
  assert.equal(r.status,0,r.stderr)
})

test('installed CLI recovers after a prior summary and a large batch, preserves a pending prompt on resume',
  {skip:process.platform!=='darwin',timeout:180000}, t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'compact-recovery-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const run = prompt=>spawnSync(join(agent,'bin/qwen'),['--shared-session','compact-recovery','--tools','','-p',prompt],
    {cwd:root,encoding:'utf8',timeout:75000})
  const first=run('1 더하기 2를 계산해. 숫자 하나만 답해.')
  assert.equal(first.status,0,first.stderr||first.error?.message||first.stdout)
  const projects=join(root,'.agent/cli/config/projects')
  const project=join(projects,readdirSync(projects)[0])
  const transcript=join(project,readdirSync(project).find(f=>f.endsWith('.jsonl')))
  const read=()=>readFileSync(transcript,'utf8').trim().split('\n').map(JSON.parse)
  const saved=read()
  const stop=saved.findLast(m=>m.type==='assistant' && m.message.model===runtime.model)
  assert.ok(stop)
  const {sessionId,cwd,version,userType,entrypoint}=stop
  let parentUuid=null, stamp=Date.parse(stop.timestamp)
  const row=fields=>{
    const uuid=randomUUID()
    const item={sessionId,cwd,version,userType,entrypoint,uuid,parentUuid,timestamp:new Date(++stamp).toISOString(),isSidechain:false,...fields}
    parentUuid=uuid
    return item
  }
  const contents=['one','two','three','four'].map(s=>('check '+s+' complete\n').repeat(500))
  const mock=[
    row({type:'system',subtype:'compact_boundary',logicalParentUuid:stop.uuid,isMeta:true,
      level:'info',content:'Conversation compacted',compactMetadata:{trigger:'auto',preTokens:26298}}),
    row({type:'user',isCompactSummary:true,isVisibleInTranscriptOnly:true,message:{role:'user',content:'Previous task: read four short reports and wait for the next question.'}}),
    row({type:'assistant',message:{...stop.message,id:'previous-round',content:[{type:'text',text:'The reports are available.'}]}}),
    row({type:'user',message:{role:'user',content:'Check the reports.'}}),
    row({type:'assistant',message:{...stop.message,id:'fixture-batch',stop_reason:'tool_use',
      usage:{input_tokens:15826,output_tokens:258},content:contents.map((_,i)=>({type:'tool_use',name:'Read',id:'read'+i,input:{file_path:'report'+i+'.txt'}}))}}),
    ...contents.map((content,i)=>row({type:'user',message:{role:'user',content:[{type:'tool_result',tool_use_id:'read'+i,content}]}}))
  ]
  writeFileSync(transcript,[...saved,...mock].map(m=>JSON.stringify(m)).join('\n')+'\n')
  writeFileSync(settingsPath(join(root,'.agent/cli')),JSON.stringify({context:32768}))
  const prompt='이전 조회는 끝났어. 지금 21 더하기 26을 계산해서 숫자 하나만 답해.'
  const next=run(prompt)
  assert.equal(next.status,0,next.stderr || next.error?.message || next.stdout)
  assert.match(next.stdout,/\b47\b/)
  const after=read()
  const boundaries=after.filter(m=>m.subtype==='compact_boundary')
  assert.equal(boundaries.length,2,JSON.stringify({output:next.stdout,boundaries:boundaries.map(r=>r.compactMetadata)}))
  const recovery=boundaries.at(-1).compactMetadata
  assert.equal(recovery.localCompletedRounds,true)
  assert.ok(recovery.preTokens>=23347)
  const user=after.find(m=>m.type==='user' && m.message.content===prompt)
  assert.equal(recovery.preservedSegment.headUuid,user.uuid)
  assert.equal(after.filter(m=>m.message?.id==='fixture-batch').length,1)
  assert.ok(!after.some(m=>m.isApiErrorMessage))
})
