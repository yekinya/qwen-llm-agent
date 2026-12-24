import {createServer} from 'node:http'
import {statSync,existsSync,realpathSync,readFileSync,mkdirSync,writeFileSync,readdirSync,createReadStream} from 'node:fs'
import {resolve,join,relative,sep,extname} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {once} from 'node:events'
import {recipe} from './capture.mjs'

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.glsl':'text/plain','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.svg':'image/svg+xml','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.gltf':'model/gltf+json','.glb':'model/gltf-binary'}
export function within(base,path){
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
export async function serve(base) {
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
async function request(payload,signal){
  const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
  if(endpoint){
    const reply=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
      signal:AbortSignal.any([AbortSignal.timeout(47000),...(signal?[signal]:[])])})
    if(!reply.ok)throw Error('검증 서비스 HTTP '+reply.status+(reply.status===429?' · 기존 검사 진행 중':''))
    return reply.json()
  }
  if(process.env.QWEN4_SANDBOX_MODE)throw Error('현재 권한에서 브라우저 사용 불가 · developer 모드 필요')
  const {inspect}=await import('./inspect.mjs').catch(e=>{
    if(e.code==='ERR_MODULE_NOT_FOUND')throw Error('공통 브라우저 도구 누락 · qwen browser setup 필요')
    throw e
  })
  return inspect(payload)
}
export const status=()=>request({url:'',kind:'status'})

export async function verify({base=process.env.QWEN4_WORKSPACE||process.cwd(),kind,target,signal,options}={}){
  base=realpathSync(base)
  const config=join(base,'.agent','preview.json')
  let server
  try{
    if(!target && existsSync(config))target=JSON.parse(readFileSync(config,'utf8')).target
    target ||= findEntry(base)
    kind ||= 'website'
    const legacy=kind==='cave'
    if(legacy)kind='detail'
    const capture=kind==='capture'&&options!==undefined
    if(capture)recipe(options)
    else if(!['website','game','landscape','detail'].includes(kind))throw Error('website | game | landscape | detail')
    let url=target
    let source
    if(!/^http:\/\//i.test(target)){
      if(/^[a-z]+:\/\//i.test(target))throw Error('로컬 HTTP 주소 또는 프로젝트 안의 폴더만 지원합니다.')
      const folder=within(base,resolve(base,target))
      source=folder
      if(!existsSync(join(folder,'index.html')))throw Error('index.html 없음')
      server=await serve(folder)
      url='http://127.0.0.1:'+server.address().port+'/'
    }
    // Bind additional evidence to the original route or static root, not to
    // a temporary server port. Keep the URL and query out of the receipt.
    const targetId=createHash('sha256').update(source??new URL(url).href).digest('hex')
    const result=await request(capture?{url,kind,options}:{url,kind},signal)
    const dir=join('.agent-local','quality',randomUUID())
    const dest=join(base,dir)
    for(const part of ['.agent-local',join('.agent-local','quality'),dir]){
      const path=join(base,part)
      mkdirSync(path,{recursive:true,mode:0o700})
      if(realpathSync(path)!==path)throw Error('검증 디렉터리 경로 오류')
    }
    const images=[]
    const format=capture?'png':'jpeg'
    for(const s of result.shots){
      if(legacy) s.id=s.id==='upper'?'ceiling':s.id==='later'?'ripple':s.id
      if(!/^[a-z0-9]+$/.test(s.id))throw Error('잘못된 캡처 이름')
      const bytes=Buffer.from(s[format],'base64')
      const name=s.id+(capture?'.png':'.jpg')
      writeFileSync(join(dest,name),bytes,{flag:'wx',mode:0o600})
      if(!capture)images.push(s.jpeg)
      delete s[format]
    }
    let printed=''
    if(capture&&typeof result.pdf==='string'){
      const bytes=Buffer.from(result.pdf,'base64')
      if(bytes.subarray(0,5).toString('latin1')!=='%PDF-')throw Error('잘못된 PDF 응답')
      writeFileSync(join(dest,'page.pdf'),bytes,{flag:'wx',mode:0o600})
      printed=join(dir,'page.pdf')+' · PDF '+result.plan?.pdf+' · '+Math.ceil(bytes.length/1024)+'KB'
    }
    delete result.pdf
    writeFileSync(join(dest,'report.json'),JSON.stringify({kind,targetId,...result},null,2),{flag:'wx',mode:0o600})
    if(capture){
      const summary=[(result.ok?'브라우저 촬영 완료':'브라우저 촬영 오류')+' · '+dir,
        ...result.shots.map(s=>join(dir,s.id+'.png')+' · '+s.width+'×'+s.height+' · '+s.step.type+
          ' · '+s.elapsedMs+'ms'+(s.changedPct==null?'':' · 픽셀 변화 '+s.changedPct+'%')),printed,
        result.errors.join(' / ').slice(0,425)].filter(Boolean).join('\n')
      return {ok:result.ok,dir,summary,targetId}
    }
    const actions=kind==='website'?(result.shots.some(s=>s.id==='expanded')?'Tab · 모바일 · Enter로 details 펼침':'Tab · 모바일'):
      kind==='detail'?'위쪽 드래그 · W 이동 입력 · 아래쪽 드래그 · 추가 입력 없이 재촬영':result.flat?'Space 시작 · → 이동 입력 · 2D 캔버스':'W 이동 입력 · 드래그'
    const summary=result.ok ? '브라우저 검사 통과 · '+kind+' · '+dir+' · '+actions+' · '+
      result.shots.map(s=>s.id+' '+s.width+'×'+s.height).join(' / ') :
      '브라우저 검사 실패 · '+kind+' · '+result.errors.join(' / ').slice(0,425)+' · '+dir
    return {ok:result.ok,dir,summary,images,targetId}
  }catch(e){return {ok:false,images:[],summary:'브라우저 검증 미완료 · '+String(e.message).split('\n')[0].slice(0,240)}}
  finally{server?.close();server?.closeAllConnections()}
}
