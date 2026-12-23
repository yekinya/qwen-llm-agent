// Focused editing: the AI works on the document's content as Markdown (see focus.mjs),
// never on the layout. Blocks are addressed by their @markers, which the tools keep intact,
// so the content can be written back into the original's design afterwards.
const MARK=/^<!-- @([a-z][\w.-]*) (.*?) -->\s*$/

function split(md){
  const lines=md.split('\n')
  const blocks=[]
  let head=[],current=null
  for(const line of lines){
    const m=line.match(MARK)
    if(m){current={id:m[1],marker:line,lines:[]};blocks.push(current);continue}
    if(current)current.lines.push(line);else head.push(line)
  }
  return {head,blocks}
}
const join=({head,blocks})=>[...head,...blocks.flatMap(b=>[b.marker,...b.lines])].join('\n')
const body=b=>b.lines.join('\n').trim()
const short=t=>{const s=String(t??'').replace(/^\s*-\s*\[[^\]]*\]\s*/gm,'').replace(/\s+/g,' ').trim();return s.length>24?s.slice(0,23)+'…':s}
const withBlank=text=>[...String(text).trim().split('\n'),'']

export function contentSkill(text){
  const mutate=(fn,summary)=>{
    const doc=split(text.value)
    const out=fn(doc)
    if(out?.error)return {output:out.error,isError:true,summary:'내용 · 다시 시도'}
    text.value=join(doc)
    return {output:out?.output??'바꿨습니다.',mutated:true,summary}
  }
  const find=(doc,id)=>doc.blocks.find(b=>b.id===String(id).replace(/^@/,''))
  return {id:'content',
    systemPrompt:['지금은 집중 편집 모드다. 문서의 내용만 Markdown으로 다룬다. 모양(글꼴, 표 배치)은 원본이 그대로 지킨다.',
      '각 블록은 <!-- @id 설명 --> 표시로 시작한다. 표시는 절대 바꾸거나 만들지 않는다. 블록은 id로 가리킨다.',
      '먼저 read_content로 전체를 보고, 고칠 블록을 set_block / insert_after / delete_block / replace_in_content로 고친다.',
      '표 블록은 "- [행,열] 내용" 줄로 되어 있다. 칸을 고칠 때는 set_cell을 쓴다. 칸 위치([행,열])와 ↔·↕ 표시는 바꾸지 않는다.',
      '새 문단은 insert_after로 넣으면 바로 앞 블록의 모양을 따른다. 제목은 "## 제목"처럼 적는다.',
      '사용자가 주지 않은 개인정보와 숫자는 지어내지 않는다.'].join('\n'),
    tools:[
      {name:'read_content',description:'내용 전체(또는 일부 블록)를 블록 id와 함께 읽는다.',
        inputSchema:{type:'object',properties:{from:{type:'integer',description:'몇 번째 블록부터(0부터)'},count:{type:'integer'}}}},
      {name:'find_in_content',description:'글자가 들어 있는 블록 id를 찾는다.',
        inputSchema:{type:'object',required:['text'],properties:{text:{type:'string'}}}},
      {name:'set_block',description:'블록 하나의 내용을 통째로 바꾼다(표시는 그대로).',
        inputSchema:{type:'object',required:['id','text'],properties:{id:{type:'string'},text:{type:'string'}}}},
      {name:'set_cell',description:'표 블록의 칸 하나를 바꾼다. row, col은 "- [행,열]"의 숫자.',
        inputSchema:{type:'object',required:['id','row','col','text'],properties:{id:{type:'string'},row:{type:'integer'},col:{type:'integer'},text:{type:'string'}}}},
      {name:'insert_after',description:'블록 뒤에 새 문단(여러 개면 빈 줄로 구분)을 넣는다. 앞 블록 모양을 따른다.',
        inputSchema:{type:'object',required:['id','text'],properties:{id:{type:'string'},text:{type:'string'}}}},
      {name:'delete_block',description:'블록을 지운다(표시와 내용 모두).',
        inputSchema:{type:'object',required:['id'],properties:{id:{type:'string'}}}},
      {name:'replace_in_content',description:'글자를 찾아 바꾼다. 표시(<!-- @... -->)는 바꿀 수 없다.',
        inputSchema:{type:'object',required:['find','replace'],properties:{find:{type:'string'},replace:{type:'string'},all:{type:'boolean'}}}},
    ],
    executeTool(call){
      const input=call.input??{}
      if(call.name==='read_content'){
        const {blocks}=split(text.value)
        const from=Math.max(0,input.from??0),count=Math.min(200,input.count??200)
        const part=blocks.slice(from,from+count)
        const out=part.map(b=>`[${b.id}] ${b.marker.match(MARK)[2]}\n${body(b)}`).join('\n\n')
        return {output:(out||'블록이 없습니다.')+(from+count<blocks.length?`\n… 다음: read_content from=${from+count}`:''),summary:'내용 읽기'}
      }
      if(call.name==='find_in_content'){
        const hits=split(text.value).blocks.filter(b=>body(b).includes(String(input.text)))
        return {output:hits.length?hits.map(b=>`[${b.id}] ${body(b).slice(0,160)}`).join('\n'):'찾지 못했습니다.',summary:'내용 찾기'}
      }
      if(call.name==='set_block')return mutate(doc=>{
        const b=find(doc,input.id)
        if(!b)return {error:`블록 ${input.id}이 없습니다. read_content로 id를 확인하세요.`}
        if(MARK.test(String(input.text)))return {error:'내용에 표시를 넣을 수 없습니다.'}
        b.lines=withBlank(input.text)
      },`고침 · ${short(input.text)}`)
      if(call.name==='set_cell')return mutate(doc=>{
        const b=find(doc,input.id)
        if(!b)return {error:`블록 ${input.id}이 없습니다.`}
        const i=b.lines.findIndex(l=>new RegExp(`^\\s*-\\s*\\[${Number(input.row)},${Number(input.col)}(?=[\\]\\s↔↕])`).test(l))
        if(i<0)return {error:`${input.row}행 ${input.col}열 칸이 없습니다. 합친 칸은 왼쪽 위 칸 번호를 씁니다.`}
        b.lines[i]=b.lines[i].replace(/^(\s*-\s*\[[^\]]*\])\s?.*$/,(_,k)=>k+' '+String(input.text).replace(/\n/g,'<br>'))
      },`표 칸 채움 · ${short(input.text)}`)
      if(call.name==='insert_after')return mutate(doc=>{
        const b=find(doc,input.id)
        if(!b)return {error:`블록 ${input.id}이 없습니다.`}
        if(MARK.test(String(input.text)))return {error:'새 문단에는 표시를 붙이지 않습니다.'}
        while(b.lines.length&&!b.lines.at(-1).trim())b.lines.pop()
        b.lines.push('',...withBlank(input.text))
      },`추가 · ${short(input.text)}`)
      if(call.name==='delete_block'){
        const gone=find(split(text.value),input.id)
        return mutate(doc=>{
          const i=doc.blocks.findIndex(b=>b.id===String(input.id).replace(/^@/,''))
          if(i<0)return {error:`블록 ${input.id}이 없습니다.`}
          doc.blocks.splice(i,1)
        },`삭제 · ${gone?short(body(gone)):input.id}`)
      }
      if(call.name==='replace_in_content'){
        const find=String(input.find)
        if(!find)return {output:'찾을 글자가 비었습니다.',isError:true,summary:'바꾸기'}
        return mutate(doc=>{
          let n=0
          for(const b of doc.blocks)b.lines=b.lines.map(l=>{
            if(!l.includes(find)||(n&&!input.all))return l
            n++
            return input.all?l.split(find).join(String(input.replace)):l.replace(find,String(input.replace))
          })
          if(!n)return {error:'찾지 못했습니다. find_in_content로 정확한 글자를 확인하세요.'}
          return {output:n+'곳 바꿨습니다.'}
        },`“${find.slice(0,16)}” 바꾸기`)
      }
      return {output:'Unknown tool: '+call.name,isError:true,summary:call.name}
    }}
}
