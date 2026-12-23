import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const root = new URL(import.meta.url.endsWith('/openclaude/dist/cli.mjs') ? '../../../' : '../../../../../', import.meta.url)
export const configPath = fileURLToPath(new URL('config/persona.json', root))
export const dictionary = name => JSON.parse(readFileSync(new URL('agent/defaults/persona/'+name+'.json',root),'utf8'))

let blocked
export const safeExpression=word=>typeof word==='string' && word.length<=12 && /^[가-힣ㄱ-ㅎ]+(?: [가-힣ㄱ-ㅎ]+)*$/.test(word) &&
  !(blocked??=new RegExp(dictionary('lexicon').blocked)).test(word.replaceAll(' ',''))
const bool = v => typeof v === 'boolean'
const range = (min,max,integer=false) => v => Number.isFinite(v) && (!integer || Number.isInteger(v)) && v >= min && v <= max
const unit = range(0,1)
const schema = {
  enabled:bool, strength:unit, pin:v=>v===null || typeof v==='string' && /^[EI][SN][TF][JP]$/.test(v),
  learn:bool, dialect:v=>['off','light','full'].includes(v), lexicon:bool, allowBanmal:bool,
  bestie:{allowed:bool,slang:v=>['off','light','full'].includes(v)},
  expressions:v=>Array.isArray(v)&&v.length<=40&&new Set(v).size===v.length&&v.every(safeExpression),
  dynamics:{
    increments:v=>Array.isArray(v) && v.length>0 && v.length<=4 && v.every(unit),
    cap:range(1,1.5), relaxAfter:range(3,4,true), relaxTurns:range(1,2,true), variation:range(0,.08),
    dominance:range(.01,1), decay:unit, historyRate:unit, confidenceSamples:range(1,10000,true),
    baselineWeight:unit, threadWeight:unit, turnWeight:unit,
  },
  voice:{maxLines:range(1,48,true), timeoutMs:range(1,30000,true), threshold:unit}
}
export function validateConfig(value,rules=schema,path='persona'){
  const invalid=key=>{ throw Error('개인화 설정을 확인하세요 · '+key) }
  if(!value || typeof value!=='object' || Array.isArray(value))invalid(path)
  for(const key of Object.keys(value))if(!Object.hasOwn(rules,key))invalid(path+'.'+key)
  for(const [key,rule] of Object.entries(rules)){
    if(typeof rule==='object')validateConfig(value[key],rule,path+'.'+key)
    else if(!rule(value[key]))invalid(path+'.'+key)
  }
  return value
}
export const loadConfig = (path=configPath) => validateConfig({expressions:[],bestie:{allowed:true,slang:"light"},...JSON.parse(readFileSync(path,'utf8'))})
