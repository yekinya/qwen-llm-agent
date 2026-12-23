import {dictionary,safeExpression} from './config.mjs'

let templates
const initials=/^[ㄱ-ㅎ]+$/
export function bestieLayer(base,enabled,config,{variation=0,used=[]}={}){
  if(!enabled||!config.bestie.allowed)return base
  const t=(templates??=dictionary('directives')).bestie
  const v=base?.variation??variation
  const slang=config.bestie.slang
  const known=used.filter(w=>initials.test(w)&&w.length<=3&&safeExpression(w))
  const words=slang==='off'?[]:[...new Set([...t.common,...known,...(slang==='full'?t.extra:[])])].slice(0,12)
  return {...base,bestie:true,personalized:!!base,register:'banmal',colloquial:2,
    structure:'한 줄',length:'짧게',variation:v,starter:t.starts[v],slang,words,
    slangLimit:{off:0,light:1,full:2}[slang],dialect:{region:null,level:0},
    lexicon:(base?.lexicon??[]).filter(word=>safeExpression(word)&&(!initials.test(word)||words.includes(word)))}
}

export function bestieLines(d,t){
  const b=t.bestie,pick=items=>items[d.variation%items.length]
  const example=text=>' 예: “'+text+'”'
  return [
    d.personalized&&(d.warmth==='따뜻함'?b.F:d.warmth==='없음'||d.strong==='T'?b.T:''),
    d.personalized&&!d.casual&&(d.detail==='맥락 우선'?b.N:t.S),
    d.personalized&&!d.casual&&(d.certainty==='여지형'?b.P:t.J),
    d.personalized&&(d.offer?b.E:t.I),
    b.mode,b.short.replace('{start}',d.starter)+example(d.starter+'. '+pick(b.example)),
    b.correct+example(pick(b.counter)),b.ack+example(pick(b.praise)),b.sorry+example(pick(b.apologies)),
    d.lexicon.length&&t.word.replace('{word}',d.lexicon[0]),
    d.slangLimit?b.slang.replace('{words}',d.words.join('·')).replace('{limit}',d.slangLimit):b.off,
    b.guard,b.respect,b.facts,t.scope
  ]
}

// Unlabelled deliverables cannot be separated reliably from a covering note.
// Keep both out of the style layer in that case.
export const artifactRequest=text=>/(?:메일|이메일|편지|공문|문서|보고서|안내문|공지|답장|회신|메시지|문자|계약서|기사|게시글|초안|본문|원고).{0,40}(?:초안|본문|작성|대필|써\s*(?:줘|주|봐|라)|기안|다듬|번역|교정|문안)|(?:작성|써\s*줄|초안).{0,15}(?:메일|편지|보고서|문서|공문)/u.test(text)

export function artifactLines(lines){
  let end=null
  const indexes=new Set()
  for(const [i,line] of lines.entries()){
    const label=line.trim().replace(/^(?:#+\s*|[-*]\s+)|\*+/g,'')
    if(!end){
      const tag=label.match(/^<(artifact|draft|email|mail|document|output|본문|초안)(?:\s[^>]*)?>/i)
      if(tag)end=new RegExp('</'+tag[1]+'>','i')
      else if(/^(?:(?:이?메일|문서|보고서|편지|공지|안내문|메시지|답장|회신|공문|산출물)(?:\s*(?:초안|본문|내용|원문))?|초안|본문|제목|수신|받는\s*사람|보낸\s*사람|subject|to|from)(?:\s*(?:[:：]|시작)|$)|^(?:안녕하세요|안녕하십니까)[,.!]/i.test(label))
        end=/^(?:(?:메일|문서|보고서|초안|본문|산출물)\s*)?(?:끝|종료)$/
    }
    if(end){
      indexes.add(i)
      if(end.test(label))end=null
    }
  }
  return indexes
}
