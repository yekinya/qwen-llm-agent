import { index, feedback, ratings } from './store.mjs'
import { search, signals } from './rank.mjs'
import { setup } from './setup.mjs'
import { basename, dirname } from 'node:path'
import { categories, checkFilter, matches, forms, legend, freshnessBand, importanceBand } from './taxonomy.mjs'

const usage='qwen knowledge setup | library [list | toc | search | show | license | setup] | book [책 [장]] | index | status | legend | categories [분류] | plans [작업 유형] | step [단계] | guide 요청 | recent | search [--category 분류] 검색어 | explain 검색어 | show ID | feedback ID up|down'
const pct=n=>Math.round(n*100)+'%'
const root=process.env.QWEN4_WORKSPACE||process.cwd()
const tree=process.env.QWEN4_TREE|| (basename(root)==='work'&&['.qwen-worktrees','worktree'].includes(basename(dirname(dirname(root))))?basename(dirname(root)):'main')
const engine=s=>s.vectors?'FTS5 + sqlite-vec · multilingual-e5-small':'FTS5 · '+s.reason
function label(d,s){
  return [d.id,d.title,categories.get(d.category),forms[d.form],
    '신선도 '+freshnessBand(s.freshness)+' '+pct(s.freshness),'중요도 '+importanceBand(s.importance)+' '+pct(s.importance),'평가 '+s.events+'건'].join(' · ')
}

async function command(s,args){
  const [cmd,id,vote]=args
  if(cmd==='book'){
    const entries=[...s.docs.values()].filter(d=>d.kind==='wiki'&&d.path.startsWith('books/'))
    const key=d=>d.path.slice(6,-3)
    if(!id)return [...new Set(entries.map(d=>key(d)+' · '+d.title.split(' · ')[0]))].sort().join('\n')
    const {bookFor}=await import('./books.mjs')
    const volume=entries.some(d=>key(d)===id)?id:bookFor(id)?.split('~')[0]
    const chapters=entries.filter(d=>key(d)===volume)
    if(!vote&&chapters.length)return chapters.map(d=>d.heading).join('\n')
    const page=chapters.find(d=>d.heading.split(' ')[0]===vote)
    if(!page)return '책과 장 번호를 확인하세요 · qwen knowledge book'
    const query=page.body.match(/참조 · qwen knowledge library search (.+)/)?.[1]
    const references=query?await (await import('./books.mjs')).libraryCommand(['search',...query.split(' ')]):''
    return [page.body,references].join('\n')
  }
  if(cmd==='step'){
    const entries=[...s.docs.values()].filter(d=>d.kind==='wiki'&&/^(plans|practice)\//.test(d.path))
    const name=d=>d.path.split('/')[1].slice(0,-3)+'.'+d.heading.split(' ')[0]
    const rows=entries.filter(d=>!id||name(d)===id||name(d).startsWith(id+'.'))
    return rows.map(d=>name(d)+' · '+d.path.split('/')[0]+' · '+d.title+(name(d)===id?'\n'+d.body:'')).join('\n')||'단계를 찾지 못했습니다 · qwen knowledge step'
  }
  if(cmd==='guide'){
    const {result}=await search(s,{text:args.slice(1).join(' '),separatePlans:true})
    return [result.text,...result.loaded.map(path=>'· '+path),result.notes&&'별도 참고 자료 있음'].filter(Boolean).join('\n')||'일치하는 지침 없음'
  }
  if(cmd==='plans'){
    if(id){
      const {guide,procedures,selectedRules}=await search(s,{text:args.slice(1).join(' '),separatePlans:true,planning:true})
      if(!guide.text&&!selectedRules.length)return '일치하는 작업 절차 없음'
      const details=procedures.map(p=>p.name+' · '+(p.order<0?'검색 추천':'요청 일치')+
        ' · BM25 '+(p.lex?.toFixed(2)??'—')+' · cos '+(p.sim?.toFixed(3)??'—'))
      const steps=(guide.steps??[]).map(x=>x.id+' · '+x.label+' · 선행 '+(x.needs.join(', ')||'없음')+' · '+x.evidence)
      return [guide.text,...selectedRules.map(d=>d.category+' · '+d.title),engine(s),...details,...steps].join('\n')
    }
    return [...s.docs.values()].filter(d=>d.kind==='wiki'&&d.path.startsWith('workflows/'))
      .map(d=>d.id+' · '+d.title+' · '+d.category).sort().join('\n')
  }
  if(cmd==='categories'){
    if(id)checkFilter(id)
    const rows=s.db.prepare('SELECT category,count(*) AS n FROM facet GROUP BY category').all()
    const counts=new Map(rows.map(r=>[r.category,r.n]))
    const lines=[]
    for(const [key,name] of categories){
      if(!matches(key,id))continue
      lines.push(key+' · '+name+' · '+(counts.get(key)??0)+'개')
      if(id){
        const members=[...s.docs.values()].filter(d=>d.category===key)
        for(const d of members.slice(0,20))lines.push('  '+d.id+' · '+forms[d.form]+' · '+d.title)
        if(members.length>20)lines.push('  외 '+(members.length-20)+'개 · search --category '+key+' 검색어')
      }
    }
    return lines.join('\n')
  }
  if(cmd==='recent'){
    const stats=ratings(s)
    const rows=s.db.prepare(`SELECT f.id, max(time) AS last FROM feedback f
      JOIN chunk c ON c.id=f.id AND c.version=f.version WHERE abs(weight)<1
      GROUP BY f.id ORDER BY last DESC LIMIT 10`).all()
    return rows.filter(r=>s.docs.has(r.id)).map(r=>label(s.docs.get(r.id),signals(s.docs.get(r.id),stats.get(r.id),Date.now())))
      .join('\n')||'아직 검사 결과와 연결된 지식이 없습니다.'
  }
  if(['index','status'].includes(cmd)){
    const counts={}
    for(const d of s.docs.values())counts[d.kind]=(counts[d.kind]??0)+1
    return [engine(s),'문서 조각 '+s.docs.size+' · 벡터 '+s.count+' · '+Object.entries(counts).map(([k,n])=>k+' '+n).join(' · '),
      '읽기 제외 '+s.skipped.length+'건 '+s.skipped.slice(0,3).join(' '),'.agent-local/knowledge/index.sqlite'].join('\n')
  }
  if(['show','feedback'].includes(cmd)){
    const d=s.docs.get(id)
    if(!d)throw Error('현재 색인에서 ID를 찾지 못했습니다')
    if(cmd==='feedback'){
      if(!['up','down'].includes(vote))throw Error(usage)
      feedback(s,[d],vote)
    }
    const line=label(d,signals(d,ratings(s).get(d.id),Date.now()))
    if(cmd==='feedback')return '반영됨 · '+vote+' · '+line
    const related=[...s.edges.get(d.id)].slice(0,10).map(key=>key+' '+s.docs.get(key).title)
    return [line,d.kind+'/'+d.path+' · '+d.category+' · '+d.form,
      d.labels.length&&'태그 · '+d.labels.join(', '),d.confidence&&'원문 근거 · '+d.confidence,
      d.medium&&'매체 '+d.medium+' · 독자 '+d.audience,
      d.body,...related.map(x=>'↔ '+x)].filter(Boolean).join('\n')
  }
  const words=['search','explain'].includes(cmd)?args.slice(1):args
  const category=words[0]==='--category'?checkFilter(words[1]):undefined
  const text=words.slice(category?2:0).join(' ')
  if(!text)return usage
  const {rows,chosen,result}=await search(s,{text,category})
  const output=[engine(s)+' · 후보 '+rows.length+' → 선택 '+chosen.length+' · 전달 '+(result.text.length+result.notes.length)+'자']
  for(const r of (cmd==='explain'?[...chosen,...rows.filter(r=>!chosen.includes(r))].slice(0,9):chosen)){
    output.push((chosen.includes(r)?'✓ ':'– ')+label(r.d,r))
    output.push('  '+r.d.kind+'/'+r.d.path+' · '+(cmd==='explain'?
      ['BM25 '+(r.lex?.toFixed(2)??'—'),'cos '+(r.sim?.toFixed(3)??'—'),'관련도 '+r.relevance.toFixed(2),
        '점수 '+(r.rank??r.score).toFixed(2),r.route&&'매뉴얼',r.safety&&'필수'].filter(Boolean).join(' · '):
      r.d.body.replace(/^#[^\n]*\n/,'').replace(/\s+/g,' ').slice(0,120)))
  }
  return output.join('\n')
}

async function handle(req){
  if(req.action==='command'&&req.args[0]==='library')return (await import('./books.mjs')).libraryCommand(req.args.slice(1))
  if(req.action==='command'&&req.args[0]==='legend')return legend
  const s=await index(root,{tree,batch:req.action==='lookup'?24:req.action==='outcome'?0:Infinity})
  try{
    if(req.action==='lookup'){
      const {result}=await search(s,req)
      return result
    }
    if(req.action==='outcome')return feedback(s,req.refs,req.outcome,req.run)
    if(req.action==='command')return (await command(s,req.args)).replace(/[\p{Cc}\p{Cf}]/gu,c=>c==='\n'?c:' ')
    throw Error(usage)
  }finally{s.db.close()}
}

if(process.send&&process.argv[2]==='--ipc'){
  let queue=Promise.resolve()
  process.on('disconnect',()=>process.exit(0))
  process.on('message',({id,req})=>{
    queue=queue.then(async()=>{
      try{process.send?.({id,value:await handle(req)})}
      catch(error){process.send?.({id,error:String(error.message).slice(0,200)})}
    })
  })
}else{
  try{
    const args=process.argv.slice(2)
    console.log(args[0]==='setup'?await setup():!args.length||args[0]==='--help'?usage:await handle({action:'command',args}))
  }catch(error){console.error('지식 처리 실패 · '+error.message);process.exitCode=1}
}
