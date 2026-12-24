import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {load,save,create,note,route,followUp,aboutWork,keywords,sharing,describe,routingInput} from '../../openclaude/src/local/taskContext.mjs'

test('replies to the conversation going on stay in it without asking the model',()=>{
  for(const s of ['응','네 진행해','다시해','계속','3','2번','그거 다시 열어봐','아니 로그인 성공했다고. 왜 닫아'])assert.equal(followUp(s),true,s)
  // "11번가" starts with a number but names a site; a new subject is not a reply.
  for(const s of ['11번가 로그인해줘','쿠팡','제천 시청 홈페이지에 공지사항 봐줘','내 git repo 목록 보여줘'])assert.equal(followUp(s),false,s)
})

test('a question about the work itself is recognised',()=>{
  for(const s of ['작업하던게 뭐있지?','진행 중인 작업 알려줘','작업 목록 보여줘'])assert.equal(aboutWork(s),true,s)
  for(const s of ['생수 검색해줘','강아지가 양파 먹어도 돼?'])assert.equal(aboutWork(s),false,s)
})

test('keywords name the subject, not the verbs every request uses',()=>{
  assert.deepEqual([...keywords('11번가에서 검색해봐')],['11번가'])
  assert.deepEqual([...keywords('내 git repo 목록 보여줘')],['git','repo'])
  assert.equal(keywords('다시 로그인 시도할게 창 열어').has('로그인'),false)
  const tasks=[{id:'1',title:'블로그 저장소 체크아웃',requests:['git 에 내 blog main channel 이란 repo 체크아웃'],updated:1},
    {id:'2',title:'쿠팡 생수',requests:['쿠팡 로그인해서 생수 주문'],updated:2}]
  assert.equal(sharing('내 git repo 목록 보여줘',tasks).id,'1')
  assert.equal(sharing('강아지가 양파 먹어도 돼?',tasks),undefined)
})

function registry(){
  const r={current:null,next:1,tasks:[]}
  const a=create(r,{title:'뽐뿌 내 글',session:'s1',request:'뽐뿌 로그인해서 내 글 목록'})
  const b=create(r,{title:'쿠팡 생수',session:'s2',request:'쿠팡에서 생수 검색'})
  r.current=b.id
  return {r,a,b}
}

test('the model picks the context; a "new" answer that names an existing subject goes there',async()=>{
  const {r,a,b}=registry()
  const asked=[]
  const ask=answer=>async input=>{asked.push(input);return answer}
  assert.equal((await route('뽐뿌 최근글 알려줘',r,{ask:ask('{"task":1}')})).task,a)
  assert.equal((await route('생수 2L로 바꿔',r,{ask:ask('{"task":"current"}')})).task,b)
  assert.deepEqual((await route('강아지가 양파 먹어도 돼?',r,{ask:ask('{"task":"new","title":"강아지 음식"}')})).create,{title:'강아지 음식'})
  assert.equal((await route('뽐뿌 인기글 3번째는?',r,{ask:ask('{"task":"new","title":"뽐뿌 인기글"}')})).task,a)
  // A reply goes on without a model call.
  const before=asked.length
  assert.equal((await route('다시해',r,{ask:ask('{"task":"new"}')})).task,b)
  assert.equal(asked.length,before)
  // The model sees the contexts and the request, newest first, and nothing it should follow.
  assert.match(asked[0],/지금 작업: #2 쿠팡 생수/)
  assert.match(asked[0],/#1 뽐뿌 내 글/)
  assert.match(asked[0],/새 요청: "뽐뿌 최근글 알려줘"/)
})

test('an unavailable or unreadable model keeps the request in the current context',async()=>{
  const {r,b}=registry()
  assert.equal((await route('뭔가 새로운 요청',r,{ask:async()=>{throw Error('down')}})).task,b)
  assert.equal((await route('뭔가 새로운 요청',r,{ask:async()=>'잘 모르겠습니다'})).task,b)
  assert.equal((await route('뭔가 새로운 요청',r,{ask:async()=>'{"task":99}'})).task,b)
})

test('the registry keeps titles, recent requests and states, and lists them for the owner',()=>{
  const dir=mkdtempSync(join(tmpdir(),'qwen-contexts-'))
  try{
    const path=join(dir,'contexts.json')
    const {r,a,b}=registry()
    for(let i=0;i<9;i++)note(a,'요청 '+i)
    b.state='background'; a.result='내 글 3건을 찾았습니다'
    save(r,path)
    const back=load(path)
    assert.equal(back.tasks.length,2)
    assert.equal(back.tasks.find(t=>t.id==='1').requests.length,6)
    const text=describe(back)
    assert.match(text,/▶ #2 쿠팡 생수 · 백그라운드 진행 중/)
    assert.match(text,/#1 뽐뿌 내 글 · 대기 .*결과: 내 글 3건을 찾았습니다/s)
    assert.deepEqual(load(join(dir,'missing.json')),{current:null,next:1,tasks:[]})
    assert.doesNotMatch(routingInput('x',back),/결과/)
  }finally{rmSync(dir,{recursive:true,force:true})}
})
