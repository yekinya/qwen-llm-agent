import {designScope} from '../defaults/manuals/curriculum.mjs'
import {matches} from './taxonomy.mjs'
import {terms} from './terms.mjs'

const codeTopics=[
  ['trace',/추적|원천|상관\s*id|호출\s*경로|traceability|로그\s*기록/i],
  ['cohesion',/쪼개|쪼갬|수평|응집|함수\s*(분리|분할)|래퍼|과잉\s*추상|과도한\s*추상|리팩터|refactor/i],
  ['boundary',/의존\s*방향|프레젠테이션|레이어|도메인\s*코어|계층|아키텍처|모듈\s*경계|architecture|layer/i],
  ['contract',/데이터\s*계약|예외|오류\s*처리|에러\s*처리|페이징|캐시|재시도|오류\s*코드/],
  ['review',/안티\s*패턴|코드\s*(품질|검수|리뷰)|anti.pattern|code review/i]
]
const styleTopics=[
  ['color',/팔레트|색감|색상|색채|명도|배색|대비|다크\s*모드|palette|color/i],
  ['type',/폰트|서체|타이포|조판|행간|글자\s*크기|글꼴|font|typography/i],
  ['foundation',/여백|정렬|위계|시선|간격|호흡|미감|심미|spacing/i]
]
const plain=t=>t.toLowerCase().replace(/\s/g,'')
// Prefer a bounded set of relevant constraints, one passage per subject.
// Semantic similarity and feedback choose the section, never the authority.
export function standards(docs,hits,request,guide,signal){
  const {text,ownerRequest,phase,category,step}=request
  if(request.failed||['build','asset','shader'].includes(phase))return []
  const groups=guide.steps?.map(s=>s.id.split('.')[0])??[]
  const code=codeTopics.filter(([,rx])=>rx.test(text)).map(([key])=>key)
  const style=styleTopics.filter(([,rx])=>rx.test(text)).map(([key])=>key)
  const scope=designScope(text,step||request.lane?ownerRequest:undefined)
  if(request.view==='website'&&!scope.media.length)scope.media.push('web')
  const visual=style.length||/디자인|레이아웃|그리드|꾸며|시안|design|layout/i.test(text)||scope.media.length>0
  const coding=groups.includes('control')||phase==='code'||/코드|구현|개발|코딩|implement|refactor/i.test(text)
  const selected=new Map()
  const add=(key,weight)=>selected.set(key,Math.max(selected.get(key)??0,weight))
  if(coding||/추적\s*불가능|수평\s*함수|레이어|코어|안티\s*패턴|함수|쪼개|응집|refactor|아키텍처|code review|예외\s*처리|오류\s*처리\s*(가이드|원칙)/i.test(text))
    code.forEach(k=>add('code-'+k,6))
  if(category?.startsWith('code.'))add(category.replace('.','-'),4)
  if(coding&&request.separatePlans){
    const id=step??guide.active
    const topic=id==='control.boundary'?'boundary':id==='control.adapter'?'contract':
      id==='control.domain'?'cohesion':id==='control.checks'||phase==='review'?'review':'trace'
    add('code-'+topic,visual?1:3)
  }
  const target=step?.split('.')[0]
  if(target==='print'&&!scope.media.includes('pdf'))scope.media.push('pdf')
  if(target==='chart'&&!scope.media.includes('chart'))scope.media.push('chart')
  if(target==='view'&&!scope.media.includes('web'))scope.media.push('web')
  if((visual||scope.media.length||category?.startsWith('design'))&&!['control','model','research','batch'].includes(target)){
    for(const [i,k] of style.entries())add('design-'+k,5-i*.15)
    if(category?.startsWith('design.'))add(category.replace('.','-'),4)
    const medium={print:'pdf',chart:'chart',view:'web'}[target]??(/^(design\.(pdf|chart|web))$/.test(category)?category.slice(7):undefined)
    let media=medium?[medium]:scope.media
    if(!media.length&&scope.audience.length)media=['web']
    if(!media.length&&!style.length)add('design-foundation',3)
    for(const m of media){
      const priority=m==='chart'&&/차트|통계|그래프|chart/i.test(text)?4.5:4
      for(const a of scope.audience)add('design-'+m+'-'+a,priority+.3)
      add('design-'+m,priority)
    }
  }
  if(!selected.size)return []
  const candidates=[]
  const query=new Set(terms(text)), exact=plain(text)
  for(const d of docs.values()){
    if(d.kind!=='wiki'||!d.path.startsWith('standards/')||!matches(d.category,category))continue
    const name=d.path.slice(10,-3),weight=selected.get(name)
    if(!weight)continue
    const hit=hits.get(d.id)??{}, sig=signal(d)
    const topic=terms(d.heading).filter(w=>query.has(w))
    const title=d.heading.split(/\s+/).some(w=>w.length>1&&exact.includes(plain(w)))
    const score=weight+Math.min(topic.length*.16,.8)+(title ? .3 : 0)+
      (hit.lexRank ? .55/(1+hit.lexRank*.12):0)+(hit.simRank ? .55/(1+hit.simRank*.1):0)+
      sig.importance*.20+sig.freshness*.08
    candidates.push({d,name,score,hit,sig})
  }
  const picked=[]
  for(const row of candidates.sort((a,b)=>b.score-a.score)){
    if(picked.some(x=>x.name===row.name))continue
    picked.push(row)
    if(picked.length===3)break
  }
  return picked
}
