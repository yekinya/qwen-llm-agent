import {bestieLines} from './bestie.mjs'
import {combine,frequent} from './scorecard.mjs'
import {dialectMarks,ending} from './signals.mjs'
import {dictionary,safeExpression} from './config.mjs'

export function directive(card,signal,profile,config){
  if(!card||!config.enabled||!config.strength)return null
  const {EI,SN,TF,JP}=card.scores
  const {relaxed,variation}=card
  const light=signal.casual && !signal.business && !signal.careful
  const formal=signal.register==='합쇼체' || signal.business&&signal.register!=='해요체' ||
    !signal.register&&!light&&(TF>.35||frequent(profile.register,1)[0]?.[0]==='합쇼체')
  const register=config.allowBanmal&&signal.register==='반말'&&light?'반말':formal&&!relaxed&&!signal.careful?'합쇼체':'해요체'
  const length=signal.brevity!=='보통'?signal.brevity:EI<-.32?'짧게':EI>.44?'풍부하게':'보통'
  const [region,frequency]=frequent(profile.dialect,1)[0]??[]
  const dialect=signal.dialect.region?signal.dialect:
    frequency>=3 && frequency/profile.samples>=.4?{region,level:1}:{region:null,level:0}
  const level=Math.min(dialect.level?2:0,config.dialect==='off'||config.strength<.25?0:config.dialect==='light'||config.strength<.75?1:2)
  const turn=card.thread?.turn??1
  const learned=frequent(combine(profile.lexicon,signal.lexicon)).filter(([word,n])=>n>=2 && (!/[ㅋㅎ]/.test(word)||signal.emoji)).map(([word])=>word)
  const words=[...new Set([...(config.expressions??[]),...learned])].filter(safeExpression)
  // Reserve alternate turns even if the candidate set changes after learning.
  const lexicon=config.lexicon&&config.strength>=.5&&words.length&&turn%2?[words[Math.floor(turn/2)%words.length]]:[]
  const tf=card.thread?.states.TF
  const strong=!relaxed&&tf?.phase==='강화'?(tf.direction>0?'T':'F'):null
  return {
    register, length, energy:EI>.2?'활기':EI<-.2?'간결':'보통', structure:signal.careful?'대화형':signal.business&&!signal.brief?'보고형':length==='짧게'?'한 줄':TF>.16?'보고형':'대화형',
    warmth:signal.careful||TF<-.4?'따뜻함':TF>.3?'없음':'가벼움',
    complaint:signal.complaint,careful:signal.careful,casual:light,strong,relaxed,turn,
    offer:(EI>.2||light&&signal.axes.EI>.5) && variation%2===1,
    certainty:!light&&JP>=0?'확정형':'여지형',detail:SN>=0?'사실 우선':'맥락 우선',
    dialect:{region:level?dialect.region:null,level},lexicon,expressions:words,
    colloquial:Math.min(2,Number(light||signal.register==='반말'&&!signal.business)+Number(relaxed)),
    variation,exclamations:Math.min(2,signal.exclamations),emoji:Math.min(2,signal.emoji)
  }
}
export const voiceTag='[오너 최종 말투]'
let templates
export function instruction(d){
  if(!d)return ''
  const t=templates??=dictionary('directives')
  const pick=items=>items[d.variation%items.length]
  const example=text=>' 예: “'+text+'”'
  const r=d.register,report=d.structure==='보고형'
  const lines=d.bestie?bestieLines(d,t):[
    t[r][0]+example(pick(t[r].slice(1))),
    d.relaxed&&r==='해요체'&&t.relax,
    d.complaint&&t.complaint.replace('{sorry}',t.sorry[r]),
    d.careful?t.careful+example(pick(t.care[r])):d.warmth==='따뜻함'?t.F:d.warmth==='없음'&&!d.complaint&&t.T,
    d.strong==='F'&&t.strongF,
    d.careful?false:d.casual?t.casual+(r==='해요체'?example(pick(t.short)):''):
      report?t.report:d.length==='짧게'?t.brief:d.length==='풍부하게'?t.rich:pick(t.order),
    d.strong==='T'?t.strongT:report&&t.plain,
    !d.casual&&!d.careful&&(d.detail==='사실 우선'||d.complaint||d.strong==='T'?t.S:report||d.warmth==='없음'?t.meaning:t.N),
    !d.casual&&!d.careful&&(d.certainty==='확정형'?t.J:t.P.replace('{maybe}',t.maybe[r])),
    d.offer?t.E+example(pick(t.offer[r])):t.I,
    d.lexicon.length&&t.word.replace('{word}',d.lexicon[0]),
    t.limit.replace('{ex}',d.exclamations).replace('{emoji}',d.emoji),
    t.guard,t.facts,t.scope
  ]
  const render=()=>[voiceTag+' '+t.header,...lines.filter(Boolean).map(line=>'- '+line)].join('\n')
  // Optional detail yields to scope and fact rules. Never truncate a line.
  const optionalLines=d.bestie?[t.bestie.P,t.J,t.bestie.N,t.S,t.bestie.E,t.I]:[t.rich,t.plain,t.J,t.S,t.N,t.meaning,t.F]
  for(const optional of optionalLines){
    if(render().length<=700)break
    const index=lines.indexOf(optional)
    if(index>=0)lines[index]=false
  }
  return render()
}
export function mismatch(text,d,{first=false,restricted=false}={}){
  const sentences=text.split(/(?<=[.!?。？！])\s+/u)
  const endings=sentences.map(ending).filter(Boolean)
  const ratio=endings.length?endings.filter(e=>e!=='명사'&&e!==(d.register==='banmal'?'반말':d.register)).length/endings.length:0
  const marks=dialectMarks(text)
  const dialect=marks.total>0 && (restricted||marks.region!==d.dialect.region||marks.total>d.dialect.level)
  const score=Math.max(d.bestie&&ratio?1:ratio,dialect?1:0)
  const length=d.length==='짧게' && (text.length>90||sentences.length>1) || text.length>340
  const delayed=first && d.structure==='보고형' && /^(?:먼저|우선|배경|과정|시작하기|그동안|작업 순서|경위)/.test(text.trim()) &&
    !/결론|결과|완료|실패|확인|성공/.test(sentences[0])
  const reasons=[]
  if(ratio)reasons.push('지정한 문장 끝만 바꾼다.')
  if(dialect)reasons.push('사투리 어미를 표준어로')
  if(!restricted){
    if(length)reasons.push('사실을 모두 유지하며 간결하게')
    if(delayed)reasons.push('이 문장에 이미 있는 결론부터')
  }
  return {ratio,marks:marks.total,sentences:sentences.length,length:text.length,
    score:!restricted&&(length||delayed)?Math.max(score,.7):score,reasons}
}
