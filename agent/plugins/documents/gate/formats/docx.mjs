// Word (DOCX, and ODT through IeumOffice's bridge docx) for the gate.
import {loadEngine} from '../gate.mjs'
import {opsSkill} from './ops.mjs'

export async function openWord(bytes,ext){
  const E=await loadEngine()
  if(ext==='doc'){
    const converted=await E.convertLegacyDoc(bytes)
    return {doc:await E.openDocument(converted.bytes),saveAs:'docx'}
  }
  if(ext==='odt'){
    const {docxBytes,origin}=await E.openOdtBytes(bytes)
    const doc=await E.openDocument(docxBytes)
    doc.odt=origin
    return {doc,saveAs:'odt'}
  }
  return {doc:await E.openDocument(bytes),saveAs:'docx'}
}
export async function blankWord(){
  const E=await loadEngine()
  return {doc:await E.blankDocument(),saveAs:'docx'}
}
export async function saveWord(session){
  const E=await loadEngine()
  return Buffer.from(await E.saveDocument(session.doc))
}

// list items carry their list's kind and their place in it, so "the third item" can be found
function listLabels(doc){
  const labels=[]
  let run=null
  doc.editor.state.doc.forEach(node=>{
    if(node.type.name!=='docListItem'){labels.push(null);run=null;return}
    const {kind,numId,ilvl}=node.attrs
    const key=numId+'/'+(ilvl??0)
    if(!run||run.key!==key)run={key,count:0}
    run.count++
    labels.push(`${kind==='ordered'?'번호 목록':'글머리표 목록'}${ilvl?' '+(ilvl+1)+'단계':''} · ${run.count}번째 항목`)
  })
  return labels
}
function outline(E,doc,{from=0,to}={}){
  const blocks=E.describeDocument(doc)
  const labels=listLabels(doc)
  const end=Math.min(blocks.length,to??from+120)
  const lines=blocks.slice(from,end).map(b=>{
    const list=labels.length===blocks.length?labels[b.index]:null
    const kind=list??(b.type==='heading'?'h'+(b.level??''):b.type)
    return `#${b.index} [${kind}] ${String(b.text??'').slice(0,240)}`
  })
  return `Blocks ${from}–${end-1} of ${blocks.length}.\n`+lines.join('\n')+(end<blocks.length?`\n… more: read_document from=${end}`:'')
}

export async function wordSkill(session){
  const E=await loadEngine()
  const {catalog,htmlRules}=await E.docsCatalog()
  const prompt=[
    '이 문서는 Word(docx) 문서다. 문서는 번호가 붙은 블록(문단, 제목, 목록 항목, 표)의 목록이다.',
    '먼저 read_document로 블록 번호를 확인하고, 그 번호로 고친다. 고친 뒤 번호가 바뀌므로 다시 읽고 이어서 고친다.',
    'Targets: { "blockIndexes": [..] } or { "nodeType": "docHeading"|"docParagraph"|"docListItem"|"image", "headingLevel"? }.',
    '글자만 바꿀 때는 findReplace, 문단을 새로 쓰거나 추가할 때는 replace_blocks / insert_content를 쓴다.',
    '목록에 항목을 넣을 때는 기존 목록과 같은 종류(글머리표 목록이면 <ul>, 번호 목록이면 <ol>)로 넣고, afterBlockIndex는 새 항목 바로 앞에 올 블록 번호다. 예: "세 번째 항목으로" → 지금 2번째 항목인 블록의 번호를 afterBlockIndex로 준다.',
    '고친 뒤에는 read_document로 결과를 확인한다. 위치나 내용이 요청과 다르면 바로잡고, 답에는 실제 결과만 적는다.',
    htmlRules,
  ].join('\n')
  return opsSkill({id:'word',prompt,catalog,
    reads:[{name:'read_document',label:'문서 읽기',
      description:'List the document blocks with their indexes, types and text. Long documents are paged with from/to.',
      inputSchema:{type:'object',properties:{from:{type:'integer'},to:{type:'integer'}}},
      run:input=>outline(E,session.doc,input)}],
    async apply(op){
      const outcome=await E.applyDocOps(session.doc,[op],{mode:'best_effort'})
      const failure=outcome.failures?.[0]
      if(failure)return {ok:false,output:[failure.error,failure.did_you_mean&&'Did you mean '+failure.did_you_mean+'?',failure.usage&&'Usage: '+failure.usage].filter(Boolean).join('\n')}
      const result=outcome.results?.[0]
      return {ok:true,output:result?.output??'Done.',summary:result?.output?.slice(0,80)}
    }})
}
