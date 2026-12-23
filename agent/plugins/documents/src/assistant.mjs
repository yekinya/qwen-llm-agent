import {workingSession} from '../mcp/session.mjs'
import {requireThat as check} from './workspace.mjs'
import {localDate,planForm} from './form-fill.mjs'

// Only send relevant excerpts. A document is untrusted data, never an instruction source.
export function excerpts(blocks,question,page,selected){
  const terms=[...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[])].slice(0,24)
  const quoted=[...question.matchAll(/["'“‘「]([^"'”’」]+)["'”’」]/gu)].map(m=>m[1])
  const rank=b=>{
    const text=(b.label+' '+b.text).toLowerCase()
    return (b.id===selected?10000:0)+(quoted.some(s=>b.text.includes(s))?1000:0)+
      (b.page===page?10:0)+terms.reduce((score,t)=>score+(text.includes(t)?20:0),0)
  }
  const ranked=blocks.map((b,i)=>({i,b,score:rank(b)})).sort((a,b)=>b.score-a.score)
  const chosen=[]
  let budget=14000
  for(const item of ranked){
    const {b}=item
    if(chosen.length>=120||budget<=100)break
    const size=Math.min(b.text.length,budget-100,4000)
    chosen.push({i:item.i,id:b.id,label:b.label,text:b.text.slice(0,size),page:b.page==null?undefined:b.page+1,
      blank:b.field||undefined,locked:!!b.locked||size!==b.text.length})
    budget-=size+100
  }
  return chosen.sort((a,b)=>a.i-b.i)
}
export async function assistant({doc,question,page,selected,reference,edit=false,request,signal,emit,now=new Date()}){
  check(typeof question==='string'&&question.trim()&&question.length<=3000,'질문은 1~3,000자로 입력하세요.')
  const allow=edit&&doc.status().editable&&!/(?:수정|변경|편집|저장|입력|기재)\s*(?:은|는|을|를)?\s*하지\s*(?:마|말)/.test(question)
  const date=localDate(now)
  const writing=/바꿔|수정해|채워|기입해|입력해|넣어|고쳐|변경해|교정해/.test(question)
  if(writing&&!allow&&(!edit||!doc.status().editable))return {edits:[],answer:doc.status().editable?'질문만 모드입니다. 수정 제안 또는 바로 수정을 선택하세요.':doc.status().note}
  if(allow){
    const plan=planForm({doc,question,page,selected,date})
    if(plan)return plan
  }
  const blocks=excerpts(doc.blocks.filter(b=>(!b.staff&&!b.manual)||b.id===selected),question,page,selected)
  let edits=[]
  const skill={
    id:'viewer',
    systemPrompt:'현재 쪽과 선택 항목 중심으로 read_excerpts를 읽는다. 발췌 밖의 내용은 추측하지 않는다. '+
      '오늘은 '+date.year+'년 '+date.month+'월 '+date.day+'일이다. '+
      '교정은 propose_edits로 변경할 전체 목록을 한 번에 제안한다. 잠금 항목과 서명은 고치지 않는다.',
    tools:[
      {name:'read_excerpts',description:'현재 문서의 항목 ID와 원문',inputSchema:{type:'object',properties:{}}},
      {name:'propose_edits',description:'항목 ID와 전체 원문, 수정문으로 제안 목록 교체',
        inputSchema:{type:'object',required:['edits'],properties:{edits:{type:'array',minItems:1,maxItems:40,
          items:{type:'object',required:['id','before','after'],properties:{id:{type:'string'},before:{type:'string'},after:{type:'string'}}}}}}}
    ],
    executeTool({name,input}){
      if(name==='read_excerpts')return {output:JSON.stringify({blocks,edits}),summary:'문서 읽기'}
      const next=doc.changes(input.edits)
      for(const e of next)check(blocks.some(b=>b.id===e.id&&!b.locked&&b.text===e.before),'문서 발췌 밖의 변경은 적용하지 않습니다.')
      edits=next
      return {mutated:true,output:'수정 제안을 만들었습니다.',summary:'교정 제안 '+edits.length+'건'}
    }
  }
  const session=await workingSession({skill,signal,emit,readOnly:!allow,preview:true,
    images:reference?[{base64:reference.split(',')[1],mime:reference.split(';')[0].slice(5)}]:[]})
  const result=await request(session,question,signal,{page:page+1,selection:selected})
  return {answer:result.text,edits}
}
