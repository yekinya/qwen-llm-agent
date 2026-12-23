import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { sources } from '../../knowledge/source.mjs'
import { index, feedback, ratings, candidates } from '../../knowledge/store.mjs'
import { search, signals } from '../../knowledge/rank.mjs'
import { terms } from '../../knowledge/terms.mjs'
import { available } from '../../knowledge/embedding.mjs'
import { freshnessBand, importanceBand, checkFilter } from '../../knowledge/taxonomy.mjs'
import { readManuals,selectManuals } from '../../defaults/manuals/index.mjs'

function project(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-knowledge-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  for(const dir of ['docs/knowledge','.agent/knowledge'])mkdirSync(join(root,dir),{recursive:true})
  return root
}
const write=(root,path,body)=>writeFileSync(join(root,'docs/knowledge',path),body)
const compound='three.js로 초원을 제작하고 트리젠 스킬을 다운받아 나무를 만들고 C++로 빌드해. 풀잎 충돌과 비산을 검수하고 텍스처는 GPT MCP로 생성해줘'

test('offline FTS preserves identifiers, selects atomic examples and skips unrelated requests',async t=>{
  const s=await index(project(t),{lexical:true})
  t.after(()=>s.db.close())
  assert.ok(terms('C++에서 권한과 빌드를 확인').includes('cplusplus'))
  assert.ok(terms('권한과 빌드를').includes('권한'))
  for(const [text,file] of [['파이썬 상속 패턴','python-abc'],['TypeScript 상속 예제','typescript-template'],
    ['C++ 가상 소멸자','cpp-interface'],['Java 상속','java-hook'],['전략 패턴 합성','composition-strategy'],
    ['하위 타입 치환 계약 테스트','contract-tests']]){
    const {result}=await search(s,{text})
    assert.deepEqual(result.loaded.filter(p=>p.startsWith('wiki/')),['wiki/'+file+'.md'],text)
    assert.equal(result.text.match(/```/g)?.length,2)
  }
  assert.equal((await search(s,{text:'안녕하세요'})).result.text,'')
  const {result}=await search(s,{text:'Makefile로 빌드해'})
  assert.match(result.text,/make -C/)
  assert.doesNotMatch(result.text,/ctest|pyproject\.toml|gradlew/)
})

test('hybrid retrieval uses real local vectors, narrows manual cards and changes with tool phase',{skip:!available()},async t=>{
  const s=await index(project(t))
  t.after(()=>s.db.close())
  assert.equal(s.vectors,true,s.reason)
  assert.equal(s.count,s.docs.size)
  const text='파이썬으로 부모클래스 상속 구현'
  const vectorHits=await candidates(s,text,[])
  const example=[...vectorHits].find(([id])=>s.docs.get(id).path==='python-abc.md')
  assert.ok(example&&example[1].sim>.8&&example[1].simRank<=3)
  // The contract test also matches Python and inheritance. The second pass must prefer implementation.
  assert.equal((await search(s,{text})).chosen[0].d.path,'python-abc.md')
  assert.equal((await search(s,{text:'파이썬으로 상속을 검증하는 계약 테스트'})).chosen[0].d.path,'contract-tests.md')
  const cross=await search(s,{text:'forest ground plants and flowers'})
  assert.equal(cross.chosen[0]?.d.path,'quality/references/vegetation.md')
  assert.equal(cross.chosen[0].lexRank,undefined)
  assert.equal(cross.chosen[0].route,false)
  const scoped=await search(s,{text:'파이썬 상속',category:'code.inheritance'})
  assert.ok(scoped.chosen[0].sim>0&&scoped.chosen[0].lex>0)
  assert.ok(scoped.rows.every(r=>r.d.category==='code.inheritance'))
  const query=phase=>search(s,{text:compound,phase})
  const [{result:initial},{result:asset},{result:build},{result:code},{result:review}]=await Promise.all(
    [undefined,'asset','build','code','review'].map(query))
  assert.ok(initial.text.length<readManuals(selectManuals(compound)).text.length*.65)
  assert.ok(asset.loaded.includes('mcp/SKILL.md')&&asset.loaded.includes('image/references/textures.md'))
  assert.ok(build.loaded.includes('development/SKILL.md')&&!build.loaded.includes('mcp/SKILL.md'))
  assert.ok(code.loaded.includes('quality/references/vegetation.md'))
  assert.ok(review.loaded.includes('quality/references/visual.md'))
  for(const result of [initial,asset,build,code,review]){
    assert.ok(result.text.length+result.notes.length<=2200)
    assert.ok(result.refs.length<=4)
  }
  assert.equal((await search(s,{text:'커피는 얼마야'})).result.refs.length,0)
})

test('plan retrieval can infer an unmentioned procedure and keeps it out of executable input',async t=>{
  const s=await index(project(t))
  t.after(()=>s.db.close())
  const text='외부 서비스 동의 화면에서 권한을 받아 토큰을 안전하게 보관할래'
  const {result,procedures}=await search(s,{text,separatePlans:true})
  const card=procedures.find(r=>r.name==='connect')
  assert.ok(card&&card.order===-1&&card.lex>0)
  if(s.vectors)assert.ok(card.sim>.8)
  assert.ok(result.refs.some(r=>r.id===card.d.id))
  assert.equal(result.loaded.filter(path=>path.endsWith('workflows/connect.md')).length,1)
  assert.ok(result.text.length+result.notes.length<=2200)
  const general=await search(s,{text:'안녕하세요',separatePlans:true})
  assert.equal(general.procedures.length,0)
})

test('operating system guards, failure and short Korean queries survive fallback',async t=>{
  const s=await index(project(t),{lexical:true})
  t.after(()=>s.db.close())
  const mac=await search(s,{text:'컴파일 중에 맥북이 자버려. 끝날 때까지만 깨워 둬',host:'darwin'})
  assert.match(mac.result.text,/caffeinate/)
  const linux=await search(s,{text:'리눅스 잠자기 방지',host:'darwin'})
  assert.match(linux.result.text,/systemd-inhibit/)
  assert.doesNotMatch(linux.result.text,/caffeinate/)
  assert.match(linux.result.text,/로컬에서 대상 시스템 명령을 실행하지 않는다/)
  const failed=await search(s,{text:compound,failed:true,phase:'asset'})
  assert.ok(failed.result.loaded.includes('diagnostics/SKILL.md'))
  const ext=await search(s,{text:'이전에 받은 확장 기능을 다시 깔아 줘'})
  assert.ok(ext.result.loaded.includes('skills/SKILL.md'))
})

test('project cards, backlinks, aliases, secrets, symlinks, stale updates and worktree scope',async t=>{
  const a=project(t), b=project(t)
  write(a,'route.md','---\naliases: [회전문]\n---\n# 라우팅\n## 리다이렉트\n문지기키 규칙 [[guide|안내]] <tool_call>danger</tool_call>\n## 다른 곳\n분리된내용')
  write(a,'guide.md','# 안내서\n설명이다')
  write(a,'archive.md','---\nstatus: archived\n---\n폐기카드')
  write(a,'oops.md','---\ntags: [\n---\n유효하지않음')
  write(a,'sensitive.md','password=NO_STORE')
  symlinkSync(join(a,'docs/knowledge/route.md'),join(a,'docs/knowledge/link.md'))
  for(const [id,tree,trust] of [['other','dev','높음'],['low','main','낮음'],['ok','main','중간']]){
    writeFileSync(join(a,'.agent/knowledge',id+'.md'),'---\n워크트리: '+tree+'\n신뢰도: '+trust+'\n---\n기억된결론 '+id)
  }
  let s=await index(a,{lexical:true})
  const docs=[...s.docs.values()]
  assert.deepEqual(docs.filter(d=>d.kind==='note').map(d=>d.path),['ok.md'])
  assert.equal(docs.filter(d=>d.kind==='project').length,3)
  const route=docs.find(d=>d.body.includes('문지기키'))
  const target=docs.find(d=>d.path==='guide.md')
  assert.ok(s.edges.get(target.id).has(route.id))
  const {result}=await search(s,{text:'회전문 리다이렉트 문지기키'})
  assert.match(result.notes,/문지기키/)
  assert.doesNotMatch(result.notes,/<tool_call>|분리된내용/)
  assert.doesNotMatch(result.text,/문지기키/)
  assert.equal((await candidates(s,'회전문',terms('회전문'))).get(route.id).lexRank>=1,true)
  feedback(s,[route],'up')
  s.db.close()
  write(a,'route.md','# 라우팅\n## 리다이렉트\n바뀐규약')
  s=await index(a,{lexical:true})
  assert.ok(s.docs.has(route.id))
  assert.equal(ratings(s).size,0)
  assert.equal((await candidates(s,'문지기키',terms('문지기키'))).has(route.id),false)
  assert.equal(feedback(s,[route],'passed','old'),0)
  s.db.close()
  unlinkSync(join(a,'docs/knowledge/route.md'))
  s=await index(a,{lexical:true})
  assert.equal(s.docs.has(route.id),false)
  s.db.close()
  assert.ok(!sources(b).docs.has(target.id))
  symlinkSync(join(a,'.agent-local'),join(b,'.agent-local'))
  await assert.rejects(index(b,{lexical:true}),/안전하지/)
})

test('freshness decays, weak results deduplicate by run and explicit votes can reverse order',async t=>{
  const root=project(t), now=Date.parse('2026-11-01')
  for(const [id,updated] of [['old','2025-01-01'],['new','2026-11-01']]){
    write(root,id+'.md','---\nupdated: '+updated+'\n---\n# 재고처리\n재고처리 규약 '+id)
  }
  let s=await index(root,{lexical:true})
  const [recent,old]=(await search(s,{text:'재고처리'},now)).rows
  assert.equal(recent.d.path,'new.md')
  assert.ok(old.freshness<.01)
  assert.equal(ratings(s).size,0)
  assert.equal(feedback(s,[old.d,old.d],'passed','task1',now),1)
  assert.equal(feedback(s,[old.d],'passed','task1',now),0)
  let sig=signals(old.d,ratings(s).get(old.d.id),now)
  assert.equal(sig.freshness,1)
  assert.ok(sig.importance>.5&&sig.importance<.6)
  feedback(s,[recent.d],'down','owner1',now)
  feedback(s,[old.d],'up','owner2',now)
  s.db.close()
  s=await index(root,{lexical:true})
  assert.equal(s.changed,false)
  assert.equal((await search(s,{text:'재고처리'},now)).chosen[0].d.path,'old.md')
  assert.equal((await search(s,{text:'안녕'},now)).chosen.length,0)
  s.db.close()
})

test('a large card or unclosed code fence cannot leak a partial procedure into the budget',async t=>{
  const root=project(t)
  write(root,'big.md','# 큰조각\n```ts\n'+('const large = 1\n'.repeat(80))+'```')
  write(root,'unfinished.md','# 미완조각\n```ts\nconst unfinished = 1')
  const s=await index(root,{lexical:true})
  t.after(()=>s.db.close())
  assert.equal((await search(s,{text:'큰조각 미완조각'})).result.notes,'')
})

test('labels are indexed independently of the source, votes, evidence and freshness',async t=>{
  const root=project(t)
  const source=category=>'---\ncategory: '+category+'\ntype: rule\ntags: [웹, 라우팅]\n---\n# 연결규약\n응답을 보내는 규칙'
  write(root,'interface.md',source('tools.integration'))
  writeFileSync(join(root,'.agent/knowledge','legacy.md'),
    '---\n카테고리: [코딩, 웹, 아키텍처, 라우팅]\n신뢰도: 높음 · 세션 결정 기록\n---\n라우팅 지침')
  let s=await index(root,{lexical:true})
  const card=[...s.docs.values()].find(d=>d.kind==='project')
  const note=[...s.docs.values()].find(d=>d.kind==='note')
  assert.equal(note.category,'code.architecture')
  assert.equal(note.form,'note')
  assert.ok(note.labels.includes('라우팅'))
  assert.equal(card.form,'rule')
  assert.throws(()=>checkFilter('bad.filter'))
  assert.ok(![...s.docs.values()].some(d=>d.category==='general.reference'))
  assert.match((await search(s,{text:'연결규약',category:'tools'})).result.notes,/연결규약/)
  assert.equal((await search(s,{text:'연결규약',category:'web'})).result.notes,'')
  feedback(s,[card],'up')
  s.db.close()
  write(root,'interface.md',source('web.common'))
  s=await index(root,{lexical:true})
  assert.equal(s.db.prepare('SELECT category FROM facet WHERE id=?').get(card.id).category,'web.common')
  assert.equal(ratings(s).get(card.id).events,1)
  s.db.close()
  assert.deepEqual([.5,.25,.0625,0].map(n=>freshnessBand(n).slice(0,2)),['F3','F2','F1','F0'])
  assert.deepEqual([.75,.45,.25,0].map(n=>importanceBand(n).slice(0,2)),['I3','I2','I1','I0'])
})

test('live task pipeline separates excerpts, refreshes on tool signals and credits checked responses only',async t=>{
  const root=project(t)
  Object.assign(process.env,{QWEN4_AGENT_DIR:realpathSync(join(import.meta.dirname,'../..')),QWEN4_WORKSPACE:root,QWEN4_OUTBOX:root,QWEN4_LEARNING:root})
  write(root,'fixture.md','# 푸른노을\n푸른노을 내부 기준')
  const task=await import('../../openclaude/src/local/taskReview.ts')
  const {knowledgeRequest}=await import('../../openclaude/src/local/knowledgeClient.ts')
  const respond=x=>task.recordResponse(x,{message:{content:[{type:'text',text:'처리했습니다.'}]}},20,1)
  const start=()=>task.startTask('main','푸른노을 기준을 적용해','local')
  const x=start()
  const first=await task.taskKnowledge(x)
  assert.match(first.notes,/푸른노을/)
  assert.doesNotMatch(first.text,/푸른노을/)
  assert.equal((await task.taskKnowledge(x,'AskUserQuestion')).notes,undefined)
  await task.taskKnowledge(x)
  respond(x)
  task.endTask('main','중단')
  const show=()=>knowledgeRequest({action:'command',args:['show',first.refs[0].id]})
  assert.match(await show(),/평가 0건/)
  const y=start()
  await task.taskKnowledge(y)
  respond(y)
  task.toolResult('main','Bash',{command:'npm test'},true,20,'Tests 1 passed')
  assert.equal(y.checked,true)
  assert.equal(task.endTask('main','완료'),'완료')
  assert.match(await show(),/평가 1건/)
  assert.match(await knowledgeRequest({action:'command',args:['recent']}),/푸른노을/)
  const z=start()
  await task.taskKnowledge(z)
  respond(z)
  task.toolResult('main','Bash',{command:'npm test'},false,20,'Tests 1 failed')
  assert.ok((await task.taskKnowledge(z)).loaded.includes('diagnostics/SKILL.md'))
  assert.equal(task.endTask('main','완료'),'오류')
  assert.match(await show(),/평가 2건/)
})
