import {verify} from './client.mjs'
const [target,kind]=process.argv.slice(2)
if(target==='--help'){
  console.log('qwen verify [프로젝트 안의 정적 폴더 또는 로컬 URL] [website|game|landscape|detail]')
}else{
  const result=await verify({target,kind})
  console.log(result.summary)
  if(!result.ok)process.exitCode=1
}
