import {provider} from '../_shared/google.mjs'
export default provider(async({document},send)=>{
  const body=new FormData()
  body.append('metadata',new Blob([JSON.stringify({name:document.name})],{type:'application/json'}))
  body.append('file',new Blob([Buffer.from(document.bytes,'base64')],{type:document.mime}),document.name)
  const req=new Request('https://www.googleapis.com',{method:'POST',body})
  const result=await send('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{
    method:'POST',headers:{'Content-Type':req.headers.get('content-type').replace('multipart/form-data','multipart/related')},
    body:await req.arrayBuffer()})
  return {ok:!!result.id}
},'https://www.googleapis.com/drive/v3/about?fields=kind')
