import {runtime} from '../../model/model-runtime.mjs'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdirSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const launcher = fileURLToPath(new URL('../../bin/qwen', import.meta.url))
const options = { skip: process.platform !== 'darwin', timeout: 60000 }
test('status uses the channel as the role foreground, with English labels and contrast',async()=>{
  const {threadLabels}=await import('../../openclaude/src/local/threadStatus.ts')
  for(const id of ['main','worker']){
    const row={channel:'690927cafe',phase:'진행',id}
    const label=threadLabels(row,0)
    assert.equal(label.color,'#690927')
    assert.equal(label.backgroundColor,'#ffffff')
    assert.equal(label.kind,id==='main'?'main':'agent')
    assert.equal(label.phase,'Running')
    assert.equal(label.id,undefined)
    assert.equal(threadLabels({...row,channel:'fedcba'},0).backgroundColor,'#000000')
  }
})
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'coding threads ')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function cli(root, ...args) {
  const r = spawnSync(launcher, args, { cwd: root, encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 0, r.stderr || String(r.error))
  return r.stdout
}
async function liveSession(cwd, name) {
  const child = spawn(launcher, ['-w', name, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd })
  let output = ''
  child.stdout.on('data', buf => { output += buf })
  child.stderr.on('data', buf => { output += buf })
  child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: '/session-info' } }) + '\n')
  try {
    for (let i = 0; i < 120 && !output.includes('"type":"result"'); i++) {
      assert.equal(child.exitCode, null, output)
      await delay(100)
    }
    assert.ok(output.includes('"type":"result"'), output)
    return child
  } catch (e) {
    child.stdin.end()
    child.kill()
    throw e
  }
}

test('current directory launcher, two worktrees and separate threads in one worktree', options, async t => {
  const root = fixture(t)
  const children = []
  try {
    for (const name of ['one', 'two', 'one']) children.push(await liveSession(root, name))
    const output = cli(join(root, '.agent/worktree/two/work'), '-p', '/threads')
    const one = [...output.matchAll(/worktree one \/ main #(\w+)/g)].map(match => match[1])
    assert.equal(new Set(one).size, 2, output)
    assert.equal([...output.matchAll(/worktree two \/ main #/g)].length, 2, output)
    const main = cli(root, '-p', '/threads')
    assert.match(main, /^main #/)
    assert.match(main, /worktree one/)
    assert.match(main, /worktree two/)
  } finally {
    await Promise.all(children.map(child => new Promise(resolve => {
      if (child.exitCode !== null) return resolve()
      child.once('close', resolve)
      child.stdin.end()
    })))
  }
})

test('legacy worktree reopens without moving its edited files', options, t => {
  const root = fixture(t)
  const version = join(root, '.qwen-worktrees', 'saved')
  mkdirSync(join(version, 'work'), { recursive: true })
  writeFileSync(join(version, '.ready'), '')
  writeFileSync(join(version, 'work', 'file'), 'earlier change')
  assert.ok(cli(root, '-w', 'saved', '-p', '/session-info').includes(join(version, 'work')))
  assert.equal(readFileSync(join(version, 'work', 'file'), 'utf8'), 'earlier change')
})

test('interactive footer shows each main immediately followed by its workers, before model information', options, async t => {
  const root = fixture(t)
  const now = Date.now()
  const idle = join(root, '.agent/threads', 'd'.repeat(32))
  mkdirSync(idle, { recursive: true })
  writeFileSync(join(idle, 'status.json'), JSON.stringify({ at: now, tree: '', jobs: [
    { id: 'main', title: 'IDLE_SESSION', phase: '대기', start: 0, end: 0, tool: '' },
  ] }))
  assert.match(cli(root, '-p', '/threads'), /main #dddddd .*IDLE_SESSION/)
  for (const [channel, label] of [['a'.repeat(32), 'FIRST'], ['b'.repeat(32), 'SECOND'], ['c'.repeat(32), 'THIRD']]) {
    const directory = join(root, '.agent/threads', channel)
    mkdirSync(directory, { recursive: true })
    const jobs = [
      ['done', 'DONE', '완료', now], ['worker', 'ACTIVE', '진행', 0], ['main', 'MAIN', label === 'THIRD' ? '완료' : '진행', label === 'THIRD' ? now : 0],
    ].map(([id, suffix, phase, end]) => ({ id, title: label + '_' + suffix, phase, end, start: now, tool: '',
      preview: 'LOG_' + label + '_' + suffix }))
    writeFileSync(join(directory, 'status.json'), JSON.stringify({ at: now, tree: '', jobs }))
  }
  const name = 'qwen-test-' + randomUUID()
  const run = args => spawnSync('/usr/bin/screen', ['-U', '-c', '/dev/null', ...args], { cwd: root, encoding: 'utf8' })
  const session = ['-S', name, '-p', '0', '-X']
  const result = run(['-dmS', name, launcher])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  try {
    const snapshot = join(root, 'terminal.txt')
    async function screenWith(pattern) {
      let lines = []
      for (let attempt = 0; attempt < 60; attempt++) {
        await delay(150)
        if (run([...session, 'hardcopy', snapshot]).status !== 0) continue
        try { lines = readFileSync(snapshot, 'utf8').split('\n') } catch { continue }
        if (lines.some(line => pattern.test(line))) return lines
      }
      assert.fail(lines.join('\n'))
    }
    const lines = await screenWith(/THIRD_ACTIVE/)
    assert.ok(!lines.some(line => /_DONE|THIRD_MAIN|IDLE_SESSION/.test(line)))
    const labels = ['FIRST_MAIN', 'FIRST_ACTIVE', 'SECOND_MAIN', 'SECOND_ACTIVE', 'THIRD_ACTIVE']
    const first = lines.findIndex(line => line.includes(labels[0]))
    assert.ok(first >= 0, lines.join('\n'))
    assert.match(lines[first],/main\s+Running \d\d:\d\d:\d\d \| /)
    assert.match(lines[first+1],/agent\s+Running \d\d:\d\d:\d\d \| /)
    assert.doesNotMatch(lines.slice(first,first+labels.length).join('\n'),/#[a-f0-9]{6}|· 진행 |agent\s+worker/i)
    for (const [i, label] of labels.entries()) assert.ok(lines[first + i]?.includes(label), label)
    const footer = lines.slice(first + labels.length)
    const {reasoning} = runtime
    assert.ok(footer.some(line => line.includes(reasoning.preset ?? 'balanced') && line.includes(reasoning.default)), footer.join('\n'))
    assert.ok(footer.some(line => line.includes('00:')))
    // Send the terminal's real SGR press/release pair. Every session uses
    // the same worker ID, so lookup by ID alone would open the wrong log.
    const send = keys => run([...session, 'stuff', keys])
    const click = (row, col) => send('\x1b[<0;' + col + ';' + row + 'M\x1b[<0;' + col + ';' + row + 'm')
    send('DRAFT')
    await screenWith(/DRAFT/)
    click(first + 4, 13)
    const detail = await screenWith(/LOG_SECOND_ACTIVE/)
    assert.ok(!detail.some(line => /LOG_FIRST|LOG_SECOND_MAIN|DRAFT/.test(line)))
    const peer = join(root, '.agent/threads', 'b'.repeat(32), 'status.json')
    const state = JSON.parse(readFileSync(peer, 'utf8'))
    state.jobs.find(job => job.id === 'worker').preview += '\nNEXT_OUTPUT'
    writeFileSync(peer, JSON.stringify(state))
    await screenWith(/NEXT_OUTPUT/)
    send('\x1b')
    await screenWith(/DRAFT/)
    click(first + 1, 9)
    await screenWith(/LOG_FIRST_MAIN/)
    send('\t')
    await screenWith(/LOG_FIRST_ACTIVE/)
    send('\x1b')
    await screenWith(/DRAFT/)
    send('\x1b[17~')
    await screenWith(/LOG_FIRST_MAIN/)
    send('\x1b')
    await screenWith(/DRAFT/)
    send('\x15') // Clear the preserved line before entering a slash command.
    await delay(180)
    const level = reasoning.levels.find(x=>x!==reasoning.off) ?? reasoning.levels[0]
    for (const [command, expected] of [['/fast', reasoning.off ?? 'off'], ['/effort '+level, level]]) {
      run([...session, 'stuff', command])
      await delay(180)
      run([...session, 'stuff', '\r'])
      await screenWith(new RegExp('fast.*'+RegExp.escape(expected)))
    }
  } finally {
    run([...session, 'quit'])
  }
})

for (const type of ['local', 'git']) {
  test(type + ' worker enforces its main read policy and writes only its own files', options, async t => {
    const root = fixture(t)
    writeFileSync(join(root, 'code.txt'), 'original')
    const child = await liveSession(root, 'one')
    try {
      const registry = join(root, '.agent/threads')
      const peer = join(registry, readdirSync(registry)[0])
      writeFileSync(join(peer, 'other'), 'not a status record')
      cli(root, '-w', 'two', '--tree-type', type, '-p', '/session-info')
      const work = join(root, '.agent/worktree/two/work')
      mkdirSync(join(work, '.claude'), { recursive: true })
      const paths = [
        [join(peer, 'status.json'), 'r'], [join(peer, 'status.json'), 'r+'], [join(peer, 'other'), 'r'],
        [join(root, 'code.txt'), 'r'], [join(root, 'code.txt'), 'r+'],
        [join(root, '.agent/worktree/one/work/code.txt'), 'r'], [join(root, '.agent/worktree/one/work/code.txt'), 'r+'],
      ]
      writeFileSync(join(work, 'probe.py'), [
        'import json', 'allowed = []', 'for path, mode in ' + JSON.stringify(paths) + ':',
        '    try:', '        with open(path, mode): pass', '        allowed.append(True)',
        '    except OSError:', '        allowed.append(False)',
        "with open('result.json', 'w') as out: json.dump(allowed, out)",
      ].join('\n'))
      writeFileSync(join(work, '.claude/settings.json'), JSON.stringify({
        hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'python3 -IB probe.py' }] }] },
      }))
      assert.match(cli(work, '-p', '스레드 현황'), /worktree one/)
      assert.deepEqual(JSON.parse(readFileSync(join(work, 'result.json'), 'utf8')), [true, false, false, type === 'local', false, false, false])
    } finally {
      if (child.exitCode === null) {
        const closed = new Promise(resolve => child.once('close', resolve))
        child.stdin.end()
        await closed
      }
    }
  })
}
