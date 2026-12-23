// Fake hub client for editor fixtures. Drive the same per-operation dispatcher
// as the Unix socket, with a deterministic script for each owner request.
import {engineSession} from '../mcp/session.mjs'
import {askPanel} from '../mcp/panel.mjs'

export function scripted(steps,seen=[]){
  async function run({session,fields,reply}){
    const info=await session.call('open')
    const tools=[]
    while(tools.length<info.tools.length)tools.push(...(await session.call('tools',{offset:tools.length})).tools)
    const view=info.has_view?await session.call('view'):null
    const images=view?.images.map(i=>({mime:i.mimeType,base64:i.data}))??[]
    const user={role:'user',text:[view?.context,fields.text].join('\n\n[요청]\n'),images}
    let revision=info.revision,previous
    do{
      seen.push({system:info.guide,tools,messages:previous?[user,{results:[previous]}]:[user]})
      const step=steps.shift()
      if(!step||step.text){
        if(!info.preview&&session.unsaved)await session.call('save',{revision})
        await session.call('close')
        reply({delta:step?.text??'마쳤습니다.',done:true})
        return
      }
      const name=step.tool??step.name
      const method=tools.find(t=>t.name===name)?.method
      previous=method?await session.call(method,{revision,name,input:step.input??{}}):{isError:true,revision}
      revision=previous.revision
    }while(true)
  }
  return Object.assign(run,{seen})
}
export async function exercise({bytes,ext,instruction,readOnly,transport}){
  const session=await engineSession({bytes,ext,readOnly,persist:out=>out})
  const result=await askPanel({session,question:instruction,transport})
  return {...result,saved:session.saved??null}
}
