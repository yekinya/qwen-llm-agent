// Index only successful reads in this assignment. No filesystem crawl or
// second read, no source bodies in the map, no transfer between workers.
const privateName=/(?:credential|secret|private|password|api[_-]?key|token|sk-[a-z0-9]{10}|AKIA[A-Z0-9]{16})/i
export function rememberSource(entries,path,body){
  if(typeof path!=='string'||path.length>150||!/^([\w가-힣-][\w가-힣.-]*\/)*[\w가-힣-][\w가-힣.-]*\.(?:[cm]?[jt]sx?|py|go|java|kt|swift|rs|cpp|h|cs|rb|php)$/i.test(path)||
    privateName.test(path)||/(^|\/)(node_modules|dist|vendor|build)\//.test(path))return
  const symbols=new Set()
  const snippet=typeof body==='string'?body.slice(0,32000):''
  for(const m of snippet.matchAll(/^[ \t]*(?:\d+[→\t] *)?(?:(?:export|default|async|public|pub|abstract|final|static)\s+)*(?:class|def|function|interface|type|const|struct|func|fn|enum|trait)\s+([a-zA-Z_]\w{1,45})\b/gm)){
    if(!privateName.test(m[1]))symbols.add(m[1])
    if(symbols.size===6)break
  }
  entries.delete(path)
  entries.set(path,[...symbols])
  if(entries.size>32)entries.delete(entries.keys().next().value)
}

export function sourceHints(entries,request,knowledge,limit=2200){
  if(!entries?.size||!knowledge.lanes?.some(l=>['inspect','build','quality'].includes(l.id)))return knowledge
  const words=[...new Set(request.toLowerCase().match(/[\w가-힣]{3,}/g)??[])].slice(0,32)
  const score=row=>words.filter(w=>row.join(' ').toLowerCase().includes(w)).length
  const candidates=[...entries].reverse().sort((a,b)=>score(b)-score(a))
  const notes=knowledge.notes||''
  const budget=Math.min(420,limit-knowledge.text.length-notes.length-1)
  const seen=[]
  for(const row of candidates.slice(0,6)){
    if(JSON.stringify({observedSources:[...seen,row]}).length<=budget)seen.push(row)
  }
  return seen.length?{...knowledge,notes:[notes,JSON.stringify({observedSources:seen})].filter(Boolean).join('\n')}:knowledge
}
