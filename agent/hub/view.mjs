import {fileURLToPath} from 'node:url'

export const prefix='mcp__plugin_hub_spokes__'
export const jobTools=['hub_activity','hub_search']
export const enabled=s=>s?.ready && s.options.enabled
export const headless=(cwd=process.cwd())=>/\/\.agent-local\/hub\/(jobs|assistant)(?:\/|$)/.exec(cwd)?.[1]

// The hub and its scoped sessions keep the original name for dispatch. Only
// the copy presented to the CLI has an application namespace.
export function spokeEntries(spokes,include=()=>true){
  const entries=new Map()
  for(const s of spokes){
    if(!enabled(s))continue
    for(const tool of s.tools.values()){
      if(!include(s,tool))continue
      const name=s.id+'__'+tool.name
      entries.set(name,{spec:{...tool,name},app:s.id,tool:tool.name})
    }
  }
  return entries
}
export const specs=entries=>({tools:Array.from(entries.values(),e=>e.spec)})

export function sessionArgs(entries,socket,token){
  const proxy=fileURLToPath(new URL('./proxy.mjs',import.meta.url))
  const args=token?[proxy,'--assistant',socket,token]:[proxy,'--job',socket]
  const mcpServers={plugin_hub_spokes:{command:process.execPath,args}}
  const allowed=Array.from(entries.keys(),name=>prefix+name)
  if(!token){
    mcpServers.plugin_hub_hub={command:process.execPath,args:[fileURLToPath(new URL('./mcp.mjs',import.meta.url)),'--job',socket]}
    allowed.push(...jobTools.map(name=>'mcp__plugin_hub_hub__'+name))
  }
  return ['--tools','','--strict-mcp-config','--mcp-config',JSON.stringify({mcpServers}),'--allowedTools',allowed.join(',')]
}

export const documentTool=name=>/^document_session_(open|tools|read|view|apply|save|close)$/.test(name)
export const documentWrite=name=>name==='document_session_apply'||name==='document_session_save'
