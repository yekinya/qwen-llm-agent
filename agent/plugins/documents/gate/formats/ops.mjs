import {toolName} from '../gate.mjs'
// One AgentSkill shape for every IeumOffice op domain (Word, PowerPoint, …):
// each op of the domain's catalog is a tool (its JSON schema when the catalog has
// one, its signature otherwise), plus read tools. A tool call runs the op through
// the domain's own executor on the open session, the same code the app runs.
const clip=(text,max)=>text.length>max?text.slice(0,max)+'…':text

// split "a, b: {x, y}, c?: "p"|"q"" at the commas of its own level
function topLevel(text){
  const parts=[];let depth=0,quote=false,start=0
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(c==='"')quote=!quote
    else if(!quote&&'{[('.includes(c))depth++
    else if(!quote&&'}])'.includes(c))depth--
    else if(!quote&&depth===0&&c===','){parts.push(text.slice(start,i));start=i+1}
  }
  parts.push(text.slice(start))
  return parts.map(p=>p.trim()).filter(Boolean)
}
function typeOf(name,spec){
  if(name==='target')return {type:'object',description:spec||'see the system prompt for the target shape'}
  if(!spec){
    if(/^(bold|italic|underline|strike|matchCase|hidden|pageBreakBefore|header|all|keepRatio)$/.test(name))return {type:'boolean'}
    if(/^(fontSize|lineSpacing|indent\w*|space\w*|count|index|row|col|column|rows|cols|level|width|height|rotation)$/.test(name))return {type:'number'}
    if(/^(paragraphs|runs|cells|items|blockIndexes)$/.test(name))return {type:'array'}
    if(/^(find|replace|text|html|name|url|title)$/.test(name))return {type:'string'}
    return {}
  }
  const s=spec.replace(/\|null$/,'').trim()
  if(/^("[^"]*"\|?)+$/.test(s)){
    const values=[...s.matchAll(/"([^"]*)"/g)].map(m=>m[1])
    // "#RRGGBB" is a placeholder, not a value
    return values.every(v=>/^[\w-]+$/.test(v))?{type:'string',enum:values,description:spec}:{type:'string',description:spec}
  }
  if(/^(n|pt|emu|int|integer|number|px|mm)\b/.test(s))return {type:'number',description:spec}
  if(/^bool(ean)?\b/.test(s))return {type:'boolean'}
  if(s.startsWith('{'))return {type:'object',description:spec}
  if(s.startsWith('['))return {type:'array',description:spec}
  return {description:spec}
}
/** A JSON schema from a signature like "{ target, bold?, align?: "left"|"center" }" */
export function schemaFromSignature(signature){
  // the first balanced {...}; text after it is a remark
  const open=signature.indexOf('{')
  let body=''
  if(open>=0){
    let depth=0
    for(let i=open;i<signature.length;i++){
      if(signature[i]==='{')depth++
      else if(signature[i]==='}'&&--depth===0){body=signature.slice(open+1,i);break}
    }
  }
  const properties={},required=[]
  for(const part of topLevel(body)){
    const m=part.match(/^([A-Za-z_][\w]*)(\?)?\s*(?::\s*([\s\S]*))?$/)
    if(!m)continue
    properties[m[1]]=typeOf(m[1],m[3]?.trim())
    if(!m[2])required.push(m[1])
  }
  return {type:'object',properties,...(required.length?{required}:{})}
}
function schemaOf(entry,common){
  const base=entry.schema&&entry.schema.type==='object'?entry.schema:schemaFromSignature(entry.signature||'{}')
  if(!common)return base
  return {...base,properties:{...common.properties,...base.properties},required:[...new Set([...(common.required??[]),...(base.required??[])])]}
}
// small models sometimes send an object or a boolean as a string; the executors are strict
export function coerce(input,schema){
  const out={}
  for(const [key,value] of Object.entries(input??{})){
    const raw=schema?.properties?.[key]?.type
    const type=Array.isArray(raw)?raw.find(x=>x!=='null'):raw
    if(typeof value==='string'){
      const t=value.trim()
      if((type==='object'||type==='array'||!type)&&/^[[{]/.test(t)){try{out[key]=JSON.parse(t);continue}catch{}}
      if((type==='boolean'||!type)&&/^(true|false)$/i.test(t)){out[key]=t.toLowerCase()==='true';continue}
      if((type==='number'||type==='integer')&&/^-?\d+(\.\d+)?$/.test(t)){out[key]=Number(t);continue}
    }
    out[key]=value
  }
  return out
}
function descriptionOf(entry){
  return [entry.note,entry.doc&&clip(entry.doc.replace(/\s+/g,' '),600),'Fields: '+entry.signature,
    entry.examples?.length?'Example: '+clip(entry.examples[0],300):''].filter(Boolean).join('\n')
}

/**
 * @param {{id:string, prompt:string, catalog:{ops:object[]}, reads:object[],
 *   apply:(op:object)=>Promise<{ok:boolean, output:string}>, common?:object}} domain
 *   common: fields every op of the domain takes (a slide op's target)
 */
export function opsSkill({id,prompt,catalog,reads,apply,common}){
  const ops=catalog.ops.filter(e=>e.available!==false)
  const byName=new Map(ops.map(e=>[e.op,e]))
  const tools=[
    ...reads.map(({name,description,inputSchema})=>({name,description,inputSchema})),
    ...ops.map(e=>({name:e.op,description:descriptionOf(e),inputSchema:schemaOf(e,common)})),
  ]
  return {id,systemPrompt:prompt,tools,
    // the loop checks inputs against the schema before running a tool: normalize first
    prepareToolInput(call){
      const entry=byName.get(call.name)
      return entry?coerce(call.input,schemaOf(entry,common)):undefined
    },
    async executeTool(call){
      const read=reads.find(r=>r.name===call.name)
      if(read){
        try{return {output:await read.run(call.input??{}),summary:read.label}}
        catch(e){return {output:e.message,isError:true,summary:read.label}}
      }
      const entry=byName.get(call.name)
      if(!entry)return {output:'Unknown tool: '+call.name,isError:true,summary:call.name}
      try{
        const result=await apply({...coerce(call.input,schemaOf(entry,common)),op:call.name})
        return result.ok?{output:result.output||'Done.',mutated:true,summary:toolName(call.name)}:
          {output:result.output,isError:true,summary:call.name}
      }catch(e){return {output:e.message||String(e),isError:true,summary:call.name}}
    }}
}
