// Tests exercise switching mechanics, so they must not depend on which
// models the owner has turned off in config/models.json. This writes a copy
// with every model enabled and points the loaders at it.
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const shipped=new URL('../../../config/models.json',import.meta.url)

export function modelsCopy(dir,change=config=>{
  for(const model of Object.values(config.models))delete model.enabled
}){
  const config=JSON.parse(readFileSync(shipped,'utf8'))
  change(config)
  const path=join(dir,'models.json')
  writeFileSync(path,JSON.stringify(config,null,2)+'\n')
  return path
}

export function useEnabledModels(){
  const dir=mkdtempSync('/private/tmp/qw-models-')
  process.env.QWEN4_MODELS_FILE=modelsCopy(dir)
  process.once('exit',()=>rmSync(dir,{recursive:true,force:true}))
  return process.env.QWEN4_MODELS_FILE
}
