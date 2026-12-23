import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('shell child processes stay within the selected workspace', { skip: process.platform !== 'darwin' }, t => {
  const agent = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '')
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'qwen-sandbox-')))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const workspace = join(parent, '작업 폴더')
  const other = join(parent, 'neighbor')
  mkdirSync(workspace)
  mkdirSync(other)
  writeFileSync(join(other, 'marker'), 'outside')
  symlinkSync(other, join(workspace, 'linked'))

  function shell(command, ...args) {
    return spawnSync('/usr/bin/sandbox-exec', [
      '-D', 'WORKSPACE=' + workspace, '-D', 'AGENT=' + agent, '-D', 'CONFIG=' + join(agent, '../config'), '-D', 'NODE=' + process.execPath,
      '-D', 'TTY=/dev/null', '-f', join(agent, 'sandbox/workspace.sb'),
      '/bin/bash', '--noprofile', '--norc', '-c', command, 'bash', ...args,
    ], { cwd: workspace, env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' })
  }

  const inside = shell('echo inside > local && cat local')
  assert.equal(inside.status, 0, inside.stderr)
  assert.equal(inside.stdout.trim(), 'inside')
  for (const dir of ['../neighbor', other, 'linked']) {
    for (const command of ['cat "$1/marker"', 'echo changed > "$1/marker"', 'echo new > "$1/new"', 'ln "$1/marker" alias']) {
      const result = shell(command, dir)
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /Operation not permitted|Permission denied/)
    }
  }
  assert.equal(readFileSync(join(other, 'marker'), 'utf8'), 'outside')
  assert.equal(existsSync(join(other, 'new')), false)
})

test('qwen finds global tools through PATH, reads external files and blocks external changes', {skip:process.platform !== 'darwin', timeout:30000}, t => {
  const launcher = fileURLToPath(new URL('../../bin/qwen', import.meta.url))
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen-tools-')))
  t.after(() => rmSync(root, {recursive:true,force:true}))
  const bin = join(root, 'global bin')
  const project = join(root, 'project')
  mkdirSync(bin)
  mkdirSync(join(project, '.agent'), {recursive:true})
  writeFileSync(join(root, 'marker'), 'outside')
  writeFileSync(join(bin, 'tool-fixture'), '#!/bin/sh\ncat ../marker\n', {mode:0o755})
  symlinkSync(join(root,'marker'),join(project,'alias'))
  writeFileSync(join(project, 'probe.cjs'), `
    const fs = require('node:fs')
    const {execFileSync} = require('node:child_process')
    const result = {}
    for (const tool of ['tool-fixture','npm','npx']) {
      result[tool] = execFileSync(tool, ['--version'], {encoding:'utf8'}).trim()
    }
    result.home = process.env.HOME
    result.cache = process.env.npm_config_cache
    fs.writeFileSync('scratch', 'inside')
    fs.unlinkSync('scratch')
    for (const [key, operation] of Object.entries({
      externalEdit: () => fs.writeFileSync('../marker', 'changed'),
      externalCreate: () => fs.writeFileSync('../created', 'outside'),
      viaLink: () => fs.writeFileSync('alias', 'changed'),
      hardlink: () => fs.linkSync('../marker', 'hardlink'),
      remove: () => fs.unlinkSync('../marker'),
    })) {
      try { operation() } catch (error) { result[key] = error.code }
    }
    fs.writeFileSync('results.json', JSON.stringify(result))
  `)
  writeFileSync(join(project,'.agent/settings.json'),JSON.stringify({hooks:{UserPromptSubmit:[
    {hooks:[{type:'command',command:'node probe.cjs',timeout:12}]},
  ]}}))
  // The isolated mode is named: a main session without -s now starts with full access.
  const run = spawnSync(launcher,['-s','developer','-p','/session-info'],{
    cwd:project,env:{...process.env, PATH:bin+':'+process.env.PATH},encoding:'utf8',timeout:25000,
  })
  assert.equal(run.status,0,run.stderr)
  const r = JSON.parse(readFileSync(join(project,'results.json'),'utf8'))
  assert.equal(r['tool-fixture'],'outside')
  assert.match(r.npm,/^\d+\./)
  assert.match(r.npx,/^\d+\./)
  assert.equal(r.home,process.env.HOME)
  assert.equal(r.cache,join(project,'.agent-local/.npm'))
  for (const key of ['externalEdit','externalCreate','viaLink','hardlink','remove']) assert.equal(r[key],'EPERM',key)
  assert.equal(readFileSync(join(root,'marker'),'utf8'),'outside')
})
