import {createHash} from 'node:crypto'

export const axes=['EI','SN','TF','JP']
export const keyed=fn=>Object.fromEntries(axes.map(k=>[k,fn(k)]))
const clamp=n=>Math.min(1,Math.max(-1,n))
export const blankProfile=()=>({axes:keyed(()=>0),register:{},dialect:{},lexicon:{},samples:0,updated:0})
const idle=()=>({direction:0,streak:0,intensity:1,phase:'기본',remaining:0,deviation:0})
export const blankThread=()=>({turn:0,states:keyed(idle),mean:keyed(()=>0),updated:0})
export function baseline(profile,config){
  const confidence=profile.samples/(profile.samples+config.dynamics.confidenceSamples)
  return keyed(k=>config.pin ? (config.pin.includes(k[0])?1:-1) : profile.axes[k]*confidence)
}

function transition(prev,score,base,d){
  const direction=Math.abs(score)>=d.dominance?Math.sign(score):0
  const changed=direction && prev.direction && direction!==prev.direction
  if(!direction || changed){
    const intensity=1+(prev.intensity-1)*d.decay
    return {...idle(),direction,streak:changed?1:0,intensity:Math.max(1,intensity),
      deviation:changed?(score-base)*d.decay:prev.deviation*d.decay}
  }
  if(prev.phase==='완화'&&!prev.remaining)return idle()
  if(prev.streak>=d.relaxAfter || (prev.intensity>=d.cap && prev.streak>0) || prev.phase==='완화'){
    const remaining=(prev.phase==='완화'?prev.remaining:d.relaxTurns)-1
    return {...prev,remaining,phase:'완화',intensity:1+(prev.intensity-1)*d.decay,deviation:prev.deviation*d.decay}
  }
  const index=Math.min(prev.streak-1,d.increments.length-1)
  const intensity=prev.streak?Math.min(d.cap,Number((prev.intensity+d.increments[index]).toFixed(6))):1
  return {direction,streak:prev.streak+1,intensity,phase:prev.streak?'강화':'기본',remaining:0,
    deviation:prev.streak?prev.deviation*d.decay+(score-base)*(1-d.decay):score-base}
}

// A different parity on successive turns prevents adjacent template repeats
// without storing generated sentences, including after resume.
export function variation(thread,turn,width){
  const hash=createHash('sha256').update(thread+'\0'+turn).digest()
  const parity=createHash('sha256').update(thread).digest()[0]&1
  return {number:2*(hash[4]%3)+((turn+parity)%2),
    jitter:keyed(k=>(hash[axes.indexOf(k)]/127.5-1)*width)}
}
export function advance(profile,thread,signal,config,id){
  if(!config.enabled||!config.strength||!signal)return null
  const d=config.dynamics, base=baseline(profile,config), turn=thread.turn+1
  const states=keyed(k=>transition(thread.states[k],signal.axes[k],base[k],d))
  const mean=keyed(k=>thread.mean[k]+(signal.axes[k]-thread.mean[k])/turn)
  const {number,jitter}=variation(id,turn,d.variation)
  const scores=keyed(k=>clamp(config.strength*(d.baselineWeight*base[k]+
    d.threadWeight*states[k].deviation*states[k].intensity+d.turnWeight*signal.axes[k]+jitter[k])))
  return {thread:{turn,states,mean,updated:thread.updated},base,scores,jitter,variation:number,
    relaxed:axes.some(k=>states[k].phase==='완화')}
}

export function frequent(counts,limit=40){
  return Object.entries(counts).sort(([a,x],[b,y])=>y-x || a.localeCompare(b,'ko')).slice(0,limit)
}
export function combine(a,b){
  const out={...a}
  for(const [key,value] of Object.entries(b))out[key]=(out[key]??0)+value
  return Object.fromEntries(frequent(out))
}

// Called once after the owner request has ended. Internal model/tool loops
// never supply samples. Each word and register is counted only on this turn.
export function learn(profile,thread,signal,config,now){
  if(!config.enabled||!config.strength||!config.learn||config.pin)return profile
  const rate=profile.samples?config.dynamics.historyRate:1
  const {region,level}=signal.dialect
  return {
    axes:keyed(k=>profile.axes[k]+rate*(thread.mean[k]-profile.axes[k])),
    register:combine(profile.register,signal.register?{[signal.register]:1}:{}),
    dialect:combine(profile.dialect,region&&config.dialect!=='off'?{[region]:level}:{}),
    lexicon:config.lexicon?combine(profile.lexicon,signal.lexicon):profile.lexicon,
    samples:profile.samples+1,updated:now
  }
}
