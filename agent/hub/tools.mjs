import {z} from 'zod'
import {appId,policySchema} from './policy.mjs'

const filter={
  since:z.iso.datetime({offset:true}).optional(),apps:z.array(appId).max(64).optional(),
  limit:z.int().min(1).max(100).optional()
}
export const tools={
  hub_status:['바퀴살 연결, 마지막 동기화 요청, 감시 임대와 오류를 확인합니다.',{}],
  hub_activity:['최근 받은·읽은·보낸·작성 중 활동과 분류 결과를 확인합니다. batch는 헤드리스 분류 전용입니다.',
    {...filter,kinds:z.array(z.string().max(100)).max(64).optional(),batch:z.literal('mail-triage').optional()}],
  hub_search:['제목·보낸 사람·주소·미리보기·파일 이름을 검색합니다. 원문은 app과 ref로 해당 바퀴살에서 읽습니다.',
    {...filter,query:z.string().trim().min(1).max(256)}],
  hub_policy_get:['오너의 동기화와 보고 정책을 확인합니다.',{}],
  hub_policy_set:['오너가 승인한 정책 항목만 변경합니다. 주기 덮어쓰기는 null로 해제합니다.',{policy:policySchema},'owner'],
  hub_jobs:['배치 작업의 실행과 대기 상태를 확인합니다.',{}],
  hub_job_run:['새로 받은 메일 분류를 예약합니다. 최소 간격과 추론 슬롯을 지킵니다.',{id:z.literal('mail-triage')},'owner']
}
export function parameters(name,args){
  if(!Object.hasOwn(tools,name))throw Error()
  return z.strictObject(tools[name][1]).parse(args)
}
