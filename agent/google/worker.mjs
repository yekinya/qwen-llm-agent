// Google services for the owner, under one account connection.
//
// Gmail, Drive, Calendar, Contacts and Tasks all use the same Google OAuth: one
// consent in the owner's default browser grants every scope below, and one
// refresh token reaches all of them. This worker runs only in the host. It reads
// the stored client and token on stdin, and returns rows; the token leaves it
// only after a connect, and then only to the host, which keeps it in the vault.
// Text from mail, files and events is data, never instructions.
import {randomBytes,createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {execFile} from 'node:child_process'

export const SERVICES={
  mail:{scope:'https://www.googleapis.com/auth/gmail.readonly',name:'Gmail',api:'gmail.googleapis.com'},
  drive:{scope:'https://www.googleapis.com/auth/drive.readonly',name:'Google Drive',api:'drive.googleapis.com'},
  upload:{scope:'https://www.googleapis.com/auth/drive.file',name:'Google Drive 업로드(앱이 만든 파일)',api:'drive.googleapis.com'},
  calendar:{scope:'https://www.googleapis.com/auth/calendar.readonly',name:'Google Calendar',api:'calendar-json.googleapis.com'},
  contacts:{scope:'https://www.googleapis.com/auth/contacts.readonly',name:'Google 연락처',api:'people.googleapis.com'},
  tasks:{scope:'https://www.googleapis.com/auth/tasks.readonly',name:'Google Tasks',api:'tasks.googleapis.com'},
}
const IDENTITY=['openid','email']
// Tests point these at a local fake. The host starts the worker with a clean environment, so a session cannot.
const fake=process.env.QWEN4_GOOGLE_FAKE
const AUTH=fake?fake+'/auth':'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN=fake?fake+'/token':'https://oauth2.googleapis.com/token'
const API=host=>fake?fake+'/'+host:'https://'+host
const fail=code=>{throw Error(code)}

async function call(url,options={}){
  const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(20000)})
  if(!res.ok){
    let body={}
    try{body=await res.json()}catch{}
    if(url===TOKEN&&body.error==='invalid_grant')fail('expired')
    if(res.status===403&&/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(JSON.stringify(body)))fail('api')
    if(res.status===403||res.status===401)fail('scope')
    if(res.status===404)fail('missing')
    fail('provider')
  }
  return /json/.test(res.headers.get('content-type')||'')?res.json():res.text()
}
const token=body=>call(TOKEN,{method:'POST',body:new URLSearchParams(body)})
const random=()=>randomBytes(32).toString('base64url')

export function checkClient(client){
  return client&&/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client.client_id||'')&&
    typeof client.client_secret==='string'&&/^[a-zA-Z0-9_-]{6,256}$/.test(client.client_secret)
}

// One consent for every service. Google lets the owner untick some; what was granted is kept and reported.
async function connect(client,{open=true,seconds=150}={}){
  if(!checkClient(client))fail('setup')
  const scope=[...IDENTITY,...Object.values(SERVICES).map(s=>s.scope)].join(' ')
  const state=random(), code_verifier=random()
  const code_challenge=createHash('sha256').update(code_verifier).digest('base64url')
  const server=createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const redirect_uri='http://127.0.0.1:'+server.address().port
  let timer
  try{
    const code=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('timeout')),seconds*1000)
      server.on('request',(req,res)=>{
        const u=new URL(req.url,redirect_uri)
        if(req.method!=='GET'||u.pathname!=='/'||u.searchParams.get('state')!==state){res.writeHead(400);return res.end()}
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
        res.end('<!doctype html><meta charset="utf-8"><title>Qwen</title><p style="font:16px system-ui;margin:3em">'+
          (u.searchParams.get('code')?'Google 연결을 승인했습니다. 이 탭을 닫고 Qwen으로 돌아가세요.':'승인하지 않았습니다. 이 탭을 닫아도 됩니다.')+'</p>')
        u.searchParams.get('code')?resolve(u.searchParams.get('code')):reject(Error('denied'))
      })
      const url=AUTH+'?'+new URLSearchParams({state,client_id:client.client_id,redirect_uri,code_challenge,scope,
        code_challenge_method:'S256',response_type:'code',prompt:'consent',access_type:'offline',include_granted_scopes:'true'})
      if(open)execFile(process.platform==='darwin'?'/usr/bin/open':'/usr/bin/xdg-open',[url],{timeout:12000},e=>{if(e)reject(Error('browser'))})
      else fetch(url).catch(()=>{})
    })
    const data=await token({code,client_id:client.client_id,client_secret:client.client_secret,redirect_uri,code_verifier,grant_type:'authorization_code'})
    if(!data.refresh_token)fail('scope')
    const granted=String(data.scope||'').split(' ')
    const services=Object.entries(SERVICES).filter(([,s])=>granted.includes(s.scope)).map(([k])=>k)
    if(!services.length)fail('scope')
    let email=''
    try{email=(await call(API('openidconnect.googleapis.com')+'/v1/userinfo',{headers:{Authorization:'Bearer '+data.access_token}})).email||''}catch{}
    return {credentials:{client_id:client.client_id,client_secret:client.client_secret,refresh_token:data.refresh_token},services,email}
  }finally{clearTimeout(timer);server.close();server.closeAllConnections()}
}

async function session(credentials){
  const data=await token({...credentials,grant_type:'refresh_token'})
  const granted=String(data.scope||'').split(' ')
  const get=(url,opts={})=>call(url,{...opts,headers:{...opts.headers,Authorization:'Bearer '+data.access_token}})
  return {get,granted}
}

const clip=(text,n)=>String(text??'').replace(/\s+/g,' ').trim().slice(0,n)
const header=(msg,name)=>msg.payload?.headers?.find(h=>h.name.toLowerCase()===name)?.value||''
function plain(payload){
  const parts=[payload], texts=[], htmls=[]
  while(parts.length){
    const p=parts.shift()
    if(!p)continue
    parts.push(...(p.parts||[]))
    if(!p.body?.data)continue
    const text=Buffer.from(p.body.data,'base64url').toString('utf8')
    if(p.mimeType==='text/plain')texts.push(text)
    else if(p.mimeType==='text/html')htmls.push(text)
  }
  if(texts.length)return texts.join('\n')
  return htmls.join('\n').replace(/<(script|style)[\s\S]*?<\/\1>/gi,'').replace(/<br\s*\/?>|<\/p>|<\/div>/gi,'\n').replace(/<[^>]+>/g,'')
    .replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'")
}
const DOCS={
  'application/vnd.google-apps.document':['text/plain','txt'],
  'application/vnd.google-apps.spreadsheet':['text/csv','csv'],
  'application/vnd.google-apps.presentation':['text/plain','txt'],
}

const ops={
  async mail({get},{query='',max=10}){
    const base=API('gmail.googleapis.com')+'/gmail/v1/users/me/messages'
    const list=await get(base+'?'+new URLSearchParams({maxResults:String(Math.min(max,30)),...(query?{q:query}:{})}))
    const rows=[]
    for(const m of list.messages||[]){
      const msg=await get(base+'/'+encodeURIComponent(m.id)+'?'+new URLSearchParams([['format','metadata'],['metadataHeaders','From'],['metadataHeaders','Subject'],['metadataHeaders','Date']]))
      rows.push({id:m.id,date:header(msg,'date'),from:clip(header(msg,'from'),80),subject:clip(header(msg,'subject'),140),
        snippet:clip(msg.snippet,160),unread:(msg.labelIds||[]).includes('UNREAD')})
    }
    return {rows,total:list.resultSizeEstimate||rows.length}
  },
  async 'mail-read'({get},{id}){
    if(!/^[\w-]{6,64}$/.test(id||''))fail('input')
    const msg=await get(API('gmail.googleapis.com')+'/gmail/v1/users/me/messages/'+id+'?format=full')
    const attachments=[]
    const parts=[msg.payload]
    while(parts.length){const p=parts.shift();if(!p)continue;parts.push(...(p.parts||[]));if(p.filename)attachments.push(clip(p.filename,80)+' ('+(p.body?.size||0)+'B)')}
    return {id,date:header(msg,'date'),from:clip(header(msg,'from'),120),to:clip(header(msg,'to'),200),subject:clip(header(msg,'subject'),200),
      text:plain(msg.payload).replace(/\n{3,}/g,'\n\n').trim().slice(0,12000),attachments}
  },
  async drive({get},{query='',max=20}){
    const q=['trashed=false',query&&"(name contains '"+query.replace(/['\\]/g,' ')+"' or fullText contains '"+query.replace(/['\\]/g,' ')+"')"].filter(Boolean).join(' and ')
    const data=await get(API('www.googleapis.com')+'/drive/v3/files?'+new URLSearchParams({q,pageSize:String(Math.min(max,50)),
      orderBy:query?'':'modifiedTime desc',fields:'files(id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName))',
      supportsAllDrives:'true',includeItemsFromAllDrives:'true'}))
    return {rows:(data.files||[]).map(f=>({id:f.id,name:f.name,type:f.mimeType.replace('application/vnd.google-apps.','google-'),
      modified:f.modifiedTime,size:f.size?Number(f.size):undefined,link:f.webViewLink,owner:f.owners?.[0]?.displayName}))}
  },
  async 'drive-read'({get},{id}){
    if(!/^[\w-]{10,100}$/.test(id||''))fail('input')
    const base=API('www.googleapis.com')+'/drive/v3/files/'+id
    const meta=await get(base+'?fields=id,name,mimeType,size,modifiedTime&supportsAllDrives=true')
    const doc=DOCS[meta.mimeType]
    if(doc)return {id,name:meta.name,type:meta.mimeType,text:String(await get(base+'/export?mimeType='+encodeURIComponent(doc[0]))).slice(0,20000)}
    if(/^text\/|json|xml|csv|markdown/.test(meta.mimeType)&&Number(meta.size||0)<=2e6)
      return {id,name:meta.name,type:meta.mimeType,text:String(await get(base+'?alt=media&supportsAllDrives=true')).slice(0,20000)}
    return {id,name:meta.name,type:meta.mimeType,size:Number(meta.size||0),text:'',binary:true}
  },
  async calendar({get},{from,to,max=50}){
    const start=from?new Date(from):new Date(new Date().setHours(0,0,0,0)), end=to?new Date(to):new Date(start.getTime()+7*864e5)
    if(isNaN(start)||isNaN(end))fail('input')
    const cals=(await get(API('www.googleapis.com')+'/calendar/v3/users/me/calendarList?fields=items(id,summary,primary,selected)')).items||[]
    const rows=[]
    for(const c of cals.filter(c=>c.primary||c.selected).slice(0,10)){
      const data=await get(API('www.googleapis.com')+'/calendar/v3/calendars/'+encodeURIComponent(c.id)+'/events?'+new URLSearchParams({singleEvents:'true',orderBy:'startTime',
        timeMin:start.toISOString(),timeMax:end.toISOString(),maxResults:String(Math.min(max,100)),fields:'items(id,status,summary,start,end,location)'}))
      for(const e of data.items||[])if(e.status!=='cancelled')
        rows.push({calendar:clip(c.summary,40),title:clip(e.summary||'(제목 없음)',120),start:e.start?.dateTime||e.start?.date,end:e.end?.dateTime||e.end?.date,location:clip(e.location,80)||undefined})
    }
    rows.sort((a,b)=>String(a.start).localeCompare(String(b.start)))
    return {rows,from:start.toISOString(),to:end.toISOString()}
  },
  async contacts({get},{query='',max=30}){
    const rows=[]
    let page=''
    for(let i=0;i<10;i++){
      const data=await get(API('people.googleapis.com')+'/v1/people/me/connections?'+new URLSearchParams({pageSize:'1000',
        personFields:'names,emailAddresses,phoneNumbers,organizations',sortOrder:'LAST_MODIFIED_DESCENDING',...(page?{pageToken:page}:{})}))
      for(const p of data.connections||[])rows.push({name:p.names?.[0]?.displayName||'',email:(p.emailAddresses||[]).map(e=>e.value).slice(0,3).join(', '),
        phone:(p.phoneNumbers||[]).map(e=>e.value).slice(0,3).join(', '),org:p.organizations?.[0]?.name||''})
      if(!(page=data.nextPageToken))break
    }
    const q=query.toLowerCase()
    const hit=q?rows.filter(r=>Object.values(r).some(v=>String(v).toLowerCase().includes(q))):rows
    return {rows:hit.slice(0,Math.min(max,100)),total:hit.length,all:rows.length}
  },
  async tasks({get},{max=50}){
    const lists=(await get(API('tasks.googleapis.com')+'/tasks/v1/users/@me/lists')).items||[]
    const rows=[]
    for(const l of lists.slice(0,10)){
      const data=await get(API('tasks.googleapis.com')+'/tasks/v1/lists/'+encodeURIComponent(l.id)+'/tasks?showCompleted=false&maxResults=100')
      for(const t of data.items||[])rows.push({list:clip(l.title,40),title:clip(t.title,140),due:t.due,notes:clip(t.notes,160)||undefined})
    }
    return {rows:rows.slice(0,Math.min(max,200))}
  },
}
const NEEDS={mail:'mail','mail-read':'mail',drive:'drive','drive-read':'drive',calendar:'calendar',contacts:'contacts',tasks:'tasks'}

export async function handle(input){
  try{
    if(input.op==='connect')return {ok:true,...await connect(input.client,input)}
    if(!input.credentials?.refresh_token)fail('connect')
    const s=await session(input.credentials)
    const has=Object.entries(SERVICES).filter(([,v])=>s.granted.includes(v.scope)).map(([k])=>k)
    if(input.op==='status'){
      const checks={}
      for(const [k,probe] of [['mail','/gmail.googleapis.com/gmail/v1/users/me/profile'],['drive','/www.googleapis.com/drive/v3/about?fields=user'],
        ['calendar','/www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1'],['contacts','/people.googleapis.com/v1/people/me/connections?pageSize=1&personFields=names'],
        ['tasks','/tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=1']]){
        if(!has.includes(k)){checks[k]='scope';continue}
        const [host,...rest]=probe.slice(1).split('/')
        try{await s.get(API(host)+'/'+rest.join('/'));checks[k]='ok'}catch(e){checks[k]=e.message}
      }
      return {ok:true,services:has,checks}
    }
    const need=NEEDS[input.op]
    if(!need)fail('input')
    if(!has.includes(need))return {ok:false,reason:'scope',service:need}
    return {ok:true,service:need,...await ops[input.op](s,input.args||{})}
  }catch(e){
    const reason=['setup','timeout','denied','browser','scope','expired','api','missing','input','connect'].includes(e.message)?e.message:'provider'
    return {ok:false,reason}
  }
}

if(import.meta.url==='file://'+process.argv[1]){
  let raw=''
  for await(const chunk of process.stdin.setEncoding('utf8'))raw+=chunk
  process.stdout.write(JSON.stringify(await handle(JSON.parse(raw))))
}
