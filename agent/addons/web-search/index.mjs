import {publicRead} from '../../visual/reader.mjs'

export default async function search({query,id,allowed}){
  const result=await publicRead('search',query,allowed)
  const rows=result.text.split('\n').map(line=>{
    const i=line.lastIndexOf(' · https://')
    if(i<1)return
    return {title:line.slice(0,i),url:line.slice(i+3),source:id,summary:'검색 결과 · 본문 확인 필요'}
  }).filter(Boolean)
  return {status:rows.length?'ok':'검색 결과 없음',rows}
}

export const searchURL=query=>'https://lite.duckduckgo.com/lite/?q='+encodeURIComponent(query)
export async function results(page,url,checkedUrl,clean){
    const links = await page.locator('a.result-link').evaluateAll(nodes=>nodes.slice(0,8).map(n=>[n.textContent,n.href]))
    const results = []
    for (const [title,href] of links) {
      try {
        const link = new URL(href)
        const target = checkedUrl(link.searchParams.get('uddg') || href)
        for (const key of [...target.searchParams.keys()])
          if(!/^(?:id|v|no|oid|aid|articleid|logNo|idxno)$/i.test(key))target.searchParams.delete(key)
        results.push(clean(title)+' · '+clean(target.href))
      } catch {}
    }
    if (!results.length) throw Error('검색 결과 없음 또는 검색 서비스 접근 제한')
    return {source:url.origin,text:results.join('\n')}
}
