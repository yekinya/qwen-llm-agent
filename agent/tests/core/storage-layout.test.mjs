import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import test from 'node:test'

const agent = fileURLToPath(new URL('../..', import.meta.url))
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen layout ')))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const legacy = join(root, '.qwen-local')
  for (const dir of ['config/projects', '.npm', 'tmp', 'outbox.noindex']) mkdirSync(join(legacy,dir), {recursive:true})
  writeFileSync(join(legacy,'config/projects/session.jsonl'), 'previous conversation\n')
  writeFileSync(join(legacy,'.npm/artifact'), 'cache')
  return root
}
function migrate(root) {
  const result = spawnSync('/usr/bin/python3', ['-IB', join(agent,'core/storage-layout.py'), root], {encoding:'utf8',timeout:10000})
  assert.equal(result.status,0,result.stderr)
}
test('idle layout migration preserves session and cache inodes and is repeatable', {skip: process.platform !== 'darwin'}, t => {
  const root = fixture(t)
  const inode = lstatSync(join(root,'.qwen-local/config/projects/session.jsonl')).ino
  migrate(root)
  migrate(root)
  assert.equal(existsSync(join(root,'.qwen-local')),false)
  assert.equal(lstatSync(join(root,'.agent/cli/config/projects/session.jsonl')).ino,inode)
  assert.equal(readFileSync(join(root,'.agent-local/.npm/artifact'),'utf8'),'cache')
  assert.equal(existsSync(join(root,'.agent/cli/tmp')),false)
})
test('open legacy client keeps its paths until exit while new clients share the same data', {skip: process.platform !== 'darwin'}, async t => {
  const root=fixture(t)
  const old=join(root,'.qwen-local')
  const holder=spawn('/usr/bin/python3',['-IB','-u','-c',[
    'import os,sys', 'fd=os.open(".qwen-local/outbox.noindex",os.O_RDONLY)',
    'print("ready")', 'sys.stdin.readline()',
    'open(".qwen-local/config/continued","w").write("saved")',
    'open(".qwen-local/tmp/from-old","w").write("tmp")'
  ].join('\n')],{cwd:root})
  t.after(()=>holder.kill())
  await once(holder.stdout,'data')
  migrate(root)
  assert.equal(realpathSync(old),join(root,'.agent/cli'))
  migrate(root)
  assert.equal(realpathSync(join(old,'outbox.noindex')),join(root,'.agent-local/outbox.noindex'))
  const closed=once(holder,'close')
  holder.stdin.end('\n')
  assert.equal((await closed)[0],0)
  for(let i=0;i<60 && existsSync(old);i++) await delay(50)
  assert.equal(existsSync(old),false)
  assert.equal(existsSync(join(root,'.agent/cli/tmp')),false)
  assert.equal(readFileSync(join(root,'.agent/cli/config/continued'),'utf8'),'saved')
  assert.equal(readFileSync(join(root,'.agent-local/tmp/from-old'),'utf8'),'tmp')
})

test('migration resumes after a forwarding link was staged but not swapped', {skip: process.platform !== 'darwin'}, t => {
  const root = fixture(t)
  mkdirSync(join(root, '.agent'))
  mkdirSync(join(root, '.agent-local'))
  symlinkSync('.agent/cli', join(root, '.agent/cli'))
  symlinkSync('../../.agent-local/tmp', join(root, '.agent-local/tmp'))
  migrate(root)
  assert.equal(readFileSync(join(root, '.agent/cli/config/projects/session.jsonl'), 'utf8'), 'previous conversation\n')
  assert.ok(lstatSync(join(root, '.agent-local/tmp')).isDirectory())
  assert.equal(existsSync(join(root, '.qwen-local')), false)
})

test('project records keep their contents and directory identity across concurrent clients and restarts', {skip:process.platform !== 'darwin'}, async t => {
  const root = fixture(t)
  const metadata = join(root, '.agent')
  const paths = [['이력.noindex','history.noindex','key-test.json'], ['지식자산','knowledge','note.md']]
  for (const [old,, file] of paths) {
    mkdirSync(join(metadata, old), {recursive:true})
    writeFileSync(join(metadata, old, file), file)
  }
  const original = paths.map(([old]) => lstatSync(join(metadata, old)).ino)
  const holder = spawn('/usr/bin/python3',['-IB','-u','-c',[
    'import os,sys', 'fd=os.open(".agent/이력.noindex", os.O_RDONLY)',
    'print("ready")', 'sys.stdin.readline()', 'open(".agent/지식자산/live.md","w").write("saved")'
  ].join('\n')],{cwd:root})
  t.after(()=>holder.kill())
  await once(holder.stdout,'data')
  migrate(root)
  migrate(root)
  for (const [,next,file] of paths) assert.equal(readFileSync(join(metadata,next,file),'utf8'), file)
  const closed = once(holder,'close')
  holder.stdin.end('\n')
  assert.equal((await closed)[0],0)
  for(let i=0;i<100 && existsSync(join(metadata,paths[0][0]));i++) await delay(50)
  for (const [index,[old,next]] of paths.entries()) {
    assert.equal(existsSync(join(metadata,old)),false)
    assert.equal(lstatSync(join(metadata,next)).ino,original[index])
  }
  migrate(root)
  assert.equal(readFileSync(join(metadata,'knowledge/live.md'),'utf8'),'saved')
})
