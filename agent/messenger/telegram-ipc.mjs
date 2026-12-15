import {homedir} from 'node:os'
import {join} from 'node:path'
export const coreDir = join(homedir(),'Library/Application Support/QwenLocal/telegram')
export const socketPath = join(coreDir,'core.sock')

export function frames(socket, consume) {
  let buffer=''
  socket.setEncoding('utf8')
  socket.on('data',chunk=>{
    buffer+=chunk
    let eol
    while ((eol=buffer.indexOf('\n'))>=0) {
      const line=buffer.slice(0,eol)
      buffer=buffer.slice(eol+1)
      try { consume(JSON.parse(line)) } catch { socket.destroy(); return }
    }
    if (buffer.length>600000) socket.destroy()
  })
}
