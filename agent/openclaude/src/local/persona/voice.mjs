import {artifactLines,artifactRequest} from './bestie.mjs'
import {dictionary} from './config.mjs'
import {instruction,mismatch} from './directive.mjs'
import {dialectMarks} from './signals.mjs'
import {convertSentence,ending,nonProse,regional,sentences} from './register.mjs'

export const caution=/보안|차단|경고|위험|거부|거절|침해|인증|권한|사고|취약|중지|중단|손실|유실|민감|비밀|접근|실행할 수 없|금지|오류|에러|미정|유출|대기|의심|실수|취소|실패|미확인|확인되지|확인하지 못|보류|검수|삭제|지우|지워|제거|승인|허용|덮어쓰|진행해도|실행해도|동의|전송|발송|보내도|확인(?:해|할|하실|하시|이 필요)|[해도]\s*도\s*(?:될|돼|괜찮)/

// An editor may resolve additional endings only within a known equivalence
// class. The rest of the sentence (including its punctuation) must be identical.
let alternatives
function equivalent(before,after,target){
  if(ending(after)!==(target==='banmal'?'반말':target)||dialectMarks(after).total)return false
  const tail=before.match(/[.!?。？！]*$/)[0]
  const stem=before.slice(0,before.length-tail.length)
  return (alternatives??=dictionary('endings').editor).some(forms=>forms.some(from=>stem.endsWith(from)&&
    forms.some(to=>stem.slice(0,-from.length)+to+tail===after)))
}

function prepare(lines,indexes,d,guards){
  const rows=[],artifacts=artifactLines(lines)
  let started=false,slang=0
  function surface(text,restricted){
    let out=text
    // Never strip a negation or status even if the owner registered it.
    const candidates=d.expressions??d.lexicon
    for(const word of candidates){
      if(guards.facts(word)||/^(?:안|못|아니|미|전|후|아직|다|더|덜|꼭|일부)$/.test(word))continue
      if(!out.startsWith(word)||!/^([\s,.!]|$)/.test(out.slice(word.length)))continue
      if(started||restricted||d.lexicon[0]!==word)out=out.slice(word.length).replace(/^[\s,.!]+/,'')
      break
    }
    if(d.bestie){
      out=out.replace(/^(?:오너님|고객님|사용자님)(?=[,!\s]|$)/,'너')
      if(restricted)out=out.replace(/^(?:야[.,! ]+)?(?:웃기지\s*마|농담이야|장난이야|장난해)[.!?,\s]+/,'')
      out=out.replace(/^(어|아|야|응|그래|음)([.!]\s*|,\s+)/, (all,start)=>
        !restricted&&!started&&start===d.starter?all:'')
      out=out.replace(/(?<![가-힣ㄱ-ㅎ])(?:[ㅋㅎ]+|[ㄱ-ㅎ]{2,})(?![가-힣ㄱ-ㅎ])/g,token=>{
        if(!restricted&&d.words.includes(token)&&slang<d.slangLimit){slang++;return token}
        if(!restricted&&!d.words.includes(token)&&!/^(?:[ㅋㅎ]+|ㅈㅅ|ㄱㅅ|ㄳ|ㄴㄴ|ㅇㅋ|ㅇㅇ|ㅇㅎ|ㄱㄱ|ㅊㅋ|ㄹㅇ|ㅅㅂ|ㅂㅅ)$/.test(token))return token
        return ({'ㅈㅅ':'미안','ㄱㅅ':'고마워','ㄳ':'고마워','ㄴㄴ':'아니'})[token]??''
      })
    }
    if(out!==text)out=out.trim().replace(/ {2,}/g,' ').replace(/^[,.!?]+\s*/,'')
    started=true
    return out
  }
  let json=false
  for(const i of indexes){
    const line=lines[i]
    if(/^\s*[[{]\s*$/.test(line))json=true
    if(json){
      if(/^\s*[\]}]\s*$/.test(line))json=false
      continue
    }
    if(artifacts.has(i)||nonProse.test(line)||line.length>1800||guards.mask(line)!==line||!/[가-힣]/.test(line))continue
    const protectedLine=guards.protectLine(line)
    const {restore}=protectedLine
    const restricted=caution.test(protectedLine.text)
    if(!d.bestie&&restricted&&/(?:권한|승인|삭제|지워|전송|동의).*[?？]/.test(protectedLine.text))continue
    const filtered=sentences(protectedLine.text).map(part=>{
      const clean=part.trim()
      const value=surface(clean,restricted)
      return value?part.replace(clean,()=>value):''
    }).join('').replace(/^(\s*)/,protectedLine.text.match(/^\s*/)[0])
    const text=filtered&&filtered!==protectedLine.text&&!guards.check(protectedLine.text,filtered)?filtered:protectedLine.text
    const parts=sentences(text).map(fragment=>{
      const clean=fragment.trim()
      const source=!restricted&&d.structure==='보고형'?
        clean.replace(/^(?:먼저 말씀드리자면|우선 말씀드리면|결론부터 말씀드리자면)[, ]+/, ''):clean
      const result=convertSentence(source,d.register)
      const unresolved=result.unresolved&&(!d.bestie||mismatch(source,d).ratio>0)
      const valid=result.text===clean||!guards.check(clean,result.text)
      return {fragment,clean,value:valid?result.text:clean,unresolved,restricted}
    })
    rows.push({i,parts,restore})
  }
  return rows
}

function finish(lines,rows,d,guards){
  const out=lines.slice()
  let applied=false
  for(const {i,parts,restore} of rows){
    const result=parts.map(({fragment,clean,value,restricted})=>{
      if(!restricted&&d.dialect.level&&(!applied||d.dialect.level===2)){
        const local=regional(value,d.dialect.region,d.register)
        if(local!==value&&!guards.check(clean,local)){
          value=local
          applied=true
        }
      }
      return fragment.replace(clean,()=>value)
    }).join('')
    const restored=restore(result)
    if(guards.mask(restored)===restored&&!guards.problem(guards.protectLine(restored).text))out[i]=restored
  }
  return out.join('\n')
}

export async function reviewVoice(lines,indexes,options,guards,signal){
  const {directive:d,edit=guards.localEdit,timeoutMs=8000,maxLines=12,threshold=.55,record}=options
  if(!d||artifactRequest(options.request??''))return lines.join('\n')
  const start=performance.now()
  let calls=0,timer,rows=[]
  try{
    signal?.throwIfAborted()
    rows=prepare(lines,indexes,d,guards)
    const pending=rows.flatMap(row=>row.parts).filter(p=>{
      if(!p.unresolved)return false
      // Unclassified endings are unresolved even when no ratio can be measured.
      return !ending(p.clean)||mismatch(p.clean,d,{restricted:p.restricted}).score>=threshold
    })
    const batch=pending.length>maxLines||pending.reduce((n,p)=>n+p.clean.length,0)>2400?
      [...new Set([pending[0],pending.at(-1)])].filter(Boolean):pending
    if(batch.length){
      const deadline=new AbortController()
      const stop=signal?AbortSignal.any([signal,deadline.signal]):deadline.signal
      const timeout=new Promise(resolve=>{
        timer=setTimeout(()=>deadline.abort(),timeoutMs)
        stop.addEventListener('abort',()=>resolve(null),{once:true})
      })
      const reasons=batch.map(()=> '표준어로 문장 끝만 바꾼다. 나머지는 그대로 둔다.')
      const style=instruction({...d,lexicon:[],slangLimit:0})
      calls=1
      const revised=await Promise.race([timeout,edit(batch.map(p=>p.clean),reasons,stop,style)])
      signal?.throwIfAborted()
      if(!stop.aborted&&performance.now()-start<timeoutMs&&Array.isArray(revised)&&revised.length===batch.length){
        for(const [n,part] of batch.entries()){
          const next=revised[n]
          if(!guards.check(part.clean,next)&&equivalent(part.clean,next,d.register))part.value=next
        }
      }
    }
  }catch{
    signal?.throwIfAborted()
  }finally{
    clearTimeout(timer)
    record?.({calls,elapsedMs:Math.round(performance.now()-start)})
  }
  return finish(lines,rows,d,guards)
}
