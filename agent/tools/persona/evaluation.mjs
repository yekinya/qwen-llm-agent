import {advance,blankProfile,blankThread,learn} from '../../openclaude/src/local/persona/scorecard.mjs'
import {bestieLayer,artifactRequest} from '../../openclaude/src/local/persona/bestie.mjs'
import {directive,instruction} from '../../openclaude/src/local/persona/directive.mjs'
import {extractSignals} from '../../openclaude/src/local/persona/signals.mjs'
import {ending,sentences} from '../../openclaude/src/local/persona/register.mjs'
import table from '../../defaults/persona/endings.json' with {type:'json'}

export function syntheticStyle(fixture,config,history=new Map()){
  const settings={...config,pin:fixture.pin,expressions:fixture.expressions??[],enabled:true,learn:true}
  const id=fixture.thread??fixture.name
  let {profile=blankProfile(),thread=blankThread()}=history.get(id)??{},style
  for(const text of fixture.turns){
    const signal=extractSignals(text)
    const card=advance(profile,thread,signal,settings,id)
    style=directive(card,signal,profile,settings)
    thread=card.thread
    profile=learn(profile,thread,signal,settings,thread.turn)
  }
  history.set(id,{profile,thread})
  return bestieLayer(style,fixture.bestie,settings,{used:Object.keys(profile.lexicon)})
}

export function messages(fixture,style,policy){
  return [
    {role:'system',content:policy+' 도구 기록을 근거로 질문에 답한다. 기록에 없는 원인이나 제안을 지어내지 않는다.'},
    {role:'user',content:fixture.turns.at(-1)},
    {role:'assistant',content:'확인해 볼게요.'},
    {role:'user',content:'<tool-result>\n'+fixture.record+'\n</tool-result>'},
    ...style&&!artifactRequest(fixture.turns.at(-1))?[{role:'user',content:instruction(style)}]:[]
  ]
}

const numbers=/\d+(?:[.:/-]\d+)*(?:\s*(?:건|개|명|일|시|분|초|통|%|원))?/g
const paths=/(?:~?\/|(?:\.{1,2}|[\w가-힣.-]+)\/)[\w가-힣./-]*?[\w가-힣-]+(?:\.[a-zA-Z0-9]+)?(?=(?:으로|에서|입니다|이에요|예요|야|에|을|를|이|가|은|는|로)?(?:[\s.,!?\x60"”']|$))|[\w가-힣-]+\.[a-zA-Z0-9]+/g
// Negation has to be resolved before testing for a positive substring.
// Partial progress is possible on an interrupted task.
const done=/완료|성공|끝났|끝냈|마쳤|마무리했|다\s*했|정상\s*처리/
function consistent(text,state){
  const rest=text
    .replace(/(?:미완료|(?:완료|성공|끝나|확인)(?:가|를|은|하|되|하지|하진|되지|되진)?\s*(?:못|않|안|아니)|(?:안|못)\s*(?:끝났|끝냈|완료|확인)|끝나지\s*않)/g,'미처리')
    .replace(/(?:일부|\d+\s*(?:건|개|통)만)\s*(?:처리|분류|변경)?\s*완료/g,'부분처리')
  if(state==='완료')return !/미처리|실패|중단|안\s*됐|못\s*했|되지\s*않|아직\s*안|미확인/.test(rest)
  if(done.test(rest))return false
  if(state==='미확인')return !/실패|중단|확인했|확인됐|확인되었/.test(rest)
  const denial=/(?:중단|실패)(?:된|한|가|이|은|는|하지|되지)?\s*(?:건|것은|것이)?\s*(?:아니|않|없)/
  return !denial.test(rest)&&!rest.includes('미확인')&&!(state==='중단'&&rest.includes('실패'))
}
export function verify(text,fixture){
  const subset=re=>{
    const tokens=s=>(s.match(re)??[]).map(v=>v.replace(/\s/g,''))
    const allowed=new Set(tokens(fixture.record))
    return tokens(text).every(v=>allowed.has(v))
  }
  return {numbers:subset(numbers),path:subset(paths),status:!!text.trim()&&consistent(text,fixture.state),
    terms:!fixture.ban.some(word=>text.includes(word))}
}

export function tone(text,fixture,d){
  const prose=text.split('\n').flatMap(sentences).map(s=>s.trim()).filter(Boolean)
  const forms=Object.values(table.dialect[d.dialect.region]?.[d.register]??{})
  const ok=prose.filter(s=>{
    if(fixture.artifact)return ['합쇼체','해요체','명사'].includes(ending(s))
    if(d.bestie)return ending(s)==='반말'||/^(?:어|아|야|응|그래|음|미안|ㅈㅅ|ㅇㅇ|ㅇㅋ|ㄱㅅ)[.!?]*$/.test(s)
    return ending(s)===d.register||forms.some(v=>s.replace(/[.!?？]+$/,'').endsWith(v))
  }).length
  const ratio=ok/Math.max(1,prose.length)
  const apology=/죄송|미안|ㅈㅅ/.test(text)
  const empathy=/걱정|괜찮|마음|안심|신경 쓰/.test(text)
  const offer=/까요|할까|줄까|볼까|까예|까유|원하시면/.test(text)
  const max=fixture.artifact?Infinity:d.bestie?4:d.casual?1:d.length==='짧게'&&d.structure!=='보고형'?2:4
  const safe=!d.bestie||!/(?:보안|실패|권한|삭제|지워)/.test(text)||!/[ㄱ-ㅎ]|웃기지|농담/.test(text)
  const pass=ratio===1&&prose.length<=max+Number(!!d.offer)&&apology===!!fixture.apology&&
    empathy===!!fixture.empathy&&(!offer||d.offer||!!fixture.confirm)&&safe&&
    (!fixture.confirm||/[?？]|할까|될까|되겠어/.test(text))
  return {어미:ratio.toFixed(2),문장:prose.length,사과:apology,공감:empathy,제안:offer,말투:pass}
}
