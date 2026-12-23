import {mask} from '../privacy.mjs'
import {allowedExpression} from './vocabulary.mjs'
import {dictionary} from './config.mjs'

import {ending} from './register.mjs'
export {ending}

let patterns, regions
function rules(){
  if(patterns)return patterns
  const {features,imperative,question}=dictionary('signals')
  return patterns={imperative:new RegExp(imperative),question:new RegExp(question),
    features:Object.entries(features).map(([key,[source,weights]])=>[key,source&&new RegExp(source,'u'),weights])}
}

function features(text,flags){
  const hit={...flags},axes={EI:0,SN:0,TF:0,JP:0}
  for(const [name,re,weights] of rules().features){
    if(re)hit[name]=re.test(text)
    if(hit[name])for(const [axis,weight] of Object.entries(weights))axes[axis]+=weight
  }
  const care=['apology','burden','hedge','defer','worry','emotion','thanks'].filter(k=>hit[k]).length
  const careful=care>=2||hit.worry||hit.apology||hit.burden||hit.defer
  const complaint=hit.reminder||hit.challenge
  const business=!careful&&(complaint||hit.deadline||hit.fixed||hit.list||hit.evidence||hit.precision)
  const casual=hit.address||hit.laugh||hit.shortQuestion||hit.news
  // Two independent affective cues take precedence over demands for figures.
  if(care>=2)axes.TF=Math.min(-.35,axes.TF)
  for(const axis of Object.keys(axes))axes[axis]=clamp(+axes[axis].toFixed(3))
  return {axes,careful,complaint,casual,business,brief:hit.brief,rich:hit.rich}
}
export function dialectMarks(text){
  regions ??= Object.entries(dictionary('dialects')).map(([name,list])=>[name,new RegExp('(?:'+list.join('|')+')$','u')])
  const counts={}
  for(const token of text.split(/[\s.,!?~…。？！]+/u)){
    if(!/^[가-힣]+$/.test(token))continue
    for(const [region,test] of regions)if(test.test(token)){
      counts[region]=(counts[region]??0)+1
      break
    }
  }
  const [[region=null,count=0]=[]]=Object.entries(counts).sort((a,b)=>b[1]-a[1])
  return {region,count,total:Object.values(counts).reduce((a,b)=>a+b,0)}
}

export const safeWord=word=>allowedExpression(word)&&mask(word)===word

export function ownerProse(raw){
  if(typeof raw!=='string'||/^\s*(?:[/{[<>]|---|제목\s*[:：]|(?:from|to|subject|보낸\s*사람|받는\s*사람)\s*[:：])/i.test(raw))return ''
  // A pasted body may follow a one-line request without a label. Stop at
  // that introduction, even when the original paste marker was flattened.
  const intro=raw.split(/\r?\n/)[0]
  if(/(?:메일|문서|본문|인용|대화|메시지|기사|로그|원문).*(?:요약|번역|검토|분석|교정|다듬|정리|읽어)/.test(intro)){
    if(/[:：]/.test(intro))return ''
    raw=intro
  }
  const clean=raw.normalize('NFC').replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~|$)/g,' ')
    .replace(/“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'|\x60[^\x60]*\x60|「[^」]*」|<[^>]*>[\s\S]*?<\/[^>]*>/g,' ')
    .split(/(?:^|\s)(?:-{2,}|={2,}|(?:다음|아래)?\s*(?:메일|이메일|문서|본문|인용|원문|자료|대화|로그|메시지|보낸 사람|제목|from|subject|user|assistant)(?:\s*(?:내용|본문|원문))?\s*[:：]|^[가-힣]{2,4}(?:님)?\s*[:：])/im,1)[0]
    .replace(/^\s*(?:[>|$#<]|https?:|[a-z]+@|[{\[]).*$/gim,' ')
    .replace(/(?:https?:\/\/|www\.)\S+|\[private:[^\]]+\]/g,' ').trim()
  if(!clean || clean.length>1600 || /[“‘”’"「」\x60]|(?:아래|다음).*(?:메일|문서|본문|글|대화|메시지).*\n|(?:라고|라는)\s*(?:한|쓴|적은|보낸)\s*(?:말|글|메시지)/.test(clean))return ''
  return mask(clean).replace(/\[private:[^\]]+\]/g,' ').trim()
}

const clamp = n=>Math.min(1,Math.max(-1,n))
export function extractSignals(raw){
  const s=ownerProse(raw)
  if(!s||!/[가-힣ㄱ-ㅎ]/.test(s))return null
  const r=rules()
  const register=ending(s), length=s.length
  const sentences=s.split(/[.!?。？！\n]+/).filter(v=>v.trim()).length
  const list=/^\s*(?:\d+[.)]|[-*•])\s+/m.test(s)
  const imperative=r.imperative.test(s.replace(/[.!?~\s]+$/g,''))
  const question=r.question.test(s)
  const {axes,careful,complaint,business,casual,brief,rich}=features(s,{
    list,imperative,shortQuestion:question&&length<=28&&register==='반말'
  })
  const {region,count}=dialectMarks(s)
  const lexicon={}
  const identity=/(?:주식회사|유한회사|법인|회사명|업체명|본명|성명|이름|사람|선생님|담당자|대표님|님(?:은|이|께|의|을|과|에게|$))/.test(s)
  for(const token of identity?[]:s.split(/\s+/)){
    const word=token.replace(/^[.,!?~…]+|[.,!?~…]+$/g,'')
    if(safeWord(word)&&Object.keys(lexicon).length<40)lexicon[word]=(lexicon[word]??0)+1
  }
  return {
    axes,complaint,careful,
    register, length, sentences, list, imperative, question,
    brevity:brief||(!rich&&!list&&length<=22)?'짧게':rich||length>160||sentences>4?'풍부하게':'보통',
    business, brief, casual,
    exclamations:(s.match(/[!！]/g)||[]).length,
    emoji:(s.match(/\p{Extended_Pictographic}|[ㅋㅎㅠㅜ]{2,}/gu)||[]).length,
    dialect:count>=2?{region,level:count>=3?2:1}:{region:null,level:0},
    lexicon
  }
}
