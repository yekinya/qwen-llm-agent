import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createRequire} from 'node:module'
import {getEventListeners} from 'node:events'
import {readFileSync} from 'node:fs'
import {OwnerProgress} from '../../openclaude/src/local/ownerProgress.ts'
import {imageDeadline} from '../../openclaude/src/tools/FileReadTool/imageDeadline.ts'

const m=60_000
test('first notice at five minutes, then once per minute without progress or poll spam',()=>{
  const p=new OwnerProgress(),events=[]
  p.subscribe(notice=>events.push(notice))
  p.begin(0)
  p.tool('main','a','Bash',100)(true,200)
  p.tool('main','b','Read',1000)
  for(let t=0;t<5*m;t+=4000)assert.equal(p.tick({},t),undefined)
  const first=p.tick({},5*m)
  assert.equal(first.stalled,false) // The last Read started a second into the turn.
  assert.match(first.text,/5분 .*Read.*도구 결과 1건.*Bash 성공/)
  assert.equal(p.tick({},5*m+59999),undefined)
  assert.ok(p.tick({},6*m).stalled)
  assert.equal(events.length,2)
  p.tick({},12*m+500)
  assert.equal(events.length,3)
  assert.equal(p.tick({},12*m+900),undefined)
  p.stop('main')
  assert.equal(p.tick({},13*m),undefined)
})
test('approvals, real streaming output and child work remain distinct from idle time',()=>{
  const p=new OwnerProgress()
  p.begin(0)
  p.phase('main','모델 응답 대기',50)
  p.modelDelta('main',5*m-200)
  const first=p.tick({},5*m)
  assert.match(first.text,/응답 수신 중/)
  assert.equal(first.stalled,false)
  const finish=p.tool('worker','a','Bash',5*m+100)
  p.shellBytes('worker','a',800,6*m-20)
  assert.match(p.tick({workers:1,done:1,total:3},6*m).text,/하위 작업 Bash.*800바이트.*계획 1\/3/)
  p.shellBytes('worker','a',800,8*m-1)
  assert.equal(p.tick({},8*m).stalled,false)
  assert.equal(p.tick({},11*m).stalled,true)
  const wait=p.tick({waiting:true},12*m)
  assert.equal(wait.stalled,false)
  assert.match(wait.text,/승인/)
  finish(false,12*m+10)
  finish(true,12*m+20)
  p.stop('worker')
  const progress=p.tick({issues:1,files:2},13*m).text
  assert.match(progress,/결과 1건.*Bash 확인.*변경 2개/)
  assert.doesNotMatch(progress,/실패|오류|미해결/)
})
test('new requests reset counts, stale callbacks and raw tool inputs stay out of reports',()=>{
  const p=new OwnerProgress()
  p.begin(1)
  const late=p.tool('main','same','Read',2)
  p.begin(1000)
  p.tool('main','same','mcp__private__secret',2000)
  late(true,2400)
  const msg=p.tick({},5*m+1000)
  assert.match(msg.text,/MCP.*결과 0건/)
  assert.doesNotMatch(msg.text,/secret|private|Read/)
})
test('image reads complete, time out or abort without leaking abort listeners',async()=>{
  const ctl=new AbortController()
  const hang=()=>new Promise(()=>{})
  assert.equal(await imageDeadline(async()=>42,ctl.signal),42)
  await assert.rejects(imageDeadline(hang,ctl.signal,20),/Read timeout/)
  assert.equal(getEventListeners(ctl.signal,'abort').length,0)
  const blocked=imageDeadline(hang,ctl.signal)
  ctl.abort()
  await assert.rejects(blocked,{name:'AbortError'})
  assert.equal(getEventListeners(ctl.signal,'abort').length,0)
  await assert.rejects(imageDeadline(()=>assert.fail(),ctl.signal),{name:'AbortError'})
})
test('the built CLI resolves sharp without an inert native proxy',async()=>{
  const code=readFileSync(new URL('../../openclaude/dist/cli.mjs',import.meta.url),'utf8')
  assert.equal(code.includes('// native-stub:sharp'),false)
  assert.ok(code.includes('import("sharp")'))
  const sharp=createRequire(new URL('../../openclaude/package.json',import.meta.url))('sharp')
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xWZkAAAAASUVORK5CYII=','base64')
  assert.equal((await sharp(png).metadata()).width,1)
})
