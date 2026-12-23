import {readFileSync} from 'node:fs'
import {init} from '@embedpdf/pdfium'
import {detectFields,textRuns,verifyFill} from './pdf-fields.mjs'
import {PNG} from 'pngjs'
import {check,image,validatePages} from './common.mjs'

const api=await init({wasmBinary:readFileSync(new URL(import.meta.resolve('@embedpdf/pdfium/pdfium.wasm')))})
api.PDFiumExt_Init()
const heap=api.pdfium
function allocate(size){
  check(size>0 && size<=128*1024*1024,'PDF 메모리 제한을 초과했습니다.')
  const ptr=heap._malloc(size)
  check(ptr)
  return ptr
}
function document(data){
  const ptr=allocate(data.length)
  heap.HEAPU8.set(data,ptr)
  const handle=api.FPDF_LoadMemDocument(ptr,data.length,'')
  if(!handle){heap._free(ptr);throw Error('PDF를 읽을 수 없습니다. 암호나 파일 내용을 확인하세요.')}
  return {handle,close(){api.FPDF_CloseDocument(handle);heap._free(ptr)}}
}
function withPage(handle,n,fn){
  const page=api.FPDF_LoadPage(handle,n)
  check(page,'PDF 페이지를 열 수 없습니다.')
  try{return fn(page)}finally{api.FPDF_ClosePage(page)}
}
function render(page){
  const width=api.FPDF_GetPageWidth(page),height=api.FPDF_GetPageHeight(page)
  check(width>0&&height>0)
  const scale=Math.min(1640/width,2300/height)
  const w=Math.ceil(width*scale),h=Math.ceil(height*scale)
  const bitmap=api.FPDFBitmap_Create(w,h,0)
  check(bitmap)
  try{
    api.FPDFBitmap_FillRect(bitmap,0,0,w,h,0xffffffff)
    api.FPDF_RenderPageBitmap(bitmap,page,0,0,w,h,0,1|16)
    const offset=api.FPDFBitmap_GetBuffer(bitmap)
    const pixels=Buffer.from(heap.HEAPU8.subarray(offset,offset+w*h*4))
    for(let i=3;i<pixels.length;i+=4)pixels[i]=255
    return {src:image('png',PNG.sync.write({width:w,height:h,data:pixels},{deflateLevel:3}))}
  }finally{api.FPDFBitmap_Destroy(bitmap)}
}
function readPage(page,n,blocks,fields,runs){
  const text=api.FPDFText_LoadPage(page)
  if(!text)return
  const bounds=allocate(16),glyphs=[]
  try{
    const objects=api.FPDFPage_CountObjects(page),start=blocks.length
    for(let i=0;i<objects;i++){
      const obj=api.FPDFPage_GetObject(page,i)
      if(api.FPDFPageObj_GetType(obj)!==1)continue
      const size=api.FPDFTextObj_GetText(obj,text,0,0)
      if(size<=2)continue
      const ptr=allocate(size)
      try{
        const length=api.FPDFTextObj_GetText(obj,text,ptr,size)
        const value=Buffer.from(heap.HEAPU8.subarray(ptr,ptr+length-2)).toString('utf16le')
        if(value.trim()){
          let box
          if(api.FPDFPageObj_GetBounds(obj,bounds,bounds+4,bounds+8,bounds+12)){
            const [l,b,r,t]=new Float32Array(heap.HEAPU8.buffer,bounds,4)
            box={l,b,r,t,h:t-b,y:(t+b)/2}
            glyphs.push({...box,text:value})
          }
          const block={id:'P'+n+'.'+i,label:(n+1)+'쪽 · 텍스트 '+(i+1),text:value,page:n}
          if(box&&api.FPDFPageObj_GetFillColor(obj,bounds,bounds+4,bounds+8,bounds+12))
            box.color=Array.from(new Uint32Array(heap.HEAPU8.buffer,bounds,4))
          Object.defineProperty(block,'box',{value:box})
          blocks.push(block)
        }
      }finally{heap._free(ptr)}
      check(blocks.length<=50000,'텍스트 개체가 너무 많습니다.')
    }
    if(!api.FPDFPage_GetRotation(page)){
      fields.push(...detectFields(glyphs,n,api.FPDF_GetPageWidth(page),api.FPDF_GetPageHeight(page)))
      runs.push(...textRuns(blocks.slice(start),n,api.FPDF_GetPageWidth(page),api.FPDF_GetPageHeight(page)))
    }
    // Form XObjects can contain selectable text without editable top-level objects.
    const chars=api.FPDFText_CountChars(text)
    if(start===blocks.length && chars>0){
      const ptr=allocate((chars+1)*2)
      try{
        const length=api.FPDFText_GetText(text,0,chars,ptr)
        if(length>1)blocks.push({id:'F'+n,label:(n+1)+'쪽',page:n,locked:true,
          text:Buffer.from(heap.HEAPU8.subarray(ptr,ptr+(length-1)*2)).toString('utf16le')})
      }finally{heap._free(ptr)}
    }
  }finally{heap._free(bounds);api.FPDFText_ClosePage(text)}
}
function setText(obj,value){
  const bytes=Buffer.from(value+'\0','utf16le'),ptr=allocate(bytes.length)
  try{
    heap.HEAPU8.set(bytes,ptr)
    check(api.FPDFText_SetText(obj,ptr),'이 글꼴의 텍스트는 수정할 수 없습니다.')
  }finally{heap._free(ptr)}
}

// Add a separate searchable text object using a full Korean TrueType font.
// The bounds returned by PDFium are ink bounds, not the cursor advance.
function insertField(handle,page,font,field,value){
  check(value.trim()===value&&value.length>0&&value.length<=128,'빈칸에 넣을 문구를 확인하세요.')
  const size=Math.min(14,field.h*1.14)
  const obj=api.FPDFPageObj_CreateTextObj(handle,font,size)
  check(obj,'빈칸에 글자를 추가할 수 없습니다.')
  const ptr=allocate(16)
  try{
    setText(obj,value)
    if(field.color)check(api.FPDFPageObj_SetFillColor(obj,...field.color),'기존 글자 색을 유지할 수 없습니다.')
    check(api.FPDFPageObj_GetBounds(obj,ptr,ptr+4,ptr+8,ptr+12))
    const [l,b,r,t]=new Float32Array(heap.HEAPU8.buffer,ptr,4)
    check(r>l&&t>b,'표시할 수 없는 글자가 있습니다.')
    const scale=Math.min(1,(field.kind==='text'?field.w:field.w-2)/(r-l),field.h/(t-b))
    check(scale*size>=Math.min(7,field.h*.9),'문구가 빈칸보다 깁니다. 입력할 내용을 줄여 주세요.')
    const gap=field.w-(r-l)*scale
    const x=field.x+(['text','manual'].includes(field.kind)?0:field.kind==='name'?gap/2:gap-1)
    api.FPDFPageObj_Transform(obj,scale,0,0,scale,x-l*scale,field.y-(b+t)*scale/2)
    api.FPDFPage_InsertObject(page,obj)
  }catch(e){api.FPDFPageObj_Destroy(obj);throw e}
  finally{heap._free(ptr)}
}

function changePDF(data,changes,fields){
  const {handle,close}=document(data)
  let font=0
  try{
    if(fields){
      const ttf=readFileSync(new URL(import.meta.resolve('@expo-google-fonts/nanum-gothic/400Regular/NanumGothic_400Regular.ttf')))
      const ptr=allocate(ttf.length)
      try{
        heap.HEAPU8.set(ttf,ptr)
        font=api.FPDFText_LoadFont(handle,ptr,ttf.length,2,true)
        check(font,'빈칸 입력용 나눔고딕을 불러오지 못했습니다.')
      }finally{heap._free(ptr)}
    }
    for(const n of new Set(changes.map(c=>c.page)))withPage(handle,n,page=>{
      if(fields){
        const remove=changes.filter(c=>c.page===n).flatMap(c=>fields.find(f=>f.id===c.id).objects??[])
        for(const i of remove.map(id=>Number(id.split('.')[1])).sort((a,b)=>b-a)){
          const obj=api.FPDFPage_GetObject(page,i)
          check(obj&&api.FPDFPage_RemoveObject(page,obj),'기존 문구를 교체할 수 없습니다.')
          api.FPDFPageObj_Destroy(obj)
        }
      }
      for(const {id,after} of changes.filter(c=>c.page===n)){
        check(after.trim(),'빈 개체로 바꿀 수 없습니다.')
        if(fields)insertField(handle,page,font,fields.find(f=>f.id===id),after)
        else setText(api.FPDFPage_GetObject(page,Number(id.split('.')[1])),after)
      }
      check(api.FPDFPage_GenerateContent(page))
    })
    const writer=api.PDFiumExt_OpenFileWriter()
    check(writer)
    try{
      check(api.FPDF_SaveAsCopy(handle,writer,2))
      const size=api.PDFiumExt_GetFileWriterSize(writer),ptr=allocate(size)
      try{
        api.PDFiumExt_GetFileWriterData(writer,ptr,size)
        return Buffer.from(heap.HEAPU8.subarray(ptr,ptr+size))
      }finally{heap._free(ptr)}
    }finally{api.PDFiumExt_CloseFileWriter(writer)}
  }finally{if(font)api.FPDFFont_Close(font);close()}
}
export function pdf(data,preview=false){
  const {handle,close}=document(data)
  try{
    const count=validatePages(api.FPDF_GetPageCount(handle))
    const blocks=[],fields=[],runs=[]
    if(!preview)for(let n=0;n<count;n++)withPage(handle,n,page=>readPage(page,n,blocks,fields,runs))
    const editable=blocks.some(b=>!b.locked)&&!api.FPDF_GetSignatureCount(handle)&&api.FPDF_GetSecurityHandlerRevision(handle)<0
    return {count,blocks,close,fields:editable?fields:[],runs:editable?runs:[],
      place(n,u,v){
        check(editable&&Number.isInteger(n)&&n>=0&&n<count&&Number.isFinite(u)&&Number.isFinite(v)&&
          u>=0&&u<1&&v>=0&&v<1,'입력할 페이지 위치를 확인하세요.')
        return withPage(handle,n,page=>{
          check(!api.FPDFPage_GetRotation(page)&&blocks.some(b=>b.page===n&&b.box),'회전 또는 이미지 전용 쪽에는 입력할 수 없습니다.')
          const width=api.FPDF_GetPageWidth(page),height=api.FPDF_GetPageHeight(page)
          const x=u*width,y=(1-v)*height,h=10
          let right=width-4
          for(const b of blocks){
            const box=b.box
            if(b.page===n&&box&&box.t>y-h/2&&box.b<y+h/2&&box.r>x)right=Math.min(right,box.l-2)
          }
          for(const f of fields){
            if(f.page===n&&Math.abs(y-f.y)<(h+f.h)/2&&f.x+f.w>x)right=Math.min(right,f.x-1)
          }
          check(right-x>=10&&y>=h/2&&y+h/2<height,'문구와 겹치지 않는 빈 곳을 선택하세요.')
          check(fields.filter(f=>f.kind==='manual').length<40,'추가한 글을 먼저 저장하거나 취소하세요.')
          const id='A'+n+'.'+fields.length
          fields.push({id,page:n,label:(n+1)+'쪽 · 추가 문구',kind:'manual',x,y,w:right-x,h,width,height})
          return id
        })
      },
      fill:editable?edits=>changePDF(data,edits,fields.concat(runs)):null,
      verifyFill,render:n=>withPage(handle,n,render),
      note:editable?(fields.length?'날짜와 이름 빈칸을 선택하거나 대화에서 입력을 요청하세요. ':'')+'PDF는 글자와 빈칸을 편집합니다. 표 구조는 원본 문서에서 변경하세요.':'보기 전용 · 보호된 PDF이거나 편집 가능한 텍스트가 없습니다.',
      write:editable?changes=>changePDF(data,changes):null}
  }catch(e){close();throw e}
}

// Validate the completed print with a different engine. Avoid expanding every
// glyph to an editable block just to check the document's page geometry.
export function verifyPrint(bytes,doc){
  check(bytes.length<=32*1024*1024,'PDF 크기 제한을 초과했습니다.')
  const {handle,close}=document(bytes)
  try{
    check(api.FPDF_GetPageCount(handle)===doc.count,'PDF 쪽 수가 원본과 달라 저장하지 않았습니다.')
    for(let n=0;n<doc.count;n++)withPage(handle,n,page=>{
      const {width,height}=doc.paper(n)
      const w=api.FPDF_GetPageWidth(page),h=api.FPDF_GetPageHeight(page)
      check(Math.abs(width*.75-w)<1.5&&Math.abs(height*.75-h)<1.5,
        (n+1)+'쪽의 용지 크기 또는 방향이 달라 저장하지 않았습니다.')
      if(doc.hasText(n)){
        const text=api.FPDFText_LoadPage(page)
        try{
          check(text&&api.FPDFText_CountChars(text)>0,
            (n+1)+'쪽의 텍스트를 PDF에서 읽지 못해 저장하지 않았습니다.')
        }finally{if(text)api.FPDFText_ClosePage(text)}
      }
    })
  }finally{close()}
}
