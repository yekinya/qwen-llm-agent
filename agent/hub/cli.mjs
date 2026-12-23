import {pathToFileURL} from 'node:url'
import {request} from './ipc.mjs'

const ops=new Map([['status','hub_status'],['activity','hub_activity'],['policy','hub_policy_get'],['jobs','hub_jobs'],['run','hub_job_run']])
export async function cli([cmd,id,...extra],send=request,print=console.log){
  if(cmd==='migrate'&&!extra.length&&['contacts','calendar'].includes(id))return ownerMigration(id,send,print)
  if(!ops.has(cmd)||extra.length||(cmd==='run'?id!=='mail-triage':id!==undefined)){
    print('사용법 · qwen hub status | activity | policy | jobs | run mail-triage | migrate contacts|calendar')
    return 2
  }
  try{
    const args=cmd==='activity'?{limit:100}:cmd==='run'?{id}:{}
    const r=await send({op:ops.get(cmd),args})
    if(cmd==='status'){
      for(const msg of r.warnings)print(msg)
      if(!r.spokes.length)print('등록된 바퀴살 없음')
      for(const s of r.spokes)print(s.id,'·',!s.enabled?'중지':s.connected?'연결':'미연결',
        '· 동기화 요청',s.last_sync??'-','· 완료',s.last_completed??'-','· 임대 만료',s.lease_until??'-',s.error??'')
    }else if(cmd==='activity'){
      const counts=new Map()
      for(const {app,kind,at} of r.activity){
        const key=[at.slice(0,13)+'시 UTC',app,kind].join(' · ')
        counts.set(key,(counts.get(key)??0)+1)
      }
      print('최근 활동',r.activity.length+'건')
      for(const [key,count] of counts)print(key,'·',count+'건')
    }else if(cmd==='policy')print(r.error_message??JSON.stringify(r.policy,null,2))
    else if(cmd==='jobs'){
      for(const j of r.jobs)print(j.id,'·',j.running?'실행 중':j.waiting??(j.queued?'예약':'대기'),
        '· 대상',j.pending+'건','· 마지막 시작',j.last_start??'-',j.error??'')
    }else print(r.id,'·',r.running?'실행 중':r.queued?'실행 예약':'새 분류 대상 없음')
    return 0
  }catch{
    print('허브 요청 실패 · qwen life status로 기동 상태와 작업 이름을 확인하세요.')
    return 1
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  process.exitCode=await cli(process.argv.slice(2))

async function ownerMigration(kind,send,print){
  if(!process.stdin.isTTY||!process.stdout.isTTY||process.env.QWEN4_SANDBOX_MODE||process.env.QWEN4_INSPECT_ENDPOINT){
    print('오너 터미널에서 직접 실행하세요.')
    return 2
  }
  const {createInterface}=await import('node:readline/promises')
  const prompt=createInterface({input:process.stdin,output:process.stdout})
  try{
    const title=kind==='contacts'?'연락처':'캘린더'
    const answer=await prompt.question('기존 메일에 저장된 '+title+' 자료를 새 앱으로 복사할까요? 계정 암호는 제외합니다. [예/아니요] ')
    if(answer.trim()!=='예')return 2
    const {migrate}=await import('./flows.mjs')
    const result=await migrate(kind,async(app,tool,input)=>{
      const response=await send({op:'spoke_call',args:{app,tool,input,approved:true}})
      if(response.isError)throw Error()
      return response.structuredContent
    })
    print('이전 '+result.imported+'건 · 다시 연결할 계정 '+result.reconnect+'개')
    return 0
  }catch{print('이전을 마치지 못했습니다. 앱 상태를 확인하고 다시 실행하세요.');return 1}
  finally{prompt.close()}
}
