import {readdirSync,readFileSync,lstatSync} from 'node:fs'
import {mask,risk} from '../openclaude/src/local/privacy.mjs'

export const readerError=code=>Object.assign(new Error('공개 웹 조회 미완료'),{readerCode:code})
export function errorCode(error){
  if(error?.readerCode)return error.readerCode
  if(error?.name==='TimeoutError'||error?.name==='AbortError')return 'timeout'
  if(['ENOTFOUND','ECONNRESET','ECONNREFUSED','EAI_AGAIN'].includes(error?.code))return 'network'
  return 'unavailable'
}
export function explanation(code){
  return ({
    denied:'공개 검색에는 개인 정보가 없는 검색어나 공개 HTTPS 주소만 사용할 수 있습니다.',
    challenge:'사이트가 브라우저에서 직접 확인을 요구합니다.',
    empty:'검색 결과에서 제목과 원문 링크를 확인하지 못했습니다.',
    body:'이 페이지에서 읽을 수 있는 본문을 찾지 못했습니다.',
    timeout:'페이지가 제한 시간 안에 응답하지 않았습니다.',
    network:'사이트와 연결하지 못했습니다.',
    disabled:'사용 가능한 검색 플러그인이 없습니다.',
    multiple:'검색 서비스별로 요청을 나누세요.',
    busy:'다른 브라우저 작업을 처리하고 있습니다.',
    unavailable:'페이지 응답을 확인하지 못했습니다.'
  })[code]||'공개 웹 조회를 완료하지 못했습니다.'
}
export function providers(allowed){
  const root=new URL('../addons/',import.meta.url)
  const found=[]
  for(const id of readdirSync(root).sort()){
    if(!/^[a-z][a-z0-9-]+$/.test(id))continue
    try{
      const specPath=new URL(id+'/plugin.json',root),entry=new URL(id+'/index.mjs',root)
      if([new URL(id,root),specPath,entry].some(url=>lstatSync(url).isSymbolicLink()))continue
      const spec=JSON.parse(readFileSync(specPath,'utf8'))
      if(spec.id!==id||spec.capability!=='search'||(!spec.browserSearch&&!spec.publicSearch))continue
      found.push({id,config:spec.browserSearch,enabled:allowed?allowed.includes(id):spec.default===true,
        load:()=>import(entry.href)})
    }catch{}
  }
  return found
}

export function searchTarget(url,catalog){
  for(const p of catalog){
    const c=p.config
    if(!c||url.origin+url.pathname!==c.url)continue
    // Never pass an arbitrary URL, unrelated query parameters or user code
    // into a live browser. Each plugin reconstructs its own fixed search URL.
    if([...url.searchParams.keys()].some(k=>k!==c.param)||url.searchParams.getAll(c.param).length!==1)continue
    return {provider:p,input:url.searchParams.get(c.param)}
  }
}

export async function searchSources(input,catalog,staticSearch,selected){
  if(typeof input!=='string'||!input.trim()||input.length>240||risk(input)>1||mask(input)!==input||
      /https?:|@|\[private|[<>{}\p{Cc}]/iu.test(input))throw readerError('denied')
  const explicit=selected?[selected]:catalog.filter(p=>p.config?.match&&new RegExp(p.config.match,'i').test(input))
  if(explicit.length>1)throw readerError('multiple')
  const preferred=p=>p.config?.prefer&&new RegExp(p.config.prefer,'i').test(input)?2:p.config?0:1
  const list=explicit.length?explicit:catalog.filter(p=>!p.config?.explicitOnly).sort((a,b)=>preferred(b)-preferred(a))
  let failure=readerError('disabled')
  // One alternative at most for a generic search. Named services and search
  // URLs never silently turn into a request to another provider.
  for(const p of list.filter(p=>p.enabled).slice(0,2)){
    try{
      const module=await p.load()
      if(!p.config)return await staticSearch(module,input)
      const query=explicit.length&&!selected?input.replace(new RegExp('(?:'+p.config.match+')(?:에서|로)?','i'),' ').trim():input
      if(!query)throw readerError('empty')
      const result=await module.default({id:p.id,query,interactive:false})
      const lines=result.rows.slice(0,8).map(r=>r.title+' · '+r.url)
      if(!lines.length)throw readerError(result.code||'empty')
      return {source:new URL(p.config.url).origin,text:lines.join('\n')}
    }catch(error){
      if(errorCode(error)==='denied')throw error
      failure=error
    }
  }
  throw failure
}
