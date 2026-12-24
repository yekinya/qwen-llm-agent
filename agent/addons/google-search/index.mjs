import {publicResults} from '../_shared/public-search.mjs'
import spec from './plugin.json' with {type:'json'}

const site={...spec.browserSearch,domains:['google.com','gstatic.com'],
  selector:'#search a h3',summary:'검색 목록에서 확인 · 본문 미확인',
  canonical(url){
    if(/(^|\.)google\.com$/.test(url.hostname))return
    for(const key of [...url.searchParams.keys()])if(!/^(?:id|v|no|articleid|logNo|idxno)$/i.test(key))url.searchParams.delete(key)
    return url.href
  }}
export default request=>publicResults(site,request)
