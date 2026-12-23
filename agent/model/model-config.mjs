// Keep these checks in sync with model_config.py. Both run the same fixtures.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = new URL(import.meta.url.endsWith('/openclaude/dist/cli.mjs') ? '../../../' : '../../', import.meta.url)
const defaults = fileURLToPath(new URL('config/models.json',root))
const engines = ['llama','splash']
const transports = ['template-effort','enable-thinking','openai-effort']
const cacheTypes = ['f16','bf16','q8_0','q4_0','q4_1','q5_0','q5_1','iq4_nl']
const specTypes = ['none','ngram-mod','ngram-map-k','ngram-cache','ngram-simple']
const reserved = ['--host','--port','--model','-m','--alias','--model-dir','--served-model-name']
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = v => typeof v === 'string' && v.trim() !== '' && !v.includes('\0')
const unique = v => Array.isArray(v) && v.length && v.every(text) && new Set(v).size === v.length
const pathFor = env => resolve(env.QWEN4_MODELS_FILE || defaults)

export function loadConfig(env=process.env) {
  const file = pathFor(env)
  function check(ok, key, message='값을 확인하세요.') {
    if (!ok) throw Error(file+' · '+key+' · '+message)
  }
  function fields(obj, key, required, optional='') {
    check(object(obj), key, '객체가 필요합니다.')
    const allowed = (required+' '+optional).trim().split(/ +/)
    for (const name of Object.keys(obj))
      check(allowed.includes(name),key+'.'+name,'알 수 없는 키입니다.')
    for (const name of required.split(' ').filter(Boolean))
      check(Object.hasOwn(obj,name),key+'.'+name,'필수 키가 없습니다.')
  }
  function number(v, key, low, high) {
    check(Number.isSafeInteger(v) && v>=low && v<=high,key,low+'~'+high+' 범위의 정수가 필요합니다.')
  }
  function relative(v, key) {
    check(text(v) && !/^[a-zA-Z]:|\\/.test(v) && !v.split('/').some(part=>['','.','..'].includes(part)),
      key,'models/ 아래 상대 경로가 필요합니다.')
  }
  function validateModel(model, key) {
    fields(model,key,'label connector files aliases memory reasoning','engines legacyOptions enabled')
    check(text(model.label),key+'.label')
    check(model.enabled===undefined || typeof model.enabled==='boolean',key+'.enabled')
    check(model.legacyOptions===undefined || typeof model.legacyOptions==='boolean',key+'.legacyOptions')
    const {connector:c,files,memory,reasoning:r} = model
    fields(c,key+'.connector','engine socket alias')
    check(engines.includes(c.engine),key+'.connector.engine')
    const supported = model.engines===undefined ? [c.engine] : model.engines
    check(unique(supported) && supported.every(e=>engines.includes(e)),key+'.engines')
    check(supported.includes(c.engine),key+'.connector.engine')
    check(text(c.socket) && /^[a-zA-Z0-9_-]{1,32}\.sock$/.test(c.socket) && !sockets.has(c.socket.toLowerCase()),key+'.connector.socket')
    sockets.add(c.socket.toLowerCase())
    check(unique(model.aliases) || Array.isArray(model.aliases) && !model.aliases.length,key+'.aliases')
    for (const alias of model.aliases) {
      check(!names.has(alias),key+'.aliases')
      names.add(alias)
    }
    check(text(c.alias) && /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,159}$/.test(c.alias),key+'.connector.alias')
    function perEngine(v, path, validate) {
      if (!object(v)) return validate(v,path)
      fields(v,path,supported.join(' '))
      for (const engine of supported) validate(v[engine],path+'.'+engine)
    }
    fields(files,key+'.files','model','draft mmproj')
    for (const [name,value] of Object.entries(files)) {
      if (name==='mmproj') perEngine(value,key+'.files.mmproj',relative)
      else relative(value,key+'.files.'+name)
    }

    fields(memory,key+'.memory','solo coresident idleReleaseSeconds fallback')
    number(memory.idleReleaseSeconds,key+'.memory.idleReleaseSeconds',0,86400)
    check(memory.fallback==='swap',key+'.memory.fallback')
    for (const mode of ['solo','coresident']) {
      const sk = key+'.memory.'+mode, s=memory[mode]
      fields(s,sk,'context parallel sleepIdleSeconds','kvUnified flashAttention batch ubatch cacheType speculative args maxMemory')
      number(s.context,sk+'.context',4096,16777216)
      perEngine(s.parallel,sk+'.parallel',(v,p)=>number(v,p,1,32))
      number(s.sleepIdleSeconds,sk+'.sleepIdleSeconds',0,86400)
      check(s.kvUnified===undefined || typeof s.kvUnified==='boolean',sk+'.kvUnified')
      check(s.flashAttention===undefined || ['on','off','auto'].includes(s.flashAttention),sk+'.flashAttention')
      for (const name of ['batch','ubatch']) if (name in s) number(s[name],sk+'.'+name,1,65536)
      check((s.ubatch??1)<=(s.batch??65536),sk+'.ubatch','batch 이하여야 합니다.')
      const {cacheType={},speculative:spec={type:'none'},args=[]} = s
      fields(cacheType,sk+'.cacheType','','k v')
      for (const [name,value] of Object.entries(cacheType)) check(cacheTypes.includes(value),sk+'.cacheType.'+name)
      fields(spec,sk+'.speculative','type','ngramMatch ngramMin ngramMax')
      check(specTypes.includes(spec.type),sk+'.speculative.type')
      for (const name of ['ngramMatch','ngramMin','ngramMax'])
        if (name in spec) number(spec[name],sk+'.speculative.'+name,1,name==='ngramMatch'?64:2147483647)
      check((spec.ngramMin??1)<=(spec.ngramMax??2147483647),sk+'.speculative.ngramMax')
      check(Array.isArray(args),sk+'.args')
      args.forEach((arg,i)=>check(typeof arg==='string' && !arg.includes('\0') && !reserved.includes(arg.split('=',1)[0]),
        sk+'.args['+i+']','문자열만 허용하며 커넥터와 모델 인자는 지정할 수 없습니다.'))

      if ('maxMemory' in s) check(typeof s.maxMemory==='string' && /^[1-9][0-9]{0,4}[GM]$/.test(s.maxMemory),sk+'.maxMemory')
    }
    const rk = key+'.reasoning'
    fields(r,rk,'transport levels off default background server','preset')
    perEngine(r.transport,rk+'.transport',(v,p)=>check(transports.includes(v),p))
    check(unique(r.levels),rk+'.levels')
    check(r.levels.includes(r.default),rk+'.default')
    check(r.off===null || r.levels.includes(r.off),rk+'.off')
    check([...r.levels,null,'off'].includes(r.background),rk+'.background')
    check([...r.levels,'off'].includes(r.server),rk+'.server')
    check(r.preset===undefined || ['fast','balanced','deep'].includes(r.preset),rk+'.preset')
  }

  let data
  try { data = JSON.parse(readFileSync(file,'utf8')) }
  catch (error) { throw Error(file+' · JSON 파일을 읽을 수 없습니다. '+error.message) }
  if (object(data) && !Object.hasOwn(data,'default') && Object.hasOwn(data,'active')) {
    data.default=data.active
    delete data.active
  }
  fields(data,'$','default gateway models')
  const g=data.gateway
  fields(g,'gateway','heartbeatMs timeoutMs resumeSec maxBufferedDeltas')
  number(g.heartbeatMs,'gateway.heartbeatMs',1,600000)
  number(g.timeoutMs,'gateway.timeoutMs',g.heartbeatMs+1,3600000)
  number(g.resumeSec,'gateway.resumeSec',0,3600)
  number(g.maxBufferedDeltas,'gateway.maxBufferedDeltas',1,65536)
  check(object(data.models),'models')
  const sockets=new Set(['hub.sock','model.sock']), names=new Set(Object.keys(data.models))
  check(text(data.default) && names.has(data.default),'default')
  for (const [id,model] of Object.entries(data.models)) {
    check(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,159}$/.test(id) && !['status','rotate-key'].includes(id),'models.'+id)
    validateModel(model,'models.'+id)
  }
  check(data.models[data.default].enabled!==false,'default','꺼진 모델은 기본 모델이 될 수 없습니다.')
  return data
}

export function modelProfile(env=process.env,mode='solo',config=loadConfig(env)) {
  const {models,default:active} = config
  const id = env.QWEN4_MANAGED_MODEL ?? active
  if (!Object.hasOwn(models,id)) throw Error(pathFor(env)+' · models.'+id+' · 알 수 없는 모델입니다.')
  const {connector,memory,reasoning,legacyOptions=false} = models[id]
  const server=memory[mode]
  const {engine} = connector
  let concurrency = object(server.parallel) ? server.parallel[engine] : server.parallel
  if (mode==='solo' && engine==='splash' && env.QWEN4_SPLASH_CONCURRENCY) {
    const override = env.QWEN4_SPLASH_CONCURRENCY
    if (!/^[0-9]{1,2}$/.test(override) || +override<1 || +override>32)
      throw Error(pathFor(env)+' · QWEN4_SPLASH_CONCURRENCY · 1~32 범위의 정수가 필요합니다.')
    concurrency = +override
  }
  return {id,connector,concurrency,context:server.context,legacyOptions,reasoning}
}

export function reasoningFor(reasoning, engine) {
  const transport = object(reasoning.transport) ? reasoning.transport[engine] : reasoning.transport
  if (!transport) throw Error('reasoning.transport · 지원하지 않는 엔진입니다. '+engine)
  return {...reasoning,transport}
}

export function reasoningFields(reasoning, thinking) {
  const level = thinking==null || thinking==='off' ? reasoning.off ?? 'off' : thinking
  if (level==='server') return {}
  switch (reasoning.transport) {
    case 'template-effort': return {chat_template_kwargs:{reasoning_effort:level}}
    case 'openai-effort': return {reasoning_effort:level==='off' ? 'none' : level}
    case 'enable-thinking': return {
      chat_template_kwargs:{enable_thinking:level!=='off',reasoning_effort:level},
      reasoning_format:level==='off' ? 'none' : 'deepseek',
    }
    default: throw Error('reasoning.transport · 지원하지 않는 전송 방식입니다.')
  }
}
