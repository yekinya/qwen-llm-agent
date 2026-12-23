import type {Editor} from '@tiptap/core'
import type {Node as DocNode} from '@tiptap/pm/model'
import type {TableMap} from '@tiptap/pm/tables'
import {appearance} from './docs-view'

interface FormatHost {
  editor:Editor
  tableMap(table:DocNode):TableMap
  markSeen():void
  trackIgnore:string
}

function role(node:DocNode){
  const {type,attrs}=node
  if(type.name==='docHeading')return 'h'+attrs.level
  if(type.name==='docListItem')return attrs.kind+':'+(attrs.ilvl??0)
  if(type.name==='docParagraph')return 'p:'+(attrs.styleId??'')
}

const usable=(n:DocNode)=>n.isText&&n.text?.trim()&&!n.marks.some(m=>['del','redaction'].includes(m.type.name))
function sample(node:DocNode){
  let best:DocNode|undefined
  node.descendants(child=>{
    if(usable(child)&&(!best||child.nodeSize>best.nodeSize))best=child
  })
  return best
}
const styled=(run?:DocNode)=>run?.marks.some(m=>m.type.name==='bold'||m.type.name==='italic'||
  m.type.name==='docTextStyle'&&(m.attrs.font||m.attrs.fontAscii||m.attrs.sizeHalfPoints||m.attrs.color))

// The editor already preserves matched runs, selection formatting and the
// replaced block/cell's own style. It has no template for an empty cell or
// a fresh paragraph. Fill missing visual marks only, never anchors, links,
// raw OOXML, revision records or explicit formatting from the new content.
export function followFormatting(app:FormatHost,before:DocNode,name:string){
  const {editor}=app
  const {doc,tr}=editor.state
  const original=new Set<DocNode>()
  const anchors=new Map<number,DocNode>()
  before.forEach(n=>{
    original.add(n)
    if(n.attrs.docxIndex!=null)anchors.set(n.attrs.docxIndex,n)
  })
  const positions:number[]=[]
  const inline=name==='apply_ops'||name==='replace_selection'
  function write(block:DocNode,pos:number,old:DocNode|undefined,peer:DocNode|undefined){
    if(old?.textContent===block.textContent)return
    const source=peer?.marks.find(m=>m.type.name==='docTextStyle')?.attrs
    // For a phrase change, leave the unchanged prefix/suffix alone.
    const start=inline&&old?old.content.findDiffStart(block.content)??0:0
    const end=inline&&old?old.content.findDiffEnd(block.content)?.b??block.content.size:block.content.size
    block.forEach((run,offset)=>{
      if(!usable(run))return
      const from=pos+1+Math.max(start,offset),to=pos+1+Math.min(end,offset+run.nodeSize)
      if(from>=to)return
      if(positions.length<60)positions.push(from)
      if(!peer)return
      const own=run.marks.find(m=>m.type.name==='docTextStyle')?.attrs
      const merged={...own}
      let changed=false
      for(const key of ['font','fontAscii','eastAsiaFont','csFont','sizeHalfPoints','color']){
        if(source?.[key]!=null&&own?.[key]==null){
          merged[key]=source[key]
          changed=true
        }
      }
      if(changed)tr.addMark(from,to,editor.schema.marks.docTextStyle.create(merged))
      for(const mark of peer.marks){
        if((mark.type.name==='bold'||mark.type.name==='italic')&&!own?.[mark.type.name+'Off']&&!mark.isInSet(run.marks))
          tr.addMark(from,to,mark)
      }
    })
  }
  function table(node:DocNode,pos:number,old?:DocNode){
    if(old?.type.name!=='docTable')return
    // Grid positions, not child indexes: a rowspan or colspan to the left
    // must not shift the donor column.
    const map=app.tableMap(node),prev=app.tableMap(old)
    if(map.width!==prev.width||map.height!==prev.height)return
    const seen=new Set<number>()
    for(const [slot,offset] of map.map.entries()){
      if(seen.has(offset))continue
      seen.add(offset)
      const cell=node.nodeAt(offset)
      if(!cell||cell.attrs.gridGap)continue
      const left=slot%map.width,top=Math.floor(slot/map.width)
      const at=(row:number)=>old.nodeAt(prev.map[row*prev.width+left])
      const prior=at(top)
      if(!prior||prior.textContent===cell.textContent)continue
      const own=sample(prior)
      let peer=styled(own)?own:undefined
      for(let distance=1;!peer&&distance<prev.height;distance++){
        for(const row of [top-distance,top+distance]){
          if(row<0||row>=prev.height)continue
          const donor=at(row)
          if(!donor||donor.type!==cell.type||donor.attrs.colspan!==cell.attrs.colspan)continue
          peer=sample(donor)
          if(peer)break
        }
      }
      cell.forEach((para,inner,index)=>{
        if(para.isTextblock)write(para,pos+2+offset+inner,prior.maybeChild(index)??undefined,peer)
      })
    }
  }
  const previous=new Map<string,DocNode>()
  doc.forEach((block,pos,index)=>{
    const key=role(block)
    if(original.has(block)){
      if(key&&block.attrs.blockRevision?.kind!=='del'&&block.textContent.trim())previous.set(key,block)
      return
    }
    const old=anchors.get(block.attrs.docxIndex)??(name!=='insert_content'?before.maybeChild(index)??undefined:undefined)
    if(block.type.name==='docTable')return table(block,pos,old)
    if(!key||block.attrs.blockRevision?.kind==='del')return
    const template=previous.get(key)
    const own=old&&role(old)===key?sample(old):undefined
    write(block,pos,old,styled(own)?own:template&&sample(template))
  })
  if(tr.docChanged){
    editor.view.dispatch(tr.setMeta(app.trackIgnore,true))
    // The upstream freshness check must recognize our formatting transaction.
    app.markSeen()
  }
  const labels=new Set<string>()
  for(const pos of positions){
    const {font,size}=appearance(editor,pos)
    if(font&&size)labels.add(font+' '+size+'pt')
    if(labels.size>=4)break
  }
  return labels.size?' · 글자 모양: '+[...labels].join(', '):''
}
