import {provider} from '../_shared/google.mjs'

export default provider(async({from,to},get)=>{
  const params=new URLSearchParams({singleEvents:'true',timeMin:from,timeMax:to,orderBy:'startTime',
    maxResults:'250',showDeleted:'false',fields:'nextPageToken,items(id,status,summary,start,end)'})
  const events=[]
  for(let i=0;i<5;i++){
    const data=await get('https://www.googleapis.com/calendar/v3/calendars/primary/events?'+params)
    for(const e of data.items||[])if(e.status!=='cancelled' && e.start)
      events.push({id:e.id,title:e.summary||'일정',start:e.start.dateTime||e.start.date,end:e.end?.dateTime||e.end?.date})
    if(!data.nextPageToken)return {events}
    params.set('pageToken',data.nextPageToken)
  }
  throw Error()
},'https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=kind')
