// Produce an offline review page without a web server or native APIs.
import {build} from '../.local/velo/node_modules/vite/dist/node/index.js'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {previewConfig} from './vite.config.mjs'

export const scenes=['contacts','contacts-dark','contacts-edit','contacts-search','contacts-import',
  'calendar-week','calendar-month','calendar-year','calendar-day','calendar-week-dark','calendar-event',
  ...['calendar-popover','calendar-create','calendar-month-more','calendar-day-detail','calendar-week-narrow','calendar-quick']
    .flatMap(name=>[name,name+'-dark']),
  ...['settings-general','settings-accounts','settings-rules'].flatMap(name=>[name,name+'-dark']),
  'compose-new','compose-reply','compose-format','compose-dark',
  'ai-panel','ai-panel-dark',
  'empty','inbox','inbox-dark','folder','search','syncing',
  ...['reader-html','reader-thread','reader-attachments','quicklook',
    'reader-invite','reader-invite-accepted','reader-invite-cancel','reader-dates'].flatMap(name=>[name,name+'-dark'])]

const titles={mail:'메일',calendar:'캘린더',contacts:'연락처'}
export function appFor(scene){
  if(scene==='contacts'||scene.startsWith('contacts-'))return 'contacts'
  return scene.startsWith('calendar-')?'calendar':'mail'
}

async function buildApp(app){
  const config=previewConfig(app)
  const dir=resolve(config.root,'../.local/preview')
  await mkdir(dir,{recursive:true})
  const result=await build({...config,logLevel:'error',build:{write:false,cssCodeSplit:false,
    rollupOptions:{output:{inlineDynamicImports:true}}}})
  const script=result.output.find(x=>x.type==='chunk').code
  const css=result.output.find(x=>x.fileName.endsWith('.css')).source
  const content='<!doctype html><html lang="ko"><meta charset="utf-8"><title>'+titles[app]+'</title><style>'+css+
    '</style><div id="root"></div><script>'+script.replace(/<\/script/gi,'<\\/script')+'</script></html>'
  const page=resolve(dir,app==='mail'?'index.html':'index-'+app+'.html')
  await writeFile(page,content)
  for(const scene of scenes){
    if(appFor(scene)!==app)continue
    // Force just the media query in standalone review copies. Screenshots use
    // the original index and Playwright's emulated color scheme.
    const dark=scene.endsWith('-dark')
    const review=content.replace('<html lang="ko">','<html lang="ko" data-scene="'+scene+'">')
      .replace(/@media\s*\(prefers-color-scheme:\s*dark\)/g,dark?'@media all':'@media not all')
      .replace('color-scheme:light dark','color-scheme:'+(dark?'dark':'light'))
    await writeFile(resolve(dir,scene+'.html'),review)
  }
  return page
}

export async function bundle(){
  const pages={}
  for(const app of Object.keys(titles))pages[app]=await buildApp(app)
  return pages
}
