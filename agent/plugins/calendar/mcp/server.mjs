import {spoke,serve,common,davSettings,obj,text,str,list,id,ids,cursor,limit,date,bool,legacy,replica} from '../../../hub/spoke-server.mjs'
const settings=davSettings(5)
const properties={title:str(),calendarId:id,start:date,end:date,allDay:bool,location:text(),notes:text(64000),url:text(),
  attendees:list(str(512),0,500),repeat:{enum:['','DAILY','WEEKLY','MONTHLY','YEARLY']},
  reminder:{type:['integer','null'],minimum:0,maximum:525600}}
const edit={id,scope:{enum:['this','following','all']},occurrence:date}
const specs=[
  ...common(settings,['calendar','event','new_event','invite']),
  ['calendars_list','캘린더 목록'],
  ['events_search','기간 내의 일정과 반복 회차 조회',obj({query:text(),from:date,to:date,calendars:ids,limit,cursor},['from','to'])],
  ['events_get','선택한 원본 일정 조회',obj({ids},['ids'])],
  ['events_create','일정 추가',obj({event:obj(properties,['title','start','end'])},['event']),'owner'],
  ['events_update','일정 또는 반복 회차 수정',obj({...edit,event:{...obj(properties),minProperties:1}},['id','event']),'owner'],
  ['events_delete','일정 또는 반복 회차 삭제',obj(edit,['id']),'owner'],
  ['events_import','로컬 캘린더와 일정 이전',legacy,'owner'],
  ['events_import_ics','허브 전용 초대 수신',obj({ics:{...text(450000),minLength:1},source_ref:id,
    method:{enum:['REQUEST','CANCEL','PUBLISH','REPLY']},recipient:str(512),sender:str(512)},['ics','source_ref']),'none'],
  ['invite_respond','초대에 응답하고 답장 초안 준비',obj({event_id:id,response:{enum:['ACCEPTED','TENTATIVE','DECLINED']}},['event_id','response']),'owner'],
  ['birthdays_sync','허브 전용 생일과 참석자 주소 사본 갱신',replica,'none'],
  ['alarms_list','기간 내 알림 시각 조회',obj({from:date,to:date},['from','to'])],
]
export const {tools,uri,Engine,createServer}=spoke('calendar','캘린더',settings,specs)
await serve(import.meta.url,createServer)
