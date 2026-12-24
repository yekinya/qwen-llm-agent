// Stable IDs are stored in SQLite. A single primary subject keeps counts additive.
// Platform, language, use case and aliases remain independent, many-valued labels.
export const areas={
  life:['개인 작업',{context:'맥락·대상 선택',search:'검색·비교',documents:'자료·문서 전달',schedule:'일정·알림'}],
  code:['개발',{inheritance:'상속·합성',architecture:'설계',data:'데이터',implementation:'구현·빌드',
    trace:'추적성',cohesion:'응집도와 분할',boundary:'계층 경계',contract:'계약·오류',review:'코드 검수',books:'언어와 프레임워크 목차'}],
  design:['시각 디자인',{foundation:'위계와 여백',color:'색과 대비',type:'서체와 조판',web:'웹',pdf:'인쇄와 PDF',chart:'통계 시각화'}],
  env:['환경',{system:'운영체제',runtime:'언어·패키지',containers:'컨테이너'}],
  tools:['도구',{git:'Git',integration:'MCP·모델 연동',skills:'스킬',image:'이미지 생성',privacy:'개인정보·웹 읽기',desktop:'데스크탑 자동화'}],
  quality:['품질',{verification:'검증',recovery:'장애 진단·복구'}],
  web:['웹',{common:'화면 공통',business:'업무용',consumer:'소비자용'}],
  graphics:['3D',{scene:'조경·공간',game:'게임',rendering:'렌더링·재질',interaction:'상호작용'}],
  general:['기타',{reference:'미분류'}]
}
export const forms={procedure:'절차',rule:'원칙',example:'구현 예제',checklist:'검수표',incident:'장애 대응',note:'경험 메모',reference:'참고'}
export const categories=new Map(Object.entries(areas).flatMap(([key,[area,topics]])=>
  Object.entries(topics).map(([topic,label])=>[key+'.'+topic,area+' / '+label])))
export const matches=(id,filter)=>!filter||id===filter||id.startsWith(filter+'.')
export function checkFilter(filter){
  if(!categories.has(filter)&&!Object.hasOwn(areas,filter))throw Error('분류 ID를 확인하세요 · qwen knowledge categories')
  return filter
}

const manuals={
  privacy:'tools.privacy',
  desktop:'tools.desktop',mail:'tools.desktop',contacts:'tools.desktop',calendar:'tools.desktop',
  development:'code.implementation',diagnostics:'quality.recovery',git:'tools.git',mcp:'tools.integration',
  llm:'tools.integration',skills:'tools.skills',image:'tools.image',environment:'env.system',system:'env.system',
  node:'env.runtime',packages:'env.runtime',runtime:'env.runtime',containers:'env.containers',quality:'quality.verification'
}
function manual(path){
  const [area,,ref]=path.split('/')
  if(area!=='quality'||!ref)return manuals[area]
  if(/^web-(business|form)\./.test(ref))return 'web.business'
  if(/^web-(consumer|editorial|immersive|media|playful|poster|store|story)\./.test(ref))return 'web.consumer'
  if(/^web/.test(ref))return 'web.common'
  if(/^(landscape|cave|terrain|vegetation)\./.test(ref))return 'graphics.scene'
  if(ref==='object.md')return 'graphics.rendering'
  if(ref==='browser-flow.md')return 'quality.verification'
  if(ref==='browser-site.md'||ref==='access.md')return 'tools.integration'
  if(/^(surface|rendering)\./.test(ref))return 'graphics.rendering'
  if(ref==='contact.md')return 'graphics.interaction'
  if(ref==='game.md'||ref==='game-flat.md')return 'graphics.game'
  return manuals[area]
}
const subjects=[
  ['code.inheritance',/상속|다형성|inheritance|polymorph/i],
  ['quality.recovery',/장애|장애진단|오류\s*복구|troubleshoot/i],
  ['tools.git',/\bgit(?:hub)?\b|브랜치|커밋/i],
  ['tools.integration',/\bmcp\b|모델\s*연동|외부\s*모델/i],
  ['tools.skills',/스킬|\bskills?\b/i],
  ['tools.image',/이미지\s*생성/i],
  ['env.containers',/docker|컨테이너/i],
  ['env.runtime',/패키지|런타임|가상환경|npm|pip\b/i],
  ['env.system',/운영체제|절전|잠자기/i],
  ['code.data',/데이터베이스|스키마|데이터 모델|\bsql\b/i],
  ['code.architecture',/라우팅|아키텍처|의존 관계|architecture|router/i],
  ['quality.verification',/테스트|검증|검수|회귀|testing/i],
  ['graphics.rendering',/렌더링|셰이더|재질|shader/i],
  ['graphics.interaction',/충돌|비산|상호작용/i],
  ['graphics.game',/게임|\bgame\b/i],
  ['graphics.scene',/조경|3d|three\.js/i],
  ['web.business',/b2b|업무용|관리자 화면/i],
  ['web.consumer',/b2c|랜딩 페이지/i],
  ['web.common',/웹|프론트엔드|frontend|\bweb\b/i],
  ['code.implementation',/구현|빌드|코딩|컴파일|build/i]
]

export function classify(kind,path,meta,title,labels){
  const builtin=kind==='manual'
  const declared=meta.category
  const inferred=subjects.find(([,rx])=>rx.test([title,...labels].join(' ')))?.[0]
  const category=(builtin?manual(path):declared!=null?(categories.has(declared)?declared:undefined):inferred)??'general.reference'
  const form=Object.hasOwn(forms,meta.type)?meta.type:
    kind==='note'?'note':!builtin?'reference':
    category==='quality.recovery'?'incident':category==='quality.verification'?'checklist':
    /web-(code|form|media)\./.test(path)?'example':/^(web|graphics)\./.test(category)?'rule':'procedure'
  return {category,form,labels:[...new Set(labels)].slice(0,32),confidence:kind==='note'?String(meta.신뢰도??'기록 없음').slice(0,100):''}
}
export const freshnessBand=value=>value>=.5?'F3 최근':value>=.25?'F2 유지':value>=.0625?'F1 오래됨':'F0 재확인'
export const importanceBand=value=>value>=.75?'I3 핵심':value>=.45?'I2 표준':value>=.25?'I1 보조':'I0 재검토'
export const legend=[
  '분류  영역.주제 1개 · 자료 유형 1개 · 태그 여러 개 · 출처와 근거 별도',
  '신선도  원문 기준일과 마지막 긍정 평가 중 최근 날짜부터 45일마다 절반',
  'F3 최근 45일 이내 | F2 유지 45일 초과~90일 | F1 오래됨 90일 초과~180일 | F0 재확인 180일 초과',
  '중요도  우선순위와 누적 평가 · 기본 50% · 직접 평가 ±1 · 검사 통과 +0.15 · 최종 검사 실패 −0.10',
  'I3 핵심 75% 이상 | I2 표준 45% 이상~75% 미만 | I1 보조 25% 이상~45% 미만 | I0 재검토 25% 미만',
  '유형  '+Object.entries(forms).map(([id,name])=>id+' '+name).join(' · '),
  '낮은 등급도 자동 삭제하지 않는다. 관련성과 필수 실행 조건을 먼저 적용한다.'
].join('\n')
