import {EventEmitter} from 'node:events'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const plugin=fileURLToPath(new URL('../../',import.meta.url))
const noop=()=>{}
const ready=async()=>{}
const invokes=new Map()

export const ipcMain=Object.assign(new EventEmitter(),{
  handle(channel,fn){
    if(invokes.has(channel))throw Error('IPC handler already registered: '+channel)
    invokes.set(channel,fn)
  },
  handleOnce(channel,fn){
    this.handle(channel,(...args)=>{
      invokes.delete(channel)
      return fn(...args)
    })
  },
  removeHandler(channel){invokes.delete(channel)},
  handlerFor:channel=>invokes.get(channel),
  handlerNames:()=>[...invokes.keys()],
})

export const app={
  getPath(name){
    if(!/^[a-zA-Z0-9_-]+$/.test(name))throw Error('Invalid app path: '+name)
    const path=join(plugin,'.local','ieum-data',name)
    mkdirSync(path,{recursive:true})
    return path
  },
  // IeumOffice locates shared template fonts two directories above the app.
  getAppPath:()=>join(plugin,'.local','ieum-cli','apps','shell'),
  getVersion:()=>'0.1.0',getLocale:()=>'ko',getSystemLocale:()=>'ko',isPackaged:false,
  isReady:()=>true,whenReady:ready,on:ready,once:ready,quit:noop,exit:noop,setPath:noop,
  requestSingleInstanceLock:()=>true,commandLine:{appendSwitch:noop},dock:{hide:noop,show:ready,setIcon:noop},
  getAppMetrics:()=>[],getGPUFeatureStatus:()=>({}),
}
// Custom schemes the app's main code serves (genoffice-slide-media for slide
// pictures). The window host answers those requests with these handlers.
const schemes=new Map()
export const protocolHandler=scheme=>schemes.get(scheme)
export const protocol={registerSchemesAsPrivileged:noop,handle:(scheme,fn)=>{schemes.set(scheme,fn)},
  unhandle:scheme=>{schemes.delete(scheme)},isProtocolHandled:async scheme=>schemes.has(scheme)}
const defaultSession={
  protocol,setDisplayMediaRequestHandler:noop,setPermissionRequestHandler:noop,setPermissionCheckHandler:noop,
  availableSpellCheckerLanguages:[],getSpellCheckerLanguages:()=>[],setSpellCheckerLanguages:noop,
  addWordToSpellCheckerDictionary:()=>false,resolveProxy:async()=>'DIRECT',
}
export const session={defaultSession,fromPartition:()=>defaultSession}
export const desktopCapturer={getSources:async()=>[]}

let nextId=1
const windows=new Map()
function contents(){
  return Object.assign(new EventEmitter(),{
    id:nextId++,session:defaultSession,isDestroyed:()=>false,send:noop,setWindowOpenHandler:noop,
    getURL:()=>'',focus:noop,cut:noop,copy:noop,paste:noop,loadURL:ready,
  })
}
export class BrowserWindow extends EventEmitter{
  constructor(){
    super()
    this.webContents=contents()
    this.id=this.webContents.id
    this.webContents.isDestroyed=()=>this.isDestroyed()
    windows.set(this.id,this)
  }
  static fromId(id){return windows.get(id)??null}
  static fromWebContents(wc){return windows.get(wc?.id)??null}
  static getAllWindows(){return [...windows.values()]}
  static getFocusedWindow(){return this.getAllWindows().at(-1)??null}
  isDestroyed(){return !windows.has(this.id)}
  isFocused(){return BrowserWindow.getFocusedWindow()===this}
  getBounds(){return {...area}}
  close(){
    if(!windows.delete(this.id))return
    this.emit('close',{preventDefault:noop})
    this.webContents.emit('destroyed')
    this.emit('closed')
  }
}
export const webContents={
  fromId:id=>windows.get(id)?.webContents??null,
  getAllWebContents:()=>BrowserWindow.getAllWindows().map(w=>w.webContents),
}
export class WebContentsView{
  webContents=contents()
  setBounds(){}
  setVisible(){}
}

export const dialog={
  showOpenDialog:async()=>({canceled:true,filePaths:[]}),
  showSaveDialog:async()=>({canceled:true}),
  showMessageBox:async(...args)=>({response:args.at(-1)?.cancelId??0}),showErrorBox:noop,
}
const blocked=async()=>{throw Error('blocked')}
const offline=()=>{throw Error('network blocked')}
export const shell={openExternal:blocked,openPath:blocked,showItemInFolder:noop}
export const net={fetch:offline,request:offline}
export const nativeTheme=Object.assign(new EventEmitter(),{shouldUseDarkColors:false,themeSource:'light'})

function image(data=[]){
  const bytes=Buffer.from(data)
  const png=bytes.length>=24&&bytes.toString('ascii',1,4)==='PNG'
  return {
    toPNG:()=>Buffer.from(bytes),isEmpty:()=>!bytes.length,
    getSize:()=>({width:png?bytes.readUInt32BE(16):0,height:png?bytes.readUInt32BE(20):0}),
  }
}
export const nativeImage={createFromBuffer:image,createEmpty:()=>image(),createFromPath:()=>image(),createThumbnailFromPath:async()=>image()}
let clip={}
const formats=new Map()
export const clipboard={
  clear(){clip={};formats.clear()},
  write(data){clipboard.clear();clip={...data}},
  writeText:text=>clipboard.write({text}),readText:()=>clip.text??'',
  writeHTML:html=>clipboard.write({html}),readHTML:()=>clip.html??'',
  writeImage:image=>clipboard.write({image}),readImage:()=>clip.image??image(),
  writeBuffer(format,data){formats.set(format,Buffer.from(data))},
  readBuffer:format=>Buffer.from(formats.get(format)??[]),
  availableFormats:()=>[...formats.keys(),...['text','html','image'].filter(k=>k in clip)
    .map(k=>({text:'text/plain',html:'text/html',image:'image/png'})[k])],
}

const area={x:0,y:0,width:1440,height:900}
const display={id:1,scaleFactor:1,bounds:area,workArea:area,size:area,workAreaSize:area}
export const screen={getPrimaryDisplay:()=>display,getAllDisplays:()=>[display],getDisplayMatching:()=>display}
export class Menu{
  static buildFromTemplate(){return new Menu()}
  static setApplicationMenu(){}
  static getApplicationMenu(){return null}
  append(){}
  popup(){}
}
export class MenuItem{}
export const powerSaveBlocker={start:()=>0,stop:noop,isStarted:()=>false}

export default {ipcMain,BrowserWindow,webContents,WebContentsView,app,dialog,shell,net,nativeTheme,
  clipboard,nativeImage,screen,Menu,MenuItem,session,protocol,desktopCapturer,powerSaveBlocker}
