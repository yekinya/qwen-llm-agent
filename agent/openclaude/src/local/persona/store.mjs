import {randomUUID,createHash} from 'node:crypto'
import {join} from 'node:path'
import {lstatSync,readFileSync,writeFileSync,renameSync,readdirSync,unlinkSync} from 'node:fs'
import {home,privateDir} from '../../../../hub/paths.mjs'
import {advance,blankProfile,blankThread,keyed,learn} from './scorecard.mjs'
import {allowedExpression} from './vocabulary.mjs'
import {dictionary,loadConfig} from './config.mjs'

const validID=/^[a-f0-9]{64}$/
export const threadId=session=>createHash('sha256').update(session).digest('hex')
const registers=['합쇼체','해요체','반말']
const number=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>{
  if(!Number.isFinite(v)||v<min||v>max)throw Error('점수 범위 오류')
  return v
}
const integer=(v,max)=>Math.trunc(number(v,0,max))
const scores=row=>keyed(k=>number(row[k],-1,1))
function counts(values,allowed){
  return Object.fromEntries(Object.entries(values).filter(([k])=>allowed(k)).slice(0,40).map(([k,n])=>[k,integer(n)]))
}
let regions
const region=k=>typeof k==='string' && Object.hasOwn(regions??=dictionary('dialects'),k)

function profile(p){
  return {axes:scores(p.axes),samples:integer(p.samples),updated:integer(p.updated),
    register:counts(p.register,k=>registers.includes(k)),dialect:counts(p.dialect,region),
    lexicon:counts(p.lexicon,allowedExpression)}
}
function thread(t){
  return {turn:integer(t.turn),pending:t.pending===true,updated:integer(t.updated),mean:scores(t.mean),states:keyed(k=>{
    const v=t.states[k]
    if(!['기본','강화','완화'].includes(v.phase))throw Error('구간 오류')
    return {phase:v.phase,direction:number(v.direction,-1,1),streak:integer(v.streak,4),
      remaining:integer(v.remaining,2),intensity:number(v.intensity,1,1.5),deviation:number(v.deviation,-2,2)}
  })}
}
function sample(s){
  return {register:registers.includes(s.register)?s.register:null,
    dialect:{region:region(s.dialect.region)?s.dialect.region:null,level:integer(s.dialect.level,2)},
    lexicon:counts(s.lexicon,allowedExpression)}
}
function read(file,parse,empty){
  try{
    const st=lstatSync(file)
    if(!st.isFile()||st.uid!==process.getuid()||st.mode&0o077||st.size>65536)return empty()
    return parse(JSON.parse(readFileSync(file,'utf8')))
  }catch{return empty()}
}
export function atomic(file,value,dir){
  const tmp=join(dir,randomUUID()+'.tmp')
  writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600})
  try{renameSync(tmp,file)}catch(error){unlinkSync(tmp);throw error}
}

const emptyStats=()=>({reviews:0,calls:0,elapsedMs:0})
const stats=value=>({reviews:integer(value.reviews),calls:integer(value.calls),elapsedMs:integer(value.elapsedMs)})
export function openStore(root=home){
  privateDir(root)
  const dir=join(root,'persona'),threads=join(dir,'threads')
  privateDir(dir)
  privateDir(threads)
  const base=join(root,'persona.json'),metrics=join(dir,'voice.json'),epochFile=join(dir,'reset.json')
  // A separate file prevents profile commits racing a terminal toggle.
  const mode=join(dir,'bestie.json')
  const bestie=(action,config)=>{
    if(!config.bestie.allowed)throw Error('설정에서 절친 모드를 허용하지 않았습니다.')
    if(action==='status')return read(mode,value=>value.bestie===true,()=>false)
    if(action!=='on'&&action!=='off')throw Error('절친 모드 명령 오류')
    atomic(mode,{bestie:action==='on'},dir)
    return action==='on'
  }
  const epoch=()=>read(epochFile,v=>integer(v),()=>0)
  const threadFile=id=>{
    if(typeof id!=='string'||!validID.test(id))throw Error('잘못된 스레드')
    return join(threads,id+'.json')
  }
  const load=id=>({profile:read(base,profile,blankProfile),thread:read(threadFile(id),thread,blankThread),epoch:epoch()})
  const files=()=>readdirSync(threads).filter(f=>/^[a-f0-9]{64}\.json$/.test(f))
  const summary=()=>read(metrics,stats,emptyStats)
  return {
    load,bestie,
    // Publish the current phase immediately. Only finish may train the
    // owner's baseline, and only for the turn that actually started.
    begin(id,axes,config,now=Date.now()){
      const snapshot=load(id)
      if(config.learn&&config.enabled&&config.strength){
        const state=advance(snapshot.profile,snapshot.thread,{axes:scores(axes)},config,id).thread
        atomic(threadFile(id),{...state,pending:true,updated:now},dir)
      }
      return snapshot
    },
    latest(){
      const latest=files().map(f=>read(join(threads,f),thread,blankThread)).sort((a,b)=>b.updated-a.updated)[0]
      return {profile:read(base,profile,blankProfile),thread:latest??blankThread(),stats:summary()}
    },
    reset(){
      atomic(epochFile,epoch()+1,dir)
      for(const name of files())unlinkSync(join(threads,name))
      atomic(base,blankProfile(),dir)
      atomic(metrics,emptyStats(),dir)
    },
    // The gateway is the single session writer. Re-read the current profile
    // here so concurrent threads never replace each other's observations.
    commit(packet,config,now=Date.now()){
      const {id,signal,turn}=packet
      if(packet.epoch!==epoch()||!config.enabled||!config.strength)return {saved:false}
      const old=load(id)
      if(config.learn && (!old.thread.pending || old.thread.turn!==turn))return {saved:false}
      const delta=stats(packet.stats)
      if(delta.calls>delta.reviews)throw Error('보정 통계 오류')
      if(delta.reviews){
        const total=summary()
        for(const key of Object.keys(total))total[key]+=delta[key]
        atomic(metrics,total,dir)
      }
      if(!config.learn)return {saved:false}
      const s=sample(signal)
      const state={...old.thread,pending:false}
      atomic(threadFile(id),state,dir)
      if(!config.pin)atomic(base,learn(old.profile,state,s,config,now),dir)
      return {saved:true}
    }
  }
}

// Registered session only. No paths, raw text, general configuration or reset.
export function personaRequest(kind,packet,root,config=loadConfig()){
  if(kind!=='session')throw Error('개인화 요청 거부')
  const store=openStore(root)
  if(packet.op==='bestie')return {bestie:store.bestie(packet.action,config)}
  if(!config.enabled||!config.strength)throw Error('개인화 요청 거부')
  if(packet.op==='begin')return {...store.begin(packet.id,packet.axes,config),
    bestie:config.bestie.allowed&&store.bestie('status',config)}
  if(packet.op==='commit')return store.commit(packet,config)
  throw Error('개인화 명령 오류')
}
