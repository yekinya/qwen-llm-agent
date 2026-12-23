import {encode,decode} from './codec.js'

const listeners=new Map()
function add(channel,fn,once){
  if(!listeners.has(channel))listeners.set(channel,[])
  listeners.get(channel).push({fn,once})
  return ipcRenderer
}
function removeListener(channel,fn){
  const list=listeners.get(channel)
  const i=list?.findLastIndex(item=>item.fn===fn)
  if(i>=0)list.splice(i,1)
  if(!list?.length)listeners.delete(channel)
  return ipcRenderer
}

window.__qwenIpcEmit=(channel,encodedArgs)=>{
  const list=listeners.get(channel)
  if(!list)return
  const args=decode(encodedArgs),event={sender:null}
  for(const item of [...list]){
    if(item.once){
      const i=list.indexOf(item)
      if(i<0)continue
      list.splice(i,1)
    }
    item.fn.call(ipcRenderer,event,...args)
  }
  if(!list.length&&listeners.get(channel)===list)listeners.delete(channel)
}

export const ipcRenderer={
  async invoke(channel,...args){
    const result=await window.qwenIpc({kind:'invoke',channel,args:encode(args)})
    if('error' in result)throw Error(result.error)
    return decode(result.value)
  },
  send(channel,...args){
    void window.qwenIpc({kind:'send',channel,args:encode(args)})
  },
  sendSync(channel){throw Error('ipcRenderer.sendSync is unavailable in the browser: '+channel)},
  on:(channel,fn)=>add(channel,fn,false),
  once:(channel,fn)=>add(channel,fn,true),
  removeListener,off:removeListener,
  removeAllListeners(channel){
    if(channel===undefined)listeners.clear()
    else listeners.delete(channel)
    return ipcRenderer
  },
}
export const contextBridge={exposeInMainWorld(key,api){window[key]=api}}
export const webUtils={getPathForFile:file=>file.name}
export default {ipcRenderer,contextBridge,webUtils}
