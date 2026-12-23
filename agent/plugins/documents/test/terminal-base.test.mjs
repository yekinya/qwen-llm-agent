// A second terminal request goes on from the latest kept version, like
// opening the document by its ID, instead of from the untouched input file.
import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {saveCopy,sourceRevision} from '../src/versions.mjs'
import {findDocument,libraryOf} from '../src/library.mjs'
import {latestVersion} from '../gate/headless.mjs'

test('터미널 AI 요청은 최신 보관 버전에서 이어 가고, 바뀐 보관본은 거부한다',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-base-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const path=join(root,'계획.docx')
  writeFileSync(path,'original')
  assert.equal(await latestVersion(root,path),null,'버전이 없으면 입력 파일 그대로')
  for(const body of ['first edit','second edit'])
    await saveCopy(root,path,'docx',Buffer.from(body),{expected:sourceRevision(root,path)})
  const base=await latestVersion(root,path)
  assert.equal(base.version,2)
  assert.equal(base.bytes.toString(),'second edit')
  assert.equal(readFileSync(path,'utf8'),'original','입력 파일은 그대로')
  const kept=join(libraryOf(root),findDocument(root,'계획.docx').versions.at(-1).file)
  writeFileSync(kept,'tampered')
  await assert.rejects(latestVersion(root,path),/보관된 문서가 달라졌습니다/)
})
