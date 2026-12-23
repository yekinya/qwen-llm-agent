// Coordinates are page-relative. Font sizes are in points.
const aligns={left:'왼쪽',center:'가운데',right:'오른쪽',justify:'양쪽',distribute:'배분',distributeSpace:'나눔'}
function quote(text,limit){
  const chars=Array.from(String(text).replace(/\s+/g,' ').trim())
  return JSON.stringify(chars.slice(0,limit).join('')+(chars.length>limit?'…':''))
}

export function screenContext({page,pages,selection,elements=[],tools=[],kind}){
  const slides=kind==='slides'
  const visible=elements.filter(e=>slides||e.text?.trim()).sort((a,b)=>a.y-b.y||a.x-b.x)
  const lines=(slides?visible:visible.slice(0,60)).map(e=>
    ['- '+e.id+' '+e.kind,[e.font,e.size&&e.size+'pt'].filter(Boolean).join(' '),e.bold?'굵게':slides&&e.bold===false&&'보통',e.italic&&'기울임',
      aligns[e.align]??e.align,Number.isFinite(e.x)&&Number.isFinite(e.y)&&`(${Math.round(e.x)},${Math.round(e.y)})`,
      slides&&`크기 ${Math.round(e.w)}×${Math.round(e.h)}px`,e.text&&quote(e.text,80)].filter(Boolean).join(' · '))
  return [
    `[현재 화면] ${page}/${pages}쪽 · 선택: ${selection?quote(selection,500):'없음'}`,
    slides?'[이 쪽의 요소] (왼쪽 위 기준 x,y 및 너비×높이, 단위 px, 글은 80자까지)':'[이 쪽의 요소] (위에서 아래로, 위치는 왼쪽 위 기준 x,y, 최대 60개, 글은 80자까지)',
    ...lines,
    '[쓸 수 있는 도구] '+tools.join(', '),
    slides?'[규칙] 현재 슬라이드에서 대상을 먼저 찾고, 같은 역할의 글상자나 이웃 슬라이드의 같은 자리 표시자와 글꼴·크기·굵기·색을 맞춘다.':'[규칙] 사용자가 가리키는 것은 먼저 이 쪽에서 찾는다. 새로 쓰거나 고치는 글은 같은 역할의 이웃 요소(같은 표 열의 칸, 같은 수준 제목·목록, 앞뒤 문단)의 글꼴·크기·굵기를 따른다.',
  ].join('\n')
}
