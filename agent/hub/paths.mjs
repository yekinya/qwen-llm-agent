import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {lstatSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'

export const agent=fileURLToPath(new URL('..',import.meta.url))
export const defaultHome=join(homedir(),process.platform==='darwin'?'Library/Application Support/QwenLocal':'.local/share/qwen-local','hub')
export const home=process.env.QWEN_HUB_HOME ? resolve(process.env.QWEN_HUB_HOME) : defaultHome

export function privateDir(path){
  mkdirSync(path,{recursive:true,mode:0o700})
  const st=lstatSync(path)
  if(!st.isDirectory() || st.uid!==process.getuid() || st.mode & 0o077) throw Error('허브 폴더 권한을 0700으로 설정하세요.')
}

export function socketPath(dir=home){
  const path=join(dir,'hub.sock')
  if(Buffer.byteLength(path)<103)return path
  // sockaddr_un.sun_path on macOS is limited to 104 bytes.
  const suffix=createHash('sha256').update(dir).digest('hex').slice(0,24)
  return join('/tmp','qwen-hub-'+process.getuid()+'-'+suffix,'hub.sock')
}
