// Only installed, reviewed packages are executable. No paths or code from model output.
import {mask,risk} from '../openclaude/src/local/privacy.mjs'
try{
  let raw=''
  for await(const chunk of process.stdin.setEncoding('utf8'))raw+=chunk
  const input=JSON.parse(raw)
  if(!/^[a-z][a-z0-9-]{0,48}$/.test(input.id))throw Error()
  if(input.query && (mask(input.query)!==input.query || risk(input.query)>=2 || /https?:|@|[\p{Cc}]/iu.test(input.query)))throw Error()
  const result=input.action==='validate'?{ok:true}:
    await (await import('../addons/'+input.id+'/index.mjs')).default(input)
  process.stdout.write(JSON.stringify(result))
}catch{process.exitCode=1}
