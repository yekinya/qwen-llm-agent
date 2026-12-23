import {parse,read,locate,digest,enabled,requireThat as check} from './workspace.mjs'
import {saveCopy,sourceRevision,saveVersion,saveBeside} from './versions.mjs'

export async function openDocument(root,file){
  check(enabled(root),'이 프로젝트에서 documents 플러그인이 꺼져 있습니다.')
  let current=locate(root,file)
  const displayName=current.name
  const data=read(current.path)
  let version=digest(data),doc=await parse(data,current.ext),saving=false
  function items(){
    if(!doc.runs?.length&&!doc.fields?.length)return doc.blocks
    const represented=new Set(doc.runs.flatMap(r=>r.objects))
    return [...doc.fields.map(({id,page,label,staff,kind})=>({id,page,label,text:'',field:true,staff,manual:kind==='manual'})),
      ...doc.runs.map(({id,page,label,text})=>({id,page,label,text,run:true})),
      ...doc.blocks.filter(b=>!represented.has(b.id))]
  }
  function status(){
    return {name:current.name,ext:current.ext,revision:current.version??null,output:doc.output||current.ext,count:doc.count,
      canMerge:!!doc.merge&&!!doc.write,canExportPDF:!!doc.printPage,editable:!!doc.write,note:doc.note,version,items:items().length}
  }
  function checkCurrent(){
    check(digest(read(locate(root,current.path).path))===version,'다른 작업에서 이 파일을 변경했습니다. 다시 열어 확인하세요.')
  }
  function changes(edits){
    check(doc.write,'이 파일은 보기 전용입니다.')
    check(Array.isArray(edits)&&edits.length>0&&edits.length<=40,'한 번에 1~40개 항목을 수정할 수 있습니다.')
    const seen=new Set(),all=items()
    return edits.map(({id,before,after,align})=>{
      const block=all.find(b=>b.id===id)??doc.blocks.find(b=>b.id===id)
      check(block&&!block.locked&&!seen.has(id)&&block.text===before,'수정할 대상이나 원문이 일치하지 않습니다.')
      if(align!==undefined)check(doc.compose&&['left','center','right','justify'].includes(align),'지원하지 않는 문단 정렬입니다.')
      check(typeof after==='string'&&after.length<=16000&&(before!==after||align)&&!/[\x00-\x1f\x7f]/.test(after.replaceAll('\t','')),
        '바뀐 내용을 한 행 또는 한 문단으로 입력하세요.')
      seen.add(id)
      return {id,before,after,page:block.page,label:block.label,...(align?{align}:{}),...(block.field||block.run?{positioned:true,field:!!block.field}:{})}
    })
  }
  function replacement(from,to,id){
    check(typeof from==='string'&&from&&typeof to==='string','찾을 글과 바꿀 글이 필요합니다.')
    const matches=doc.blocks.filter(b=>(!id||b.id===id)&&b.text.includes(from))
    check(matches.length===1&&matches[0].text.indexOf(from)===matches[0].text.lastIndexOf(from),
      '수정 위치가 없거나 여러 곳입니다. 문단 ID와 더 긴 원문을 지정하세요.')
    const b=matches[0]
    return [{id:b.id,before:b.text,after:b.text.replace(from,()=>to)}]
  }
  const copyRevision=()=>sourceRevision(root,current.path)
  async function save(input,expected,merge,aiRevision){
    check(!saving&&expected===version,'다른 수정이 진행됐습니다. 최신 내용을 확인하세요.')
    const edits=merge?[]:changes(input)
    saving=true
    let next
    try{
      checkCurrent()
      const filling=edits.some(e=>e.positioned)
      if(filling)check(doc.fill&&edits.every(e=>e.positioned),'위치 편집과 기존 문구 교정은 따로 적용하세요.')
      if(merge)check(doc.write&&doc.merge,'이 문서에는 편집 가능한 표가 없습니다.')
      const merged=merge?await doc.merge(merge):null
      const bytes=merged?merged.bytes:filling?await doc.fill(edits):await doc.write(edits)
      const output=doc.output||current.ext
      next=await parse(bytes,output)
      if(merged)merged.verify(next)
      else if(filling)doc.verifyFill(doc,next,edits)
      else{
        const target=new Map(edits.map(e=>[e.id,e.after]))
        const actual=new Map(next.blocks.map(b=>[b.id,b.text]))
        check(next.blocks.length===doc.blocks.length&&doc.blocks.every(b=>actual.get(b.id)===(target.get(b.id)??b.text)),
          '다시 읽은 문서와 수정 요청이 다릅니다. 글꼴 또는 형식 제약으로 저장을 취소했습니다.')
        if(doc.verify){
          const review=doc.verify(next,edits)
          if(review)next.note=review+' · '+next.note
          next.review=review
        }
        else next.render(Math.min(edits[0].page??0,next.count-1))
      }
      checkCurrent()
      if(aiRevision){
        current=await saveCopy(root,current.path,output,bytes,{expected:aiRevision})
        current.name=displayName
      }else current=await saveVersion(root,current.path,output,bytes,{action:'patch',request:edits.map(e=>`${e.before||'빈칸'} → ${e.after}`).join(' · ').slice(0,500)})
      doc.close?.()
      doc=next
      next=null
      version=digest(bytes)
      const page=merged?merged.page:doc.blocks.find(b=>b.id===edits[0].id)?.page??edits[0].page
      return {...status(),path:current.path,page,review:doc.review}
    }finally{next?.close?.();saving=false}
  }
  async function renderPDF(expected){
    check(doc.printPage,'HWP 또는 HWPX 문서를 선택하세요.')
    check(expected===version,'문서가 변경되었습니다. 최신 내용을 확인하세요.')
    checkCurrent()
    const {printPDF}=await import('../formats/print.mjs')
    return printPDF(doc)
  }
  async function exportPDF(expected){
    check(!saving&&expected===version,'문서가 변경되었거나 저장 중입니다. 최신 내용을 확인하세요.')
    check(doc.printPage,'HWP 또는 HWPX 문서를 선택하세요.')
    saving=true
    try{
      checkCurrent()
      // Sandboxed callers can request a rendering only. The caller always
      // validates and writes the bytes with its own workspace permissions.
      const bytes=process.env.QWEN4_INSPECT_ENDPOINT?
        await (await import('./open.mjs')).requestPrint(root,current.path,expected):await renderPDF(expected)
      const {verifyPrint}=await import('../formats/pdf.mjs')
      verifyPrint(bytes,doc)
      checkCurrent()
      return {...saveBeside(root,current.path,'pdf',bytes),count:doc.count}
    }finally{saving=false}
  }
  // The AI gate edits a copy of the current bytes in the engine; the result becomes the next copy.
  function bytes(expected){
    check(expected===version,'문서가 변경되었습니다. 최신 내용을 확인하세요.')
    checkCurrent()
    return {data:read(current.path),ext:current.ext}
  }
  async function adopt(data,output,expected,how){
    check(!saving&&expected===version,'다른 수정이 진행됐습니다. 최신 내용을 확인하세요.')
    saving=true
    let next
    try{
      checkCurrent()
      next=await parse(data,output) // what is written must open again
      checkCurrent()
      current=await saveCopy(root,current.path,output,data,how)
      current.name=displayName
      doc.close?.()
      doc=next
      next=null
      version=digest(data)
      return {...status(),path:current.path,page:0}
    }finally{next?.close?.();saving=false}
  }
  return {status,save,changes,replacement,renderPDF,exportPDF,bytes,adopt,copyRevision,
    get blocks(){return items()},
    get fields(){return doc.fields??[]},
    async pdfDraft(input,n){
      check(current.ext==='pdf'&&doc.fill&&Number.isInteger(n)&&n>=0&&n<doc.count,'PDF 편집 위치를 확인하세요.')
      if(!input.length)return doc.render(n)
      const edits=changes(input)
      check(edits.every(e=>e.positioned&&e.page===n),'같은 쪽의 편집 항목을 확인하세요.')
      const {pdf}=await import('../formats/pdf.mjs')
      const preview=pdf(doc.fill(edits),true)
      try{return preview.render(n)}finally{preview.close()}
    },
    compose(input,pages,focus){
      check(doc.write&&doc.compose&&Array.isArray(input)&&Array.isArray(pages)&&pages.length<=12&&
        pages.every(n=>Number.isInteger(n)&&n>=0&&n<1000),'편집 화면을 확인하세요.')
      return doc.compose(input.length?changes(input):[],pages,focus)
    },
    place(n,x,y){
      check(doc.write&&doc.place&&current.ext==='pdf','위치를 직접 지정할 수 없는 문서입니다.')
      return doc.place(n,x,y)
    },
    clearPlaces(){
      if(current.ext==='pdf')while(doc.fields.at(-1)?.kind==='manual')doc.fields.pop()
    },
    layout(n){
      check(doc.write&&Number.isInteger(n)&&n>=0&&n<doc.count,'편집할 쪽을 확인하세요.')
      if(doc.layout)return doc.layout(n)
      if(current.ext==='pdf'){
        const boxes=[...doc.runs,...doc.fields].filter(b=>b.page===n)
        return {boxes:boxes.map(({id,label,text='',kind,x,y,w,h,width,height})=>({
          id,label,text,field:kind!=='text',x:x/width,y:1-(y+h/2)/height,w:w/width,h:h/height,size:h*1.14/width}))}
      }
      return {rows:doc.blocks.filter(b=>!b.locked&&(b.page??0)===n)}
    },
    render(n){
      check(Number.isInteger(n)&&n>=0&&n<doc.count,'페이지 번호를 확인하세요.')
      return doc.render(n)
    },
    saveReference(n,png){
      checkCurrent()
      return saveBeside(root,current.path,'png',png,'참조 '+(n+1)+'쪽').name
    },
    close(){doc?.close?.();doc=null}}
}
