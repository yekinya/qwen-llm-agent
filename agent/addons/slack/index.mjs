export default async function send({action,fields,credentials,document}){
  if(action==='connect'){
    if(!/^https:\/\/hooks\.slack\.com\/services\/[a-z0-9_-]+\/[a-z0-9_-]+\/[a-z0-9_-]+$/i.test(fields[0]))throw Error()
    return {credentials:{url:fields[0]}}
  }
  if(document.format!=='md')throw Error()
  const text=Buffer.from(document.bytes,'base64').toString('utf8')
  if(text.length>3000)throw Error()
  const result=await fetch(credentials.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(14000),
    headers:{'content-type':'application/json'},body:JSON.stringify({text,mrkdwn:false,unfurl_links:false,unfurl_media:false,
      blocks:[{type:'section',text:{type:'plain_text',text:text.slice(0,3000)}}]})})
  return {ok:result.ok&&(await result.text()).trim()==='ok'}
}
