// 본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.
// Build a new HWP/HWPX document from a small block specification. The engine's
// own editing API does every change, so the result is a document the editor,
// the viewer and Hancom Office open the same way as a hand-made one.
import {HwpDocument} from './rhwp.mjs'
import {check} from './common.mjs'

const MM=7200/25.4 // HWPUNIT per millimetre
const pt=n=>Math.round(n*100)
const ALIGN=['left','center','right','justify','distribute']
const LIMIT={blocks:400,rows:120,cols:12,text:4000}

const ok=raw=>{
  const r=JSON.parse(raw)
  check(r.ok!==false,r.error||'문서 엔진이 요청을 거부했습니다.')
  return r
}
const text=v=>v==null?'':String(v).replace(/\r\n?/g,'\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g,'').slice(0,LIMIT.text)

// Spread a short title the way Korean certificates are usually typeset.
export function spaced(value){
  const s=text(value).trim()
  return /^[가-힣]{2,6}$/.test(s)?[...s].join(' '):s
}

export function validateSpec(spec){
  check(spec&&typeof spec==='object'&&Array.isArray(spec.blocks),'문서 명세에는 blocks 배열이 필요합니다.')
  check(spec.blocks.length>0&&spec.blocks.length<=LIMIT.blocks,'블록은 1~'+LIMIT.blocks+'개로 지정하세요.')
  for(const [i,b] of spec.blocks.entries()){
    const where=(i+1)+'번째 블록'
    check(b&&typeof b==='object'&&typeof b.type==='string',where+'의 type을 확인하세요.')
    check(['title','heading','paragraph','list','table','blank','signature','pagebreak'].includes(b.type),where+' type은 title, heading, paragraph, list, table, blank, signature, pagebreak 중 하나입니다.')
    if(b.align!==undefined)check(ALIGN.includes(b.align),where+' align은 left, center, right, justify 중 하나입니다.')
    if(b.size!==undefined)check(Number.isFinite(b.size)&&b.size>=6&&b.size<=48,where+' size는 6~48pt입니다.')
    if(b.type==='list')check(Array.isArray(b.items)&&b.items.length&&b.items.length<=200,where+' items 배열을 확인하세요.')
    if(b.type==='signature')check(Array.isArray(b.lines)&&b.lines.length&&b.lines.length<=8,where+' lines 배열을 확인하세요.')
    if(b.type==='table'){
      check(Array.isArray(b.rows)&&b.rows.length&&b.rows.length<=LIMIT.rows&&b.rows.every(Array.isArray),where+' rows는 행 배열의 배열입니다.')
      grid(b) // throws on overlapping or ragged spans
    }
  }
  return spec
}

// Place cells on a row/column grid, honouring rowspan and colspan.
export function grid(table){
  const cells=[],taken=new Set()
  let cols=0
  table.rows.forEach((row,r)=>{
    let c=0
    for(const raw of row){
      while(taken.has(r+','+c))c++
      const cell=raw!==null&&typeof raw==='object'?raw:{text:raw}
      const rowspan=Math.max(1,Math.floor(cell.rowspan??1)),colspan=Math.max(1,Math.floor(cell.colspan??1))
      check(r+rowspan<=table.rows.length,'표 '+(r+1)+'행의 rowspan이 표 아래로 넘칩니다.')
      for(let y=r;y<r+rowspan;y++)for(let x=c;x<c+colspan;x++){
        check(!taken.has(y+','+x),'표 '+(y+1)+'행 '+(x+1)+'열에 셀이 겹칩니다.')
        taken.add(y+','+x)
      }
      cells.push({...cell,text:text(cell.text),row:r,col:c,rowspan,colspan})
      c+=colspan
      cols=Math.max(cols,c)
    }
  })
  check(cols>0&&cols<=LIMIT.cols,'표의 열은 1~'+LIMIT.cols+'개로 지정하세요.')
  for(let r=0;r<table.rows.length;r++)for(let c=0;c<cols;c++)
    if(!taken.has(r+','+c))cells.push({text:'',row:r,col:c,rowspan:1,colspan:1,filler:true})
  return {cells,rows:table.rows.length,cols}
}

export function buildDocument(input,{format='hwp'}={}){
  const spec=validateSpec(input)
  check(['hwp','hwpx'].includes(format),'hwp 또는 hwpx로 저장하세요.')
  const doc=HwpDocument.createEmpty()
  try{
    doc.createBlankDocument()
    const page=JSON.parse(doc.getPageDef(0))
    const margin=Array.isArray(spec.margin)&&spec.margin.length===4&&spec.margin.every(n=>Number.isFinite(n)&&n>=5&&n<=50)?spec.margin:[20,20,15,20]
    ok(doc.setPageDef(0,JSON.stringify({...page,marginTop:Math.round(margin[0]*MM),marginRight:Math.round(margin[1]*MM),
      marginBottom:Math.round(margin[2]*MM),marginLeft:Math.round(margin[3]*MM),marginHeader:Math.round(10*MM),marginFooter:Math.round(10*MM)})))
    const def=JSON.parse(doc.getPageDef(0))
    const body=def.width-def.marginLeft-def.marginRight
    const base=spec.size&&spec.size>=8&&spec.size<=16?spec.size:11
    let p=0,first=true
    function next(){
      if(first){first=false;return p}
      ok(doc.splitParagraph(0,p,doc.getParagraphLength(0,p)))
      return ++p
    }
    function paragraph(value,{align='justify',size=base,bold=false,before=0,after=0,line=160,indent=0,left=0}={}){
      const at=next()
      const s=text(value)
      if(s)ok(doc.insertText(0,at,0,s))
      ok(doc.applyParaFormat(0,at,JSON.stringify({alignment:align,spacingBefore:pt(before),spacingAfter:pt(after),
        lineSpacing:line,lineSpacingType:'Percent',indent:pt(indent),marginLeft:pt(left)})))
      const length=doc.getParagraphLength(0,at)
      ok(doc.applyCharFormat(0,at,0,Math.max(1,length),JSON.stringify({fontSize:pt(size),bold,italic:false,underline:false})))
      return at
    }
    for(const b of spec.blocks){
      if(b.type==='title')paragraph(b.spaced===false?b.text:spaced(b.text),{align:b.align??'center',size:b.size??22,bold:true,after:b.after??18})
      else if(b.type==='heading'){
        const level=b.level===2?2:b.level===3?3:1
        paragraph(b.text,{align:b.align??'left',size:b.size??[0,15,13,base][level],bold:true,before:level===1?12:8,after:4})
      }else if(b.type==='paragraph')paragraph(b.text,{align:b.align??'justify',size:b.size??base,bold:!!b.bold,
        before:b.before??0,after:b.after??4,indent:b.indent??0})
      else if(b.type==='list')b.items.forEach((item,i)=>paragraph((b.style==='number'?(i+1)+'. ':'• ')+text(item),
        {align:'justify',size:b.size??base,after:3,left:12,indent:-12}))
      else if(b.type==='blank')for(let i=0;i<Math.min(10,Math.max(1,b.lines??1));i++)paragraph('',{size:b.size??base})
      else if(b.type==='signature')b.lines.forEach((line,i)=>paragraph(line,{align:b.align??'center',size:b.size??(base+2),
        bold:b.bold??i===b.lines.length-1,after:6}))
      else if(b.type==='pagebreak'){
        const at=next()
        ok(doc.applyParaFormat(0,at,JSON.stringify({pageBreakBefore:true})))
      }else if(b.type==='table')table(b)
    }
    function table(b){
      const {cells,rows,cols}=grid(b)
      const at=paragraph('',{align:'left',size:base})
      const ratio=Array.isArray(b.widths)&&b.widths.length===cols&&b.widths.every(w=>Number.isFinite(w)&&w>0)?b.widths:Array(cols).fill(1)
      const sum=ratio.reduce((a,w)=>a+w,0)
      // width: percent of the text area, for a narrow table such as an approval box
      const span=(Number.isFinite(b.width)&&b.width>=10&&b.width<100?body*b.width/100:body)-2*283 // the table's own outer margins
      const colWidths=ratio.map(w=>Math.floor(span*w/sum))
      const before=doc.getParagraphCount(0)
      const made=ok(doc.createTableEx(JSON.stringify({sectionIdx:0,paraIdx:at,charOffset:0,rowCount:rows,colCount:cols,treatAsChar:false,colWidths})))
      const tp=made.paraIdx,ci=made.controlIdx
      // The table keeps its own anchor paragraph. Continue after whatever the engine appended.
      p=Math.max(tp,doc.getParagraphCount(0)-1)
      if(doc.getParagraphCount(0)===before||p===tp){first=false}
      for(const cell of cells)if(cell.rowspan>1||cell.colspan>1)
        ok(doc.mergeTableCells(0,tp,ci,cell.row,cell.col,cell.row+cell.rowspan-1,cell.col+cell.colspan-1))
      const count=JSON.parse(doc.getTableDimensions(0,tp,ci)).cellCount
      const index=new Map()
      for(let i=0;i<count;i++){
        const {row,col}=JSON.parse(doc.getCellInfo(0,tp,ci,i))
        index.set(row+','+col,i)
      }
      const mm=v=>Number.isFinite(v)&&v>=4&&v<=60?v:null
      const fallback=mm(b.rowHeight)??8
      const rowMM=r=>(Array.isArray(b.rowHeights)?mm(b.rowHeights[r]):null)??fallback
      const heightOf=cell=>{let t=0;for(let r=cell.row;r<cell.row+cell.rowspan;r++)t+=rowMM(r);return Math.round(t*MM)}
      if(['center','right'].includes(b.position))
        ok(doc.setTableProperties(0,tp,ci,JSON.stringify({horzRelTo:'Para',horzAlign:b.position==='right'?'Right':'Center'})))
      const size=b.size??base-1
      for(const cell of cells){
        const i=index.get(cell.row+','+cell.col)
        check(i!==undefined,'병합한 표의 셀 위치를 확인하지 못했습니다.')
        const label=!!cell.label||(b.header&&cell.row===0)
        const lines=cell.text.split('\n')
        lines.forEach((line,k)=>{
          if(k)ok(doc.splitParagraphInCell(0,tp,ci,i,k-1,doc.getCellParagraphLength(0,tp,ci,i,k-1)))
          if(line)ok(doc.insertTextInCell(0,tp,ci,i,k,0,line))
          const align=cell.align??(label?'center':b.align??'left')
          ok(doc.applyParaFormatInCell(0,tp,ci,i,k,JSON.stringify({alignment:align,lineSpacing:150,lineSpacingType:'Percent'})))
          ok(doc.applyCharFormatInCell(0,tp,ci,i,k,0,Math.max(1,doc.getCellParagraphLength(0,tp,ci,i,k)),
            JSON.stringify({fontSize:pt(cell.size??size),bold:cell.bold??label})))
        })
        let w=0;for(let c=cell.col;c<cell.col+cell.colspan;c++)w+=colWidths[c]
        const props={width:w,height:heightOf(cell),verticalAlign:1,paddingLeft:pt(5),paddingRight:pt(5),paddingTop:pt(2),paddingBottom:pt(2)}
        if(label||cell.fill)Object.assign(props,{fillType:'solid',fillColor:/^#[0-9a-f]{6}$/i.test(cell.fill??'')?cell.fill:'#EEEEEE'})
        if(cell.border===false){const none={type:0,width:0,color:'#000000'};Object.assign(props,{borderLeft:none,borderRight:none,borderTop:none,borderBottom:none})}
        ok(doc.setCellProperties(0,tp,ci,i,JSON.stringify(props)))
      }
      if(b.after!==0)paragraph('',{size:Math.min(base,b.after??base)})
    }
    const bytes=format==='hwpx'?doc.exportHwpx():doc.exportHwp()
    return Buffer.from(bytes)
  }finally{doc.free()}
}
