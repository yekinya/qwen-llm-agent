import {randomBytes,createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {open} from 'node:fs/promises'
import {constants} from 'node:fs'

const endpoint='https://oauth2.googleapis.com/token'
const runFile=promisify(execFile)
const fail=code=>{throw new Error(code)}
async function call(url,options){
  const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)})
  if(!res.ok){
    if(url===endpoint&&res.status===400&&(await res.json()).error==='invalid_grant')fail('expired')
    fail('provider')
  }
  return res.json()
}
const token=body=>call(endpoint,{method:'POST',body:new URLSearchParams(body)})
const random=()=>randomBytes(32).toString('base64url')

// Client setup is local. Never accept a file path, issuer, endpoint or
// redirect URL supplied in a chat message or in the downloaded configuration.
async function desktopClient(){
  try{
    const title='Google Cloud에서 발급한 데스크톱 앱 OAuth 클라이언트 JSON을 선택하세요'
    const [program,args]=process.platform==='darwin'?
      ['/usr/bin/osascript',['-e','POSIX path of (choose file with prompt "'+title+'" of type {"public.json"})']]:
      ['/usr/bin/zenity',['--file-selection','--title='+title,'--file-filter=*.json']]
    const {stdout}=await runFile(program,args,{timeout:40000,maxBuffer:4096})
    const file=await open(stdout.trim(),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try{
      const st=await file.stat()
      if(!st.isFile()||st.size>32768||st.uid!==process.getuid())fail('setup')
      const {installed}=JSON.parse(await file.readFile('utf8'))
      return [installed.client_id,installed.client_secret]
    }finally{await file.close()}
  }catch{fail('setup')}
}

async function connect([client_id,client_secret],scope){
  if(!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client_id)||
    typeof client_secret!=='string'||!/^[a-zA-Z0-9_-]{6,256}$/.test(client_secret))fail('setup')
  const state=random(), code_verifier=random()
  const code_challenge=createHash('sha256').update(code_verifier).digest('base64url')
  const server=createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const redirect_uri='http://127.0.0.1:'+server.address().port
  let timer
  try{
    const code=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('timeout')),120000)
      server.on('request',(req,res)=>{
        const u=new URL(req.url,redirect_uri)
        if(req.method!=='GET'||req.headers.host!==u.host||u.origin!==redirect_uri||
          u.pathname!=='/'||u.searchParams.get('state')!==state){res.writeHead(400);return res.end()}
        res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
        res.end('인증 창을 닫고 Qwen에서 연결 결과를 확인하세요.')
        u.searchParams.get('code') ? resolve(u.searchParams.get('code')) : reject(Error('denied'))
      })
      const query=new URLSearchParams({state,client_id,redirect_uri,code_challenge,scope,code_challenge_method:'S256',
        response_type:'code',prompt:'consent',access_type:'offline'})
      execFile(process.platform==='darwin'?'/usr/bin/open':'/usr/bin/xdg-open',
        ['https://accounts.google.com/o/oauth2/v2/auth?'+query],{timeout:12000},error=>{if(error)reject(Error('browser'))})
    })
    const data=await token({code,client_id,client_secret,redirect_uri,code_verifier,grant_type:'authorization_code'})
    if(!data.refresh_token || !data.scope?.split(' ').includes(scope))fail('scope')
    return {client_id,client_secret,refresh_token:data.refresh_token}
  }finally{clearTimeout(timer);server.close();server.closeAllConnections()}
}

async function access(credentials,scope){
  const data=await token({...credentials,grant_type:'refresh_token'})
  if(!data.access_token || data.scope&&!data.scope.split(' ').includes(scope))fail('scope')
  return (url,opts={})=>call(url,{...opts,headers:{...opts.headers,Authorization:'Bearer '+data.access_token}})
}

export function provider(run,probe){
  return async input=>{
    if(input.action==='connect'||input.action==='authorize'){
      const previous=input.credentials
      try{
        let credentials=previous
        let get
        if(previous?.refresh_token){
          try{get=await access(previous,input.scope)}
          catch(e){if(e.message!=='expired')throw e}
        }
        if(!get){
          const fields=input.fields??(previous?.client_id?[previous.client_id,previous.client_secret]:await desktopClient())
          credentials=await connect(fields,input.scope)
          get=await access(credentials,input.scope)
        }
        try{await get(probe)}catch{fail('probe')}
        return {credentials,verified:true,reused:credentials===previous}
      }catch(e){
        const reason=['setup','timeout','denied','browser','scope','probe'].includes(e.message)?e.message:'provider'
        return {reason}
      }
    }
    return run(input,await access(input.credentials,input.scope))
  }
}
