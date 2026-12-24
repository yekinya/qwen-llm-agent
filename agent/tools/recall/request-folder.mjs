// One working folder per request: .agent-local/tmp/{요청ID}/.
//
// .agent-local is the harness's scratch space. Its top level belongs to the harness
// (caches, build output, captures, the request folders). Files a request makes while
// working go in its own folder, with the request written next to them, so a folder
// says what it was for. Results meant for the owner go in the project root instead.
// When a request left something loose at the top level anyway, the next request in
// the same session files it into that request's folder.
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,statSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Names the harness, the launcher and common tools create at the top of .agent-local.
export const HARNESS=new Set(['tmp','build','quality','results','exports','diagnostics','knowledge','catalog.noindex','outbox.noindex',
  'toolchains','reports','research','archive','experiments','error.log','server.log','token-usage.sqlite3','.gitignore',
  '.npm','.npmrc','Library','.cache','.gradle','.cargo','.bun','.gitconfig','.config','.local','.DS_Store'])

const pad=n=>String(n).padStart(2,'0')
export function requestId(date=new Date()){
  return `${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}
export const folderOf=(ws,id)=>join(ws,'.agent-local','tmp',id)

// Files the finished request left at the top level: made after it began, and quiet for a while
// (something another session is still writing is left alone).
export function settle(ws,previous,{quiet=120000,now=Date.now(),systemTemp=/\/\.agent-local\/tmp\/system\/?$/.test(process.env.TMPDIR||'')}={}){
  if(!previous?.id||!/^\d{8}-\d{6}$/.test(previous.id))return []
  const scratch=join(ws,'.agent-local'), folder=folderOf(ws,previous.id)
  const moved=[]
  const sweep=(dir,skip,label)=>{
    let names=[]
    try{names=readdirSync(dir)}catch{return}
    for(const name of names){
      if(skip(name))continue
      let st
      try{st=statSync(join(dir,name))}catch{continue}
      const born=st.birthtimeMs||st.ctimeMs
      if(born<previous.at-1000||quiet&&now-st.mtimeMs<quiet)continue
      mkdirSync(folder,{recursive:true})
      let target=join(folder,name)
      if(existsSync(target))target=join(folder,name+'-'+moved.length)
      try{renameSync(join(dir,name),target);moved.push(label+name)}catch{}
    }
  }
  sweep(scratch,name=>HARNESS.has(name),'')
  // Loose files in tmp/ itself, only where tools keep their temp files in tmp/system (sessions started before that keep them in tmp/).
  if(systemTemp)sweep(join(scratch,'tmp'),name=>name==='system'||/^\d{8}-\d{6}$/.test(name)||/^(?:claude-|TemporaryDirectory|node-compile-cache|_Users_|정리-)|\.lock$/.test(name),'tmp/')
  if(existsSync(folder)){
    const note=join(folder,'요청.txt')
    let text=''
    try{text=readFileSync(note,'utf8')}catch{}
    if(!text)writeFileSync(note,`요청 ID ${previous.id}\n시각 ${new Date(previous.at).toLocaleString('ko-KR')}\n세션 ${previous.session||''}\n\n${previous.prompt||''}\n`)
    if(moved.length)writeFileSync(note,(text||readFileSync(note,'utf8')).trimEnd()+'\n\n.agent-local 최상위에 있던 것을 이 폴더로 옮김 · '+moved.join(', ')+'\n')
  }
  return moved
}

// Called when the owner sends a request: settles the previous one and names the new folder.
export function begin({ws,state,session,prompt,mask=t=>t,now=new Date()}){
  const file=join(state,'request-'+session+'.json')
  let previous=null
  try{previous=JSON.parse(readFileSync(file,'utf8'))}catch{}
  const moved=settle(ws,previous)
  const id=requestId(now)
  writeFileSync(file,JSON.stringify({id,at:now.getTime(),session,prompt:mask(String(prompt||'')).slice(0,600)}),{mode:0o600})
  return {id,folder:'.agent-local/tmp/'+id+'/',moved}
}

export function end({ws,state,session}){
  const file=join(state,'request-'+session+'.json')
  let previous=null
  try{previous=JSON.parse(readFileSync(file,'utf8'))}catch{return []}
  return settle(ws,previous,{quiet:0})
}
