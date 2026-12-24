import {HwpDocument} from './rhwp.mjs'
import {image} from './common.mjs'

// Load the edited package in a fresh engine. Never execute a document as
// a page. SVG is decoded as a static image on an offline, empty canvas.
export async function preview(data,needsImage){
  const doc=new HwpDocument(data)
  let src,text
  try{
    const {runs}=JSON.parse(doc.getPageTextLayout(0))
    let last
    text=''
    for(const run of runs){
      if(last&&Math.abs(last.y-run.y)>Math.max(2,run.h/2))text+='\r\n'
      text+=run.text
      last=run
      if(text.length>=1023)break
    }
    text=text.slice(0,1023).replace(/[\ud800-\udbff]$/,'')
    if(needsImage)src=image('svg+xml',doc.renderPageSvg(0))
  }finally{doc.free()}
  if(!src)return {text}
  const {launch}=await import('../../../visual/runtime.mjs')
  let browser
  try{
    browser=(await launch()).browser
    const page=await browser.newPage({offline:true,serviceWorkers:'block'})
    await page.route('**/*',route=>route.abort())
    const png=await page.evaluate(async src=>{
      const img=new Image()
      img.src=src
      await img.decode()
      const canvas=document.createElement('canvas')
      const ratio=1024/Math.max(img.naturalWidth,img.naturalHeight)
      canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio))
      canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio))
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='white'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(img,0,0,canvas.width,canvas.height)
      return canvas.toDataURL('image/png').split(',')[1]
    },src)
    return {text,png:Buffer.from(png,'base64')}
  }catch{
    // An optional thumbnail cannot be a prerequisite for command-line work.
    // Omit the old image and surface the omission to the caller.
    return {text}
  }finally{await browser?.close().catch(()=>{})}
}
