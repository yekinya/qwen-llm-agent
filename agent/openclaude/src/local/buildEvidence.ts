import {basename, isAbsolute, relative, resolve} from 'node:path'
import {parse} from 'shell-quote'

export type BuildTarget={dir:string; tool:string; goal:string; implicit:boolean}
export type BuildFailure={
  target:BuildTarget
  files:Set<string>
  location:string
  changed:boolean
  held?:string
  related?:string
}

function inside(root:string,file:string){
  const rel=relative(root,file)
  return rel!=='..'&&!rel.startsWith('../')&&!isAbsolute(rel)
}

// Compare a small set of plain builds. Never evaluate shell text or rewrite a
// command that will actually execute. Pipelines, substitutions and chained
// side effects keep their original retry keys and do not qualify for rechecks.
export function buildTarget(root:string,cmd:string):BuildTarget|undefined{
  if(!root||cmd.length>2048||/[$\x60\r\n\\]/.test(cmd))return
  const body=cmd.trim().replace(/\s+2>&1$/,'')
  let tokens:ReturnType<typeof parse>
  try{tokens=parse(body)}catch{return}
  let dir=root,implicit=true
  const op=tokens[2]
  if(tokens[0]==='cd'&&typeof tokens[1]==='string'&&typeof op==='object'&&'op' in op&&op.op==='&&'){
    dir=resolve(root,tokens[1])
    implicit=false
    tokens=tokens.slice(3)
  }
  if(!tokens.every(t=>typeof t==='string'))return
  const [tool,...args]=tokens as string[]
  if(tool==='make'||tool==='gmake'){
    if(args[0]==='-C'&&args[1]){
      dir=resolve(dir,args[1])
      implicit=false
      args.splice(0,2)
    }
    if(args.length>1||args.length===1&&!/^(?:all|build|compile)$/.test(args[0]!))return
  }else if(!/^(?:(?:npm|pnpm|yarn|bun) (?:run )?build|cargo build|tsc)$/.test(tokens.join(' ')))return
  if(!inside(root,dir))return
  return {dir,tool,goal:args.join(' '),implicit}
}

export function buildFailure(target:BuildTarget,output:string):BuildFailure{
  const files=new Set<string>()
  let location=''
  const lines=output.replace(/\x1b\[[0-9;]*m/g,'').split('\n')
  for(const line of lines){
    const hit=/^\s*([^:\r\n]{1,360}\.(?:[ch](?:pp|xx)?|cc|hh|mm?|tsx?|jsx?|rs|go|java)):(\d{1,7})(?::\d+)?:\s*(?:fatal )?error\b/i.exec(line)
    if(!hit)continue
    const path=resolve(target.dir,hit[1]!)
    if(!inside(target.dir,path))continue
    files.add(path)
    const name=basename(path)
    if(!location&&/^[a-z0-9_][\w.-]{1,60}$/i.test(name)&&!/secret|token|password|credential|sk-/i.test(name)){
      location=name+':'+hit[2]
    }
    if(files.size>=12)break
  }
  return {target,files,location,changed:false}
}

// Only completed, changed tool results can qualify. The diagnostic is used to
// match paths in memory, never to open a file or construct a shell command.
export function changedSource(root:string,name:string,input:Record<string,unknown>,native:unknown){
  if(!root||!['Edit','Write'].includes(name)||typeof input.file_path!=='string')return
  const data=native as {originalFile?:unknown;oldString?:unknown;newString?:unknown;content?:unknown}|undefined
  const oldText=name==='Edit'?(data?.oldString??input.old_string):data?.originalFile
  const newText=name==='Edit'?(data?.newString??input.new_string):(data?.content??input.content)
  if(typeof newText!=='string'||(typeof oldText!=='string'&&oldText!==null)||newText===oldText)return
  const path=resolve(root,input.file_path)
  if(inside(root,path))return path
}

export function affectsBuild(build:BuildFailure,reason:string,path:string){
  if(!inside(build.target.dir,path))return false
  const file=relative(build.target.dir,path)
  if(/^(?:GNUmakefile|[Mm]akefile)$/.test(file))return /^(?:g?make)$/.test(build.target.tool)
  if(reason==='Makefile 위치 오류')return false
  if(build.files.size)return build.files.has(path)
  return /(?:^|\/)(?:package\.json|tsconfig\.json|Cargo\.toml)$|\.(?:[ch](?:pp|xx)?|cc|hh|mm?|tsx?|jsx?|rs|go|java)$/i.test(file)
}
