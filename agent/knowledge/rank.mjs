import { selectManuals, manualPreamble, visualKind } from '../defaults/manuals/index.mjs'
import { terms } from './terms.mjs'
import { candidates, ratings } from './store.mjs'
import { categories, matches } from './taxonomy.mjs'
import { requestedProcedures, workflowGuide } from '../defaults/manuals/workflow.mjs'
import { designScope,enrichGuide } from '../defaults/manuals/curriculum.mjs'
import { bookFor,libraryHint } from './books.mjs'
import { standards } from './standards.mjs'

const clamp=n=>Math.min(1,Math.max(0,n))
const overlap=(words,set)=>words.reduce((n,w)=>n+Number(set.has(w)),0)
const commands={
  'Makefile':/makefile|\b(?:g?make)\b/i, 'CMakeLists.txt':/cmake|ctest/i, 'package.json':/package\.json|npm|yarn|pnpm|node|bun/i,
  'pyproject.toml·requirements':/python|파이썬|pytest|unittest|pyproject/i, 'gradlew·mvnw':/gradle|mvn|java|자바/i,
  'go.mod·Cargo.toml·.csproj':/go\.mod|cargo|\.csproj|dotnet|rust/i,'다른 도구·모노레포':/monorepo|모노레포/i
}
const triage={'ENOENT·경로':/enoent|경로|없습니다|not found/i,'버전·설치':/설치|버전/i,
  '컴파일·링크·테스트':/컴파일|링크|테스트|compile|build|빌드/i,'권한·인증':/eperm|eacces|권한|sandbox|인증/i,
  '통신·기동':/timeout|네트워크|dns/i,'성공과 결과 불일치':/불일치|누락/i}
const phaseFiles={
  asset:['image/references/textures.md','image/SKILL.md','mcp/SKILL.md'],
  shader:['quality/references/rendering.md','quality/references/surface.md'],
  build:['development/SKILL.md','quality/references/software.md'],
  review:['quality/SKILL.md','quality/references/visual.md']
}
export function signals(d, rating, now){
  const last=Math.min(now,Math.max(d.updated,rating?.lastGood??0))
  const freshness=2**(-(now-last)/(45*86400000))
  const importance=clamp(.5+(d.priority-.5)*.5+.44*Math.tanh((rating?.votes??0)*.8))
  return {freshness,importance,events:rating?.events??0}
}

// Reuse the same FTS and embedding hits as document retrieval. Only reviewed
// procedure cards may shape the plan. No similarity score grants a capability.
function selectPlans(docs,hits,signalsByID,words,request,now){
  const explicit=request.explicit
  const pool=[]
  for(const d of docs.values()){
    if(d.kind!=='wiki'||!d.path.startsWith('workflows/')||!matches(d.category,request.category))continue
    const name=d.path.slice(10,-3), order=explicit.indexOf(name)
    const hit=hits.get(d.id)||{}
    const titleHits=overlap(words,new Set(terms(d.title+' '+d.tags)))
    const strong=hit.simRank<=3&&hit.sim>=.865
    const lexical=hit.lexRank<=4&&hit.lex>3&&titleHits>=2
    if(order<0&&!(strong&&titleHits||hit.simRank===1&&hit.sim>=.89||lexical))continue
    const sig=signals(d,signalsByID.get(d.id),now)
    const priority=order>=0&&(['control','privacy','connect','send','resume'].includes(name)||order===0&&(request.phase||request.lane))
    const score=Number(!!priority)*3+(order<0?0:1)+.45*clamp(((hit.sim??0)-.79)/.11)+
      (hit.lexRank ? .35/(1+.18*(hit.lexRank-1)):0)+.1*clamp(titleHits/3)+.05*sig.freshness+.15*(sig.importance-.5)
    pool.push({name,d,order,score,sim:hit.sim,lex:hit.lex})
  }
  const ranked=pool.sort((a,b)=>b.score-a.score)
  // Preserve the operational order of explicit steps. A single inferred
  // procedure can fill an empty slot without pulling in its neighbours.
  const inferred=ranked.find(r=>r.order<0)
  return ranked.filter(r=>r.order>=0||r===inferred).slice(0,4)
    .sort((a,b)=>(a.order<0?Infinity:a.order)-(b.order<0?Infinity:b.order))
}

export async function search(state,request,now=Date.now()){
  const {docs,edges}=state
  const {phase,failed,targets,ownerRequest,host}=request
  const text=request.text.normalize('NFC').trim().slice(0,4000)
  const view=request.view||visualKind(text)
  const focus=(request.focus||'').slice(0,100)
  const words=terms(focus+' '+text).slice(0,48)
  const query=new Set(words)
  const hints=[query.has('절전')&&'절전',query.has('스킬')&&'스킬',query.has('오류')&&'오류'].filter(Boolean)
  const selection=selectManuals([text,...hints].join(' '),{host,targets,failed,activity:phase,view,ownerRequest})
  const routed=new Set(selection.files)
  const stage=phaseFiles[phase]??[]
  const langs=['python','typescript','java','cplusplus','javascript','rust','swift','go','kotlin','csharp'].filter(w=>query.has(w))
  const hits=await candidates(state,focus+' '+text,words,request.category)
  const sims=[...hits.values()].map(r=>r.sim).filter(Number.isFinite).sort((a,b)=>b-a)
  const scores=ratings(state)
  const available=new Set([...docs.values()]
    .filter(d=>d.kind==='wiki'&&d.path.startsWith('workflows/')&&matches(d.category,request.category))
    .map(d=>d.path.slice(10,-3)))
  const explicit=requestedProcedures(text,phase,request.lane).filter(id=>available.has(id))
  const procedures=selectPlans(docs,hits,scores,words,{...request,text,explicit},now)
  const plans=procedures.map(p=>p.name)
  const guide=request.separatePlans?enrichGuide(workflowGuide(text,phase,plans,explicit),{...request,text,view}):{text:'',loaded:[]}
  const active=guide.steps?.find(s=>s.id===guide.active)
  const rules=standards(docs,hits,{...request,text,view},guide,d=>signals(d,scores.get(d.id),now))
  const scope=designScope(text,ownerRequest)
  const linked=new Set(active?.practice)
  const named=bookFor(text),observed=bookFor(focus)
  const family={spring_boot:'openjdk~21',react:'typescript','vue~3':'typescript',nextjs:'typescript',angular:'typescript',
    fastapi:'python~3.13',flask:'python~3.13','django~5.2':'python~3.13',express:'javascript','node~22_lts':'javascript'}
  const book=observed&&family[named]!==observed?observed:named
  const volume=({openjdk:'java',bash:'shell',spring_boot:'spring',tailwindcss:'tailwind'})[book?.split('~')[0]]??book?.split('~')[0]
  const shelf=book?.split('~')[0]
  const patternQuery=/상속|부모\s*클래스|가상\s*소멸자|전략\s*패턴|하위\s*타입\s*치환|override|inheritance|subclass/i.test(text)
  let activeDoc
  const rows=[]
  for(const d of docs.values()){
    if(!matches(d.category,request.category))continue
    const path=d.path
    if(d.kind==='wiki'&&path.startsWith('standards/'))continue
    const chapter=d.kind==='wiki'&&path.startsWith('books/')
    if(chapter&&(request.planning||failed||patternQuery||path!=='books/'+shelf+'.md'||phase&&phase!=='code'))continue
    if(d.kind==='wiki'&&path.startsWith('plans/')){
      if(active?.id===path.slice(6,-3)+'.'+d.heading.split(' ')[0])activeDoc=d
      continue
    }
    const practice=d.kind==='wiki'&&path.startsWith('practice/')
    const subject=practice&&path.slice(9,-3)
    if(subject==='design'&&['business','consumer'].includes(d.heading)&&
      (!scope.audience.includes(d.heading)||scope.media.length&&!scope.media.includes('web')))continue
    if(subject==='design'&&scope.media.length&&!scope.media.includes('web')&&!['type','palette','audit','brief','access'].includes(d.heading))continue
    const direct=practice&&linked.has(subject+'.'+d.heading)
    const focused=practice&&(subject===volume||subject==='frameworks'&&volume===d.heading)
    if(practice&&(failed||patternQuery||request.planning||request.step&&!direct&&!focused))continue
    if(practice&&d.language&&!focused&&!langs.includes(d.language))continue
    const procedure=d.kind==='wiki'&&path.startsWith('workflows/')
    const order=procedure?plans.indexOf(path.slice(10,-3)):-1
    // Plan cards have a separate budget at intake. They cannot displace
    // required manuals, implementation examples or worker-specific guidance.
    if(procedure&&(request.separatePlans||order<0))continue
    const file=d.kind==='manual'
    if(file&&path.startsWith('quality/references/web')&&scope.media.length&&!scope.media.includes('web')&&!view)continue
    const os=path.match(/\/references\/(macos|linux)\.md$/)?.[1]
    if(file&&os&&!selection.systems.includes(os))continue
    const isCmd=file&&path.endsWith('/commands.md')
    const isError=file&&path.endsWith('/triage.md')
    const rowMatch=isCmd ? commands[d.heading]?.test(focus||text) : isError ? triage[d.heading]?.test(text+' '+focus) : false
    if(isCmd&&!routed.has(path)&&!/\b(?:make|cmake|ctest|pytest|gradlew|mvnw)\b/i.test(text))continue
    if(isCmd&&!rowMatch)continue
    if(isError&&(!routed.has(path)||!rowMatch))continue
    const route=file&&routed.has(path)
    const stageIndex=file?stage.indexOf(path):-1
    const current=stageIndex>=0&&(phase!=='review'||route)
    const hit=hits.get(d.id)??{}
    if(!direct&&!procedure&&!route&&!current&&!rowMatch&&!hit.lexRank&&!hit.simRank&&!focused)continue
    // A clear multilingual nearest neighbour can stand on its own even without a common term.
    const standout=hit.simRank===1&&sims.length>=10&&sims[0]-sims[1]>.014&&sims[0]-sims.at(-1)>.038
    const semanticOnly=standout||hit.sim>.875&&hit.simRank<=2
    const heading=new Set(terms(d.title+' '+d.tags))
    const titleHits=overlap(words,heading)
    const bag=new Set([...heading,...terms(d.body)])
    const shared=overlap(words,bag)
    const pattern=d.kind==='wiki'&&d.category==='code.inheritance'
    if(!file&&!focused&&langs.length&&d.language&&!langs.includes(d.language))continue
    if(pattern){
      if(!/상속|부모\s*클래스|하위\s*클래스|재정의|다형성|추상|치환|템플릿\s*메|전략\s*패턴|합성|위임\s*패턴|가상\s*(함수|소멸)|override|extends|inherit|subclass|polymorph|abstract|strategy|composition|template method|liskov|\blsp\b/i.test(text)&&!(hit.sim>.88&&hit.simRank<=2))continue
    }
    const safety=file&&((failed&&path==='diagnostics/SKILL.md')||route&&/^(?:(?:system|packages|environment)\/references\/|system\/SKILL)/.test(path))
    if(file&&!safety&&!current&&!isError){
      if(phase==='build'&&!/^(?:development|diagnostics|node|runtime|containers|packages)\//.test(path))continue
      if(phase==='asset'&&!/^(?:image|mcp|diagnostics)\//.test(path))continue
      if((phase==='code'||phase==='review'||phase==='shader')&&/^(?:skills|mcp|image|llm)\//.test(path)&&view)continue
      if(query.has('상속')&&!/환경|설치|버전|설정/.test(text)&&path.startsWith('runtime/'))continue
    }
    const semantic=clamp(((hit.sim??0)-.80)/.1)
    const bm25=hit.lexRank?1/(1+.14*(hit.lexRank-1)):0
    const evidence=titleHits>0||shared>=2||hit.lex>2.5||semanticOnly
    if(!direct&&!focused&&!procedure&&!route&&!current&&!rowMatch&&!safety&&!evidence)continue
    if(practice&&!direct&&!focused&&!semanticOnly&&(!hit.lexRank||shared<2||!titleHits&&!text.split(/\s+/).some(w=>w.length>=3&&d.body.includes(w))))continue
    if(!route&&!current&&file&&!rowMatch){
      if(path.includes('/references/web-')&&!routed.has('quality/references/website.md')&&!semanticOnly)continue
      if(!titleHits&&!semanticOnly&&!(shared>=2&&hit.lex>4))continue
    }
    let relevance=.23*bm25+.25*semantic+.22*clamp(titleHits/2)+.15*clamp(shared/Math.max(2,words.length))
    if(route)relevance+=.32
    if(semanticOnly)relevance+=.33
    if(pattern)relevance+=.25
    if(chapter)relevance+=.36+.15*clamp(overlap(words,new Set(terms(d.heading)))/2)
    if(direct)relevance+=.78
    if(focused)relevance+=.42
    if(procedure)relevance+=.24/(1+order)
    if(pattern&&d.tags.includes('strategy')&&!/전략|합성|주입|strategy|composition/i.test(text))relevance-=.4
    if(pattern&&d.tags.includes('liskov')&&!/치환|테스트|검증|계약|test|lsp/i.test(text))relevance-=.4
    if(rowMatch)relevance+=.53
    if(current)relevance+=.8-.12*stageIndex
    if(phase==='code'&&route&&/vegetation|terrain|web-code|cave|landscape/.test(path))relevance+=.2
    if(safety)relevance+=1.2
    if(file&&phase==='review'&&route&&path.startsWith('quality/'))relevance+=.22
    if(file&&phase==='code'&&route&&path.includes('/references/'))relevance+=.08
    if(!file&&!pattern&&shared&&hit.lexRank)relevance+=.1
    if(relevance<.33&&!route&&!current&&!rowMatch)continue
    if(terms(categories.get(d.category)).some(term=>query.has(term)))relevance+=.045
    const sig=signals(d,scores.get(d.id),now)
    const score=relevance+.105*sig.freshness+.32*(sig.importance-.5)
    rows.push({d,bag,score,relevance,...hit,...sig,route,current,safety})
  }
  // Greedy diversity pass. Graph proximity only breaks ties among relevant hits.
  const chosen=[], others=rows.slice(), bodies=new Set(), header=manualPreamble(selection).join('\n\n')
  const chapter=rows.filter(r=>r.d.kind==='wiki'&&r.d.path.startsWith('books/')).sort((a,b)=>b.score-a.score)[0]?.d
  const topic=chapter?.body.match(/참조 · qwen knowledge library search [\w]+ (.+)/)?.[1]
  const hint=book&&request.separatePlans&&!request.planning&&!failed&&(!phase||phase==='code')&&
    !patternQuery&&await libraryHint(text,book,topic)
  const budget=2200-(guide.text?guide.text.length+1:0)-(hint?hint.length+1:0)
  let used=header.length, notes='', trusted=''
  const refs=[], loaded=[]
  const selectedRules=[]
  // Do not let aesthetics or code style evict mandatory environment/incident guidance.
  if(!rows.some(r=>r.safety)&&!patternQuery){
    for(const {d,name,score,sig,hit} of rules){
      const body=d.title+'\n'+d.body.replace(/^## .+\n+/,'')
      const reserve=request.separatePlans&&!request.planning?420:0
      if(used+body.length+2+reserve>budget)continue
      selectedRules.push(d)
      if(request.separatePlans){
        trusted+='\n\n'+body
        used+=body.length+2
        loaded.push('wiki/'+d.path+'#'+d.heading)
        refs.push({id:d.id,version:d.version})
      }else others.push({d,bag:new Set(terms(body)),score:score*.12+1.05,relevance:1,...sig,...hit,standard:true})
      if(selectedRules.length>=2)break
    }
  }
  while(others.length&&chosen.length<4){
    for(const r of others){
      let duplicate=0, link=false
      for(const prev of chosen){
        const common=overlap([...prev.bag],r.bag)
        duplicate=Math.max(duplicate,common/(prev.bag.size+r.bag.size-common))
        if(edges.get(prev.d.id)?.has(r.d.id))link=true
      }
      r.rank=r.score-.42*duplicate+(link ? .055 : 0)
    }
    others.sort((a,b)=>b.rank-a.rank||a.d.id.localeCompare(b.d.id))
    const r=others.shift(), d=r.d
    const local=d.kind==='note'||d.kind==='project'
    const body=local?JSON.stringify({source:d.kind+'/'+d.path,excerpt:d.body}).replaceAll('<','\\u003c').replaceAll('>','\\u003e'):d.body
    const limit=chosen.length?Math.max(.42,Math.min(.67,chosen[0].relevance*.59)):.32
    if((!r.safety&&!r.current&&r.rank<limit)||bodies.has(d.body)||used+body.length+2>budget)continue
    if(local&&notes.length+Number(Boolean(notes))+body.length>850)continue
    if(d.kind==='wiki'&&chosen.some(p=>p.d.kind==='wiki'&&(!r.standard||!p.standard)&&
      !(request.separatePlans&&d.path.startsWith('books/')!==p.d.path.startsWith('books/'))&&(!langs.length||p.d.language===d.language)))continue
    if(chosen.some(p=>p.d.kind===d.kind&&p.d.path===d.path))continue
    if(local) notes+=(notes?'\n':'')+body
    else trusted+='\n\n'+body
    used+=body.length+2
    bodies.add(d.body)
    chosen.push(r)
    loaded.push(d.kind==='manual'?d.path:d.kind+'/'+d.path)
    refs.push({id:d.id,version:d.version})
  }
  if(guide.text){
    for(const {d} of procedures)if(guide.loaded.includes('wiki/'+d.path))refs.push({id:d.id,version:d.version})
    loaded.push(...guide.loaded)
  }
  if(activeDoc){
    loaded.push('wiki/'+activeDoc.path+'#'+active.id.split('.')[1])
    refs.push({id:activeDoc.id,version:activeDoc.version})
  }
  if(hint&&notes.length+hint.length+1<=850)notes=[notes,hint].filter(Boolean).join('\n')
  const result={lanes:guide.lanes,steps:guide.steps,text:[trusted?header+trusted:'',guide.text].filter(Boolean).join('\n'),notes,loaded,refs}
  for(const row of chosen)if(row.standard)rows.push(row)
  return {result,chosen,rows:rows.sort((a,b)=>b.score-a.score),selection,procedures,guide,selectedRules}
}
