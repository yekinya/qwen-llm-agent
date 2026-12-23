// 본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.
import {preview} from './hangul-preview.mjs'
import CFB from 'cfb'
import {deflateRawSync,inflateRawSync} from 'node:zlib'
import {check} from './common.mjs'

const read=data=>CFB.read(Buffer.from(data),{type:'buffer'})
function stream(file,key){
  const item=CFB.find(file,'/'+key)
  check(item?.type===2,'HWP 스트림 확인 필요 · '+key)
  return item
}
function flags(file){
  const header=stream(file,'FileHeader').content
  check(header.length>=40&&header.toString('ascii',0,17)==='HWP Document File'&&header[35]===5,'HWP 5 파일 헤더를 확인하세요.')
  return header.readUInt32LE(36)
}
export function hwpRestriction(data){
  const mask=flags(read(data))
  if(mask&((1<<1)|(1<<2)|(1<<4)|(1<<7)|(1<<8)|(1<<9)|(1<<10)|(1<<13)))return '보호 또는 서명 문서입니다.'
  if(mask&((1<<3)|(1<<6)|(1<<14)))return '스크립트, 이력 또는 변경 추적 문서입니다.'
}
function unpack(file,name){
  const bytes=stream(file,name).content
  return flags(file)&1?inflateRawSync(bytes,{maxOutputLength:64*1024*1024}):Buffer.from(bytes)
}

// HWP 5 `4.1, `4.3. A paragraph's level is not a cell or section ID.
// Keep unknown records byte-for-byte and pair paragraph groups in stream order.
const HEADER=66,TEXT=67,SHAPE=68,LINES=69,RANGE=70
function records(bytes){
  const list=[],paragraphs=[]
  let group
  for(let i=0;i<bytes.length;){
    const start=i,h=bytes.readUInt32LE(i)
    i+=4
    const tag=h&1023,level=(h>>>10)&1023
    let size=h>>>20
    if(size===4095){size=bytes.readUInt32LE(i);i+=4}
    check(i+size<=bytes.length&&list.length<500000,'HWP 레코드 경계를 확인하세요.')
    const record={tag,level,payload:bytes.subarray(i,i+size),raw:bytes.subarray(start,i+size)}
    list.push(record)
    if(tag===HEADER){
      group=new Map()
      paragraphs.push(group)
    }
    if(tag>=HEADER&&tag<=RANGE&&group&&!group.has(tag))group.set(tag,record)
    i+=size
  }
  return {list,paragraphs}
}
function equal(a,b){return a===b||!!(a&&b&&a.level===b.level&&a.payload.equals(b.payload))}

// Compare two exports of the same engine, before and after editing. Only carry
// their text/format deltas into the *original* stream, not its normalized copy.
function mergeSection(original,baseline,edited,remap){
  const {list,paragraphs}=records(original),old=records(baseline).paragraphs,next=records(edited).paragraphs
  const reason='HWP 원본 문단과 변경 레코드의 위치 또는 서식이 일치하지 않습니다.'
  check(old.length===next.length&&old.length===paragraphs.length,reason)
  for(let i=0;i<old.length;i++){
    const group=paragraphs[i],a=old[i],b=next[i]
    const from=a.get(HEADER).payload.readUInt16LE(8),to=b.get(HEADER).payload.readUInt16LE(8)
    const format=from!==to
    if(!format&&equal(a.get(TEXT),b.get(TEXT)))continue
    if(format){
      check(group.get(HEADER).payload.readUInt16LE(8)===from,reason)
      b.get(HEADER).payload.writeUInt16LE(remap(from,to),8)
    }
    check(equal(group.get(TEXT),a.get(TEXT))&&equal(group.get(SHAPE),a.get(SHAPE)),reason)
    for(const tag of [HEADER,SHAPE,LINES,RANGE,TEXT]){
      const prev=a.get(tag),curr=b.get(tag),src=group.get(tag)
      if(equal(prev,curr))continue
      if(tag===HEADER&&format&&equal(a.get(TEXT),b.get(TEXT))){
        src.payload.writeUInt16LE(curr.payload.readUInt16LE(8),8)
        continue
      }
      check(equal(src,prev),reason)
      if(src)src.raw=curr?.raw??Buffer.alloc(0)
      else{
        check(tag===TEXT&&curr.level===group.get(HEADER).level+1,reason)
        const header=group.get(HEADER)
        header.raw=Buffer.concat([header.raw,curr.raw])
      }
    }
  }
  return Buffer.concat(list.map(r=>r.raw))
}
function replace(entry,content){
  entry.content=content
  entry.size=content.length
}
export function writeHwp(data,before,after,sections,report,{draft=false}={}){
  const source=read(data),base=read(before),result=read(after)
  // DOCUMENT_PROPERTIES includes the caret position. Compare character
  // style definitions (HWPTAG_CHAR_SHAPE) without copying that cursor.
  const styles=file=>records(unpack(file,'DocInfo')).list.filter(r=>r.tag===21)
  const a=styles(base),b=styles(result)
  check(a.length===b.length&&a.every((r,i)=>equal(r,b[i])),
    '원본에 없는 글자 또는 문단 서식이 필요합니다.')
  const changed=new Set()
  // A paragraph shape may be shared by many cells. Preserve the original
  // bytes and give only the edited paragraph a private alignment variant.
  const info=records(unpack(source,'DocInfo')).list
  const shapes=info.filter(r=>r.tag===25)
  const exported=records(unpack(result,'DocInfo')).list.filter(r=>r.tag===25)
  const extra=[]
  function remap(from,to){
    const base=shapes[from],target=exported[to]
    check(base&&target&&base.payload.length&&target.payload.length,'HWP 문단 정렬 정보를 찾지 못했습니다.')
    const raw=Buffer.from(base.raw),pos=raw.length-base.payload.length
    raw[pos]=(raw[pos]&~28)|(target.payload[0]&28)
    let id=shapes.findIndex(r=>r.raw.equals(raw))
    if(id>=0)return id
    id=extra.findIndex(r=>r.equals(raw))
    if(id<0)id=extra.push(raw)-1
    return shapes.length+id
  }
  for(const n of sections){
    const name='BodyText/Section'+n
    const merged=mergeSection(unpack(source,name),unpack(base,name),unpack(result,name),remap)
    replace(stream(source,name),flags(source)&1?deflateRawSync(merged):merged)
    changed.add(name)
  }
  if(extra.length){
    const counts=info.find(r=>r.tag===17)?.payload
    check(counts?.length>=56&&counts.readUInt32LE(52)===shapes.length,'HWP 문단 모양 개수가 다릅니다.')
    counts.writeUInt32LE(shapes.length+extra.length,52)
    const bytes=Buffer.concat(info.flatMap(r=>r===shapes.at(-1)?[r.raw,...extra]:[r.raw]))
    replace(stream(source,'DocInfo'),flags(source)&1?deflateRawSync(bytes):bytes)
    changed.add('DocInfo')
  }
  if(draft)return Buffer.from(CFB.write(source,{type:'buffer'}))
  return finish(source,changed,report)
}

// Only rewrite the cell list headers in the selected table. Retain the
// original paragraph records, character shapes, unknown data and streams.
export async function mergeHwp(data,{s,p,ordinal,row,col,rowSpan,colSpan,targets}){
  const source=read(data),name='BodyText/Section'+s
  const {list}=records(unpack(source,name))
  let paragraph=-1,order=0,start=-1
  for(const [i,r] of list.entries()){
    if(r.level===0&&r.tag===HEADER)paragraph++
    if(paragraph===p&&r.tag===71&&r.level===1&&r.payload.toString('ascii',0,4)===' lbt'&&order++===ordinal){
      start=i
      break
    }
  }
  check(start>=0,'HWP 표 레코드를 찾지 못했습니다.')
  let table
  const cells=new Map()
  for(let i=start+1;i<list.length&&list[i].level>1;i++){
    const r=list[i]
    if(r.level!==2)continue
    if(r.tag===77)table=r.payload
    if(!table||r.tag!==72)continue
    check(r.payload.length>=34,'HWP 셀 머리말을 확인하세요.')
    const key=r.payload.readUInt16LE(10)+','+r.payload.readUInt16LE(8)
    let end=i+1
    while(end<list.length&&(list[end].level>2||list[end].level===2&&list[end].tag===HEADER))end++
    check(!cells.has(key))
    cells.set(key,{header:r,body:list.slice(i+1,end)})
  }
  check(table&&table.length>=18+2*table.readUInt16LE(4),'HWP 표의 행 수를 확인하세요.')
  const paragraphs=[]
  let width=0,height=0,count=0,base
  for(const t of targets){
    const cell=cells.get(t.row+','+t.col)
    check(cell,'HWP 셀의 주소를 확인하세요.')
    const {header,body}=cell,b=header.payload
    check(b.readUInt16LE(12)===t.colSpan&&b.readUInt16LE(14)===t.rowSpan)
    if(t.row===row)width+=b.readUInt32LE(16)
    if(t.col===col)height+=b.readUInt32LE(20)
    count+=b.readUInt16LE(0)
    paragraphs.push(...body.map(r=>({...r})))
    for(const r of body)r.raw=Buffer.alloc(0)
    if(!base){base=header;continue}
    const pos=18+t.row*2
    table.writeUInt16LE(table.readUInt16LE(pos)-1,pos)
    header.raw=Buffer.alloc(0)
  }
  const headers=paragraphs.filter(r=>r.tag===HEADER&&r.level===2)
  check(headers.length===count&&count>0&&count<=65535&&width>0&&height>0,'HWP 셀 문단을 확인하세요.')
  for(const r of headers.slice(0,-1))r.payload[3]&=0x7f
  const b=base.payload
  b.writeUInt16LE(count,0)
  b.writeUInt16LE(colSpan,12)
  b.writeUInt16LE(rowSpan,14)
  if(b.length>=38&&b.readUInt32LE(34)===b.readUInt32LE(16))b.writeUInt32LE(width,34)
  b.writeUInt32LE(width,16)
  b.writeUInt32LE(height,20)
  base.raw=Buffer.concat([base.raw,...paragraphs.map(r=>r.raw)])
  const bytes=Buffer.concat(list.map(r=>r.raw))
  replace(stream(source,name),flags(source)&1?deflateRawSync(bytes):bytes)
  return finish(source,new Set([name]),[])
}

async function finish(source,changed,report){
  const image=CFB.find(source,'/PrvImage'),text=CFB.find(source,'/PrvText')
  if(image||text){
    const rendered=await preview(CFB.write(source,{type:'buffer'}),!!image)
    if(text)replace(text,Buffer.from(rendered.text,'utf16le'))
    if(rendered.png)replace(image,rendered.png)
    else if(image){
      CFB.utils.cfb_del(source,'/PrvImage')
      report.push('미리보기 그림을 만들지 못해 이전 그림을 제외했습니다.')
    }
  }
  CFB.utils.cfb_gc(source) // cfb_del leaves directory sibling indexes stale
  const output=Buffer.from(CFB.write(source,{type:'buffer'}))
  const saved=read(output)
  for(const [i,path] of source.FullPaths.entries()){
    const name=path.slice(source.FullPaths[0].length),entry=source.FileIndex[i]
    if(entry.type!==2||changed.has(name))continue
    check(Buffer.from(entry.content??[]).equals(Buffer.from(stream(saved,name).content??[])),
      'HWP 원본 스트림 검증 실패 · '+name)
  }
  return output
}
