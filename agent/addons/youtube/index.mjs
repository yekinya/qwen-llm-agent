import {publicResults} from '../_shared/public-search.mjs'
import spec from './plugin.json' with {type:'json'}

const site={...spec.browserSearch,domains:['youtube.com','ytimg.com'],
  selector:'ytd-video-renderer a#video-title',summary:'검색 목록에서 확인 · 영상 내용 미확인',
  canonical(url){
    const id=url.searchParams.get('v')
    if(url.origin==='https://www.youtube.com'&&url.pathname==='/watch'&&/^[\w-]{11}$/.test(id||''))
      return url.origin+'/watch?v='+id
  }}
export default request=>publicResults(site,request)
