import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {readFileSync,lstatSync,realpathSync} from 'node:fs'
import {available,cache,embed,revision,hash} from './embedding.mjs'

const filename=join(cache,'library','books.sqlite')
const books=JSON.parse(readFileSync(new URL('library.lock.json',import.meta.url)))
const aliases={
  typescript:/타입스크립트|\b(?:typescript|tsx?)\b/i, 'openjdk~21':/자바(?!스크립트)|\b(?:java|jdk|jvm)\b/i,
  'python~3.13':/파이썬|\b(?:py|python3?)\b/i,bash:/셸|쉘|배치\s*파일|\b(?:sh|bash|shell)\b/i,
  javascript:/자바스크립트|\b(?:js|javascript|mjs)\b/i,css:/\bcss\b|스타일시트/i,html:/\bhtml5?\b|마크업/i,
  spring_boot:/스프링|\bspring/i,react:/리액트|\b(?:react|jsx)\b/i,'vue~3':/뷰\s*3|\bvue\b/i,
  'node~22_lts':/노드|\bnode(?:\.js)?/i,'django~5.2':/장고|\bdjango/i,fastapi:/fastapi/i,express:/express\b/i,
  flask:/플라스크|\bflask/i,nextjs:/\bnext\.?js|넥스트/i,angular:/앵귤러|\bangular/i,'bootstrap~5':/bootstrap/i,
  tailwindcss:/tailwind/i,sass:/\bs[ac]ss\b/i,vitest:/\bvitest/i,jest:/\bjest/i,git:/\bgit\b|깃\s*(?:브랜치|커밋)/i,
  'postgresql~17':/postgres|\bsql\b|포스트그레스/i,dom:/\bdom\b|웹\s*api|addeventlistener/i
}
export function bookFor(text){
  const hits=Object.keys(aliases).filter(k=>aliases[k].test(text))
  const languages=new Set(['typescript','openjdk~21','python~3.13','javascript','bash','css','html'])
  return hits.find(k=>!languages.has(k))??hits[0]
}
const dictionary=[
  [/트랜잭션/,'transaction'],[/재시도/,'retry'],[/비동기/,'async await'],[/이벤트/,'event'],
  [/타입\s*(?:좁|가드)|내로잉/,'narrowing guards'],[/컬렉션/,'collections'],[/스트림/,'stream'],
  [/불변/,'immutable'],[/예외/,'exception'],[/오류|에러/,'error handling'],[/제네릭/,'generics'],
  [/데코레이터/,'decorator'],[/문맥\s*관리|컨텍스트\s*관리/,'contextlib context manager'],[/이터레이터|반복자/,'iterator'],
  [/딕셔너리|사전형/,'dict'],[/리스트/,'list'],[/상속/,'inheritance'],[/함수/,'function'],[/비교/,'comparison'],
  [/배열/,'array'],[/문자열/,'string'],[/선택자/,'selectors'],[/포커스|초점/,'focus'],
  [/그리드/,'grid'],[/반응형/,'responsive media queries'],[/레이아웃/,'layout'],[/제출/,'submit'],
  [/폼|양식/,'form'],[/접근성/,'accessibility'],[/정리|해제/,'cleanup'],[/상태/,'state'],[/훅/,'hooks'],
  [/요청/,'request'],[/취소/,'abort'],[/주입/,'dependency injection'],[/환경\s*변수/,'environment variables'],
  [/파이프/,'pipeline pipefail'],[/인용|따옴표/,'quoting'],[/리디렉션/,'redirections'],[/종료\s*(?:코드|상태)/,'exit status'],
  [/경로|라우팅/,'routing'],[/테스트/,'testing'],[/인덱스/,'index'],[/제약/,'constraints'],[/병렬|동시성/,'concurrent']
]
function tokens(text,slug){
  const normalized=text.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase()
  const terms=[...(text.match(/[A-Za-z][A-Za-z0-9_]{1,55}/g)??[]),...(normalized.match(/[a-z][a-z0-9_]{1,55}/g)??[])]
  for(const [rx,values] of dictionary)if(rx.test(normalized))terms.push(...values.split(' '))
  return [...new Set(terms.map(t=>t.toLowerCase()))].filter(s=>!slug?.split(/[~_.]/).includes(s)&&
    !/^(?:the|and|with|for|of|in|how|to|on|js|ts|py|java|jdk|sh|node|api|boot)$/.test(s)).slice(0,10)
}
const clean=s=>String(s).replace(/[\p{Cc}\p{Cf}]/gu,c=>c==='\n'?c:' ').trim()
const url=r=>'https://devdocs.io/'+r.slug+'/'+r.path.split('/').map(encodeURIComponent).join('/')+(r.anchor?'#'+encodeURIComponent(r.anchor):'')
function open(){
  if(!lstatSync(filename,{throwIfNoEntry:false})?.isFile()||realpathSync(filename)!==filename)return
  const db=new DatabaseSync(filename,{readOnly:true,allowExtension:true})
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
  if(db.prepare('SELECT manifest FROM metadata').get().manifest!==hash(JSON.stringify(books))){db.close();return}
  return db
}
const select='SELECT f.rowid AS id,p.slug,p.path,p.title,f.heading,f.anchor FROM passage f JOIN page p ON p.id=f.pid '
async function lookup(db,text,slug,n=5){
  const words=tokens(text,slug)
  const rows=new Map()
  const add=(row,fields)=>rows.set(row.id,{...rows.get(row.id),...row,...fields})
  if(words.length){
    const query=(slug?'slug:"'+slug+'" AND ':'')+'{title heading content}:('+words.map(w=>'"'+w+'"').join(' OR ')+')'
    const hits=db.prepare(select+'WHERE passage MATCH ? ORDER BY bm25(passage,0,0,0,7,4,1) LIMIT 40').all(query)
    hits.forEach((r,i)=>add(r,{lex:i}))
    // A property or module overview can be absent from the top example hits.
    if(slug){
      const page=db.prepare(select+'JOIN sections s ON s.pid=p.id AND s.first=f.rowid WHERE p.slug=? AND (lower(p.path)=? OR lower(p.path) LIKE ? ESCAPE char(92)) ORDER BY length(p.path),p.id LIMIT 3')
      for(const word of words.slice(0,4)){
        for(const r of page.all(slug,word,'%/'+word.replaceAll('_','\\_')))
          add(r,{exact:words.length===1||word==='contextlib' ? .74 : .12})
      }
    }
  }
  let vectors=false
  if(available()&&db.prepare('SELECT revision FROM metadata').get().revision===revision){
    try{
      const vec=await import('sqlite-vec')
      db.enableLoadExtension(true)
      try{vec.load(db)}finally{db.enableLoadExtension(false)}
      const q=await embed(text.slice(0,420)+' '+words.join(' '),true)
      const nearest=db.prepare('SELECT id,1-vec_distance_cosine(vector,?) sim FROM page '+
        (slug?'WHERE slug=? ':'')+'ORDER BY sim DESC LIMIT 12').all(Buffer.from(q.buffer),...(slug?[slug]:[]))
      const first=db.prepare(select+'WHERE f.rowid=(SELECT first FROM sections WHERE pid=?)')
      nearest.forEach(({id,sim},i)=>{
        const row=first.get(id)
        if(!row)return
        for(const r of rows.values())if(r.slug===row.slug&&r.path===row.path)Object.assign(r,{sim,rank:i})
        add(row,{sim,rank:i})
      })
      vectors=true
    }catch{/* Queries remain offline even when the optional vector extension is absent. */}
  }
  const rank=r=>{
    const title=(r.title+' '+r.heading+' '+r.path).toLowerCase()
    const overlap=words.filter(w=>title.includes(w)).length/Math.max(1,words.length)
    return (r.exact??0)+.44*overlap+(r.lex==null?0:.32/(1+r.lex*.13))+(r.rank==null?0:.24/(1+r.rank*.13))
  }
  const hits=[...rows.values()].sort((a,b)=>rank(b)-rank(a)||a.id-b.id)
  const result=[],seen=new Set()
  for(const r of hits){
    const key=r.slug+'/'+r.path+'#'+r.heading
    if(seen.has(key))continue
    seen.add(key)
    result.push({...r,score:rank(r),url:url(r)})
    if(result.length===n)break
  }
  return {vectors,result}
}

export async function libraryHint(text,slug,topic){
  if(!slug)return
  const words=tokens(text,slug)
  if(words.length===1&&/^(state|list|request|index|type|test|testing|class|event)$/.test(words[0]))return
  if(!words.length){
    if(!topic)return
    text=topic
  }
  let db
  try{
    db=open()
    if(!db)return
    const {result}=await lookup(db,text,slug,1)
    const r=result[0]
    if(!r||r.score<.43)return
    const excerpt=db.prepare('SELECT substr(content,1,160) AS sample FROM passage WHERE rowid=?').get(r.id)
    return JSON.stringify({reference:r.slug,section:clean(r.heading).slice(0,76),id:r.id,sample:clean(excerpt.sample)})
      .replaceAll('<','\\u003c').replaceAll('>','\\u003e')
  }catch{return undefined}finally{db?.close()}
}

const help='qwen knowledge library list | setup | toc 책ID [쪽] | search [책ID] 검색어 | show 절번호 [쪽] | license 책ID'
export async function libraryCommand(args){
  const [op='list',key,value]=args
  if(op==='setup'){
    if(process.send||process.env.QWEN4_SANDBOX_MODE)throw Error('호스트 터미널에서만 원문을 설치합니다.')
    return (await import('./books-build.mjs')).buildBooks()
  }
  const volume=books.find(b=>b.slug===key||b.slug.split('~')[0]===key)
  if(op==='license')return volume?[volume.name,volume.home,clean(volume.attribution)].join('\n'):help
  const db=open()
  if(!db)return '공통 색인 없음 · 호스트에서 qwen knowledge library setup'
  try{
    if(op==='list'){
      const stats=db.prepare('SELECT slug,count(*) pages,sum(last-first+1) n FROM page JOIN sections ON pid=id GROUP BY slug').all()
      const sum=k=>stats.reduce((s,r)=>s+r[k],0)
      return [stats.length+'종 · '+sum('pages')+'개 페이지 · '+sum('n')+'절 · 벡터 '+db.prepare('SELECT count(vector) n FROM page').get().n,
        ...stats.map(r=>r.slug+' · '+r.n+'절 · '+(books.find(b=>b.slug===r.slug)?.release??'버전 미표시'))].join('\n')
    }
    const page=Number(value??1)
    if(['toc','show'].includes(op)&&(!Number.isSafeInteger(page)||page<1||page>1e6))return help
    if(op==='toc'&&volume)return db.prepare('SELECT first,last,title,path FROM page JOIN sections ON pid=id WHERE slug=? ORDER BY id LIMIT 24 OFFSET ?')
      .all(volume.slug,(page-1)*24).map(r=>r.first+'–'+r.last+' · '+clean(r.title)+' · '+clean(r.path)).join('\n')||'마지막 쪽입니다.'
    if(op==='show'&&/^\d{1,9}$/.test(key)){
      const r=db.prepare(select+'WHERE f.rowid=?').get(+key)
      if(!r)return '절번호를 확인하세요.'
      const part=db.prepare('SELECT substr(content,?,1800) sample,length(content) n FROM passage WHERE rowid=?').get((page-1)*1800+1,+key)
      return [r.slug+' · '+clean(r.heading)+' · '+page+'/'+Math.ceil(part.n/1800),url(r),clean(part.sample),
        '출처와 이용 조건 · qwen knowledge library license '+r.slug].join('\n')
    }
    if(op!=='search')return help
    const text=args.slice(volume&&args.length>2?2:1).join(' ').trim().slice(0,480)
    if(!text)return help
    const {vectors,result}=await lookup(db,text,volume?.slug??bookFor(text))
    return [vectors?'절별 FTS5 + 페이지 벡터':'절별 FTS5',...result.map(r=>r.id+' · '+r.slug+' · '+clean(r.heading).slice(0,135)+' · '+r.url),
      !result.length?'일치 항목 없음':'qwen knowledge library show 절번호'].join('\n')
  }finally{db.close()}
}
