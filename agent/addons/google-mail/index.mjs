import {provider} from '../_shared/google.mjs'

// Only dated invites enter the calendar. Never execute, summarize or persist mail bodies.
export function invitations(text){
  const events=[]
  for(const part of text.replace(/\r?\n[ \t]/g,'').split('BEGIN:VEVENT').slice(1)){
    const block=part.split('END:VEVENT')[0]
    const field=name=>block.match(new RegExp('^'+name+'(?:;[^:\\n]*)?:(.+)$','mi'))?.[1]?.trim()
    const raw=field('DTSTART')||''
    const match=/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(raw)
    if(!match||!field('UID')||field('RRULE'))continue
    const [,y,m,d,h,min,s]=match
    events.push({id:field('UID'),title:field('SUMMARY')||'메일 초대',cancelled:field('STATUS')==='CANCELLED'||/^METHOD:CANCEL/im.test(text),
      start:y+'-'+m+'-'+d+(h?'T'+h+':'+min+':'+s+'Z':'')})
  }
  return events
}

export default provider(async(_,get)=>{
  const base='https://gmail.googleapis.com/gmail/v1/users/me/messages'
  const data=await get(base+'?'+new URLSearchParams({maxResults:'10',q:'newer_than:14d filename:ics'}))
  const events=new Map()
  for(const mail of data.messages||[]){
    const url=base+'/'+encodeURIComponent(mail.id)
    const msg=await get(url+'?format=full')
    const parts=[msg.payload]
    while(parts.length){
      const part=parts.pop()
      parts.push(...(part.parts||[]))
      if(!/calendar/i.test(part.mimeType)&&!/\.ics$/i.test(part.filename))continue
      if(!part.body||part.body.size>262144)continue
      const body=part.body.attachmentId?await get(url+'/attachments/'+encodeURIComponent(part.body.attachmentId)):part.body
      if(!body.data)continue
      for(const e of invitations(Buffer.from(body.data,'base64url').toString('utf8'))){
        if(!events.has(e.id))events.set(e.id,e)
      }
    }
  }
  return {events:[...events.values()].filter(e=>!e.cancelled)}
},'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=historyId')
