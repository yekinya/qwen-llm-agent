import {visibleBrowser} from './runtime.mjs'
let browser
try{
  let raw=''
  for await (const c of process.stdin.setEncoding('utf8')) raw+=c
  const {url}=JSON.parse(raw)
  browser=await visibleBrowser()
  const page=await browser.newPage({acceptDownloads:false,serviceWorkers:'block'})
  const response=await page.goto(url,{waitUntil:'commit',timeout:11000})
  if(!response?.ok())throw Error()
  process.stdout.write('ok\n')
  process.stdout.end()
  await new Promise(resolve=>{page.once('close',resolve);browser.once('disconnected',resolve)})
}catch{process.exitCode=1}finally{await browser?.close()}
