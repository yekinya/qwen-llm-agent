// A stand-in for Google's OAuth and the five APIs, enough to check the whole connection.
import {createServer} from 'node:http'
export function fakeGoogle({grant}={}){
  const S='https://www.googleapis.com/auth/'
  const scopes=grant||['openid','email',S+'gmail.readonly',S+'drive.readonly',S+'drive.file',S+'calendar.readonly',S+'contacts.readonly',S+'tasks.readonly']
  const state={revoked:false,consents:0}
  const json=(res,body,code=200)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url,'http://x')
    let body='';for await(const c of req)body+=c
    if(u.pathname==='/auth'){state.consents++;state.asked=u.searchParams.get('scope');res.writeHead(302,{Location:u.searchParams.get('redirect_uri')+'/?code=C1&state='+u.searchParams.get('state')});return res.end()}
    if(u.pathname==='/token'){
      const f=new URLSearchParams(body)
      if(f.get('grant_type')==='authorization_code')return json(res,{access_token:'A1',refresh_token:'R1',scope:scopes.join(' ')})
      if(state.revoked||f.get('refresh_token')!=='R1')return json(res,{error:'invalid_grant'},400)
      return json(res,{access_token:'A1',scope:scopes.join(' ')})
    }
    if(req.headers.authorization!=='Bearer A1')return json(res,{},401)
    const p=u.pathname
    if(p.endsWith('/v1/userinfo'))return json(res,{email:'owner@example.com'})
    if(p.endsWith('/users/me/profile'))return json(res,{emailAddress:'owner@example.com'})
    if(p.endsWith('/users/me/messages'))return json(res,{messages:[{id:'m100001'}],resultSizeEstimate:1})
    if(p.endsWith('/messages/m100001')){
      if(u.searchParams.get('format')==='metadata')return json(res,{snippet:'안녕하세요',labelIds:['UNREAD'],payload:{headers:[{name:'From',value:'Kim <k@example.com>'},{name:'Subject',value:'회의 안내'},{name:'Date',value:'Thu, 18 Dec 2026 10:00:00 +0900'}]}})
      return json(res,{payload:{headers:[{name:'Subject',value:'회의 안내'}],mimeType:'multipart/alternative',parts:[{mimeType:'text/html',body:{data:Buffer.from('<p>내일 <b>3시</b> 회의</p>').toString('base64url')}}]}})
    }
    if(p.endsWith('/drive/v3/about'))return json(res,{user:{}})
    if(p.endsWith('/drive/v3/files'))return json(res,{files:[{id:'doc0000000001',name:'기획서',mimeType:'application/vnd.google-apps.document',modifiedTime:'2026-12-17T01:00:00Z'}]})
    if(p.endsWith('/files/doc0000000001'))return json(res,{id:'doc0000000001',name:'기획서',mimeType:'application/vnd.google-apps.document'})
    if(p.endsWith('/files/doc0000000001/export')){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('기획서 본문')}
    if(p.endsWith('/users/me/calendarList'))return json(res,{items:[{id:'primary',summary:'내 캘린더',primary:true}]})
    if(p.includes('/calendars/primary/events'))return json(res,{items:[{id:'e1',summary:'치과',start:{dateTime:'2026-12-19T10:00:00+09:00'},end:{dateTime:'2026-12-19T11:00:00+09:00'}}]})
    if(p.endsWith('/people/me/connections'))return json(res,{connections:[{names:[{displayName:'홍길동'}],emailAddresses:[{value:'hong@example.com'}]},{names:[{displayName:'이몽룡'}]}]})
    if(p.endsWith('/users/@me/lists'))return json(res,{items:[{id:'L1',title:'할 일'}]})
    if(p.endsWith('/lists/L1/tasks'))return json(res,{items:[{title:'보고서 제출',due:'2026-12-20T00:00:00Z'}]})
    json(res,{},404)
  })
  return {server,state}
}
