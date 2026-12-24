import {watch} from 'node:fs'
import {spawn} from 'node:child_process'

// macOS can deny the directory-wide FSEvents stream (reported by libuv
// as EMFILE). Subscribe to the same directory's vnode in that case, as the
// harness does for its outbox. A closed stdin also ends the child on a crash.
const vnode=`
import os, select, sys
fd=os.open(sys.argv[1],os.O_DIRECTORY|os.O_NOFOLLOW)
q=select.kqueue()
flags=select.KQ_EV_ADD|select.KQ_EV_CLEAR
notes=select.KQ_NOTE_WRITE|select.KQ_NOTE_RENAME|select.KQ_NOTE_DELETE
q.control([select.kevent(fd,filter=select.KQ_FILTER_VNODE,flags=flags,fflags=notes),
           select.kevent(0,filter=select.KQ_FILTER_READ,flags=flags)],0,0)
while True:
    print(1,flush=True)
    if any(e.ident==0 for e in q.control([],2)):break
`
export function observe(path,changed,failed){
  let closed=false,child
  const handle=watch(path,{persistent:false},(_,file)=>changed(file))
  handle.on('error',e=>{
    if(closed)return
    if(process.platform!=='darwin'||e.code!=='EMFILE')return failed()
    child=spawn('/usr/bin/python3',['-IB','-c',vnode,path],{stdio:['pipe','pipe','ignore']})
    child.stdout.on('data',()=>changed()) // includes readiness, closing the handoff race
    child.on('error',failed)
    child.on('exit',()=>{if(!closed)failed()})
  })
  return {close(){closed=true;handle.close();child?.stdin.end()}}
}
