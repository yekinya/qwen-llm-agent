import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync, readlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../bin/qwen-local-cli.sh', import.meta.url))
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen merge ')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args) => execFileSync(cli, ['--workspace',root,...args], {encoding:'utf8'}).trim()
  const create = type => run('-w','test','--tree-type',type,'--prepare-only')
  const merge = () => run('--merge-tree','test')
  return {root, create, merge}
}

test('local snapshot merges independent edits, renamed subtrees, links and binary files incrementally', {skip:process.platform !== 'darwin'}, t => {
  const {root, create, merge} = fixture(t)
  const text = 'first\ntwo\nthree\nfour\nlast\n'
  writeFileSync(join(root,'page'),text)
  mkdirSync(join(root,'old dir'))
  writeFileSync(join(root,'old dir','nested'),'before')
  const work = create('local')
  assert.equal(existsSync(join(work,'.git')),false)
  writeFileSync(join(root,'page'),text.replace('first','MAIN'))
  writeFileSync(join(work,'page'),text.replace('last','TREE'))
  renameSync(join(work,'old dir'),join(work,'새 폴더'))
  writeFileSync(join(work,'새 폴더','binary'), Buffer.from([0,255]))
  symlinkSync('page',join(work,'link'))
  assert.match(merge(),/병합 완료/)
  assert.equal(readFileSync(join(root,'page'),'utf8'),'MAIN\ntwo\nthree\nfour\nTREE\n')
  assert.equal(existsSync(join(root,'old dir')),false)
  assert.equal(readFileSync(join(root,'새 폴더','nested'),'utf8'),'before')
  assert.deepEqual(readFileSync(join(root,'새 폴더','binary')),Buffer.from([0,255]))
  assert.equal(readlinkSync(join(root,'link')),'page')
  assert.match(merge(),/0개 경로/)
  writeFileSync(join(work,'page'),text.replace('last','AGAIN'))
  merge()
  assert.match(readFileSync(join(root,'page'),'utf8'),/MAIN[\s\S]+AGAIN/)
})

test('overlapping changes leave the batch intact and merge can be retried', {skip:process.platform !== 'darwin'}, t => {
  const {root, create, merge} = fixture(t)
  writeFileSync(join(root,'z'),'base\n')
  const work = create('local')
  writeFileSync(join(work,'a'),'new')
  writeFileSync(join(root,'z'),'main\n')
  writeFileSync(join(work,'z'),'tree\n')
  const failed = spawnSync(cli,['--workspace',root,'--merge-tree','test'],{encoding:'utf8'})
  assert.notEqual(failed.status,0)
  assert.match(failed.stderr,/충돌[\s\S]+z/)
  assert.equal(existsSync(join(root,'a')),false)
  assert.equal(readFileSync(join(root,'z'),'utf8'),'main\n')
  writeFileSync(join(work,'z'),'main\n')
  merge()
  assert.equal(readFileSync(join(root,'a'),'utf8'),'new')
})

test('git mode copies the working directory, including uncommitted and untracked files', {skip:process.platform !== 'darwin'}, t => {
  const {root, create} = fixture(t)
  const git = (...args) => execFileSync('git',['-C',root,...args],{encoding:'utf8'})
  git('init','-q')
  writeFileSync(join(root,'tracked'),'old')
  writeFileSync(join(root,'removed'),'old')
  git('add','.')
  git('-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','initial')
  rmSync(join(root,'removed'))
  writeFileSync(join(root,'tracked'),'dirty')
  writeFileSync(join(root,'untracked'),'new')
  const work=create('git')
  assert.equal(readFileSync(join(work,'tracked'),'utf8'),'dirty')
  assert.equal(readFileSync(join(work,'untracked'),'utf8'),'new')
  assert.equal(existsSync(join(work,'removed')),false)
  assert.equal(execFileSync('git',['-C',work,'branch','--show-current'],{encoding:'utf8'}).trim(),'agent/test')
})

test('case-only renames retain the requested spelling on macOS', {skip:process.platform !== 'darwin'}, t => {
  const {root, create, merge}=fixture(t)
  writeFileSync(join(root,'title.txt'),'title')
  const work=create('local')
  renameSync(join(work,'title.txt'),join(work,'Title.txt'))
  merge()
  assert.ok(readdirSync(root).includes('Title.txt'))
  assert.ok(!readdirSync(root).includes('title.txt'))
  assert.match(merge(),/0개 경로/)
})
