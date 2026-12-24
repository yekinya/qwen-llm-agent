import {decode,encode} from './shim/codec.js'
import {BrowserWindow,ipcMain} from './shim/main.mjs'

const origin='https://office.local'

export async function attachIpc(page,{handlers={},onUnhandled}={}){
  const win=new BrowserWindow()
  const {webContents}=win
  const warned=new Set()
  const close=()=>win.close()
  let target=page
  const emit=async(channel,...args)=>{
    if(win.isDestroyed())return
    await target.evaluate(([origin,channel,args])=>{
      if(location.origin===origin)window.__qwenIpcEmit?.(channel,args)
    },[origin,channel,encode(args)])
  }
  webContents.send=emit
  webContents.getURL=()=>target.url()

  async function dispatch({frame},message){
    try{
      if(win.isDestroyed()||new URL(frame.url()).origin!==origin)return {error:'IPC blocked'}
      const {kind,channel,args}=message
      if(!['invoke','send'].includes(kind)||typeof channel!=='string'||!Array.isArray(args))return {error:'Invalid IPC message'}
      // In the document window the editor runs in a same-origin iframe.
      target=frame===page.mainFrame()?page:frame
      const event={sender:webContents,senderFrame:null,reply:emit}
      const local=handlers instanceof Map?handlers.get(channel):Object.hasOwn(handlers,channel)&&handlers[channel]
      const fn=local||(kind==='invoke'&&ipcMain.handlerFor(channel))
      if(fn)return {value:encode(await fn(event,...decode(args)))}
      if(kind==='send')ipcMain.emit(channel,event,...decode(args))
      else if(!warned.has(channel)){
        warned.add(channel)
        onUnhandled?.(channel)
      }
      return {value:null}
    }catch(e){return {error:e?.message??String(e)}}
  }
  try{await page.exposeBinding('qwenIpc',dispatch)}
  catch(e){close();throw e}
  page.once('close',close)
  return {webContents,emit,close}
}
