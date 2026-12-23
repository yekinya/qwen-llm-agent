import {show} from './window.mjs'
process.once('message',async options=>{
  try{
    const {browser,doc}=await show(options)
    browser.once('disconnected',()=>process.exit(0))
    const {name,count}=doc.status()
    process.send({ok:true,message:'문서 창 열림 · '+name+(count==null?' · 편집기와 AI 대화':' · '+count+'쪽')})
  }catch(e){
    const message=e.code==='ERR_MODULE_NOT_FOUND'?'세션 밖에서 qwen doc setup을 실행하세요.':
      /[가-힣]/.test(e.message||'')?e.message.slice(0,160):'문서 창을 열 수 없습니다. 파일 형식과 공용 브라우저를 확인하세요.'
    process.send({ok:false,message},()=>process.exit(1))
  }
})
