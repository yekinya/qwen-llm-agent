import {launch} from '../../../visual/runtime.mjs'
import {check} from './common.mjs'

// The legacy Office preview already produces a searchable PDF in memory.
// Use that conversion directly instead of rasterizing the preview.
export const printWordPDF=docx=>printOfficePDF(docx,'docx')
export async function printOfficePDF(data,ext){
  check(ext==='docx'||ext==='pptx','문서 형식을 확인하세요.')
  const {convert}=await import('./convert.mjs')
  const {pdf}=await import('./pdf.mjs')
  const bytes=Buffer.from((await convert(data,ext,['pdf'])).pdf)
  check(bytes.length<=32*1024*1024,'PDF 크기 제한을 초과했습니다.')
  const preview=pdf(bytes,true)
  try{return {bytes,count:preview.count}}finally{preview.close()}
}

// Keep the SVG in an image context. Chromium can print its glyphs and
// vectors without giving the document access to the print page's DOM.
export async function printPDF(doc){
  check(doc.printPage,'HWP 또는 HWPX 문서를 선택하세요.')
  const {browser}=await launch()
  try{
    const page=await browser.newPage({offline:true,serviceWorkers:'block'})
    await page.route('**/*',route=>route.abort())
    await page.setContent(`<!doctype html><html lang="ko"><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
      <style>body{margin:0}img{display:block;break-after:page}img:last-child{break-after:auto}</style><body>`)
    for(let n=0;n<doc.count;n++){
      const {src,width,height}=doc.printPage(n)
      check(src.startsWith('data:image/svg+xml;base64,')&&[width,height].every(v=>Number.isFinite(v)&&v>0),
        (n+1)+'쪽의 이미지와 용지 크기를 확인하세요.')
      await page.evaluate(async({n,src,width,height})=>{
        const style=document.createElement('style')
        style.textContent='@page sheet'+n+'{size:'+width+'px '+height+'px;margin:0}'
        document.head.append(style)
        const img=new Image()
        img.style.cssText='width:'+width+'px;height:'+height+'px;page:sheet'+n
        img.src=src
        document.body.append(img)
        await img.decode()
      },{n,src,width,height}).catch(e=>{throw Error((n+1)+'쪽을 인쇄용으로 표시하지 못했습니다.',{cause:e})})
    }
    const bytes=await page.pdf({preferCSSPageSize:true,printBackground:true,timeout:60000})
    check(bytes.length<=32*1024*1024,'변환된 PDF가 문서 뷰어의 32MB 제한을 넘었습니다.')
    return bytes
  }finally{await browser.close()}
}
