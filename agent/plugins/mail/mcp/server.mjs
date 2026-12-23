import {spoke,serve,obj,str,integer,bool,list,id,ids,limit,date,cursor,replica} from '../../../hub/spoke-server.mjs'
export {sdk} from '../../../hub/spoke-server.mjs'
const settings = {...obj({
  sync_interval_minutes:{default:5,enum:['manual','auto',1,5,15,30,60]},
  sync_period_days:{default:365,enum:[0,30,90,365]}, sync_max_per_mailbox:{default:5000,enum:[0,1000,5000,20000]},
}),minProperties:1}
const owner = 'owner'
const specs = [
  ['spoke_info','메일 엔진 계약과 설정 스키마'],
  ['spoke_health','엔진, 계정별 연결 오류와 마지막 동기화 상태'],
  ['settings_get','동기화 기간, 메일상자당 최대 수와 허브 확인 주기'],
  ['settings_set','동기화 설정 변경. 기간과 최대 수의 0은 제한 없음',settings,owner],
  ['sync_run','오프라인 큐 처리 후 한 번 동기화. scope는 계정 ID 또는 목록',obj({scope:{anyOf:[id,ids]}}),'none'],
  ['watch_start','실시간 수신 임대 시작',obj({lease_seconds:integer(1,86400)},['lease_seconds']),'none'],
  ['watch_renew','실시간 수신 임대 갱신',obj({id},['id']),'none'],
  ['watch_stop','실시간 수신 임대 종료',obj({id},['id']),'none'],
  ['changes_list','커서 이후의 변경과 다음 커서. reset이면 전체 재색인',obj({cursor,limit})],
  ['window_show','메일 창 열기. message는 메시지 ID, folder는 메일상자 ID 지정',{...obj({
    view:{enum:['mail','contacts','calendar','inbox','message','folder','settings','accounts','attachments']},id
  }),if:{required:['view'],properties:{view:{enum:['message','folder']}}},then:{required:['id']}},'none'],
  ['accounts_list','메일 계정 목록'],
  ['folders_list','계정별 메일상자 목록',obj({accounts:ids})],
  ['messages_search','모든 계정에서 검색어 중 하나라도 일치하는 메일 검색. 전체 조회는 빈 배열',obj({
    terms:list(str(256),0,32), fields:list({enum:['from','to','cc','subject','body','attachment_name']}),
    accounts:ids,folders:ids,include_trash:bool,since:date,until:date,unread:bool,flagged:bool,has_attachment:bool,limit,cursor
  },['terms'])],
  ['messages_read','로컬 본문을 텍스트로 읽기. 미수신은 not_fetched',obj({ids,max_chars:integer(1,100000)},['ids'])],
  ['bodies_fetch','미수신 본문을 캐시에 저장하고 변경 피드에 진행 기록',obj({ids},['ids']),'none'],
  ['threads_get','대화에 속한 메일 목록',obj({thread_id:id},['thread_id'])],
  ['attachments_list','메시지별 첨부 파일',obj({ids},['ids'])],
  ['attachment_save','지정한 절대 경로의 폴더에 첨부 저장',obj({id,dir:{...str(4096),pattern:'^(?!.*(?:^|/)\\.\\.(?:/|$))/[^\\x00\\r\\n]*$'}},['id','dir']),owner],
  ['messages_archive','선택한 메일 보관',obj({ids},['ids']),owner],
  ['messages_move','같은 계정의 메일상자로 이동',obj({ids,folder:id},['ids','folder']),owner],
  ['messages_flag','깃발 변경. 색상 번호는 0~6',obj({ids,flagged:bool,color:integer(0,6)},['ids','flagged']),owner],
  ['messages_mark_read','읽음 또는 안 읽음으로 변경',obj({ids,read:bool},['ids','read']),owner],
  ['messages_junk','정크로 이동',obj({ids},['ids']),owner],
  ['messages_trash','휴지통으로 이동',obj({ids},['ids']),owner],
  ['compose_open','작성 창만 열기. 발송은 오너가 확인',obj({to:list(str(),0),cc:list(str(),0),subject:{type:'string',maxLength:998,pattern:'^[^\\r\\n]*$'},body:{type:'string',maxLength:200000},reply_to_id:id,ics:{type:'string',pattern:'^BEGIN:VCALENDAR',maxLength:450000}}),'none'],
  ['compose_send','오너가 이번 발송을 확인한 작성 창만 보내기',obj({compose_id:{type:'string',pattern:'^[a-f0-9]{32}$'}},['compose_id']),'owner-each'],
  ['undo_last','엔진의 마지막 메일 변경 실행 취소',obj(),owner],
  ['directory_sync','허브 전용 주소 사본 동기화',replica,'none'],
  ['invite_status_set','허브 전용 초대 상태 기록',obj({message_id:id,event_ref:id,status:str(64)},['message_id','event_ref','status']),'none'],
  ['legacy_export','이전용 로컬 자료 조회. 계정 암호 제외',obj({kind:{enum:['contacts','calendar']},cursor},['kind']),owner],
  ['account_import','전용 연결 창이 준비한 일회용 계정 요청 적용',obj({token:{type:'string',pattern:'^[a-f0-9]{48}$'}},['token']),owner],
]

const action=(tool,args)=>obj({tool,args,label:str(120)},['tool','args','label'])
const choices=specs.filter(([name])=>/^(messages_(archive|move|flag|mark_read|junk|trash)|compose_open)$/.test(name))
  .map(([name,,schema])=>action({const:name},schema))
choices.push(action({...str(160),pattern:'^(?!mail[.])[a-z][a-z0-9-]{0,48}[.](window_show|compose_open)$'},{type:'object'}))
specs.push(
  ['assistant_reply','요청한 창으로 답변과 제안 전달',obj({
    request_id:{type:'string',pattern:'^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'},
    delta:{type:'string',maxLength:65536},done:bool,error:str(),
    actions:list({anyOf:choices},0,16)
  },['request_id']),'none'],
)

export const {tools,uri,Engine,createServer}=spoke('mail','메일',settings,specs)
await serve(import.meta.url,createServer)
