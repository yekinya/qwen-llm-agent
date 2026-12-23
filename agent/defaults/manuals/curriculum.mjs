import {readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const groups=['research','model','view','control','scene','writing','documents','chart','print','batch']
const root=process.env.QWEN4_AGENT_DIR||join(dirname(fileURLToPath(import.meta.url)),'../..')
const key=/^[a-z]+\.[a-z]+$/
let cached
// Only the shipped plan files are authoritative. Never interpret notes or
// downloaded reference text as scheduler instructions.
export function curriculum(){
  if(cached)return cached
  const result=new Map()
  for(const group of groups){
    const raw=readFileSync(join(root,'defaults/wiki/plans',group+'.md'),'utf8').replaceAll('\r','')
    for(const block of raw.split('\n## ').slice(1)){
      const [heading,parents,links,...body]=block.trim().split('\n')
      const [name,label]=heading.split(' · ')
      const id=group+'.'+name
      const needs=parents.replace(/^선행 /,'').split(' ').filter(s=>s!=='-')
      // A shipped plan may qualify a practice link with @extension.
      // Keep the full graph for indexing, resolve variants per request.
      const variants={}
      const practice=[...links.matchAll(/(?:@([a-z0-9]+)\s+)?\[\[practice\/([a-z]+)#([a-z]+)\]\]/g)].map(([,ext,file,heading])=>{
        const ref=file+'.'+heading
        if(ext)variants[ref]=ext
        return ref
      })
      const evidence=body.find(s=>s.startsWith('통과 조건은 '))?.slice(7)
      if(!key.test(id)||result.has(id)||!label||!practice.length||!evidence||
        !body.some(s=>s.startsWith('산출물은 '))||!body.some(s=>s.startsWith('미달 시 ')))throw Error('계획 형식 오류 · '+id)
      result.set(id,{id,label,needs,practice,variants,evidence,body:body.join('\n').trim()})
    }
  }
  const done=new Set()
  while(done.size<result.size){
    const ready=[...result.values()].filter(x=>!done.has(x.id)&&x.needs.every(k=>done.has(k)))
    if(!ready.length)throw Error('계획 선행 단계 누락 또는 순환')
    ready.forEach(x=>done.add(x.id))
  }
  return cached=result
}
const tasks=[
  ['model.rules',/불변식|상태\s*전이|도메인\s*규칙/],['model.contract',/입출력|API\s*계약|스키마\s*설계/i],
  ['model.store',/마이그레이션|저장\s*설계|트랜잭션|migration/i],['control.environment',/환경\s*(설정|구성)|의존성\s*설치/],
  ['control.boundary',/아키텍처|구조\s*설계/],['control.red',/재현\s*테스트|실패\s*재현/],
  ['control.domain',/모델\s*구현|규칙\s*구현|도메인\s*구현/],['control.adapter',/어댑터|API\s*구현|백엔드|서버\s*구현/i],
  ['control.slice',/통합\s*구현|화면\s*연결|기능\s*구현/],['control.checks',/회귀|단위\s*테스트|통합\s*검사|테스트\s*(실행|검증)/],
  ['control.release',/배포|릴리스/],['view.direction',/시안|콘셉트|컨셉/],['view.tokens',/타이포|색상|팔레트|스타일\s*가이드/],
  ['view.prototype',/시제품|프로토타입/],['view.components',/프론트엔드|컴포넌트|화면\s*구현/],['view.audit',/시각\s*검수|화면\s*검증/],
  ['research.sources',/자료\s*조사|출처\s*탐색/],['research.collect',/자료\s*수집/],['research.normalize',/정규화|중복\s*제거/],
  ['research.audit',/교차\s*검증/],['writing.draft',/초안|집필/],['writing.edit',/교정|윤문/],['writing.verify',/사실\s*확인/],
  ['chart.encode',/차트\s*(?:제작|구현|설계)|축\s*설정/],['chart.audit',/차트\s*검수|원자료\s*대조/],
  ['print.layout',/조판|지면\s*배치/],['print.proof',/pdf\s*(?:검수|검증)|인쇄\s*검수/i],
  ['batch.dryrun',/모의\s*실행|dry.run/i],['batch.register',/예약\s*등록/],['batch.once',/멱등|중복\s*실행/],
  ['scene.geometry',/지형|메시|모델링/],['scene.surface',/재질|조명|셰이더/],['scene.audit',/장면\s*검증/]
]
export function inferStep(title,steps){
  const ids=tasks.filter(([id,rx])=>steps.has(id)&&rx.test(title)).map(([id])=>id)
  return ids.length===1?ids[0]:undefined
}
function selected(req,lanes){
  const t=req.text,has=id=>lanes.some(l=>l.id===id)
  const scene=has('scene')||/three\.?js|\b3d\b/i.test(t)
  const {media}=designScope(t)
  const view=media.includes('web')||(!media.length&&(has('design')||req.view==='website'))
  const dev=req.phase==='code'||/구현|리팩터|코딩|개발|버그|코드\s*(작성|수정)|기능\s*추가|implement|refactor/i.test(t)||
    (view||scene||/자바|파이썬|스크립트|셸|쉘|서버|\b(?:api|python|java|typescript|react|bash|html|css|vue|node)\b/i.test(t))&&/만들|작성|제작|수정|고쳐|구축|create|build/i.test(t)
  const wanted={
    model:dev,control:dev,view,scene,chart:media.includes('chart'),
    print:media.includes('pdf')&&(!has('documents')||/조판|판형|인쇄|지면\s*설계/.test(t)),
    documents:has('documents')&&/수정|교정|바꿔|고쳐|편집|치환|다듬|\b(?:edit|replace|patch)\b/i.test(t),
    writing:has('writing')||/집필|글을?\s*써|윤문|보고서\s*(작성|제작)/.test(t),
    research:/리서치|리써치|조사|자료\s*(수집|검색|분석)|출처\s*(확인|검증)|research/i.test(t),
    batch:/스케줄|예약\s*(실행|등록)|배치\s*(작업|실행|등록)|매일|매주|주기적|정기\s*실행|\b(?:cron|schedule[ds]?)\b/i.test(t)
  }
  const release=/(?:실제\s*)?배포(?:해|하|까지|를\s*진행)|\bdeploy\b/i.test(t)&&!/하지\s*마|제외|금지|없이|말고|계획만|하지\s*않|don't|do not|no deploy/i.test(t)
  return [...curriculum().values()].filter(x=>wanted[x.id.split('.')[0]]&&(x.id!=='control.release'||release)&&
    (x.id!=='model.store'||/저장|데이터베이스|스키마|영속|마이그레이션|\b(db|sql|jpa|database)\b/i.test(t)))
}
export function enrichGuide(guide,req){
  let rows
  try{
    rows=req.step ? [curriculum().get(req.step)].filter(Boolean) : selected(req,guide.lanes)
  }catch{return guide}
  if(!rows.length)return guide
  const ids=new Set(rows.map(x=>x.id))
  const formats=new Set([req.text,req.focus,req.ownerRequest].join(' ').toLowerCase().match(/[a-z0-9]+/g))
  const steps=rows.map(({body,variants,practice,...x})=>{
    // Retrieval has one practice slot per subject. A matching variant replaces
    // the general chapter so generic terms don't evict the format-specific one.
    const matched=practice.filter(ref=>formats.has(variants[ref]))
    return {...x,practice:matched.length?matched:practice.filter(ref=>!variants[ref]),
      needs:x.needs.filter(k=>ids.has(k))}
  })
  const phase={review:['scene.audit','view.audit','control.checks','print.proof','chart.audit','writing.verify'],build:['control.checks'],shader:['scene.surface'],
    code:[...(/^(?:css|html|tsx|jsx|vue|scss)$/.test(req.focus)?['view.components']:[]),'control.slice','scene.compose']}[req.phase]??[]
  const active=req.step||phase.find(k=>ids.has(k))||inferStep(req.text,ids)||rows.find(x=>steps.find(s=>s.id===x.id).needs.length===0)?.id
  const current=rows.find(x=>x.id===active)
  const lines=[]
  if(!req.failed&&rows.some(s=>s.id.startsWith('control.'))){
    lines.push('코드 검수 · 진입점에서 판정과 효과까지 추적한다. 의미 없는 중계 함수로 흐름을 쪼개지 않는다. 표현과 도메인의 의존 방향을 확인한다.')
  }
  if(!req.failed&&rows.some(s=>/^(view|chart|print)\./.test(s.id))){
    lines.push('시각 검수 · 독자와 매체를 정하고 여백·색·글자 크기로 주제와 행동을 구분한다. 실제 출력물에서 확인한 것만 보고한다.')
  }
  if(!req.failed&&req.planning&&!req.step){
    lines.push('검토할 세부 단계 · 별도 산출물이 있을 때만 PlanWork의 step에 그룹.단계를 쓴다. 단계마다 작업을 만들지 않는다.')
    for(const group of groups){
      const list=steps.filter(s=>s.id.startsWith(group+'.'))
      if(list.length)lines.push(group+' · '+list.map(s=>s.id.split('.')[1]+'('+s.label.split('·')[0]+')').join(' '))
    }
  }else if(current&&!req.failed){
    lines.push('현재 참고 · '+active+' · '+current.label+'\n'+current.body)
  }
  const allowance=Math.max(0,1490-guide.text.length-1)
  const chosen=[]
  let remaining=allowance
  for(const line of lines){
    if(line.length>remaining)continue
    chosen.push(line)
    remaining-=line.length+1
  }
  const extra=chosen.join('\n')
  const include=chosen.some(line=>line.startsWith('현재 참고 · '))
  return {...guide,steps,active:include&&!req.planning?active:undefined,
    text:extra?[guide.text,extra].filter(Boolean).join('\n'):guide.text}
}

// A channel (web, PDF, chart) is independent of its audience. An unspecified
// audience opts into common principles only. Worker cues override inherited ones.
export function designScope(text,owner=''){
  const audience=t=>/\bb2c\b/i.test(t)&&!/\bb2b\b/i.test(t)?['consumer']:/\bb2b\b/i.test(t)&&!/\bb2c\b/i.test(t)?['business']:[
    /b2b|금융|은행|업무용?|공공|비즈니스|관리자|관리\s*(툴|도구|화면)|관제|백오피스|사내|경영|enterprise|backoffice|admin/i.test(t)&&'business',
    /b2c|소비자|상용|브랜드|캠페인|상품|쇼핑|카탈로그|이커머스|랜딩|commerce|consumer/i.test(t)&&'consumer'
  ].filter(Boolean)
  const media=t=>[
    /pdf|인쇄|브로슈어|카탈로그|지면/i.test(t)&&'pdf',
    /차트|통계|그래프|시각화|대시보드|인포그래픽|\b(?:chart[s]?|graph|dashboard)\b/i.test(t)&&'chart',
    /웹\s*(?:사이트|페이지|디자인|화면|앱|개발)|홈페이지|화면\s*(?:구현|개발|설계)|관리\s*(툴|도구|화면)|프론트엔드|대시보드|로그인\s*화면|랜딩|쇼핑몰|컴포넌트|브라우저\s*ui|\b(?:ui|ux|web|website|layout|css|html|dashboard)\b/i.test(t)&&'web'
  ].filter(Boolean)
  const context=media(text)
  return {media:context.length?context:media(owner),audience:audience(text).length?audience(text):audience(owner)}
}

