import {createServer} from 'node:http'
import {statSync,existsSync,realpathSync,readFileSync,mkdirSync,writeFileSync,readdirSync,createReadStream} from 'node:fs'
import {resolve,join,relative,sep,extname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.glsl':'text/plain','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.svg':'image/svg+xml','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.gltf':'model/gltf+json','.glb':'model/gltf-binary'}
function within(base,path){
  const parts=relative(base,realpathSync(path)).split(sep)
  if(parts.some(k=>k.startsWith('.')))throw Error('검증 범위 밖 경로')
  return realpathSync(path)
}
export function findEntry(base) {
  for (const dir of ['dist','build','out','.']) if(existsSync(join(base,dir,'index.html')))return dir
  const sub=readdirSync(base,{withFileTypes:true}).filter(d=>d.isDirectory()&&!d.name.startsWith('.')&&d.name!=='node_modules'&&existsSync(join(base,d.name,'index.html')))
  if(sub.length===1)return sub[0].name
  throw Error('미리보기 폴더를 찾을 수 없습니다. 빌드하거나 .agent/preview.json에 target을 지정하세요.')
}
async function serve(base) {
  const server=createServer((req,res)=>{
    try{
      const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
      const file=within(base,resolve(base,'.'+path+(path.endsWith('/')?'index.html':'')))
      if(!['GET','HEAD'].includes(req.method)|| !statSync(file).isFile())throw Error()
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'})
      createReadStream(file).on('error',()=>res.destroy()).pipe(res)
    }catch{res.writeHead(req.url==='/favicon.ico'?204:404).end()}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return server
}
export async function verify({base=process.env.QWEN4_WORKSPACE||process.cwd(),kind,target,signal}={}){
  base=realpathSync(base)
  const config=join(base,'.agent','preview.json')
  let server
  try{
    if(!target && existsSync(config))target=JSON.parse(readFileSync(config,'utf8')).target
    target ||= findEntry(base)
    kind ||= 'website'
    const legacy=kind==='cave'
    if(legacy)kind='detail'
    if(!['website','game','landscape','detail'].includes(kind))throw Error('website | game | landscape | detail')
    let url=target
    if(!/^http:\/\//i.test(target)){
      const folder=within(base,resolve(base,target))
      if(!existsSync(join(folder,'index.html')))throw Error('index.html 없음')
      server=await serve(folder)
      url='http://127.0.0.1:'+server.address().port+'/'
    }
    const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
    let result
    if(endpoint){
      const reply=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,kind}),
        signal:AbortSignal.any([AbortSignal.timeout(47000),...(signal?[signal]:[])])})
      if(!reply.ok)throw Error('검증 서비스 HTTP '+reply.status)
      result=await reply.json()
    }else{
      if(process.env.QWEN4_SANDBOX_MODE)throw Error('현재 권한에서 브라우저 검증을 사용할 수 없습니다.')
      result=await (await import('./inspect.mjs')).inspect({url,kind})
    }
    const dir=join('.agent-local','quality',randomUUID())
    const dest=join(base,dir)
    mkdirSync(dest,{recursive:true})
    if(!realpathSync(dest).startsWith(base+sep))throw Error('검증 디렉터리 경로 오류')
    const images=[]
    for(const s of result.shots){
      if(legacy) s.id=s.id==='upper'?'ceiling':s.id==='later'?'ripple':s.id
      const bytes=Buffer.from(s.jpeg,'base64')
      const name=s.id+'.jpg'
      writeFileSync(join(dest,name),bytes,{flag:'wx'})
      images.push(s.jpeg)
      delete s.jpeg
    }
    writeFileSync(join(dest,'report.json'),JSON.stringify({kind,...result},null,2),{flag:'wx'})
    const actions=kind==='website'?(result.shots.some(s=>s.id==='expanded')?'Tab · 모바일 · Enter로 details 펼침':'Tab · 모바일'):
      kind==='detail'?'위쪽 드래그 · W 이동 입력 · 아래쪽 드래그 · 추가 입력 없이 재촬영':'W 이동 입력 · 드래그'
    const summary=result.ok ? '브라우저 검사 통과 · '+kind+' · '+dir+' · '+actions+' · '+
      result.shots.map(s=>s.id+' '+s.width+'×'+s.height).join(' / ') :
      '브라우저 검사 실패 · '+kind+' · '+result.errors.join(' / ').slice(0,425)+' · '+dir
    return {ok:result.ok,dir,summary,images}
  }catch(e){return {ok:false,images:[],summary:'브라우저 검증 미완료 · '+String(e.message).split('\n')[0].slice(0,240)}}
  finally{server?.close();server?.closeAllConnections()}
}
