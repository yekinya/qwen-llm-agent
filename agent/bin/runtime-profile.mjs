import {lstatSync,readFileSync,realpathSync} from 'node:fs'
import {parseRuntime} from '../model/model-runtime.mjs'
import {paths} from '../model/gateway/paths.mjs'
try{
  const file=process.argv[2]
  if(file && file!=='--keys'){
    const info=lstatSync(file)
    if(!info.isFile()||info.size>8192)throw Error('모델 설정은 8KB 이하의 일반 파일이어야 합니다.')
    console.log(JSON.stringify(parseRuntime(readFileSync(file,'utf8'))))
  }else{
    const dir=file==='--keys'?paths().keyDir:paths().dir
    console.log(lstatSync(dir,{throwIfNoEntry:false})?realpathSync(dir):dir)
  }
}catch(error){
  console.error(error.message)
  process.exitCode=2
}
