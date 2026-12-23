// Hangul (HWP/HWPX) for the gate: IeumOffice's HWP skill over a bridge.
// Live: the bridge forwards to the studio plugin in the open editor (`invoke`).
// Headless: engine sessions already carry the same skill (openHwpForEdit).
import {loadEngine} from '../gate.mjs'

export async function hwpLabel(){
  const {hwpLabelsKo}=await loadEngine()
  return (key,params={})=>String(hwpLabelsKo[key]??key).replace(/\{(\w+)\}/g,(m,k)=>params[k]??m)
}

/** A bridge whose every method is one call into the editor's `ieum-agent` plugin. */
export function liveBridge(invoke){
  return new Proxy({},{get:(_,method)=>typeof method==='string'&&method!=='then'?(...args)=>invoke(method,args):undefined})
}

// How Korean public forms are filled in, which the model does not reliably know.
export const FORM_GUIDE=`

## 한국 공문서 서식 채우기
- 표 안의 항목 이름(사업체명, 성명, 대표자 또는 신청인, 주소 등)만 있고 값 칸이 따로 없으면, 그 칸 안에서 항목 이름 뒤에 값을 이어 적는다. 예: "사업체명" → "사업체명  한빛상사". 이때 fill_cells에 overwrite를 쓰고 항목 이름은 그대로 둔다.
- 항목 이름 옆이나 아래에 빈 칸이 있으면 그 빈 칸에 값만 적는다.
- "(서명 또는 인)", "(인)", "귀하", 접수·처리 담당자 칸, 용지 규격 줄과 그 사이의 빈 여백 줄에는 아무것도 적지 않는다.
- 날짜 칸("년 월 일")은 공백을 유지한 채 숫자만 넣는다. 예: "2026년 12월 18일".
- [ ] 선택지는 고른 항목의 [ ]만 [√]로 바꾼다.
- 표를 고르기 전에 read_table로 항목 이름과 칸 번호를 확인하고, 한 번에 fill_cells로 채운 뒤 read_table로 결과를 확인한다. 같은 내용을 여러 번 다시 읽지 않는다.`

/** The same bridge over an engine session's plugin surface (no editor window). */
export function surfaceBridge(surface){
  return new Proxy({},{get:(_,method)=>typeof surface[method]==='function'?async(...args)=>surface[method](...args):undefined})
}

export async function hwpSkill({bridge,onChange=()=>{}}){
  const {skill}=await baseSkill({bridge,onChange})
  return withFormGuide(skill)
}

/** The window keeps each write and its formatting in one studio transaction.
 * The underlying skill converts bridge replies into its own tool output. */
export async function liveHwpSkill({invoke,write}){
  const writes=new Set(['fillCells','fillField','insertParagraphs','replaceText','replaceAllText','replaceSelection'])
  let note=''
  const bridge=liveBridge(async(method,args)=>{
    if(!writes.has(method))return invoke(method,args)
    const reply=await write(method,args)
    if(reply.result.ok)note=reply.note
    return reply.result
  })
  const {skill,setSelection}=await baseSkill({bridge})
  async function executeTool(call,signal){
    note=''
    const selected=call.name.endsWith('_selection')
    if(selected){
      const scope=await bridge.selection()
      setSelection(scope.ok?scope:null)
    }
    try{
      const result=await skill.executeTool(call,signal)
      return result.mutated&&note?{...result,output:result.output+' · 글자 모양: '+note}:result
    }finally{if(selected)setSelection(null)}
  }
  return {bridge,skill:Object.create(withFormGuide(skill),{executeTool:{value:executeTool}})}
}
/** The engine's own skill with the form guide added; used by the headless path too. */
export function withFormGuide(skill){
  return Object.create(skill,{systemPrompt:{get:()=>skill.systemPrompt+FORM_GUIDE,enumerable:true}})
}
async function baseSkill({bridge,onChange=()=>{}}){
  const E=await loadEngine()
  return E.createHwpSkill({bridge,label:await hwpLabel(),onChange,
    // no one to ask in the middle of a run: a change that would remove memos is refused
    confirmMemoRemoval:async()=>false,
    imageGenAvailable:()=>false,webAvailable:()=>false,pictureAnalysisAvailable:()=>false,
    getOutlineStyleMap:()=>null,getBibEntries:()=>[]})
}
