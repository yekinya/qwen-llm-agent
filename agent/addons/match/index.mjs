import {keywords} from '../_shared/shop.mjs'

// Rank by explicit evidence. Do not infer hardware support from a port count.
export default function analyze({query,rows}){
  const {tokens,negative,required}=keywords(query)
  const seen=new Set(), results=[]
  for(const row of rows){
    const name=row.title.toLowerCase().normalize('NFC')
    if(seen.has(row.url)||negative.some(w=>name.includes(w))||required.some(w=>!name.includes(w)))continue
    const terms=[...new Set(tokens.filter(w=>name.includes(w)))]
    if(!terms.length)continue
    seen.add(row.url)
    results.push({...row,score:terms.length,summary:'제목 일치 · '+terms.join(', ')+' / '+(row.summary||'상세 사양 확인 필요')})
  }
  return {rows:results.sort((a,b)=>b.score-a.score).slice(0,15)}
}
