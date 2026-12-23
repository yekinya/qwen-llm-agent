// Runs inside the editor frame (rhwp-studio). It replaces the studio's menu bar and icon
// toolbar with a ribbon laid out like the current Hangul word processor, keeps the
// studio's format bar (style, font, size, colors) under it, and switches the editor
// between reading (no changes possible; AI and marks only) and editing.
// Every ribbon button goes through the studio's own command dispatcher, the same path
// its menus and shortcuts use, so the studio's dialogs and checks apply unchanged.
import {TABS,ICONS} from './ribbon-spec.js'
import {ICON_SVG} from './icons.js'
import {pageElements,writeHwp} from './document.js'

const NS='http://www.w3.org/2000/svg'
const el=(tag,props={},...children)=>{
  const n=document.createElement(tag)
  for(const [k,v] of Object.entries(props)){
    if(k==='class')n.className=v
    else if(k==='dataset')Object.assign(n.dataset,v)
    else if(k.startsWith('on'))n.addEventListener(k.slice(2),v)
    else if(v!==undefined&&v!==null&&v!==false)n.setAttribute(k,v===true?'':v)
  }
  n.append(...children.filter(c=>c!=null))
  return n
}
function icon(key){
  const svg=document.createElementNS(NS,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.classList.add('q-icon')
  // the drawing comes from the generated icon module, not from the document
  svg.innerHTML=ICON_SVG[ICONS[key]]??''
  return svg
}

let automation=null
let mode='read'
let active='edit'
const host=action=>{try{parent.qwenHost?.(action)}catch{}}

// ---------- read-only guard ----------
const NAV=new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Escape','Tab','Shift','Control','Alt','Meta','CapsLock'])
function guard(e){
  if(mode!=='read')return
  if(e.type==='keydown'){
    const k=e.key.toLowerCase()
    if(NAV.has(e.key))return
    if((e.metaKey||e.ctrlKey)&&['c','a','s','f','=','-','0','+'].includes(k))return
    e.preventDefault();e.stopImmediatePropagation()
    hint()
    return
  }
  if(e.type==='dblclick'||e.type==='contextmenu'){e.preventDefault();e.stopImmediatePropagation();return}
  e.preventDefault();e.stopImmediatePropagation()
  hint()
}
for(const type of ['keydown','beforeinput','paste','cut','drop','dblclick','contextmenu','compositionstart'])
  window.addEventListener(type,guard,true)
let hintAt=0
function hint(){
  if(Date.now()-hintAt<4000)return
  hintAt=Date.now()
  host('read-only-hint')
}
function lockInputs(){
  for(const t of document.querySelectorAll('textarea,[contenteditable]')){
    if(t.closest('.dialog-wrap,.modal-overlay,#q-ribbon'))continue
    if(t.tagName==='TEXTAREA')t.readOnly=mode==='read'
  }
}

// ---------- ribbon ----------
const buttons=[]
function button(item){
  const size=item.size??(item.compact?'compact':'small')
  const node=el('button',{type:'button',class:'q-btn q-'+size+(item.menu?' q-has-menu':''),title:item.label+(item.key?' ('+item.key+')':''),
    'aria-label':item.label,dataset:{cmd:item.cmd??'',host:item.host??''}},
    icon(item.icon),size==='compact'?null:el('span',{class:'q-label'},item.label,item.menu?el('span',{class:'q-caret'},' ▾'):null))
  node.addEventListener('mousedown',e=>e.preventDefault()) // keep the caret in the document
  node.addEventListener('click',()=>run(item,node))
  buttons.push({node,item})
  return node
}
function group(spec){
  const large=spec.items.filter(i=>i.size==='large')
  const small=spec.items.filter(i=>i.size!=='large'&&!i.compact)
  const compact=spec.items.filter(i=>i.compact)
  const body=el('div',{class:'q-group-body'})
  for(const i of large)body.append(button(i))
  for(let k=0;k<small.length;k+=3)body.append(el('div',{class:'q-stack'},...small.slice(k,k+3).map(button)))
  if(compact.length){
    const rows=compact.length>8?3:2,per=Math.ceil(compact.length/rows)
    const grid=el('div',{class:'q-compact'})
    for(let k=0;k<compact.length;k+=per)grid.append(el('div',{class:'q-row'},...compact.slice(k,k+per).map(button)))
    body.append(grid)
  }
  return el('div',{class:'q-group',role:'group','aria-label':spec.label},body,el('div',{class:'q-group-label'},spec.label))
}
function build(){
  const tabs=el('div',{class:'q-tabs',role:'tablist'})
  const panels=el('div',{class:'q-panels'})
  for(const tab of TABS){
    const t=el('button',{type:'button',role:'tab',class:'q-tab'+(tab.context?' q-context':''),dataset:{tab:tab.id},hidden:!!tab.context},tab.label)
    t.addEventListener('mousedown',e=>e.preventDefault())
    t.addEventListener('click',()=>select(tab.id))
    tabs.append(t)
    const panel=el('div',{class:'q-panel',role:'tabpanel',dataset:{tab:tab.id},hidden:true})
    tab.groups.forEach((g,i)=>{if(i)panel.append(el('span',{class:'q-sep'}));panel.append(group(g))})
    panels.append(panel)
  }
  const fold=el('button',{type:'button',class:'q-fold',title:'편집 마치기 (읽기 모드로)','aria-label':'편집 마치기'},'읽기 모드 ⌃')
  fold.addEventListener('click',()=>host('read'))
  tabs.append(el('span',{class:'q-spacer'}),fold)
  const ribbon=el('div',{id:'q-ribbon',hidden:true},tabs,panels)
  const root=document.getElementById('studio-root')
  root.insertBefore(ribbon,root.firstChild)
  return ribbon
}
function select(id){
  active=id
  for(const t of document.querySelectorAll('.q-tab'))t.setAttribute('aria-selected',String(t.dataset.tab===id))
  for(const p of document.querySelectorAll('.q-panel'))p.hidden=p.dataset.tab!==id
  refresh()
}

// A picker the studio opens in the middle of the page goes under the button that asked for it.
function placePopup(before,anchor){
  requestAnimationFrame(()=>{
    for(const n of document.body.children){
      if(before.has(n)||!(n instanceof HTMLElement))continue
      if(n.style.position==='fixed'&&n.style.transform.includes('translate(-50%')&&!n.classList.contains('modal-overlay')){
        const r=anchor.getBoundingClientRect()
        n.style.transform='none'
        n.style.left=Math.min(r.left,window.innerWidth-n.offsetWidth-6)+'px'
        n.style.top=r.bottom+4+'px'
      }
    }
  })
}
async function run(item,node){
  if(item.host)return host(item.host)
  if(!automation)return
  if(mode==='read')return hint()
  const before=new Set(document.body.children)
  try{
    const result=automation.execute(item.cmd,{},{allowDialog:true})
    placePopup(before,node)
    if(result&&result.ok===false&&result.reason&&result.reason!=='needs-dialog')host('notice:'+item.label+' · 지금은 쓸 수 없습니다')
  }catch(e){host('notice:'+item.label+' · '+(e.message||'실행하지 못했습니다'))}
  setTimeout(refresh,60)
}

let lastContext=''
function refresh(){
  if(!automation||mode!=='edit')return
  let ctx
  try{ctx=automation.getContext()}catch{return}
  const inTable=!!ctx.inTable||!!ctx.inTableObjectSelection
  const inPicture=!!ctx.inPictureObjectSelection
  const key=inTable+'/'+inPicture
  if(key!==lastContext){
    lastContext=key
    for(const t of document.querySelectorAll('.q-tab.q-context')){
      t.hidden=!(t.dataset.tab==='table'?inTable:inPicture)
      if(t.hidden&&active===t.dataset.tab)select('edit')
    }
  }
  const visible=document.querySelector(`.q-panel[data-tab="${active}"]`)
  for(const {node,item} of buttons){
    if(!item.cmd||!visible?.contains(node))continue
    let ok=true
    try{ok=automation.isEnabled(item.cmd)}catch{ok=false}
    node.disabled=!ok
  }
}

// ---------- mode ----------
function setMode(next){
  mode=next==='edit'?'edit':'read'
  const root=document.getElementById('studio-root')
  root.classList.toggle('q-read',mode==='read')
  root.classList.toggle('q-edit',mode==='edit')
  document.getElementById('q-ribbon').hidden=mode!=='edit'
  lockInputs()
  if(mode==='edit')select(active)
  // the page's size changed: the studio's viewport follows the window
  window.dispatchEvent(new Event('resize'))
  return mode
}

async function start(){
  for(let i=0;i<400&&!window.rhwpStudio?.automation;i++)await new Promise(r=>setTimeout(r,25))
  automation=window.rhwpStudio?.automation??null
  const root=document.getElementById('studio-root')
  root.classList.add('q-shell')
  build()
  setMode('read')
  for(const type of ['mouseup','keyup'])window.addEventListener(type,()=>setTimeout(refresh,30),true)
  setInterval(refresh,700)
  new MutationObserver(lockInputs).observe(document.body,{childList:true,subtree:true})
}
window.qwenShell={setMode,get mode(){return mode},select,refresh,pageElements,writeHwp,
  // for tests and the host: what the ribbon offers now
  state:()=>({mode,tab:active,tabs:[...document.querySelectorAll('.q-tab')].filter(t=>!t.hidden).map(t=>t.textContent),
    disabled:buttons.filter(b=>b.node.disabled&&document.querySelector(`.q-panel[data-tab="${active}"]`)?.contains(b.node)).map(b=>b.item.label)})}
start()
