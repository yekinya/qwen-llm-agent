import {check} from './common.mjs'

// PDF text objects can be individual glyphs. Reconstruct a baseline before
// looking for spaces around labels. All positions are PDF points, bottom-up.
function lines(glyphs){
  const groups=[]
  for(const g of glyphs.filter(g=>g.r>g.l&&g.t>g.b).sort((a,b)=>b.y-a.y||a.l-b.l)){
    const last=groups.at(-1)
    if(last&&Math.abs(last.y-g.y)<Math.min(last.h,g.h)*.48)last.items.push(g)
    else groups.push({y:g.y,h:g.h,items:[g]})
  }
  return groups.map(({items})=>{
    const row=[]
    for(const g of items.sort((a,b)=>a.l-b.l)){
      const text=g.text.replace(/\s/gu,'')
      if(!text||row.at(-1)?.text===text&&Math.abs(row.at(-1).l-g.l)<.6)continue
      row.push({...g,text})
    }
    return row
  })
}

export function detectFields(glyphs,page,width,height){
  const fields=[]
  function add(kind,label,left,right,anchor,group,staff=false){
    const h=anchor.h,y=anchor.y
    if(left<0||right>width||y-h/2<0||y+h/2>height||right-left<h*(kind==='year'?2.1:kind==='name'?2.6:1.05))return
    fields.push({id:'B'+page+'.'+group+'.'+kind,page,kind,staff,group,label:(page+1)+'쪽 · '+label,
      x:left,y,w:right-left,h,width,height,before:''})
  }
  for(const [group,row] of lines(glyphs).entries()){
    const text=row.map(c=>c.text).join('')
    const staff=/접수|담당자작성|기관작성|처리자|담당공무원/.test(text)
    for(let i=0;i<row.length;i++){
      const year=row[i],month=row[i+1],day=row[i+2]
      if(year.text!=='년'||month?.text!=='월')continue
      const prior=row[i-1]
      const start=Math.max(prior?.r+2||0,year.l-year.h*4.3)
      if(month.l-year.r<month.h*1.2||year.l-start<year.h*2.2)continue
      const prefix=staff?'접수일':text.match(/작성일|신청일|발급일|제출일|생년월일|기준일/)?.[0]??'날짜'
      const key=group+'-'+i
      add('year',prefix+' 연도',start,year.l-1,year,key,staff)
      add('month',prefix+' 월',year.r+1,month.l-1,month,key,staff)
      if(day?.text==='일')add('day',prefix+' 일',month.r+1,day.l-1,day,key,staff)
    }
    // Follow the label only into empty space. The signature itself is never a target.
    let prefix=''
    for(let i=0;i<row.length;i++){
      const last=row[i],next=row[i+1]
      prefix+=last.text
      const label=prefix.match(/(?:대표자또는신청인|성명|이름|신청인|작성자|신청자|신고인|대표자|계약자|지원자|신청인의성명|담당자)$/)?.[0]
      if(!label)continue
      if(next&&(next.l-last.r<last.h*3.3||!/^(?:[(（\[【]|서명|연락처|전화|주소|생년월일|업종)/.test(row.slice(i+1).map(c=>c.text).join(''))))continue
      const right=Math.min(next?next.l-2:width-12,last.r+last.h*13)
      add('name',label==='대표자또는신청인'?'대표자 또는 신청인':label,last.r+2,right,last,group+'-'+i,staff)
    }
  }
  return fields
}

// Keep physical object IDs on the host. A sentence in a printed form can
// consist of dozens of objects, so one logical edit can replace many.
export function textRuns(blocks,page,width,height){
  const result=[]
  const glyphs=blocks.filter(b=>b.box).map(b=>({...b.box,id:b.id,text:b.text,raw:b.text}))
  for(const row of lines(glyphs)){
    let group=[]
    const flush=()=>{
      if(!group.length)return
      const a=group[0],last=group.at(-1)
      const h=Math.max(...group.map(g=>g.h))
      result.push({id:'R'+a.id.slice(1),page,label:(page+1)+'쪽 · 본문 '+(result.length+1),
        objects:group.map(g=>g.id),text:group.map(g=>g.raw).join('').trim(),kind:'text',
        x:a.l,y:a.y,w:last.r-a.l,h,width,height,color:a.color})
      group=[]
    }
    for(const g of row){
      const prior=group.at(-1)
      if(prior&&(g.l-prior.r>Math.max(g.h,prior.h)*.95||g.l<prior.r-1))flush()
      group.push(g)
    }
    flush()
  }
  return result
}

export function verifyFill(doc,next,edits){
  check(doc.count===next.count,'PDF 쪽 수가 달라 저장하지 않았습니다.')
  const targets=edits.map(e=>doc.fields.concat(doc.runs).find(f=>f.id===e.id))
  const removed=new Set(targets.flatMap(t=>t.objects??[]))
  const inserted=[]
  for(let n=0;n<doc.count;n++){
    const original=doc.blocks.filter(b=>b.page===n&&!removed.has(b.id))
    const actual=next.blocks.filter(b=>b.page===n)
    check(original.every((b,i)=>actual[i]?.text===b.text),'기존 문구가 달라 저장하지 않았습니다.')
    inserted.push(...actual.slice(original.length))
  }
  for(const edit of edits){
    const field=targets.find(f=>f.id===edit.id)
    const i=inserted.findIndex(b=>b.page===field.page&&b.text.trim()===edit.after&&b.box?.h>0&&
      b.box.l>=field.x-1&&b.box.r<=field.x+field.w+1&&Math.abs(b.box.y-field.y)<field.h*.5)
    check(i>=0,field.label+'의 글자 또는 위치를 확인하지 못했습니다.')
    inserted.splice(i,1)
  }
  check(!inserted.length,'요청하지 않은 문구가 추가되었습니다.')
  for(const n of new Set(edits.map(e=>e.page)))next.render(n)
}
