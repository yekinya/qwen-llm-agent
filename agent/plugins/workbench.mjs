import {existsSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {request as hubRequest} from '../hub/ipc.mjs'
import {spawnSync} from 'node:child_process'

const root=fileURLToPath(new URL('.',import.meta.url))
const mac=process.platform==='darwin'
const executable=join(root,'mail/.local',mac?'Mailbox.app':'mailbox')
const providers=['gmail','naver','kakao','daum','hanmail','imap','outlook','icloud','all']
const suiteWindows={open:'메일',contacts:'연락처',calendar:'캘린더'}
const actions={mail:['status','connect',...Object.keys(suiteWindows)],disk:['scan','report','status','review','backup']}
const fail=message=>({error:true,message})
export function validate(data){
  if(!data||typeof data!=='object'||Object.keys(data).some(k=>!['tool','action','provider','address'].includes(k)))return false
  const {tool,action,provider}=data
  if(tool!=='mail'&&tool!=='disk'||!actions[tool].includes(action))return false
  if('address' in data && (action!=='connect'||typeof data.address!=='string'||data.address.length>254||
    !/^[a-z0-9._+-]{1,64}@(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/i.test(data.address)))return false
  return action==='connect'?providers.includes(provider):!('provider' in data)
}
function enabled(tool){
  const file=join(process.cwd(),'.agent/cli/profile.json')
  if(!existsSync(file))return true
  try{return !JSON.parse(readFileSync(file,'utf8')).disabledPlugins?.includes(tool)}catch{return false}
}
function launchMail(action,request,owner,terminal=false){
  const ready=existsSync(executable)
  if(!ready)return fail('메일 앱이 없습니다. 일반 터미널에서 메일을 설치해 주세요.')
  if(action==='status')return {message:'메일 · 앱 설치됨 · 계정 인증 여부는 앱에서 확인하세요.'}
  if(action==='connect'){
    const child=spawnSync('/usr/bin/python3',['-IB',join(root,'mail/connect.py'),process.execPath,executable],{
      timeout:terminal?580000:155000,encoding:'utf8',stdio:['pipe','pipe',terminal?'inherit':'ignore'],
      input:JSON.stringify({request,owner,terminal})
    })
    if(child.status!==0)return fail('연결 시간이 지났습니다. 메일 앱에서 계정을 확인해 주세요.')
    return JSON.parse(child.stdout)
  }
}
async function showWindow(action,send){
  const title=suiteWindows[action]
  try{
    await send({op:'window_show',args:{view:action==='open'?'mail':action}})
    return {message:title+' 창 열기를 요청했습니다.'}
  }catch{
    return fail(title+' 창을 열지 못했습니다. qwen life status와 qwen hub status를 확인하세요.')
  }
}
export function host(data,owner,terminal=false,send=hubRequest){
  if(!validate(data))return fail('지원하지 않는 작업입니다.')
  const {tool,action}=data
  if(!enabled(tool))return fail('이 프로젝트에서 플러그인이 비활성화되어 있습니다.')
  if(tool==='mail'&&Object.hasOwn(suiteWindows,action)){
    if(!enabled('hub'))return fail('이 프로젝트에서 허브가 비활성화되어 있습니다.')
    return showWindow(action,send)
  }
  if(tool==='mail')return launchMail(action,data,owner,terminal)
  if(action==='status')return ['/opt/homebrew/bin','/usr/local/bin','/usr/bin'].some(dir=>existsSync(join(dir,'ncdu')))
    ?{message:'ncdu 설치됨 · 분석은 읽기 전용 · 정리는 macOS 소유자 확인 필요'}:fail('ncdu 2.x 설치 필요')
  const p=spawnSync('/usr/bin/python3',['-IB',join(root,'disk/main.py'),action],
    {timeout:600000,encoding:'utf8',stdio:['ignore','pipe','ignore']})
  const message=p.stdout?.trim()||'실행 결과를 확인하지 못했습니다. 변경 여부를 확인하고 자동 반복하지 마세요.'
  return p.status===0?{message}:fail(message)
}
async function cli(args){
  if(args[0]==='--host'){
    const {owner,...data}=JSON.parse(readFileSync(0,'utf8'))
    return host(data,owner)
  }
  const [tool,action=tool==='mail'?'open':'scan',option,address]=args
  if(args.length>(action==='connect'?4:3) || option!==undefined && action!=='connect' && !(tool==='disk'&&action==='scan'&&option==='--no-open'))
    return fail('인수를 확인하세요. 파일 경로와 비밀번호는 입력할 수 없습니다.')
  if(tool==='mail'&&action==='setup'){
    if(process.env.QWEN4_INSPECT_ENDPOINT||process.env.QWEN4_SANDBOX_MODE||!enabled(tool))return fail('일반 터미널에서 실행하세요.')
    console.log('메일을 설치하고 있습니다.')
    const p=spawnSync('/bin/bash',[join(root,'mail/build.sh')],{stdio:'ignore'})
    return p.status===0?launchMail('status'):fail('메일 설치에 실패했습니다. 설치 안내와 빌드 환경을 확인하세요.')
  }
  const data={tool,action:option==='--no-open'?'report':action,...(action==='connect'?{provider:option||'all',...(address!==undefined?{address}:{})}:{})}
  if(!validate(data))return fail('명령과 메일 주소를 확인해 주세요. 연결하려면 mail connect 서비스 [메일주소]를 사용하세요.')
  const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
  if(!endpoint)return process.env.QWEN4_SANDBOX_MODE?fail('단독 데스크톱 세션이 필요합니다.'):host(data,undefined,!!process.stdin.isTTY)
  if(!/^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/inspect\/$/.test(endpoint))return fail('로컬 연결을 확인하세요.')
  const result=await fetch(new URL('../workbench/',endpoint),{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(620000)})
  return result.ok?await result.json():fail('기본 데스크톱 세션과 플러그인 상태를 확인하세요.')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=await cli(process.argv.slice(2)).catch(()=>fail('작업 결과 미확인 · 자동 재시도하지 마세요.'))
  if(process.argv[2]==='--host')console.log(JSON.stringify(result))
  else if(result.need && process.env.QWEN4_INSPECT_ENDPOINT){
    // BashTool.missingRemote opens LoginPrompt and retries this command once.
    console.log('접속 인증 필요 · '+result.name+' · '+result.need+' · '+result.message)
    process.exitCode=1
  }else { console.log(result.message);if(result.error||result.need)process.exitCode=1 }
}
