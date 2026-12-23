import {spoke,serve,common,davSettings,obj,text,str,list,id,ids,cursor,limit,date,bool,legacy} from '../../../hub/spoke-server.mjs'
const settings=davSettings(15)
const kind={enum:['email','tel','adr','url','impp','related','date']}
const contact={...obj({
  ...Object.fromEntries(['display_name','given_name','family_name','nickname','organization','department',
    'job_title','birthday','note'].map(k=>[k,text()])),
  fields:list(obj({kind,label:text(128),value:str(2048)},['kind','value']),0,500),is_vip:bool
}),minProperties:1}
const entry=obj({email:{...str(512),pattern:'^[^@\\s<>]+@[^@\\s<>]+$'},name:text(),source_ref:id,
  direction:{enum:['received','sent']},at:date},['email','source_ref','direction','at'])
const specs=[
  ...common(settings,['contacts','contact','new_contact','vip']),
  ['contacts_search','이름, 회사, 이메일, 전화번호 또는 그룹으로 검색',obj({query:text(512),
    fields:list({enum:['name','display_name','organization','email','tel','birthday','note','is_vip']}),group:id,limit,cursor},['query'])],
  ['contacts_get','선택한 연락처 읽기',obj({ids},['ids'])],
  ['contacts_create','연락처 추가',obj({contact},['contact']),'owner'],
  ['contacts_update','연락처 변경',obj({id,contact},['id','contact']),'owner'],
  ['contacts_delete','연락처를 휴지통으로 이동',obj({id},['id']),'owner'],
  ['groups_list','그룹 조회'],
  ['groups_create','그룹 추가',obj({name:str()},['name']),'owner'],
  ['groups_update','그룹 이름 변경',obj({id,name:str()},['id','name']),'owner'],
  ['groups_delete','그룹 삭제',obj({id},['id']),'owner'],
  ['groups_member_set','그룹 구성원 변경',obj({id,contact_id:id,member:bool},['id','contact_id','member']),'owner'],
  ['vip_set','VIP 지정 또는 해제',obj({id,vip:bool},['id','vip']),'owner'],
  ['harvest_addresses','허브 전용 메일 주소 수집',obj({entries:list(entry,1,500)},['entries']),'none'],
  ['directory_export','주소 사본 변경분과 삭제 목록',obj({since_seq:cursor,cursor,limit})],
  ['contacts_import','vCard 또는 이전 자료 가져오기',{...obj({vcard:{...text(450000),minLength:1},...legacy.properties}),minProperties:1,maxProperties:1},'owner'],
]
export const {tools,uri,Engine,createServer}=spoke('contacts','연락처',settings,specs)
await serve(import.meta.url,createServer)
