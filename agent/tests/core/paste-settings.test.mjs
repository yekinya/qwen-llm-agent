import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const agent = fileURLToPath(new URL('../..', import.meta.url))

test('paste summaries count Unicode text and accept both new and saved history references', () => {
  execFileSync(join(agent, 'bin/bun'), ['-e', [
    "import assert from 'node:assert/strict'",
    "import { formatPastedTextRef, parseReferences, trailingPasteReference } from './src/utils/pasteReferences.ts'",
    "const content = '🦊한\\n' + '글'.repeat(1000)",
    'const first = formatPastedTextRef(1, content)',
    "assert.equal(first, '[text #1 · 2줄 · 1,003자]')",
    "const old = '[Pasted text #2 +4 lines]'",
    "assert.deepEqual(parseReferences(first + old + '[Image #3]').map(r => r.id), [1, 2, 3])",
    "assert.equal(trailingPasteReference.exec('설명' + first)[0], first)",
    "assert.equal(formatPastedTextRef(4, 'a'.repeat(801)), '[text #4 · 1줄 · 801자]')",
  ].join('\n')], { cwd: join(agent, 'openclaude'), env: { ...process.env, QWEN4_WORKSPACE: '/fixture' } })
})

test('local settings import once and subsequent CLI writes use .agent', { skip: process.platform !== 'darwin' }, t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qwen-settings-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cli = (...args) => execFileSync(join(agent, 'bin/qwen'), args, { cwd: root })
  const file = dir => join(root, dir, 'settings.local.json')
  const legacy = JSON.stringify({ permissions: { allow: ['Read'] } })
  const manifest = join(root, 'catalog/.claude-plugin')
  mkdirSync(manifest, { recursive: true })
  writeFileSync(join(manifest, 'marketplace.json'), JSON.stringify({ name: 'fixture', owner: { name: 'fixture' }, plugins: [] }))

  mkdirSync(join(root, '.claude'))
  writeFileSync(file('.claude'), legacy)
  cli('plugin', 'marketplace', 'add', join(root, 'catalog'), '--scope', 'local')
  const saved = JSON.parse(readFileSync(file('.agent'), 'utf8'))
  assert.deepEqual(saved.permissions.allow, ['Read'])
  assert.ok(saved.extraKnownMarketplaces.fixture)
  assert.equal(readFileSync(file('.claude'), 'utf8'), legacy)
  assert.ok(readFileSync(join(root, '.agent/.gitignore'), 'utf8').split('\n').includes('/settings.local.json'))

  rmSync(file('.agent'))
  cli('plugin', 'list')
  assert.equal(existsSync(file('.agent')), false)
})
