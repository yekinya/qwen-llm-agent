import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const launcher = fileURLToPath(new URL('../../bin/qwen-local-cli.sh', import.meta.url))
const macOnly = { skip: process.platform !== 'darwin' }
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen-ext-test-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function cli(...args) {
    const run = spawnSync(launcher, ['--workspace', root, ...args], { encoding: 'utf8', timeout: 45000 })
    assert.equal(run.status, 0, run.error?.message ?? run.stderr)
    return run.stdout
  }
  return { root, cli }
}

test('registered skills, plugin commands and a blocking submit hook reach the normal CLI', macOnly, t => {
  const { root, cli } = fixture(t)
  const config = join(root, '.claude')
  mkdirSync(config)
  writeFileSync(join(root, 'guard.py'), [
    'import json, sys', 'if "withhold" in json.load(sys.stdin)["prompt"]:',
    '    print("route was blocked", file=sys.stderr)', '    sys.exit(2)',
  ].join('\n'))
  writeFileSync(join(config, 'settings.json'), JSON.stringify({
    hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'python3 -IB guard.py' }] }] },
  }))
  assert.match(cli('-p', '/routes'), /\bunslop\b/)
  const profilePath = join(root, '.agent/cli/profile.json')
  const profile = JSON.parse(readFileSync(profilePath))
  profile.plugins.push('kit')
  profile.routes.push({ prefix: '메모 추가', command: 'shared' })
  writeFileSync(profilePath, JSON.stringify(profile))
  mkdirSync(join(root, 'kit/.codex-plugin'), { recursive: true })
  mkdirSync(join(root, 'kit/skills/check'), { recursive: true })
  writeFileSync(join(root, 'kit/.codex-plugin/plugin.json'), JSON.stringify({ name: 'kit', skills: './skills/' }))
  writeFileSync(join(root, 'kit/skills/check/SKILL.md'), '---\nname: check\ndescription: Check test status\n---\nInspect the status.')
  const inventory = cli('-p', '/routes')
  for (const name of ['kit:check', 'loop', 'CronCreate', 'goal', 'sessions']) assert.ok(inventory.includes(name), name)
  const skills = cli('-p', '현재 스킬 설치목록 보여줘')
  assert.match(skills, /^unslop · 프로젝트 설치$/m)
  assert.match(skills, /^korean-writing · 프로젝트 설치$/m)
  assert.match(skills, /^kit:check · 플러그인$/m)
  assert.match(skills, /^simplify · CLI 내장$/m)
  assert.match(skills, /^loop · CLI 내장$/m)
  assert.doesNotMatch(skills, /CronCreate|sessions/)
  assert.equal(cli('-p', '/skills'), skills)
  assert.match(cli('-p', '메모 추가: withhold'), /route was blocked/)
  assert.equal(existsSync(join(root, '.agent/cli/shared.jsonl')), false)
  assert.match(cli('-p', '메모 추가: handoff'), /handoff/)
  assert.match(cli('-p', '/shared'), /handoff/)
  const events = readFileSync(join(root, '.agent/cli/events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.ok(events.some(e => e.event === 'UserPromptSubmit'))
  assert.ok(events.some(e => e.event === 'Route' && e.target === '/shared'))
})

test('a version reopens its own files and session state', macOnly, t => {
  const { root, cli } = fixture(t)
  writeFileSync(join(root, 'note'), 'original')
  cli('--worktree', 'revision', '-p', '/session-info')
  const work = join(root, '.agent/worktree/revision/work')
  assert.equal(readFileSync(join(work, 'note'), 'utf8'), 'original')
  writeFileSync(join(work, 'note'), 'revision only')
  assert.match(cli('--worktree', 'revision', '-p', '/session-info'), /revision\/work/)
  assert.equal(readFileSync(join(work, 'note'), 'utf8'), 'revision only')
  assert.equal(readFileSync(join(root, 'note'), 'utf8'), 'original')
  assert.equal(existsSync(join(root, '.qwen-local')), false)
})
