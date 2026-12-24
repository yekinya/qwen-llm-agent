import { fileURLToPath } from 'node:url'
import { sdk } from './server.mjs'
const {Client}=await sdk('client/index.js')
const {StdioClientTransport}=await sdk('client/stdio.js')

export async function withMail(fn) {
  const client=new Client({name:'mail-local',version:'1.0.0'})
  const transport=new StdioClientTransport({
    command:process.execPath,args:[fileURLToPath(new URL('./server.mjs',import.meta.url))],
    env:{...process.env}
  })
  try {
    await client.connect(transport)
    await fn(async(name,args={})=>{
      const result=await client.callTool({name,arguments:args})
      if(result.isError) throw Error('메일 요청이 실패했습니다.')
      return result.structuredContent
    },client)
  } finally {await client.close()}
}
