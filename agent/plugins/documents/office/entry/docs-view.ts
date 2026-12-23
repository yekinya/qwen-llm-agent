import type { Editor } from '@tiptap/core'
import type { Node as DocNode } from '@tiptap/pm/model'

interface PageFrame { top:number, bottom:number, left:number, width:number }
export interface DocsView {
  editor: Editor
  pageInfo(): {page:number,pages:number,zoom:number}
  frames(wrap:HTMLElement): PageFrame[]
  find(text:string): {from:number,to:number}[]
  zoomTo(target:number|'width'|'page'): void
}

const paint=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
const fail=(output:string)=>({output,isError:true})

// Text marks carry OOXML half-points. Computed styles fill in inherited
// document/paragraph defaults (CSS zoom does not change computed font-size).
export function appearance(editor:Editor,pos:number){
  const run=editor.state.doc.nodeAt(pos)
  const attrs=run?.marks.find(m=>m.type.name==='docTextStyle')?.attrs
  const {node}=editor.view.domAtPos(pos,1)
  const style=getComputedStyle(node instanceof Element?node:node.parentElement!)
  const font=attrs?.font||attrs?.fontAscii||style.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g,'')
  const size=attrs?.sizeHalfPoints?attrs.sizeHalfPoints/2:Math.round(parseFloat(style.fontSize)*75)/100
  return {font,size,bold:parseInt(style.fontWeight)>=600||run?.marks.some(m=>m.type.name==='bold'),
    italic:style.fontStyle==='italic'||run?.marks.some(m=>m.type.name==='italic')}
}

function pageElements(editor:Editor,frame:PageFrame,origin:DOMRect,scale:number){
  const {doc}=editor.state
  const {view}=editor
  const top=origin.top+frame.top*scale,bottom=origin.top+frame.bottom*scale
  const elements:{id:string,kind:string,text:string,x:number,y:number,align:string}[]=[]
  // A long paragraph may straddle a page gap. Locate only the part on
  // this sheet, including an inline page break inside a single text run.
  function firstAtY(from:number,to:number,y:number){
    while(from<to){
      const mid=Math.floor((from+to)/2)
      if(view.coordsAtPos(mid).top<y)from=mid+1
      else to=mid
    }
    return from
  }
  const add=(block:DocNode,pos:number,cell:boolean)=>{
    if(!block.isTextblock||!block.textContent.trim())return
    const el=view.nodeDOM(pos)
    if(!(el instanceof HTMLElement))return
    const rect=el.getBoundingClientRect()
    if(rect.bottom<=top||rect.top>=bottom)return
    const start=pos+1,end=start+block.content.size
    const from=rect.top<top?firstAtY(start,end,top):start
    const to=rect.bottom>bottom?firstAtY(from,end,bottom):end
    if(from>=to)return
    const text=doc.textBetween(from,to,' ').trim()
    if(!text)return
    const at=view.coordsAtPos(from)
    const {name}=block.type
    const kind=cell?'표 칸':name==='docHeading'?'제목 '+block.attrs.level:name==='docListItem'?'목록 항목':'문단'
    const align=block.attrs.align||getComputedStyle(el).textAlign
    const index=doc.resolve(pos).index(0)
    elements.push({id:cell?'#'+index+'.'+pos:'#'+index,kind,text:text.slice(0,200),
      ...appearance(editor,from),align:align==='start'?'left':align==='end'?'right':align,
      x:(at.left-origin.left)/scale-frame.left,y:(at.top-origin.top)/scale-frame.top})
  }
  doc.descendants((node,pos,parent)=>{
    if(elements.length>=60)return false
    if(node.isTextblock){
      add(node,pos,parent?.type.name==='docTableCell'||parent?.type.name==='docTableHeader')
      return false
    }
    return true
  })
  return elements
}

type ViewInput={to?:string,page?:number,percent?:number,fit?:'width'|'page',text?:string}
let clearHighlight:(()=>void)|undefined
export async function docsView(app:DocsView,name:string,input:ViewInput={}){
  const {editor}=app
  const box=editor.view.dom.closest<HTMLElement>('.editor-scroll')
  const wrap=editor.view.dom.closest<HTMLElement>('.page-wrap')
  if(!box||!wrap)throw Error('문서 화면을 확인할 수 없습니다.')
  const visible=()=>{
    const {page,pages,zoom}=app.pageInfo()
    const max=box.scrollHeight-box.clientHeight
    return {page:box.scrollTop<=0?1:box.scrollTop>=max-1?pages:page,pages,zoom}
  }
  if(name==='view_zoom'){
    const {percent,fit}=input
    if((percent!=null)===(fit!=null)||fit!=null&&!['page','width'].includes(fit)||
      percent!=null&&(!Number.isInteger(percent)||percent<10||percent>500))
      return fail('배율(10~500) 또는 폭·쪽 맞춤 중 하나를 지정하세요.')
    app.zoomTo(fit??percent!)
    await paint()
    const {page,pages,zoom}=visible()
    return {output:`화면 배율 ${Math.round(zoom)}% · 현재 ${page}/${pages}쪽입니다.`}
  }
  const {page,pages,zoom}=visible()
  const scale=zoom/100
  const frames=app.frames(wrap)
  const origin=wrap.getBoundingClientRect()
  // Measure against the page stack's current box: find scrolls between calls.
  const pageAt=(pos:number)=>{
    const y=(editor.view.coordsAtPos(pos).top-wrap.getBoundingClientRect().top)/scale
    const i=frames.findIndex(f=>y<f.bottom)
    return i<0?pages:i+1
  }
  const {doc,selection}=editor.state
  if(name==='screen'){
    const sheet=frames[page-1]
    return {page,pages,selection:doc.textBetween(selection.from,selection.to,' '),
      elements:sheet?pageElements(editor,sheet,origin,scale):[]}
  }
  if(name==='view_scroll'){
    const {to}=input
    const target=to==='top'?1:to==='bottom'?pages:to==='page'?input.page:
      to==='next'?Math.min(page+1,pages):to==='prev'?Math.max(page-1,1):undefined
    if(!target||!Number.isInteger(target)||target<1||target>pages||!frames[target-1])
      return fail(`1~${pages}쪽 사이에서 이동할 쪽을 지정하세요.`)
    const sheet=frames[target-1]
    const offset=box.scrollTop+origin.top-box.getBoundingClientRect().top+sheet.top*scale
    const room=box.clientHeight-(sheet.bottom-sheet.top)*scale
    const top=to==='top'?0:to==='bottom'?box.scrollHeight:offset-Math.max(0,room/2)
    box.scrollTo({top,behavior:'instant'})
    await paint()
    return {output:`현재 ${visible().page}/${pages}쪽입니다.`}
  }
  if(name==='view_find'){
    if(!input.text?.trim())return fail('찾을 글을 입력하세요.')
    const matches=app.find(input.text)
    if(!matches.length)return fail(`문서에서 "${input.text}"을(를) 찾지 못했습니다.`)
    const caret=!selection.empty||pageAt(selection.to)===page
    const next=matches.find(m=>caret?m.from>=selection.to:pageAt(m.from)>=page)
    const {from,to}=next??matches[0]
    editor.commands.setTextSelection({from,to})
    // The panel keeps keyboard focus. Highlight the same range even when
    // the non-editable canvas cannot display a native selection.
    const a=editor.view.domAtPos(from,1),b=editor.view.domAtPos(to,-1)
    const range=document.createRange()
    range.setStart(a.node,a.offset)
    range.setEnd(b.node,b.offset)
    window.getSelection()?.setBaseAndExtent(a.node,a.offset,b.node,b.offset)
    clearHighlight?.()
    if(globalThis.CSS?.highlights){
      CSS.highlights.set('word-find',new Highlight(range))
      const clear=()=>{
        CSS.highlights.delete('word-find')
        editor.off('selectionUpdate',clear)
        editor.off('update',clear)
        clearHighlight=undefined
      }
      clearHighlight=clear
      editor.on('selectionUpdate',clear)
      editor.on('update',clear)
    }
    const rect=editor.view.coordsAtPos(from)
    const viewport=box.getBoundingClientRect()
    box.scrollBy({top:rect.top-viewport.top-box.clientHeight/2,
      left:rect.left<viewport.left||rect.left>viewport.right?rect.left-viewport.left-box.clientWidth/2:0,behavior:'instant'})
    await paint()
    const before=doc.textBetween(Math.max(0,from-25),from,' ')
    const after=doc.textBetween(to,Math.min(doc.content.size,to+25),' ')
    return {output:`${next?'':'끝까지 찾아 처음부터 다시 찾음 · '}${pageAt(from)}/${pages}쪽 · ${before}「${doc.textBetween(from,to)}」${after}`,range:{from,to}}
  }
  return fail('지원하지 않는 보기 동작입니다.')
}
