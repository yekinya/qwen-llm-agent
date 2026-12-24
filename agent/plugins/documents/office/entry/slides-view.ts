import {slideElements,type Deck} from './slides-format'

export interface SlidesView{
  slides:Deck
  current:number
  selectedIds:string[]
  zoom:number
  select(index:number,ids:string[]):void
  zoomTo(target:number|'page'|'width'):void
}
type Input={to?:string,page?:number,text?:string,percent?:number,fit?:'width'|'page'}
const paint=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
const fail=(output:string)=>({output,isError:true})

// At a manual zoom a selected box can still be outside the visible canvas.
// Pan only the editor viewport and keep keyboard focus in the conversation.
function reveal(hit:{x:number,y:number,w:number,h:number},width:number){
  const viewport=document.querySelector<HTMLElement>('.stage-wrap')
  const slide=viewport?.querySelector('.stage-rel')?.getBoundingClientRect()
  if(!viewport||!slide)return
  const area=viewport.getBoundingClientRect(),scale=slide.width/width
  const dx=slide.left+hit.x*scale-area.left,dy=slide.top+hit.y*scale-area.top
  const shift=(start:number,size:number,span:number)=>start<0||start+size>span
    ?start-Math.max(0,(span-size)/2):0
  viewport.scrollBy({left:shift(dx,hit.w*scale,area.width),top:shift(dy,hit.h*scale,area.height),behavior:'instant'})
}

export async function slidesView(app:()=>SlidesView,name:string,input:Input={}){
  const {slides,current,selectedIds}=app(),page=current+1,pages=slides.length
  if(name==='screen'){
    const elements=slideElements(slides[current])
    const selection=elements.filter(e=>selectedIds.includes(e.sourceId)).map(e=>e.text).join('\n')
    return {page,pages,selection,elements}
  }
  if(name==='view_zoom'){
    const {percent,fit}=input
    if((percent!=null)===(fit!=null)||fit!=null&&!['width','page'].includes(fit)||
      percent!=null&&(!Number.isInteger(percent)||percent<10||percent>400))
      return fail('배율(10~400) 또는 폭·쪽 맞춤 중 하나를 지정하세요.')
    app().zoomTo(fit??percent!)
    await paint()
    return {output:`화면 배율 ${Math.round(app().zoom*100)}% · 현재 ${page}/${pages}쪽입니다.`}
  }
  if(name==='view_scroll'){
    const {to}=input
    const n=to==='top'?1:to==='bottom'?pages:to==='next'?Math.min(pages,page+1):
      to==='prev'?Math.max(1,page-1):to==='page'?input.page:undefined
    if(!n||!Number.isInteger(n)||n<1||n>pages)return fail(`1~${pages}쪽 사이에서 이동할 쪽을 지정하세요.`)
    app().select(n-1,[])
    await paint()
    return {output:`현재 ${n}/${pages}쪽입니다.`}
  }
  if(name==='view_find'){
    const text=input.text?.trim()
    if(!text)return fail('찾을 글을 입력하세요.')
    const needle=text.toLowerCase()
    const start=slideElements(slides[current])
    const cursor=start.findLastIndex(e=>selectedIds.includes(e.sourceId))
    // Include the prefix of the starting slide only after one full turn.
    for(let step=0;step<=pages;step++){
      const i=(current+step)%pages
      const elements=i===current?start:slideElements(slides[i])
      const hit=elements.find((e,j)=>(step>0||j>cursor)&&(step<pages||j<=cursor)&&
        !e.decoration&&e.text.toLowerCase().includes(needle))
      if(!hit)continue
      app().select(i,[hit.sourceId])
      await paint()
      reveal(hit,slides[i].widthPx)
      const wrap=current+step>=pages?'끝까지 찾아 처음부터 다시 찾음 · ':''
      const at=hit.text.toLowerCase().indexOf(needle)
      return {output:`${wrap}${i+1}/${pages}쪽 · ${hit.id} · ${hit.text.slice(Math.max(0,at-25),at+text.length+25)}`}
    }
    return fail(`슬라이드에서 "${text}"을(를) 찾지 못했습니다.`)
  }
  return fail('지원하지 않는 보기 동작입니다.')
}
