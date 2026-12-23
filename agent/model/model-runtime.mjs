import {loadConfig,modelProfile,reasoningFor} from './model-config.mjs'
import {gateway} from './gateway/client.mjs'

export function managedRuntime(env=process.env){
  const {id,connector,context,concurrency,reasoning,legacyOptions}=modelProfile(env)
  const {engine}=connector
  return Object.freeze({id,model:id,managed:true,engine,context,concurrency,legacyOptions,
    reasoning:reasoningFor(reasoning,engine)})
}
// --runtime now selects a configured model. A local profile cannot inject a URL.
export function parseRuntime(raw){
  const value=JSON.parse(raw)
  if(!value||typeof value!=='object'||Object.keys(value).length!==1||typeof value.model!=='string')
    throw Error('게이트웨이 모델 설정에는 model ID만 지정하세요.')
  const {models}=loadConfig()
  const model=Object.keys(models).find(id=>id===value.model||models[id].aliases.includes(value.model))
  if(!model)throw Error('등록된 모델 ID 또는 별칭이 필요합니다.')
  if(models[model].enabled===false)throw Error(model+' · 꺼져 있는 모델입니다. config/models.json에서 enabled를 켜세요.')
  return {model}
}
export const runtime=managedRuntime(process.env.QWEN4_RUNTIME?
  {...process.env,QWEN4_MANAGED_MODEL:parseRuntime(process.env.QWEN4_RUNTIME).model}:process.env)
export function auxiliaryRequest(tokens,temperature,profile=runtime){
  return {model:profile.model,role:'helper',stream:false,max_tokens:tokens,temperature,effort:profile.reasoning.background}
}
export async function discoverModel(profile=runtime,client=gateway()){
  const {id,engine,context,concurrency,name}=await client.request('model.props',{model:profile.id})
  if(id!==profile.id||engine!==profile.engine||!Number.isSafeInteger(context)||context<=0||
    !Number.isSafeInteger(concurrency)||concurrency<1)throw Error('로컬 모델 설정을 확인하세요.')
  return {engine,context,concurrency,parallelSummary:concurrency>=2,name}
}
