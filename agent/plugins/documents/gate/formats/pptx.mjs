// PowerPoint (PPTX, and PPT through conversion) for the gate.
import {loadEngine} from '../gate.mjs'
import {opsSkill} from './ops.mjs'

export async function openSlides(bytes,ext){
  const E=await loadEngine()
  if(ext==='ppt'){
    const converted=await E.convertLegacyPpt(bytes)
    return {deck:await E.openDeck(converted.bytes),saveAs:'pptx'}
  }
  return {deck:await E.openDeck(bytes),saveAs:'pptx'}
}
export async function blankSlides(){
  const E=await loadEngine()
  return {deck:await E.blankDeck(),saveAs:'pptx'}
}
export async function saveSlides(session){
  const E=await loadEngine()
  return Buffer.from(await E.saveDeck(session.deck))
}

export async function slidesSkill(session){
  const E=await loadEngine()
  const docs=E.slideOpDocs
  const ops=Object.entries(docs.OP_DOCS).filter(([,d])=>d.aiCallable!==false&&!d.pending)
    .map(([op,d])=>({op,group:d.group,signature:d.sig,doc:d.body,examples:d.examples}))
  const prompt=[
    '이 문서는 PowerPoint(pptx) 발표 자료다. read_deck으로 슬라이드와 요소 id(e_*)를 확인하고 고친다.',
    'Every op: { "target": { "slide": <index|"s_n">, "el"?: "e_*" }, ...fields }. Units are EMU (914400 per inch; in/cm/mm/pt/px suffixes accepted); font sizes are pt.',
    'Vocabulary:',docs.opVocabulary(),
  ].join('\n')
  const common={type:'object',required:['target'],properties:{target:{type:'object',description:'{"slide": index or "s_n", "el"?: "e_*"}',
    properties:{slide:{type:['integer','string']},el:{type:'string'}},required:['slide']}}}
  return opsSkill({id:'slides',prompt,catalog:{ops},common,
    reads:[{name:'read_deck',label:'슬라이드 읽기',
      description:'Slides with their element ids, kinds, geometry and text. Pass slide to read one slide in full.',
      inputSchema:{type:'object',properties:{slide:{type:'integer'}}},
      run:({slide})=>JSON.stringify(E.describeDeck(session.deck,slide,slide!==undefined),null,1).slice(0,30000)}],
    async apply(op){
      const result=E.applyDeckOps(session.deck,[op],{isolation:'atomic'})
      if(!result.applied||result.failures?.length)return {ok:false,output:result.failures?.map(f=>f.error).join('\n')||'The op was not applied.'}
      return {ok:true,output:'Applied.',summary:op.op}
    }})
}
