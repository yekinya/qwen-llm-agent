import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { cache, hashes, hash, revision, embed } from './embedding.mjs'
import { sources } from './source.mjs'

export async function setup(){
  mkdirSync(cache,{recursive:true,mode:0o700})
  for(const [file,digest] of Object.entries(hashes)){
    const path=join(cache,file), tmp=path+'.'+process.pid
    if(existsSync(path)&&hash(readFileSync(path))===digest) continue
    const url='https://huggingface.co/Xenova/multilingual-e5-small/resolve/'+revision+'/'+(file.endsWith('.onnx')?'onnx/':'')+file
    try{
      execFileSync('curl',['-q','--proto','=https','-fL','--retry','2','--max-time','300','-o',tmp,url],{stdio:'inherit'})
      if(hash(readFileSync(tmp))!==digest) throw Error('체크섬 불일치 · '+file)
      renameSync(tmp,path)
    }finally{if(existsSync(tmp))unlinkSync(tmp)}
  }
  const vectors={}
  for(const d of sources().docs.values()) vectors[d.key]=Buffer.from((await embed(d.input)).buffer).toString('base64')
  const path=join(cache,'vectors.json'), tmp=path+'.'+process.pid
  writeFileSync(tmp,JSON.stringify(vectors),{mode:0o600,flag:'wx'})
  renameSync(tmp,path)
  return '다국어 E5 · 공통 지식 '+Object.keys(vectors).length+'개 준비'
}
