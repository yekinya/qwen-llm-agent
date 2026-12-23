// Run with node plugins/disk/src/sync-style.mjs after editing the shared styles.
// Published reports live outside the project and allow only inline styles.
import {readFileSync,writeFileSync} from 'node:fs'

const report=new URL('../report.html',import.meta.url)
const html=readFileSync(report,'utf8')
const marker=/<style id="shared-ui">[\s\S]*?<\/style>/
if(!marker.test(html))throw Error('Missing shared-ui style in report.html')
const css=['tokens.css','components.css']
  .map(name=>readFileSync(new URL('../../../ui/'+name,import.meta.url),'utf8'))
  .join('\n')
const updated=html.replace(marker,()=>'<style id="shared-ui">\n'+css+'</style>')
if(updated!==html)writeFileSync(report,updated)
