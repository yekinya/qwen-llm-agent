import {fork} from 'node:child_process'

// LibreOffice creates its own WebAssembly pthread pool. Give every conversion
// a separate process so a stalled worker cannot outlive the deadline or leak
// a document's fonts and temporary files into the next conversion.
export async function convert(input,ext,targets){
  try{return await attempt(input,ext,targets,20000)}
  catch(error){
    // Conversion is memory-only. Never retry a failed parse or a file write.
    if(error.code!=='CONVERT_TIMEOUT')throw error
    return attempt(input,ext,targets,40000)
  }
}

function attempt(input,ext,targets,limit){
  return new Promise((resolve,reject)=>{
    const child=fork(new URL('convert-worker.mjs',import.meta.url),[],{
      serialization:'advanced',execArgv:[],env:{},stdio:['ignore','ignore','ignore','ipc']})
    const timeout=setTimeout(()=>finish(null,Object.assign(Error('Office 변환 시간 초과'),
      {code:'CONVERT_TIMEOUT'})),limit)
    let done=false
    function finish(data,error){
      if(done)return
      done=true
      clearTimeout(timeout)
      if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')
      if(error)reject(error)
      else resolve(data)
    }
    const fail=()=>finish(null,Error('Office 파일 변환 실패 · 형식과 암호를 확인하세요.'))
    child.once('message',data=>finish(data))
    child.once('error',fail)
    child.once('exit',fail)
    child.send({input,ext,targets},e=>{if(e)fail()})
  })
}
