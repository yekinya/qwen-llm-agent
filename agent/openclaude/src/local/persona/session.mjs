import {threadId} from './store.mjs'
import {gateway} from '../../../../model/gateway/client.mjs'
import {loadConfig} from './config.mjs'
import {extractSignals} from './signals.mjs'
import {bestieLayer,artifactRequest} from './bestie.mjs'
import {advance,blankProfile,blankThread,variation} from './scorecard.mjs'
import {directive,instruction,voiceTag} from './directive.mjs'
import {koreanProse} from '../koreanReview.mjs'

const turns=new WeakMap(),memory=new Map()
const rpc=(client,packet)=>client.request('persona.state',packet,{timeout:1000})
export async function bestieCommand(args='',client,settings){
  const raw=args.trim().toLowerCase().replace(/\s+/g,'')
  const action=/^(?:on|켜줘|켜주세요|켜기|켜)$/.test(raw)?'on':
    /^(?:off|꺼줘|꺼주세요|끄기|꺼)$/.test(raw)?'off':!raw||raw==='status'?'status':null
  const usage='사용법 · /bestie on | off'
  if(!action)return usage
  try{
    if(!(settings??loadConfig()).bestie.allowed)return '설정에서 절친 모드를 허용하지 않았습니다.'
    const result=await rpc(client??gateway(),{op:'bestie',action})
    if(typeof result?.bestie!=='boolean'||action!=='status'&&result.bestie!==(action==='on'))throw Error()
    return action==='on'?'절친 모드 켰어. 끄려면 /bestie off':action==='off'?'절친 모드를 껐습니다.':
      '절친 모드 · '+(result.bestie?'켬':'끔')+' · '+usage
  }catch{return '절친 모드 상태를 확인할 수 없습니다.'}
}

export async function beginPersona(task,plain,env=process.env,client,settings,messenger=false){
  // A session started by the test runner, or with QWEN4_PERSONA=off, must
  // never read or train the owner's real profile.
  if(env.QWEN4_PERSONA==='off'||env.NODE_TEST_CONTEXT)return
  if(task?.id!=='main'||task.parent||task.automatic||!plain||!env.QWEN4_MODEL_SOCKET||
    env.QWEN4_TASK_INBOX||/\/\.agent-local\/hub\/(?:jobs|assistant)\//.test(env.QWEN4_WORKSPACE??'')||
    !koreanProse(plain,env.QWEN4_LANGUAGE))return
  try{
    const config=settings??loadConfig()
    if(artifactRequest(plain))return
    const personal=config.enabled&&config.strength
    if((!personal||messenger)&&!config.bestie.allowed)return
    const signal=extractSignals(plain)
    if(!signal)return
    if(!config.lexicon)signal.lexicon={}
    if(config.dialect==='off')signal.dialect={region:null,level:0}
    const id=threadId(task.session)
    client??=gateway()
    // Never train on DMs. Disabled P1 performs only a mode lookup.
    if(messenger||!personal){
      const {bestie}=await rpc(client,{op:'bestie',action:'status'})
      if(!bestie)return
      const key=(messenger?'dm:':'solo:')+id
      const thread=memory.get(key)?.thread??blankThread()
      const profile=blankProfile()
      const card=personal?advance(profile,thread,signal,config,id):null
      const base=directive(card,signal,profile,config)
      const style=bestieLayer(base,true,config,{variation:variation(id,thread.turn+1,0).number,
        used:personal?Object.keys(signal.lexicon):[]})
      turns.set(task,{style,voice:{directive:style,...config.voice},packet:{id:key},
        thread:card?.thread??{...thread,turn:thread.turn+1}})
      return
    }
    let snapshot
    try{snapshot=await rpc(client,{op:'begin',id,axes:signal.axes})}catch{}
    const cached=memory.get(id)
    const profile=snapshot?.profile??blankProfile()
    let thread=snapshot?.thread??blankThread()
    if(cached && cached.epoch===snapshot?.epoch && (!config.learn||!snapshot))thread=cached.thread
    const card=advance(profile,thread,signal,config,id)
    const base=directive(card,signal,profile,config)
    const style=bestieLayer(base,snapshot?.bestie,config,{used:[...Object.keys(signal.lexicon),...Object.keys(profile.lexicon)]})
    const stats={reviews:0,calls:0,elapsedMs:0}
    const record=({calls,elapsedMs})=>{stats.reviews++;stats.calls+=calls;stats.elapsedMs+=elapsedMs}
    const {register,dialect,lexicon}=signal
    turns.set(task,{style,voice:{directive:style,...config.voice,record},
      packet:{op:'commit',id,epoch:snapshot?.epoch,turn:card.thread.turn,stats,
        signal:{register,dialect,lexicon}},client,thread:card.thread})
  }catch{} // A missing dictionary or invalid owner file must not block the task.
}
export function ownerStyle(task,action){
  if(!task||task.id!=='main'||task.parent||action||task.planNeedsReview||task.mode==='plan'&&!task.planReport)return
  const turn=turns.get(task)
  if(turn)return {text:instruction(turn.style),voice:turn.voice,intermediate:false}
}

export function assertToolInput(task,input){
  const turn=turns.get(task)
  if(!turn)return
  const text=JSON.stringify(input)??''
  let decoded=text
  try{decoded=decodeURIComponent(text)}catch{}
  if([voiceTag,...turn.style.lexicon].some(word=>decoded.includes(word)))
    throw Error('도구에는 작업에 필요한 입력만 보내세요. 말투 지시나 애용 표현을 제외하고 다시 요청하세요.')
}
export async function finishPersona(task){
  const turn=turns.get(task)
  if(!turn)return
  turns.delete(task)
  const {packet,client,thread}=turn
  if(memory.size>=64)memory.delete(memory.keys().next().value)
  memory.set(packet.id,{thread,epoch:packet.epoch})
  if(packet.epoch===undefined)return
  try{await rpc(client,packet)}catch{}
}
