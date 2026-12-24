import {fork} from 'node:child_process'
import {relative} from 'node:path'
import {realpathSync} from 'node:fs'
import {enabled,locate,requireThat as check} from './workspace.mjs'

export function launchWindow(root,file,editor=false){
  check(enabled(root),'이 프로젝트에서 documents 플러그인이 꺼져 있습니다.')
  const {path}=locate(root,file)
  return new Promise((resolve,reject)=>{
    const env={}
    for(const key of ['HOME','PATH','TMPDIR','LANG','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','XAUTHORITY','QWEN4_RUNTIME','QWEN_DOCUMENTS_RHWP']){
      if(process.env[key])env[key]=process.env[key]
    }
    const child=fork(new URL('viewer.mjs',import.meta.url),[],{detached:true,execArgv:[],env,
      stdio:['ignore','ignore','ignore','ipc']})
    const timer=setTimeout(()=>{child.kill();fail()},90000)
    function fail(){
      clearTimeout(timer)
      reject(Error('문서 창을 열지 못했습니다. qwen doc status로 환경을 확인하세요.'))
    }
    child.once('error',fail)
    child.once('exit',fail)
    child.once('message',result=>{
      clearTimeout(timer)
      child.removeListener('exit',fail)
      child.disconnect()
      child.unref()
      if(!result.ok)reject(Error(result.message))
      else resolve(result)
    })
    child.send({root,file:path,editor})
  })
}
async function requestHost(root,file,action){
  const {path}=locate(root,file)
  const url=new URL('../documents/',process.env.QWEN4_INSPECT_ENDPOINT)
  check(url.hostname==='127.0.0.1'&&url.protocol==='http:','로컬 창 연결 설정을 확인하세요.')
  const response=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({file:relative(realpathSync(root),path),...action}),signal:AbortSignal.timeout(97000)})
  check(response.ok,'이 세션에서 문서 기능을 사용할 수 없습니다. 기본 작업 폴더의 메인 세션을 확인하세요.')
  const result=await response.json()
  check(result.ok,result.message||'문서 요청을 처리하지 못했습니다.')
  return result
}
export async function requestPrint(root,file,version){
  const result=await requestHost(root,file,{render:'pdf',version})
  check(typeof result.bytes==='string','PDF 변환 결과가 없습니다.')
  return Buffer.from(result.bytes,'base64')
}
export async function openWindow(root,file,editor=false){
  if(process.env.QWEN4_INSPECT_ENDPOINT)return requestHost(root,file,{editor})
  check(!process.env.QWEN4_SANDBOX_MODE,'이 세션에서는 문서 창을 열 수 없습니다. 호스트에서 qwen doc open을 사용하세요.')
  return launchWindow(root,file,editor)
}
