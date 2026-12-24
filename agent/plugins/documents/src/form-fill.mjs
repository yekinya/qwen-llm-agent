export function localDate(now){
  return {year:String(now.getFullYear()),month:String(now.getMonth()+1),day:String(now.getDate())}
}

const action=/채워|채우|작성해|기재해|기입해|입력해|넣어|적어|써\s*줘|기록해/
const nameValue=/(?:[,，]|(?:이름|성명|대표자|신청인|작성자)(?:은|는|을|를)?\s*[:=]?)\s*["'“]?([가-힣]{2,5}?)["'”]?\s*(?:(?:으)?로|을|를|이?라고)?\s*(?:적어|작성|채워|넣어|입력|기입|기재|써|$)/
const clarify=answer=>({answer,edits:[]})

// Resolve only values grounded in the request. Candidate labels are document
// data, never instructions. Do not partially apply an ambiguous form request.
export function planForm({doc,question,page,selected,date}){
  if(!action.test(question)||!['pdf','hwp','hwpx'].includes(doc.status().ext))return
  const today=/오늘|금일|현재\s*날짜/.test(question)
  if(!today&&!/이름|성명|대표자|신청인|작성자/.test(question))return
  if(today&&!/(?:년|연|월|일자|날짜|오늘자|오늘로|금일|신청일|접수일|작성일)/.test(question))return
  const name=question.match(nameValue)?.[1]
  if(!today&&!name)return
  if(/말고|하지\s*마|하지\s*않|하지마|말아|마세요|방법|예시|어떻게|설명|가능|[?？]/.test(question))return
  if(/서명해|도장|날인|대신\s*서명|생년월일|주민번호/.test(question))return clarify('날짜와 이름을 입력할 칸을 따로 지정해 주세요. 서명과 날인은 직접 확인해 주세요.')
  const here=question.match(/(\d+)\s*(?:쪽|페이지)/)
  const n=here?Number(here[1])-1:page
  const staff=/접수일|접수담당자/.test(question)
  const months=/[년연]\s*월(?!\s*일)/.test(question)
  const keys=months?['year','month']:['year','month','day']
  const changes=[]
  const missing=()=>clarify((n+1)+'쪽에서 입력할 빈칸을 하나로 정할 수 없습니다. 편집에서 해당 칸을 선택하고 입력할 값을 알려주세요.')
  if(!name&&/이름|성명|신청인|담당자|[,，]\s*[가-힣]{2,}/.test(question))return missing()
  if(name&&/^(?:이름|오늘|성명|날짜|작성일|신청인|담당자|접수일|대표자|주소|전화번호)$/.test(name))return missing()
  if(doc.status().ext==='pdf'){
    const fields=doc.fields.filter(f=>f.page===n&&f.kind!=='manual'&&!/생년월일/.test(f.label))
    const chosen=fields.find(f=>f.id===selected)
    const add=(f,after)=>changes.push({id:f.id,before:'',after})
    if(today){
      const candidates=fields.filter(f=>f.kind!=='name'&&(chosen&&chosen.kind!=='name'?f.group===chosen.group:f.staff===staff))
      if(new Set(candidates.map(f=>f.group)).size!==1)return missing()
      for(const key of keys){
        const f=candidates.find(f=>f.kind===key)
        if(!f)return missing()
        add(f,date[key])
      }
    }
    if(name){
      const candidates=fields.filter(f=>f.kind==='name'&&(chosen?.kind==='name'?f===chosen:f.staff===staff))
      if(candidates.length!==1)return missing()
      add(candidates[0],name)
    }
  }else{
    const rows=doc.blocks.filter(b=>b.page===n&&!b.locked)
    const single=list=>list.find(b=>b.id===selected)??(list.length===1?list[0]:null)
    if(today){
      const b=single(rows.filter(b=>/^(?:접수일|신청일|작성일|제출일)?\s*년\s+월\s+일\s*$/.test(b.text.trim())&&/접수일/.test(b.text)===staff))
      if(!b)return missing()
      const after=b.text.replace(/\s*년\s+월\s+일/,` ${date.year}년  ${date.month}월 ${months?'    ':date.day}일`)
      changes.push({id:b.id,before:b.text,after})
    }
    if(name){
      const b=single(rows.filter(b=>/^(대표자\s*또는\s*신청인|신청인|작성자|신청자|접수담당자)\s*[:：]?$/.test(b.text.trim())&&/접수/.test(b.text)===staff))
      if(!b)return missing()
      changes.push({id:b.id,before:b.text,after:b.text+'   '+name})
    }
  }
  return {answer:(n+1)+'쪽의 입력 위치를 확인하세요.',edits:doc.changes(changes)}
}
