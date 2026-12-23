import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {buildLaunchers,bundleConfig} from '../launchers.mjs'

const apps=[['mail','메일','Mailbox'],['contacts','연락처','Contacts'],['calendar','캘린더','Calendar']]

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'런처 테스트 '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}

for(const [kind,title,bundle] of apps){
  for(const profile of ['default','test']){
    test(`${title} ${profile} 번들 이름과 식별자, 실행 파일이 독립적이다`,()=>{
      const {config,binary,output}=bundleConfig(kind,profile)
      const testProfile=profile==='test'
      assert.equal(config.identifier,'com.qwen.local'+kind+(testProfile?'.test':''))
      assert.equal(config.productName,title+(testProfile?' 테스트':''))
      assert.equal(binary,bundle.toLowerCase())
      assert.equal(output,bundle+(testProfile?'Test':'')+'.app')
      if(kind!=='mail')assert.deepEqual(config.plugins['deep-link'].desktop.schemes,[])
      const metadata=execFileSync(process.execPath,[join(import.meta.dirname,'../launchers.mjs'),profile,kind,'config'],{encoding:'utf8'})
      assert.deepEqual(JSON.parse(metadata),config)
    })
  }
}

test('macOS는 다른 앱의 창을 여는 중간 런처를 만들지 않는다',t=>{
  const dir=fixture(t)
  for(const profile of ['default','test'])buildLaunchers(dir,profile,'darwin')
  assert.deepEqual(readdirSync(dir),[])
})

test('Linux 실행 항목은 공백이 있는 경로에서도 각 앱의 실행 파일과 아이콘을 쓴다',t=>{
  const dir=fixture(t)
  buildLaunchers(dir,'default','linux',(kind,size)=>join(dir,kind,size+'.png'))
  for(const [kind,name,bundle] of apps){
    const file=join(dir,kind+'.desktop')
    const lines=readFileSync(file,'utf8').split('\n')
    assert.ok(lines.includes('Name='+name))
    assert.ok(lines.includes(`Exec="${join(dir,bundle.toLowerCase())}"`))
    assert.ok(lines.includes('Icon='+join(dir,kind,'256.png')))
    assert.ok(statSync(file).mode&0o100)
  }
})
