import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const agent = fileURLToPath(new URL('../..', import.meta.url))
const options = {skip: process.platform !== 'darwin', timeout: 60000}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'qwen-meter-'))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  return root
}
function cli(cwd, ...args) {
  const r = spawnSync(join(agent, 'bin/qwen'), args, {cwd, encoding:'utf8', timeout:20000})
  assert.equal(r.status, 0, r.stderr || r.error?.message)
  return r.stdout.trim()
}

test('usage calendar, duplicate tool blocks, worker replies, legacy data and partial concurrent appends', t => {
  const root = fixture(t)
  const old = join(root, '.agent/cli/config/projects/test')
  const worker = join(old,'session/subagents')
  const receiptDir = join(root,'.agent/worktree/feature/work/.agent/cli/usage.noindex')
  mkdirSync(worker,{recursive:true}); mkdirSync(receiptDir,{recursive:true})
  const at = new Date().toISOString()
  const line = o => JSON.stringify(o)+'\n'
  const reply = (id,i,o) => line({type:'assistant',timestamp:at,message:{id,model:'qwen4',usage:{input_tokens:i,output_tokens:o}}})
  writeFileSync(join(old,'session.jsonl'),reply('msg_main',100,8)+reply('msg_main',100,9)+reply('msg_qwen4_new',900,600))
  writeFileSync(join(worker,'agent.jsonl'),reply('msg_worker',40,5))
  const file=join(receiptDir,'test.jsonl')
  const receipt = (id,input,output) => line({id,at,input,output})
  const next=receipt('msg_qwen4_later',1,2)
  writeFileSync(file,receipt('msg_qwen4_new',70,21)+receipt('msg_qwen4_abort',null,null)+next.slice(0,-1))
  const run = mode => {
    const r=spawnSync('/usr/bin/python3',['-IB',join(agent,'core/usage.py'),root,mode],{encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return r.stdout.trim().split('\n')
  }
  assert.match(run('summary')[2], /210 \/ 35 \/ 245 · 1$/)
  appendFileSync(file,'\n')
  for (const [mode,count] of [['hour',24],['day',7],['week',8]]) {
    const rows=run(mode)
    assert.equal(rows.length,2+count)
    assert.match(rows[2],/211 \/ 37 \/ 248 · 1$/)
  }
  assert.match(run('summary')[2],/211 \/ 37 \/ 248 · 1$/)
})

test('installed CLI exposes local usage and rejects unavailable commands and explicit unsupported tools', options, t=>{
  const root=fixture(t)
  const list=cli(root,'--tools','default','-p','/routes')
  assert.match(list,/Commands:.*\busage\b/)
  assert.match(list,/Commands:.*\bloop\b/)
  assert.doesNotMatch(list,/WebSearch|WebFetch|claude-api|install-github-app|upgrade|remote-control/)
  assert.doesNotMatch(cli(root,'--tools','WebSearch,WebFetch','-p','/coding').split('현재 도구 · ').at(-1),/WebSearch|WebFetch/)
  assert.match(cli(root,'-p','/upgrade'),/등록되지 않은 명령 또는 스킬/)
  for (const cmd of ['/usage','/stats','토큰 사용량']) assert.match(cli(root,'-p',cmd),/이번 주 · 0 \/ 0 \/ 0/)
  assert.match(cli(root,'-p','/usage invalid'),/사용법/)
})
