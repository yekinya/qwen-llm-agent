// A deadline for one read, independent of the lifetime of the owner task.
export async function imageDeadline<T>(read:()=>Promise<T>, signal:AbortSignal, ms=30_000):Promise<T> {
  signal.throwIfAborted()
  let timer:ReturnType<typeof setTimeout> | undefined
  let stop:()=>void = ()=>{}
  const limit = new Promise<never>((_,reject)=>{
    stop = ()=>reject(signal.reason)
    signal.addEventListener('abort',stop,{once:true})
    timer=setTimeout(()=>reject(new Error('이미지 읽기 시간 초과 ('+Math.ceil(ms/1000)+'초) · Read timeout · 이미지 처리기와 파일을 확인하세요.')),ms)
  })
  try { return await Promise.race([read(),limit]) }
  finally {
    clearTimeout(timer)
    signal.removeEventListener('abort',stop)
  }
}
