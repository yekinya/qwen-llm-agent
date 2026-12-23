import {launch} from './runtime.mjs'
import {pathToFileURL} from 'node:url'

const headers=['출처','항목','값','요약','원문']
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const cell=s=>String(s??'').replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,2048)
export const formats=['pdf','xlsx','csv','json','html','md']
export async function render(format,rows){
  if(!formats.includes(format)||!Array.isArray(rows)||!rows.length||rows.length>150)throw Error()
  const table=[headers,...rows.map(r=>[r.source,r.title,r.value,r.summary,r.url].map(cell))]
  if(format==='json')return Buffer.from(JSON.stringify(table.slice(1).map(v=>Object.fromEntries(headers.map((h,i)=>[h,v[i]]))),null,2))
  if(format==='xlsx'){
    const {default:excel}=await import('write-excel-file/node')
    const data=table.map((r,i)=>r.map(v=>({type:String,value:v,...(i?{}:{fontWeight:'bold',color:'#FFFFFF',backgroundColor:'#273C62'})})))
    return excel(data,{columns:[16,54,19,45,65].map(width=>({width}))}).toBuffer()
  }
  if(format==='csv')return Buffer.from('\ufeff'+table.map(r=>r.map(v=>
    '"'+(/^[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"').join(',')).join('\r\n'))
  if(format==='md')return Buffer.from([table[0],headers.map(()=>'---'),...table.slice(1)].map(r=>
    '| '+r.map(s=>escape(s).replace(/[\\|\[\]!*_`~]/g,'\\$&')).join(' | ')+' |').join('\n'))
  const active=headers.map((_,i)=>i).filter(i=>table.slice(1).some(r=>r[i]))
  const link=v=>{
    try{
      const url=new URL(v)
      if(url.protocol==='https:'&&!url.username&&!url.password)
        return '<a target="_blank" rel="noopener noreferrer" href="'+escape(url.href)+'">'+escape(url.hostname)+' ↗</a>'
    }catch{}
    return escape(v)
  }
  const html=`<!doctype html><html lang="ko"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>자료 보기</title>
    <style>@page{size:A4 landscape;margin:14mm}
    *{box-sizing:border-box}body{background:#f3f6fa;color:#172b43;font:15px/1.65 system-ui,sans-serif;margin:0}
    main{width:min(1180px,93%);margin:5vh auto}header{display:flex;align-items:baseline;gap:18px;margin-bottom:20px}
    h1{font-size:27px;letter-spacing:-.04em;margin:0}small{font-size:14px;color:#386466}
    section{overflow:auto;border:1px solid #dae3eb;border-radius:9px;background:white}
    table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:15px 18px;overflow-wrap:anywhere}
    td{border-top:1px solid #e3e9f0}tr{break-inside:avoid}th{color:#314964;background:#e6edf5;font-size:14px;white-space:nowrap}
    .c0{width:12%;color:#455e76}.c1{font-weight:600;min-width:170px}.c2{font-variant-numeric:tabular-nums;min-width:105px}
    .c3{color:#516479}.c4{font-size:13px}a{color:#076960;text-underline-offset:4px}
    @media print{body{background:white;font-size:11px}main{margin:0;width:100%}section{overflow:visible}
      td,th{padding:9px}a:after{display:block;content:attr(href);font-size:9px}}
    </style><body><main><header><h1>자료 보기</h1><small>${rows.length}개 항목</small></header>
    <section><table><thead><tr>${active.map(i=>'<th scope="col">'+headers[i]+'</th>').join('')}</tr></thead>
    <tbody>${table.slice(1).map(r=>'<tr>'+active.map(i=>'<td class="c'+i+'">'+(i===4?link(r[i]):escape(r[i]))+'</td>').join('')+'</tr>').join('')}</tbody>
    </table></section></main></body></html>`
  if(format==='html')return Buffer.from(html)
  const {browser}=await launch()
  try{
    const page=await browser.newPage({javaScriptEnabled:false,offline:true})
    await page.setContent(html)
    return await page.pdf({preferCSSPageSize:true,printBackground:true})
  }finally{await browser.close()}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    let raw=''
    for await(const c of process.stdin.setEncoding('utf8'))raw+=c
    const {format,rows}=JSON.parse(raw)
    process.stdout.write(await render(format,rows))
  }catch{process.exitCode=1}
}
