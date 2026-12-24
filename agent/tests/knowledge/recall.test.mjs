import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,readFileSync,existsSync,utimesSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {requests,last,now,manualsReport,recallIntent} from '../../tools/recall/recall.mjs'

const agent=join(dirname(fileURLToPath(import.meta.url)),'../..')
function workspace(){
  const ws=realpathSync(mkdtempSync(join(tmpdir(),'qwen-recall-')))
  mkdirSync(join(ws,'.agent/history.noindex/s1'),{recursive:true})
  mkdirSync(join(ws,'.agent/cli/config'),{recursive:true})
  mkdirSync(join(ws,'.agent/knowledge/코딩/웹'),{recursive:true})
  const run=(id,at,title,result,phase='완료')=>writeFileSync(join(ws,'.agent/history.noindex/s1',id+'.json'),JSON.stringify(
    {session:'s1',run:id,thread:'main',title,started:new Date(at).toISOString(),phase,elapsedMs:65000,written:['src/a.ts'],
     outcome:{status:'done',result:phase+' · '+title+'\n보고 · '+result+'\n실제 도구 호출 3건 · 하위 작업 0건'}}))
  const t0=Date.parse('2026-12-18T01:00:00Z')
  run('r1',t0,'로그인 페이지 만들어줘','로그인 페이지를 만들고 테스트 4개 통과')
  run('r2',t0+600000,'대시보드 차트 색 바꿔줘','차트 팔레트를 바꿨습니다')
  // Typed while r1 was busy: queued, so its time is before r2 started by several minutes.
  writeFileSync(join(ws,'.agent/cli/config/history.jsonl'),[
    {display:'로그인 페이지 만들어줘 (이메일 형식 검사 포함)',timestamp:t0-1000,project:ws,sessionId:'s1'},
    {display:'대시보드 차트 색 바꿔줘',timestamp:t0+2000,project:ws,sessionId:'s1'},
    {display:'/reload',timestamp:t0+3000,project:ws,sessionId:'s1'},
  ].map(r=>JSON.stringify(r)).join('\n')+'\n')
  writeFileSync(join(ws,'.agent/knowledge/코딩/웹/n1.md'),'---\n카테고리: 코딩/웹\n신뢰도: 높음\n---\n폼 검증은 서버에서도 한다\n')
  return ws
}

test('past requests, the last task and the manuals come from the project records',()=>{
  const ws=workspace()
  try{
    const r=requests({ws})
    assert.match(r,/전체 2건/)
    assert.ok(r.indexOf('대시보드')<r.indexOf('로그인'),'newest first')
    assert.match(r,/요청: 로그인 페이지 만들어줘 \(이메일 형식 검사 포함\)/,'the full typed request, paired by text even though it was queued')
    assert.match(r,/결과: 로그인 페이지를 만들고 테스트 4개 통과/)
    assert.doesNotMatch(r,/완료 · 로그인|실제 도구 호출/)
    assert.match(requests({ws,query:'차트'}),/"차트" 1건/)
    const l=last({ws})
    assert.match(l,/대시보드 차트 색 바꿔줘/)
    assert.match(l,/바꾼 파일: src\/a.ts/)
    assert.match(now({ws}),/진행 중인 작업이 없습니다/)
    const m=manualsReport({ws})
    assert.match(m,/지식 노트 · 1건 · 코딩 1/)
    assert.match(m,/폼 검증은 서버에서도 한다/)
    assert.match(manualsReport({ws,query:'google'}),/references\/google.md/)
  }finally{rmSync(ws,{recursive:true,force:true})}
})

test('a question about past work reaches the model with the records; other requests get nothing extra',()=>{
  const ws=workspace()
  try{
    const hook=prompt=>execFileSync(process.execPath,[join(agent,'core/events.mjs')],{input:JSON.stringify({session_id:'s1',hook_event_name:'UserPromptSubmit',prompt}),
      env:{PATH:process.env.PATH,QWEN4_WORKSPACE:ws,QWEN4_STATE_DIR:join(ws,'.agent/cli')}}).toString()
    const asked=JSON.parse(hook('내가 그간 했던 작업 정리해줘')).hookSpecificOutput.additionalContext
    assert.match(asked,/qwen recall requests/)
    assert.match(asked,/질문하신 내용, 방금 한 일, 지금 하는 일/)
    assert.match(asked,/대시보드 차트 색 바꿔줘/)
    const plain=JSON.parse(hook('버튼 색 바꿔줘')).hookSpecificOutput.additionalContext
    assert.doesNotMatch(plain,/qwen recall/)
    assert.match(plain,/Request ID \d{8}-\d{6}\. Working files for this request .* go in \.agent-local\/tmp\/\d{8}-\d{6}\//)
  }finally{rmSync(ws,{recursive:true,force:true})}
  assert.equal(recallIntent('qwen 에이전트 핵심 기능'),'features')
})

test('each request has its own folder; what a request left loose in .agent-local is filed there at the next request',async()=>{
  const {begin,end}=await import('../../tools/recall/request-folder.mjs')
  const ws=realpathSync(mkdtempSync(join(tmpdir(),'qwen-folder-')))
  const state=join(ws,'.agent/cli')
  mkdirSync(state,{recursive:true})
  mkdirSync(join(ws,'.agent-local/quality'),{recursive:true})
  writeFileSync(join(ws,'.agent-local/old-notes.txt'),'before any request')
  // Made long before (macOS moves the creation time back with the modification time).
  utimesSync(join(ws,'.agent-local/old-notes.txt'),new Date(Date.now()-86400000),new Date(Date.now()-86400000))
  try{
    const first=begin({ws,state,session:'s1',prompt:'뉴스 이미지 저장해줘',now:new Date(Date.now()-600000)})
    assert.match(first.folder,/^\.agent-local\/tmp\/\d{8}-\d{6}\/$/)
    // The request put its images at the top level instead of its folder.
    mkdirSync(join(ws,'.agent-local/images'))
    writeFileSync(join(ws,'.agent-local/images/a.png'),'png')
    const second=begin({ws,state,session:'s1',prompt:'다음 요청'})
    // Too fresh to move: another session may still be writing it.
    assert.deepEqual(second.moved,[])
    // At session end the quiet rule is skipped: the session is the one that made it.
    writeFileSync(join(state,'request-s1.json'),JSON.stringify({id:first.id,at:Date.now()-600000,session:'s1',prompt:'뉴스 이미지 저장해줘'}))
    assert.deepEqual(end({ws,state,session:'s1'}),['images'])
    assert.equal(readFileSync(join(ws,'.agent-local/tmp',first.id,'images/a.png'),'utf8'),'png')
    assert.match(readFileSync(join(ws,'.agent-local/tmp',first.id,'요청.txt'),'utf8'),/뉴스 이미지 저장해줘[\s\S]*옮김 · images/)
    // Made before the request, and the harness's own folders, stay where they are.
    assert.ok(existsSync(join(ws,'.agent-local/old-notes.txt'))&&existsSync(join(ws,'.agent-local/quality')))
  }finally{rmSync(ws,{recursive:true,force:true})}
})

test('a loose file in tmp/ is filed too, but only where tools keep their temp files in tmp/system',async()=>{
  const {settle}=await import('../../tools/recall/request-folder.mjs')
  const ws=realpathSync(mkdtempSync(join(tmpdir(),'qwen-folder-')))
  try{
    mkdirSync(join(ws,'.agent-local/tmp/system'),{recursive:true})
    const at=Date.now()-1000
    for(const n of ['page.html','TemporaryDirectory.abc','x.lock'])writeFileSync(join(ws,'.agent-local/tmp',n),'x')
    assert.deepEqual(settle(ws,{id:'20261218-100000',at},{quiet:0,systemTemp:false}),[])
    assert.deepEqual(settle(ws,{id:'20261218-100000',at},{quiet:0,systemTemp:true}),['tmp/page.html'])
    assert.ok(existsSync(join(ws,'.agent-local/tmp/20261218-100000/page.html'))&&existsSync(join(ws,'.agent-local/tmp/TemporaryDirectory.abc')))
  }finally{rmSync(ws,{recursive:true,force:true})}
})
