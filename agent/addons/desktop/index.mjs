import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {chmodSync,existsSync,lstatSync,readFileSync,renameSync,rmSync} from 'node:fs'
import {homedir,release} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import {parse,plan} from './policy.mjs'
import {linux} from './x11.mjs'

const failure=message=>({ok:false,message})
const manifest=JSON.parse(readFileSync(new URL('./plugin.json',import.meta.url),'utf8'))

function system(path,args,input='',timeout=12000){
  return execFileSync(path,args,{input,timeout,maxBuffer:8*1024*1024,stdio:['pipe','pipe','pipe']})
}

function helper(){
  const src=fileURLToPath(new URL('./driver.swift',import.meta.url))
  const hash=createHash('sha256').update(readFileSync(src)).update(process.arch).digest('hex')
  const dir=join(homedir(),'.qwen4-private')
  const st=lstatSync(dir)
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077))throw Error()
  const bin=join(dir,'desktop-'+hash)
  if(!existsSync(bin)){
    const tmp=bin+'-'+randomUUID()
    try{
      system('/usr/bin/swiftc',['-parse-as-library',src,'-o',tmp],'',60000)
      chmodSync(tmp,0o700)
      renameSync(tmp,bin)
    }finally{rmSync(tmp,{force:true})}
  }
  const file=lstatSync(bin)
  if(!file.isFile()||file.uid!==process.getuid()||(file.mode&0o077))throw Error()
  return bin
}

const dialog=`on run argv
  set choice to display dialog (item 1 of argv) with title "Qwen · 데스크탑" buttons {"취소", "한 번 허용"} default button "취소" cancel button "취소" giving up after 40
  if not (gave up of choice) and (button returned of choice) is "한 번 허용" then return "allow"
end run`

function mac(){
  const bin=helper()
  const run=obj=>JSON.parse(system(bin,[],JSON.stringify(obj)))
  return {
    inspect:scope=>run({op:scope?'authorize':'status',scope}),
    confirm:description=>system('/usr/bin/osascript',['-e',dialog,description],'',45000).toString().trim()==='allow',
    perform:run,
    guidance:'시스템 설정 → 개인정보 보호 및 보안에서 화면 기록 또는 손쉬운 사용 권한을 확인한 뒤 다시 승인하세요.',
  }
}

const label=value=>value?'허용':'미허용'
export async function dispatch(request,driver){
  const {action,args,scopeName:scope,ticket}=request
  if(!['authorize','status','approve','perform'].includes(action))return failure(manifest.help)
  if(action!=='status'&&!Object.hasOwn(manifest.scopes,scope))return failure(manifest.help)
  const cmd=args&&parse(args)
  if(action==='approve'||action==='perform'){
    if(!cmd)return failure(manifest.help)
    if(scope!=='all'&&scope!==cmd.scope)return failure('프로젝트에서 이 작업을 허용하지 않았습니다. qwen desktop authorize '+cmd.scope)
  }
  const info=driver.inspect(action==='authorize'?scope:undefined)
  const access='화면 캡처 '+label(info.capture)+' · 마우스 조작 '+label(info.input)
  if(action==='status')return {ok:true,message:access+'\n'+info.screens.map((d,i)=>
    (i+1)+'번 화면 '+d.width+' × '+d.height).join(' · ')}
  const required=cmd?.scope||scope
  if((required!=='input'&&!info.capture)||(required!=='capture'&&!info.input))
    return failure(access+' · '+driver.guidance)
  if(action==='authorize')return {ok:true,message:access}
  const operation=plan(cmd,info)
  if(!operation)return failure('화면 번호와 영역을 확인하세요. qwen desktop status로 화면 크기를 확인할 수 있습니다.')
  if(action==='approve'){
    const note=cmd.scope==='capture'?'화면에 개인정보가 포함될 수 있습니다. 로컬 미리보기에서만 엽니다.':
      '입력 결과에 따라 앱에서 변경이 발생할 수 있습니다. 대상 위치를 확인하세요.'
    try{
      if(!driver.confirm(operation.description+'\n\n'+note))return failure('요청을 취소했습니다.')
    }catch{return failure('승인하지 않았거나 확인 창을 열 수 없어 취소했습니다.')}
    await wait(250)
    return {ok:true,ticket:{operation,expires:Date.now()+8000}}
  }
  if(!ticket||!Number.isSafeInteger(ticket.expires)||ticket.expires<=Date.now()||
     ticket.expires>Date.now()+8000||!isDeepStrictEqual(ticket.operation,operation))
    return failure('승인 시간이 지났거나 대상 화면 또는 활성 앱이 바뀌어 취소했습니다.')
  const result=driver.perform({...operation,expires:ticket.expires})
  if(cmd.scope==='capture'&&result.image)return {ok:true,image:result.image,
    message:'화면 캡처 완료 · '+operation.points.slice(2).join(' × ')}
  if(cmd.scope==='input'&&result.posted)return {ok:true,message:'마우스 입력을 보냈습니다. 앱에서 처리한 결과는 확인하지 않았습니다.'}
  return failure('동작을 확인할 수 없습니다. 자동 재시도하지 않습니다.')
}

export default async function desktop(request){
  try{
    if(process.platform==='darwin'){
      if(parseInt(release(),10)<23)return failure('데스크탑 조작은 macOS 14 이상에서 사용할 수 있습니다.')
      return await dispatch(request,mac())
    }
    if(process.platform==='linux')return await dispatch(request,linux(system))
    return failure('macOS 또는 로컬 X11 환경이 필요합니다.')
  }catch(err){
    return failure(err?.publicMessage||'실행을 확인하지 못했습니다. 그래픽 세션과 권한, macOS 개발자 도구를 확인하세요. 자동 재시도하지 않습니다.')
  }
}
