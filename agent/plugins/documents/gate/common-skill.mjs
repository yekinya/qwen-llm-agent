// Skills every format gets beside its own: the template wiki (wiki/templates/<format>/*.md).
// A template page is a manual (what the form is for, its fields, how to fill it) and,
// in a ```ops block, a recipe in the format's own op language with {{필드}} slots.
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {basename,join} from 'node:path'
import {fileURLToPath} from 'node:url'

export const wikiRoot=fileURLToPath(new URL('../wiki/templates',import.meta.url))

export function frontmatter(text){
  const m=text.match(/^---\n([\s\S]*?)\n---\n?/)
  const meta={}
  if(m)for(const line of m[1].split('\n')){
    const kv=line.match(/^(\w+):\s*(.*)$/)
    if(kv)meta[kv[1]]=kv[2].startsWith('[')?kv[2].slice(1,-1).split(',').map(s=>s.trim()).filter(Boolean):kv[2].trim()
  }
  return {meta,body:m?text.slice(m[0].length):text}
}
export function listTemplates(format){
  if(format&&!/^[a-z0-9]+$/.test(format))throw Error('서식 형식을 확인하세요.')
  const dirs=format?[format]:existsSync(wikiRoot)?readdirSync(wikiRoot):[]
  return dirs.flatMap(dir=>{
    const path=join(wikiRoot,dir)
    if(!existsSync(path))return []
    return readdirSync(path).filter(n=>n.endsWith('.md')).map(n=>{
      const {meta}=frontmatter(readFileSync(join(path,n),'utf8'))
      return {id:basename(n,'.md'),format:dir,name:meta.name||basename(n,'.md'),aliases:meta.aliases||[],summary:meta.summary||''}
    })
  })
}
export function readTemplate(format,id){
  const all=listTemplates(format)
  const hit=all.find(t=>t.id===id||t.name===id||t.aliases.includes(id))
  if(!hit)return null
  const text=readFileSync(join(wikiRoot,hit.format,hit.id+'.md'),'utf8')
  const {meta,body}=frontmatter(text)
  const ops=body.match(/```ops\n([\s\S]*?)\n```/)?.[1]
  return {...hit,meta,manual:body,ops:ops?JSON.parse(ops):null}
}

export function commonSkill(){
  return {id:'qwen-templates',
    systemPrompt:'표준 서식이 필요한 요청(재직증명서, 위임장, 견적서 등)은 list_templates로 서식 위키를 먼저 찾고 read_template의 매뉴얼과 ops 레시피를 따른다. 레시피의 {{필드}}는 사용자가 준 값만 채우고 나머지는 빈칸으로 둔다.',
    tools:[
      {name:'list_templates',description:'서식 위키의 표준 템플릿 목록(형식별). 새 문서를 만들거나 서식을 맞출 때 먼저 확인한다.',
        inputSchema:{type:'object',properties:{format:{type:'string',description:'hwp, docx, xlsx, pptx 등. 생략하면 전체'}}}},
      {name:'read_template',description:'템플릿 한 개의 매뉴얼(용도, 필드, 작성 요령)과 ops 레시피를 읽는다.',
        inputSchema:{type:'object',properties:{format:{type:'string'},id:{type:'string',description:'list_templates의 id 또는 이름'}},required:['id']}},
    ],
    executeTool(call){
      if(call.name==='list_templates'){
        const list=listTemplates(call.input.format)
        return {output:list.length?list.map(t=>`${t.format}/${t.id} · ${t.name}${t.aliases.length?' ('+t.aliases.join(', ')+')':''} — ${t.summary}`).join('\n'):'등록된 템플릿이 없습니다.',summary:'서식 목록'}
      }
      if(call.name==='read_template'){
        const t=readTemplate(call.input.format,call.input.id)
        if(!t)return {output:'그런 템플릿이 없습니다. list_templates로 확인하세요.',isError:true,summary:'서식 읽기'}
        return {output:t.manual.slice(0,20000),summary:'서식 · '+t.name}
      }
      return {output:'Unknown tool: '+call.name,isError:true,summary:call.name}
    }}
}
