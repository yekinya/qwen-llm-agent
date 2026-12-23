import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const launcher = fileURLToPath(new URL('../../bin/qwen-local-cli.sh', import.meta.url))

test('the main prompt creates a live worktree and appends subsequent work to the same session', {skip:process.platform !== 'darwin',timeout:45000}, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'qwen-live-test-')))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const cli = prompt => execFileSync(launcher,['--workspace',root,'-p',prompt],{encoding:'utf8',timeout:15000}).trim()
  mkdirSync(join(root,'.claude'))
  // A normal user hook consumes these test inputs locally. This exercises the
  // terminal inbox without involving model latency or changing project files.
  writeFileSync(join(root,'accept.py'), [
    'from pathlib import Path','import json, sys','prompt = json.load(sys.stdin)["prompt"]',
    'if Path.cwd().name == "work":',
    '    with Path("received").open("a") as out: out.write(prompt + "\\n")',
    '    sys.exit(2)',
  ].join('\n'))
  writeFileSync(join(root,'.claude/settings.json'),JSON.stringify({hooks:{UserPromptSubmit:[
    {hooks:[{type:'command',command:'python3 -IB accept.py'}]},
  ]}}))
  const started = cli('이건 워크트리로 작업해줘: first')
  const id = started.match(/^(wt-[0-9a-f]{8}) ·/)?.[1]
  assert.ok(id,started)
  const version=join(root,'.agent/worktree',id)
  const token='qwen-'+createHash('sha256').update(version).digest('hex').slice(0,20)
  t.after(() => spawnSync('/usr/bin/screen',['-S',token,'-X','quit']))
  assert.match(cli(id+' 워크트리에 second 작업을 추가해줘'),/작업 대기열에 등록/)
  const info=cli('/threads')
  const channel=info.match(new RegExp('worktree '+id+' / main #(\\w+)'))?.[1]
  assert.ok(channel,info)
  assert.match(cli('#'+channel+' 워크트리에 third 작업을 추가해줘'),/작업 대기열에 등록/)
  const ledger=join(version,'work/.agent/cli/worktree-receipts')
  for(let i=0;i<100;i++) {
    if(existsSync(ledger) && readFileSync(ledger,'utf8').trim().split('\n').length===3) break
    await delay(100)
  }
  assert.deepEqual(readFileSync(join(version,'work/received'),'utf8').trim().split('\n'),['first','second 작업','third 작업'])
  assert.equal(new Set(readFileSync(ledger,'utf8').trim().split('\n')).size,3)
  assert.equal(existsSync(join(root,'received')),false)
})
