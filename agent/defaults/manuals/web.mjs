// Presentation hints only. A domain or an industry alone does not imply a UI task.
const business = /\bb2b\b|기업용|업무용?|업무\s*시스템|백오피스|관리자|관리\s*콘솔|어드민|사내|운영\s*(?:도구|화면|포털)|금융|공공|관공서|정부|은행|\b(?:enterprise|back[ -]?office|admin|government|banking)\b/i
const consumer = /\bb2c\b|소비자용?|개인\s*고객용/i
const commercial = /쇼핑몰|온라인\s*(?:매장|스토어)|커머스|상품\s*상세|\b(?:storefront|e-?commerce|webshop)\b/i
const workspace = /대시보드|관리\s*시스템|(?:조회|통계|승인|결재|관리자|업무|로그인)\s*(?:페이지|화면|폼)|어드민\s*패널|\b(?:dashboard|admin panel|login (?:form|page))\b/i
const ui = /화면|페이지|사이트|웹(?:\s|$|앱|디자인|포털)|포털|랜딩|레이아웃|디자인|(?:아트\s*스타일|스타일\s*가이드)|\b(?:ui|ux|portal|website|page|site|web|design|layout)\b/i
const backend = /백엔드|웹훅|데이터베이스|스키마|\b(?:api|backend|webhook|sql|migration|database)\b/i
const direct = /^(?:b2b|b2c(?:\s+(?:store|editorial|story|poster|playful|immersive|에디토리얼|(?:프리미엄\s*)?커머스|제품\s*스토리|포스터|일러스트|(?:3d|공간)\s*체험))?)$/i
export function webSurface(text){
  if(direct.test(text.trim()))return true
  if(backend.test(text)&&!ui.test(text))return false
  return workspace.test(text) || commercial.test(text) ||
    (/(?:사이트|랜딩|웹\s*페이지|홈페이지|\bwebsite\b)/i.test(text) && directions.some(([,pattern])=>pattern.test(text))) ||
    (ui.test(text) && (business.test(text) || consumer.test(text))) ||
    /(?:랜딩|이벤트|캠페인|브랜드|제품\s*소개|포트폴리오|매거진)\s*(?:웹\s*)?(?:페이지|사이트|랜딩)|웹\s*(?:사이트|포트폴리오|서비스\s*(?:화면|디자인)|(?:ui|ux)|개발)|\b(?:landing page|web portfolio|website)\b/i.test(text)
}

// Specific art direction beats a weak default such as “brand” or “product”.
// Only fixed identifiers can become file names.
const directions = [
  ['immersive', /몰입형|공간\s*체험|인터랙티브\s*전시|webgl|three[.\s-]*js|\b(?:immersive|3d)\b/i],
  ['poster', /포스터|키네틱|대형\s*활자|타이포그래피\s*중심|페스티벌|\b(?:poster|kinetic|festival)\b/i],
  ['playful', /일러스트|캐릭터|동화풍|손그림|\b(?:playful|illustrat(?:ed|ion))\b/i],
  ['editorial', /에디토리얼|편집\s*디자인|매거진|잡지|화보|\b(?:editorial|magazine|journal)\b/i],
  ['story', /스크롤\s*(?:연출|효과|애니메이션|기반|스토리)|스크롤에\s*따라|스토리텔링|제품\s*(?:스토리|출시|소개)|\b(?:story|storytelling|scrollytelling|product launch)\b/i],
  ['store', /커머스|구매|제품\s*상세|상품\s*목록|\b(?:store|shop|shopping|commerce)\b/i],
]
function direction(text){
  const choice=consumer.test(text)
  if(!choice && (business.test(text)||workspace.test(text)))return 'business'
  const type=directions.find(([,pattern])=>pattern.test(text))?.[0]
  if(type)return type
  if(commercial.test(text))return 'store'
  if(/캠페인|이벤트\s*페이지|\bcampaign\b/i.test(text))return 'poster'
  if(choice||/브랜드|포트폴리오|\bbrand\b/i.test(text))return 'consumer'
}

export function webGuides(request,owner=''){
  const primary=direction(owner)
  const style=primary && primary!=='consumer' ? primary : direction(request) || primary
  const section = name => 'quality/references/web-'+name+'.md'
  const design = style ? [section(style)] : []
  design.push(section('palette'))
  const examples=[section('code')]
  if(style==='business'){
    if(!/로그인|통계|차트|login|chart/i.test(request) || /조회|검색|search/i.test(request))examples.push(section('form'))
  }else if(style)examples.push(section('media'))
  return {design,examples}
}
