import {dictionary} from './config.mjs'

let table
const rules=()=>table??=dictionary('endings')
const registers=['합쇼체','해요체','반말','해라체']
const targetIndex=target=>target==='banmal'?2:registers.indexOf(target)
const final=s=>/[가-힣]$/.test(s)?(s.charCodeAt(s.length-1)-0xac00)%28:null
const tail=/[.!?。？！]*\s*$/u
export const sentences=text=>text.split(/(?<=[.!?。？！])(?=\s+|[가-힣])/u)

export function ending(text){
  const s=text.replace(/[\s.!?。？！~…ㅋㅎㅠㅜ\p{Extended_Pictographic}\uFE0F]+$/gu,'')
  if(/아니다$/.test(s))return '해라체'
  if(/(?:습니다|습니까|[가-힣]니다|[가-힣]니까|십시오)$/.test(s))return '합쇼체'
  if(/(?:요|죠)$/.test(s))return '해요체'
  if(/(?:하오|했소|있소|없소|이오|됐소|오시오|시오|겠소|같소|구려|일세|하네|하게|하세|하겠나)$/.test(s))return '하오·하게체'
  if(/다$/.test(s))return '해라체'
  if(/(?:임|함|됨|음|완료|실패|확인|중단|보류|없음|대기|예정|필요|가능|불가|종료|성공)$/.test(s))return '명사'
  if(/(?:줘|해|돼|어|아|자|지|냐|니|나|래|야|마|봐|거든|라|까|게|네|데|워|어때|하노|했노|드려|와|가|군|미안)$/.test(s))return '반말'
  return null
}

function inflect(body,target){
  const t=rules(),to=targetIndex(target)
  if(to<0||to>2)return
  const replace=(from,next)=>next&&body.slice(0,-from.length)+next
  if(to===2){
    for(const [from,next] of Object.entries(t.honorific))if(body.endsWith(from))return replace(from,next)
  }
  const source=ending(body)
  if(source===registers[to]||source==='명사'||!/[가-힣]$/.test(body))return body
  // Prefer specific forms over shorter suffixes (하겠습니다 before 습니다).
  for(const forms of t.forms){
    for(const from of forms){
      if(!from||!body.endsWith(from))continue
      if(from==='니'&&!/(있|없|같|맞|좋|먹|읽|았|었|했|됐|겠)니$/.test(body))continue
      if(from==='나요'&&!/(있|없|같|맞|좋|먹|읽|았|었|했|됐|겠)나요$/.test(body))break
      return replace(from,forms[to])
    }
  }
  for(const from of t.past){
    if(body.endsWith(from)&&final(body.slice(0,-from.length))===20)return replace(from,t.past[to])
  }
  for(const from of ['입니다','이에요','예요','이야','야','이다','다']){
    if(!body.endsWith(from))continue
    const stem=body.slice(0,-from.length),batchim=final(stem)
    if(batchim===null)return
    // Bare 다 can be a lexical verb. Only accept reviewed noun endings.
    if(from==='다'&&!rules().openNouns.some(noun=>stem.endsWith(noun)))return
    const forms=batchim?t.copula.closed:t.copula.open
    if(forms.includes(from)||from==='이다')return stem+forms[to]
  }
  if(to===2){
    for(const [from,next] of Object.entries(t.informal))if(body.endsWith(from))return replace(from,next)
  }
}

export function convertSentence(text,target){
  const body=text.slice(0,text.length-text.match(tail)[0].length)
  const converted=inflect(body,target)
  return {text:converted==null?text:converted+text.slice(body.length),unresolved:converted==null}
}

export const nonProse=/^(?: {4}|\t)|^\s*(?:[>{}\[\]|$%#]|(?:[-*+•]|\d+[.)])\s+[^.!?]*[:：]\s*$|[A-Za-z_./~][A-Za-z_0-9./~-]*(?:\s+|$)(?!.*[가-힣][.!?]+\s*$)|\w+=|[+-]{3})|\||["']\s*:/

// Closed suffixes only. No regional form ever enters the generation prompt.
export function regional(text,region,register){
  const map=rules().dialect[region]?.[register]
  if(!map)return text
  const suffix=text.match(tail)[0],body=text.slice(0,text.length-suffix.length)
  if(ending(body)!==register||region==='전라'&&(/[?!？！]/.test(suffix)||/(까요|나요|가요|세요|죠)$/.test(body)))return text
  for(const [from,next] of Object.entries(map)){
    const past=from.startsWith('ㅆ'),source=past?from.slice(1):from
    if(body.endsWith(source)&&(!past||final(body.slice(0,-source.length))===20))
      return body.slice(0,-source.length)+(past?next.slice(1):next)+suffix
  }
  return text
}
