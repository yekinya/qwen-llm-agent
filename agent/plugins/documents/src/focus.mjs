// Content and design apart: a document's content as Markdown, with a marker before each
// block that says where it sits in the original and how it looks. The content is edited
// as text (by the owner, the session model or the AI panel), then written back into the
// original: changed blocks keep their own look, new blocks take the look of the block
// they follow, blocks whose marker is gone are removed.
//
//   <!-- @p3 문단 · 가운데 · 한양견고딕 16pt -->
//   구인신청서(상용직용)
//
//   <!-- @t4 표 · 7행 4열 -->
//   - [4,1] 사업체명
//   - [4,2 ↔2] 대표자 또는 신청인
import {loadEngine,engineEnv} from '../gate/gate.mjs'

export const FOCUS_FORMATS={hwp:'hwp',hwpx:'hwp',docx:'word',odt:'word',doc:'word',pptx:'slides',ppt:'slides'}

const MARK=/^<!-- @([a-z][\w.-]*) (.*?) -->\s*$/
const HEAD_END='-->'
const clean=t=>String(t??'').replace(/\r/g,'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
const oneLine=t=>clean(t).replace(/\n/g,'<br>')
const fromLine=t=>String(t).replace(/<br\s*\/?>/gi,'\n')

function header(name,ext,version){
  return [
    `<!-- 문서 내용 · 원본: ${name}${version?' · '+version:''}`,
    '  @로 시작하는 표시는 원본의 자리와 모양입니다. 표시는 그대로 두고 내용만 고치세요.',
    '  · 문단 고치기: 표시 아래 글을 바꿉니다. 원래 글꼴과 정렬은 유지됩니다.',
    '  · 문단 추가: 빈 줄을 두고 이어 적으면 바로 앞 문단 모양으로 들어갑니다.',
    '  · 블록 지우기: 표시와 내용을 함께 지웁니다.',
    '  · 표: "- [행,열] 내용" 줄의 내용만 고칩니다. ↔·↕는 합친 칸 수입니다.',
    `  형식: ${ext}. 머리말·꼬리말·각주·그림은 여기 없고 원본에서 그대로 유지됩니다. -->`,
  ].join('\n')
}

// ---------- parsing (shared) ----------
export function parseMarkdown(text){
  const lines=clean(text).split('\n')
  let i=0
  // skip the header comment
  if(lines[0]?.startsWith('<!-- 문서 내용')){while(i<lines.length&&!lines[i].includes(HEAD_END))i++;i++}
  const blocks=[]
  let current={id:null,info:'',lines:[]}
  for(;i<lines.length;i++){
    const m=lines[i].match(MARK)
    if(m){blocks.push(current);current={id:m[1],info:m[2],lines:[]};continue}
    current.lines.push(lines[i])
  }
  blocks.push(current)
  return blocks.map(b=>({...b,body:b.lines.join('\n').trim()})).filter(b=>b.id||b.body)
}
const paragraphs=body=>body?body.split(/\n\s*\n/).map(p=>p.replace(/\n/g,' ').trim()).filter(Boolean):[]
const stripHeading=t=>t.replace(/^#{1,6}\s+/,'').replace(/^[-*]\s+(?=\S)/,'')
function cellsOf(body){
  const cells=[],rest=[]
  for(const line of body.split('\n')){
    const m=line.match(/^\s*-\s*\[(\d+),(\d+)[^\]]*\]\s?(.*)$/)
    if(m)cells.push({row:+m[1],col:+m[2],text:fromLine(m[3].trim())})
    else if(line.trim())rest.push(line)
  }
  return {cells,rest:paragraphs(rest.join('\n\n'))}
}

// Compare the blocks of the current document with the edited Markdown.
// Returns {changes:[{kind:'text'|'insert'|'delete'|'cells', id, ...}], unknown:[ids]}
export function diffBlocks(original,edited){
  const byId=new Map(original.map(b=>[b.id,b]))
  const seen=new Set()
  const changes=[],unknown=[]
  let before=null
  for(const block of edited){
    if(!block.id){ // text above the first marker: new blocks before the first block
      const first=original[0]
      for(const text of paragraphs(block.body))changes.push({kind:'insert',before:first?.id??null,text})
      continue
    }
    const old=byId.get(block.id)
    if(!old){unknown.push(block.id);continue}
    seen.add(block.id)
    if(old.kind==='table'){
      const {cells,rest}=cellsOf(block.body)
      const was=new Map(old.cells.map(c=>[c.row+','+c.col,c.text]))
      const changed=cells.filter(c=>was.has(c.row+','+c.col)&&clean(was.get(c.row+','+c.col)).trim()!==c.text.trim())
      if(changed.length)changes.push({kind:'cells',id:old.id,table:old.table,cells:changed})
      for(const text of rest)changes.push({kind:'insert',after:old.id,text})
    }else{
      const [first='',...more]=paragraphs(block.body)
      const text=stripHeading(first)
      if(text!==clean(old.text).trim())changes.push({kind:'text',id:old.id,from:old.text,text})
      for(const t of more)changes.push({kind:'insert',after:old.id,text:stripHeading(t),heading:/^#{1,6}\s/.test(t)?t.match(/^#+/)[0].length:0,list:/^[-*]\s/.test(t)})
    }
    before=old.id
  }
  for(const old of original)if(!seen.has(old.id))changes.push({kind:'delete',id:old.id,from:old.kind==='table'?`표 ${old.table}`:old.text})
  return {changes,unknown}
}

// ---------- HWP / HWPX ----------
async function hwpBlocks(s){
  const d=s.doc
  const tables=(await s.surface.listTables()).tables??[]
  let nextTable=0
  const blocks=[]
  const sections=d.getSectionCount()
  for(let sec=0;sec<sections;sec++){
    const count=d.getParagraphCount(sec)
    for(let p=0;p<count;p++){
      const len=d.getParagraphLength(sec,p)
      let text=''
      try{text=len?d.getTextRange(sec,p,0,len):''}catch{}
      let controls=[]
      try{controls=JSON.parse(d.getControlTextPositions(sec,p)||'[]')}catch{}
      const found=[]
      for(let c=0;c<Math.max(controls.length,1)+1&&c<12;c++){
        try{const dim=JSON.parse(d.getTableDimensions(sec,p,c));found.push({c,dim})}catch{}
      }
      let look='',style=''
      try{
        const para=JSON.parse(d.getParaPropertiesAt(sec,p))
        const align={center:'가운데',right:'오른쪽',justify:'양쪽',left:'왼쪽',distribute:'배분'}[para.alignment]??''
        style=JSON.parse(d.getStyleAt(sec,p)).name??''
        let char=''
        if(len){const ch=JSON.parse(d.getCharPropertiesAt(sec,p,0));char=[ch.fontFamily,ch.fontSize?ch.fontSize/100+'pt':'',ch.bold?'굵게':'',ch.italic?'기울임':'',ch.underline?'밑줄':''].filter(Boolean).join(' ')}
        look=[align,char,style&&style!=='바탕글'?style:''].filter(Boolean).join(' · ')
      }catch{}
      const level=style.match(/개요\s*(\d)/)?.[1]
      if(text.trim()||(!found.length&&false))blocks.push({id:`p${sec}.${p}`,kind:'text',sec,p,text,look,level:level?+level:0,controls:controls.length,hasTable:found.length>0})
      for(const t of found){
        // body tables are numbered in order; the engine's list confirms the size
        let info=tables[nextTable]
        while(info&&!(info.rows===t.dim.rowCount&&info.cols===t.dim.colCount)&&nextTable<tables.length-1)info=tables[++nextTable]
        if(!info)continue
        nextTable++
        blocks.push({id:`t${info.table}`,kind:'table',table:info.table,sec,p,rows:t.dim.rowCount,cols:t.dim.colCount,cells:tableCells(d,sec,p,t.c,t.dim.cellCount)})
      }
    }
  }
  return blocks
}
// every cell in full (the engine's own table reader shortens long cells)
function tableCells(d,sec,p,c,count){
  const cells=[]
  for(let i=0;i<count;i++){
    try{
      const info=JSON.parse(d.getCellInfo(sec,p,c,i))
      const paras=d.getCellParagraphCount(sec,p,c,i)
      const lines=[]
      for(let k=0;k<paras;k++){
        const len=d.getCellParagraphLength(sec,p,c,i,k)
        lines.push(len?d.getTextInCell(sec,p,c,i,k,0,len):'')
      }
      cells.push({row:info.row+1,col:info.col+1,rowSpan:info.rowSpan??1,colSpan:info.colSpan??1,text:lines.join('\n')})
    }catch{}
  }
  return cells.sort((a,b)=>a.row-b.row||a.col-b.col)
}
function renderBlocks(blocks){
  const out=[]
  for(const b of blocks){
    if(b.kind==='table'){
      out.push(`<!-- @${b.id} 표 · ${b.rows}행 ${b.cols}열 -->`)
      for(const c of b.cells){
        const span=(c.colSpan>1?' ↔'+c.colSpan:'')+(c.rowSpan>1?' ↕'+c.rowSpan:'')
        out.push(`- [${c.row},${c.col}${span}] ${oneLine(c.text).trim()}`)
      }
    }else if(b.kind==='slide'){
      out.push(`## ${b.title}`)
      continue
    }else{
      out.push(`<!-- @${b.id} ${b.label??'문단'}${b.look?' · '+b.look:''} -->`)
      out.push((b.level?'#'.repeat(Math.min(b.level,6))+' ':b.prefix??'')+clean(b.text).trim())
    }
    out.push('')
  }
  return out.join('\n')
}

async function hwpOpen(bytes){
  const E=await loadEngine()
  return {E,s:await E.openHwpForEdit(bytes,engineEnv())}
}
async function hwpApply(bytes,ext,markdown){
  const {E,s}=await hwpOpen(bytes)
  try{
    const original=await hwpBlocks(s)
    const {changes,unknown}=diffBlocks(original,parseMarkdown(markdown))
    const byId=new Map(original.map(b=>[b.id,b]))
    const tasks=[]
    const d=s.doc
    // cells first: table numbers do not move while paragraphs change
    for(const c of changes.filter(c=>c.kind==='cells')){
      const r=await E.applyHwpOps(s,[{op:'fill_cells',table:c.table,overwrite:true,cells:c.cells.map(x=>({row:x.row,col:x.col,text:x.text}))}],'best_effort')
      const failed=r.results?.[0]?.isError||r.failures?.length
      tasks.push({title:`표 칸 고침 · ${short(c.cells.map(x=>x.text).join(', '))}`,status:failed?'failed':'done',reason:failed?String(r.results?.[0]?.output??r.failures?.[0]?.error).slice(0,200):undefined})
    }
    // then paragraphs, from the end so earlier indexes stay valid; the list reads top to bottom
    const firstParagraphTask=tasks.length
    const position=c=>{
      const b=byId.get(c.id??c.after??c.before)
      if(!b)return [-1,-1,0]
      return [b.sec,b.p,c.kind==='insert'&&c.after?1:0]
    }
    const rest=changes.filter(c=>c.kind!=='cells').map((c,i)=>({c,i,pos:position(c)}))
      .sort((a,b)=>b.pos[0]-a.pos[0]||b.pos[1]-a.pos[1]||b.pos[2]-a.pos[2]||b.i-a.i)
    for(const {c} of rest){
      try{
        if(c.kind==='text'){
          const b=byId.get(c.id)
          if(b.controls||b.hasTable){
            const r=await E.applyHwpOps(s,[{op:'replace_text',find:clean(b.text).trim(),replace:c.text}],'best_effort')
            if(r.results?.[0]?.isError)throw Error(String(r.results[0].output))
          }else{
            const len=d.getParagraphLength(b.sec,b.p)
            const lead=(clean(b.text).match(/^\s*/)?.[0]??'')
            if(len)d.deleteText(b.sec,b.p,0,len)
            if(c.text)d.insertText(b.sec,b.p,0,lead+c.text)
          }
          tasks.push({title:'문단 고침 · '+short(c.text||b.text),status:'done'})
        }else if(c.kind==='insert'){
          const anchor=byId.get(c.after??c.before)
          if(!anchor)throw Error('넣을 자리를 찾지 못했습니다.')
          if(c.after&&anchor.kind==='text'&&!anchor.hasTable){
            d.splitParagraph(anchor.sec,anchor.p,d.getParagraphLength(anchor.sec,anchor.p))
            d.insertText(anchor.sec,anchor.p+1,0,c.text)
          }else{
            // after a table (or before the first block): a new paragraph in front of the next one, in its look
            const sec=anchor.sec,p=c.after?anchor.p+1:anchor.p
            if(p<d.getParagraphCount(sec)){d.splitParagraph(sec,p,0);d.insertText(sec,p,0,c.text)}
            else{const last=d.getParagraphCount(sec)-1;d.splitParagraph(sec,last,d.getParagraphLength(sec,last));d.insertText(sec,last+1,0,c.text)}
          }
          tasks.push({title:'문단 추가 · '+short(c.text),status:'done'})
        }else if(c.kind==='delete'){
          const b=byId.get(c.id)
          if(b.kind==='table'){
            const r=await E.applyHwpOps(s,[{op:'delete_table',table:b.table}],'best_effort')
            if(r.results?.[0]?.isError)throw Error(String(r.results[0].output))
          }else if(b.hasTable||b.controls){
            const len=d.getParagraphLength(b.sec,b.p)
            if(len)d.deleteText(b.sec,b.p,0,len)
          }else d.deleteParagraph(b.sec,b.p)
          tasks.push({title:'삭제 · '+short(c.from),status:'done'})
        }
      }catch(e){
        tasks.push({title:(c.kind==='text'?'문단 고침 · ':c.kind==='insert'?'문단 추가 · ':'삭제 · ')+short(c.text??c.from),status:'failed',reason:e.message.slice(0,200)})
      }
    }
    tasks.push(...tasks.splice(firstParagraphTask).reverse())
    for(const id of unknown)tasks.push({title:`알 수 없는 표시 @${id}`,status:'failed',reason:'원본에 없는 표시라 건너뛰었습니다.'})
    const changed=tasks.some(t=>t.status==='done')
    const saved=changed?Buffer.from((await E.saveHwpSession(s,ext)).bytes):null
    return {bytes:saved,ext,tasks}
  }finally{E.closeHwpSession(s)}
}
const short=t=>{const s=clean(t).replace(/\s+/g,' ').trim();return s.length>24?s.slice(0,23)+'…':s}

// ---------- Word ----------
async function wordOpen(bytes,ext){
  const {openWord}=await import('../gate/formats/docx.mjs')
  return openWord(bytes,ext)
}
async function wordBlocks(E,doc){
  const blocks=E.describeDocument(doc)
  const kinds=[]
  doc.editor.state.doc.forEach(node=>kinds.push({name:node.type.name,attrs:node.attrs}))
  return blocks.map(b=>{
    const node=kinds[b.index]
    const list=node?.name==='docListItem'?(node.attrs.kind==='ordered'?'번호 목록':'글머리표 목록'):null
    const align=node?.attrs?.align??node?.attrs?.textAlign
    const look=[align&&{center:'가운데',right:'오른쪽',justify:'양쪽'}[align],node?.attrs?.styleId].filter(Boolean).join(' · ')
    if(b.type==='table')return {id:'b'+b.index,kind:'wordtable',index:b.index,text:b.text??''}
    return {id:'b'+b.index,kind:'text',index:b.index,text:b.text??'',level:b.type==='heading'?(b.level??1):0,
      label:list??(b.type==='heading'?'제목':'문단'),prefix:list?(list==='번호 목록'?'1. ':'- '):'',look,list:!!list,type:b.type}
  })
}
function renderWord(blocks){
  return renderBlocks(blocks.map(b=>b.kind==='wordtable'?{...b,kind:'text',label:'표(문서 창에서 고칩니다)',text:clean(b.text).replace(/\n/g,' / ')}:b))
}
const escapeHtml=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c])
async function wordApply(bytes,ext,markdown){
  const E=await loadEngine()
  const session=await wordOpen(bytes,ext)
  const original=await wordBlocks(E,session.doc)
  const edited=parseMarkdown(markdown).map(b=>({...b,body:b.body.split('\n').map(l=>l.replace(/^(\d+\.|[-*])\s+/,'')).join('\n')}))
  const {changes,unknown}=diffBlocks(original,edited)
  const byId=new Map(original.map(b=>[b.id,b]))
  const tasks=[]
  const order=c=>{const b=byId.get(c.id??c.after??c.before);return b?b.index*2+(c.kind==='insert'&&c.after?1:0):-1}
  const sorted=changes.map((c,i)=>({c,i})).sort((a,b)=>order(b.c)-order(a.c)||b.i-a.i)
  const run=async op=>{
    const out=await E.applyDocOps(session.doc,[op],{mode:'best_effort'})
    const f=out.failures?.[0]
    if(f)throw Error(f.error)
  }
  for(const {c} of sorted){
    const b=byId.get(c.id??c.after??c.before)
    try{
      if(!b)throw Error('자리를 찾지 못했습니다.')
      if(c.kind==='text'){
        if(b.kind==='wordtable')throw Error('표는 문서 창이나 일반 편집에서 고칩니다.')
        if(clean(b.text).trim())await run({op:'findReplace',find:clean(b.text).trim(),replace:c.text,target:{blockIndexes:[b.index]}})
        else await run({op:'replace_blocks',startBlockIndex:b.index,endBlockIndex:b.index,html:`<p>${escapeHtml(c.text)}</p>`})
        tasks.push({title:'문단 고침 · '+short(c.text),status:'done'})
      }else if(c.kind==='insert'){
        const level=c.heading||(b.level&&!c.list?0:0)
        const html=level?`<h${level}>${escapeHtml(c.text)}</h${level}>`:
          (b.list||c.list)?`<${b.prefix==='1. '?'ol':'ul'}><li>${escapeHtml(c.text)}</li></${b.prefix==='1. '?'ol':'ul'}>`:`<p>${escapeHtml(c.text)}</p>`
        await run({op:'insert_content',html,afterBlockIndex:c.after?b.index:b.index-1})
        tasks.push({title:'문단 추가 · '+short(c.text),status:'done'})
      }else if(c.kind==='delete'){
        await run({op:'deleteBlocks',target:{blockIndexes:[b.index]}})
        tasks.push({title:'삭제 · '+short(c.from),status:'done'})
      }
    }catch(e){tasks.push({title:(c.kind==='text'?'문단 고침 · ':c.kind==='insert'?'문단 추가 · ':'삭제 · ')+short(c.text??c.from),status:'failed',reason:e.message.slice(0,200)})}
  }
  tasks.reverse() // they ran from the end; the list reads top to bottom
  for(const id of unknown)tasks.push({title:`알 수 없는 표시 @${id}`,status:'failed',reason:'원본에 없는 표시라 건너뛰었습니다.'})
  const changed=tasks.some(t=>t.status==='done')
  let saved=null,outExt=session.saveAs
  if(changed){
    const {saveWord}=await import('../gate/formats/docx.mjs')
    saved=await saveWord(session)
    if(session.saveAs==='odt'){saved=Buffer.from(await E.saveOdtBytes(saved,session.doc.odt));}
  }
  return {bytes:saved,ext:outExt,tasks}
}

// ---------- PowerPoint ----------
async function slideBlocks(E,deck){
  const info=E.describeDeck(deck,undefined,true)
  const blocks=[]
  for(const page of info.pages){
    blocks.push({kind:'slide',id:null,title:`슬라이드 ${page.index+1}`})
    for(const el of page.elements){
      if(typeof el.text!=='string')continue
      const fx=el.effective??{}
      const look=[fx.fontSizePt&&fx.fontSizePt+'pt',fx.bold&&'굵게',fx.align&&{center:'가운데',right:'오른쪽'}[fx.align]].filter(Boolean).join(' ')
      blocks.push({id:`s${page.index+1}.${el.id}`,kind:'text',slide:page.index,el:el.id,text:el.text,label:el.name||'글상자',look,multiline:true})
    }
  }
  return blocks
}
async function slidesApply(bytes,ext,markdown){
  const E=await loadEngine()
  const {openSlides,saveSlides}=await import('../gate/formats/pptx.mjs')
  const session=await openSlides(bytes,ext)
  const original=(await slideBlocks(E,session.deck)).filter(b=>b.id)
  const edited=parseMarkdown(markdown.replace(/^## 슬라이드 \d+\s*$/gm,''))
  const byId=new Map(original.map(b=>[b.id,b]))
  const tasks=[]
  const seen=new Set()
  for(const block of edited){
    if(!block.id)continue
    const old=byId.get(block.id)
    if(!old){tasks.push({title:`알 수 없는 표시 @${block.id}`,status:'failed',reason:'원본에 없는 표시라 건너뛰었습니다.'});continue}
    seen.add(block.id)
    const text=block.body.trim()
    if(text===clean(old.text).trim())continue
    const paragraphs=text.split('\n').map(line=>({runs:[{text:line.replace(/^[-*]\s+/,'')}]}))
    const out=await E.applyDeckOps(session.deck,[{op:'setText',target:{slide:old.slide,el:old.el},paragraphs}],{isolation:'atomic'})
    const failed=out?.failures?.length||out?.ok===false
    tasks.push({title:`${old.slide+1}쪽 · ${short(text)}`,status:failed?'failed':'done',reason:failed?JSON.stringify(out.failures?.[0]??out).slice(0,200):undefined})
  }
  for(const old of original)if(!seen.has(old.id)){
    const out=await E.applyDeckOps(session.deck,[{op:'deleteElement',target:{slide:old.slide,el:old.el}}],{isolation:'atomic'})
    tasks.push({title:`${old.slide+1}쪽 · 삭제 · ${short(old.text)}`,status:out?.failures?.length?'failed':'done'})
  }
  const changed=tasks.some(t=>t.status==='done')
  return {bytes:changed?await saveSlides(session):null,ext:session.saveAs??'pptx',tasks}
}

// ---------- entry points ----------
export async function toMarkdown(bytes,ext,{name='문서',version}={}){
  const kind=FOCUS_FORMATS[ext]
  if(!kind)return null
  let blocks
  if(kind==='hwp'){
    const {E,s}=await hwpOpen(bytes)
    try{blocks=await hwpBlocks(s)}finally{E.closeHwpSession(s)}
    return header(name,ext,version)+'\n\n'+renderBlocks(blocks)
  }
  const E=await loadEngine()
  if(kind==='word'){
    const session=await wordOpen(bytes,ext)
    return header(name,ext,version)+'\n\n'+renderWord(await wordBlocks(E,session.doc))
  }
  const {openSlides}=await import('../gate/formats/pptx.mjs')
  const session=await openSlides(bytes,ext)
  return header(name,ext,version)+'\n\n'+renderBlocks(await slideBlocks(E,session.deck))
}

// Write edited content back into the document. {bytes|null, ext, tasks:[{title,status,reason?}]}
export async function applyMarkdown(bytes,ext,markdown){
  const kind=FOCUS_FORMATS[ext]
  if(!kind)throw Error('집중 편집을 지원하지 않는 형식입니다.')
  if(kind==='hwp')return hwpApply(bytes,ext,markdown)
  if(kind==='word')return wordApply(bytes,ext,markdown)
  return slidesApply(bytes,ext,markdown)
}

// ---------- a new document from content written first ----------
// Plain Markdown (no markers): # title, ## heading, paragraphs, - / 1. lists, | tables |, --- page break.
function mdLines(md){
  const blocks=[]
  const lines=clean(md).replace(/<!--[\s\S]*?-->/g,'').split('\n')
  let para=[]
  const flush=()=>{if(para.length){blocks.push({type:'paragraph',text:para.join(' ').trim()});para=[]}}
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trimEnd()
    if(!line.trim()){flush();continue}
    let m
    if((m=line.match(/^(#{1,6})\s+(.*)$/))){flush();blocks.push({type:m[1].length===1?'title':'heading',level:m[1].length,text:m[2].trim()});continue}
    if(/^\s*(---|\*\*\*)\s*$/.test(line)){flush();blocks.push({type:'pagebreak'});continue}
    if(/^\s*\|.*\|\s*$/.test(line)){
      flush()
      const rows=[]
      for(;i<lines.length&&/^\s*\|.*\|\s*$/.test(lines[i]);i++){
        if(/^\s*\|[\s:|-]+\|\s*$/.test(lines[i]))continue
        rows.push(lines[i].trim().slice(1,-1).split('|').map(c=>fromLine(c.trim())))
      }
      i--
      blocks.push({type:'table',rows})
      continue
    }
    if((m=line.match(/^\s*([-*•]|\d+[.)])\s+(.*)$/))){
      flush()
      const style=/\d/.test(m[1])?'number':'bullet'
      const last=blocks.at(-1)
      if(last?.type==='list'&&last.style===style)last.items.push(m[2].trim())
      else blocks.push({type:'list',style,items:[m[2].trim()]})
      continue
    }
    para.push(line.trim())
  }
  flush()
  return blocks
}
const plain=t=>String(t).replace(/\*\*([^*]+)\*\*/g,'$1').replace(/`([^`]+)`/g,'$1')

export async function fromMarkdown(md,ext){
  const kind=FOCUS_FORMATS[ext]
  if(!kind||ext==='doc'||ext==='ppt')throw Error('새 문서는 hwp, hwpx, docx, odt, pptx로 만들 수 있습니다.')
  const blocks=mdLines(md)
  if(!blocks.length)throw Error('내용이 비어 있습니다.')
  if(kind==='hwp'){
    const {buildDocument}=await import('../formats/hangul-build.mjs')
    const spec={blocks:blocks.map(b=>{
      if(b.type==='title')return {type:'title',text:plain(b.text),spaced:false}
      if(b.type==='heading')return {type:'heading',text:plain(b.text)}
      if(b.type==='list')return {type:'list',style:b.style,items:b.items.map(plain)}
      if(b.type==='table'){
        const cols=Math.max(...b.rows.map(r=>r.length))
        return {type:'table',rows:b.rows.map((r,i)=>Array.from({length:cols},(_,c)=>i===0?{text:plain(r[c]??''),label:true}:plain(r[c]??'')))}
      }
      if(b.type==='pagebreak')return {type:'pagebreak'}
      return {type:'paragraph',text:plain(b.text)}
    })}
    return Buffer.from(buildDocument(spec,{format:ext}))
  }
  const E=await loadEngine()
  if(kind==='word'){
    const docx=Buffer.from(await E.markdownToDocx(clean(md).replace(/<!--[\s\S]*?-->/g,'')))
    return ext==='odt'?Buffer.from(await E.saveOdtBytes(docx)):docx
  }
  // slides: "#"/"##" starts a slide; what follows is its body
  const {blankSlides,saveSlides}=await import('../gate/formats/pptx.mjs')
  const session=await blankSlides()
  const slides=[]
  for(const b of blocks){
    if(b.type==='title'||b.type==='heading'||!slides.length)slides.push({title:b.type==='title'||b.type==='heading'?plain(b.text):'',body:[]})
    if(b.type==='list')slides.at(-1).body.push(...b.items.map(t=>'• '+plain(t)))
    else if(b.type==='paragraph')slides.at(-1).body.push(plain(b.text))
    else if(b.type==='table')slides.at(-1).body.push(...b.rows.map(r=>r.map(plain).join('  |  ')))
  }
  const info=E.describeDeck(session.deck,undefined,true)
  const {cx,cy}=info.size
  for(let i=0;i<slides.length;i++){
    if(i>0)await E.applyDeckOps(session.deck,[{op:'addBlankSlide',target:{slide:i-1}}],{isolation:'atomic'})
    const s=slides[i]
    const ops=[]
    const first=i===0&&!s.body.length
    if(s.title)ops.push({op:'addElement',target:{slide:i},kind:'textbox',
      offset:first?{x:Math.round(cx*.08),y:Math.round(cy*.36),cx:Math.round(cx*.84),cy:Math.round(cy*.2)}:{x:Math.round(cx*.06),y:Math.round(cy*.07),cx:Math.round(cx*.88),cy:Math.round(cy*.14)},
      paragraphs:[{runs:[{text:s.title,bold:true,fontSize:first?44:30}],align:first?'center':'left'}],bodyPr:{autoFit:'shrink'}})
    if(s.body.length)ops.push({op:'addElement',target:{slide:i},kind:'textbox',
      offset:{x:Math.round(cx*.06),y:Math.round(cy*.25),cx:Math.round(cx*.88),cy:Math.round(cy*.66)},
      paragraphs:s.body.map(t=>({runs:[{text:t,fontSize:20}]})),bodyPr:{autoFit:'shrink'}})
    if(ops.length){
      const out=await E.applyDeckOps(session.deck,ops,{isolation:'atomic'})
      if(out?.failures?.length)throw Error('슬라이드를 만들지 못했습니다: '+JSON.stringify(out.failures[0]).slice(0,200))
    }
  }
  return await saveSlides(session)
}
