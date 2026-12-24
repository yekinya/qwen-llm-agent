import type {RenderNode,RenderSlide,GlyphRun} from '../../.local/ieum-cli/packages/pptx-render/src/render-tree'
import {textForModel} from '../../.local/ieum-cli/apps/slides/src/renderer/ai/redact-view'

export type Deck=RenderSlide[]

// Use the model font, undoing both scale factors as the ribbon does in
// collectFontRuns. The longest non-bullet run represents a mixed text box.
function appearance(node:RenderNode,scale:number){
  const bodies=node.type==='table'?node.cells.map(c=>c.text):
    node.type==='shape'||node.type==='text'?[node.text]:[]
  let best:GlyphRun|undefined,align:string|undefined,norm=1
  for(const body of bodies)for(const line of body?.lines??[])for(const run of line.runs){
    if(run.isBullet||!run.text.trim()||best&&run.text.length<=best.text.length)continue
    best=run
    norm=scale*(body?.fontScale||1)
    align=line.align
  }
  if(!best)return {}
  return {font:best.srcFontFamily||best.fontFamily,size:Math.round(best.fontSizePx*75/norm)/100,
    bold:best.bold,italic:best.italic,color:best.color?.match(/^#[\da-f]{6}/i)?.[0],align}
}

// Text boxes authored without placeholders (including Markdown imports)
// distinguish a top title band and a large, centered cover title from body.
function boxRole(y:number,h:number,height:number){
  return y<height*.2&&h<=height*.3?'title':'body'
}

export function slideElements(slide:RenderSlide){
  function walk(nodes:RenderNode[],ox=0,oy=0):SlideElement[]{
    const elements:SlideElement[]=[]
    for(const node of nodes){
      const {w,h}=node.box,x=ox+node.box.x,y=oy+node.box.y
      const look=appearance(node,slide.scale)
      const text=textForModel(node)
      const box=node.type==='text'||node.type==='shape'
      const placeholder=box?node.placeholder:undefined
      const role=placeholder||(box&&(node.type==='text'||node.txBox||text)
        ?(look.align==='center'&&(look.size??0)>=36&&w>slide.widthPx*.6?'cover':boxRole(y,h,slide.heightPx))
        :undefined)
      const kind=node.type==='picture'?'그림':node.type==='table'?'표':!role?'도형':
        ['title','ctrTitle','cover'].includes(role)?'제목':'본문'
      elements.push({id:node.durableId??node.sourceId,sourceId:node.sourceId,kind,role,text,
        decoration:!!node.decoration,x,y,w,h,...look})
      if(node.type==='group')elements.push(...walk(node.children,x,y))
    }
    return elements
  }
  return walk(slide.nodes)
}
type SlideElement=ReturnType<typeof appearance>&{
  id:string,sourceId:string,kind:string,role?:string,text:string,decoration:boolean,
  x:number,y:number,w:number,h:number
}

export type Edit={
  op?:string,kind?:string,target?:{slide:number|string,el?:string},id?:string,
  offset?:{y:number,cy:number},paragraphs?:{runs:Record<string,unknown>[]}[]
}

// Upstream applyEditParagraphs preserves the old run in place. It has no
// peer for new or inconsistent boxes. Supply just four defaults, before the
// transaction, preserving explicit per-run formatting and one undo step.
export function formatText(slides:Deck,edits:Edit[],scriptIndex?:number){
  const cache=new Map<number,SlideElement[]>()
  function elements(i:number){
    if(!cache.has(i))cache.set(i,slideElements(slides[i]))
    return cache.get(i)!
  }
  return edits.map(edit=>{
    const add=edit?.op==='addElement'&&edit.kind==='textbox'
    if(!add&&edit?.op!=='setText'&&!(scriptIndex!=null&&edit?.kind==='text'))return edit
    if(!Array.isArray(edit.paragraphs))return edit
    const ref=scriptIndex??edit.target?.slide
    const index=typeof ref==='string'?slides.findIndex(s=>'s_'+s.partPath?.match(/slide(\d+)\.xml$/)?.[1]===ref):ref
    if(index==null||!Number.isInteger(index)||!slides[index])return edit
    const slide=slides[index],id=edit.target?.el??edit.id
    const target=add?undefined:elements(index).find(e=>e.id===id||e.sourceId===id)
    const px=slide.scale/9525
    const y=target?.y??(edit.offset?.y??0)*px
    const role=add?boxRole(y,(edit.offset?.cy??0)*px,slide.heightPx):target?.role
    if(!role)return edit
    let peer:SlideElement|undefined
    for(let d=0;d<slides.length&&!peer;d++){
      for(const i of d?[index-d,index+d]:[index]){
        if(!slides[i])continue
        peer=elements(i).filter(e=>e!==target&&!e.decoration&&e.role===role&&e.font&&e.size&&e.text.trim())
          .sort((a,b)=>Math.abs(a.y-y)-Math.abs(b.y-y))[0]
        if(peer)break
      }
    }
    if(!peer)return edit
    const style={fontFamily:peer.font,fontSize:peer.size,bold:peer.bold,color:peer.color}
    return {...edit,paragraphs:edit.paragraphs.map(p=>!Array.isArray(p?.runs)?p:
      {...p,runs:p.runs.map(r=>typeof r?.text==='string'&&r.text?{...style,...r}:r)})}
  })
}

// Report what was actually laid out, including explicit styles, skipping
// rejected ops, dry runs and untouched slides in a per-op batch.
export function styleSummary(before:Deck,after:Deck){
  const styles=new Set<string>()
  const previous=new Map(before.map(s=>[s.partPath,s]))
  for(const slide of after){
    const old=previous.get(slide.partPath)
    if(!old||slide===old)continue
    const texts=new Map(slideElements(old).map(e=>[e.id,e.text]))
    for(const e of slideElements(slide)){
      if(e.role&&e.font&&e.size&&e.text&&texts.get(e.id)!==e.text)styles.add(e.font+' '+e.size+'pt')
    }
  }
  return styles.size?' · 글자 모양: '+[...styles].join(', '):''
}
