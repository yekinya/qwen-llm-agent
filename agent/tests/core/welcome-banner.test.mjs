import assert from 'node:assert/strict'
import {stripVTControlCharacters} from 'node:util'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {welcomeBanner} from '../../core/welcome-banner.mjs'
import portrait from '../../core/van-gogh.json' with {type:'json'}

test('portrait fits the terminal and leaves space for the prompt on resize', () => {
  for (const [cols, rows] of [[120,50],[80,40],[60,35],[44,30],[32,25],[80,24],[21,23],[20,23],[10,8]]) {
    const banner = welcomeBanner(cols, rows, 1)
    const lines = banner.split('\n')
    assert.ok(lines.every(line => line.length <= cols))
    assert.equal(lines.at(-1).trim(), 'Geurim Agent'.slice(0,cols))
    assert.ok(lines.length === 1 || lines.length + 13 <= rows)
    if (cols >= 21 && rows >= 23) assert.ok(lines.length > 1)
    assert.match(banner, /^[ -~\n]+$/)
    for (const depth of [4,8,24]) {
      const colored = welcomeBanner(cols, rows, depth)
      assert.equal(stripVTControlCharacters(colored), banner)
      if (lines.length > 1) assert.ok(colored.endsWith('\x1b[0m'))
    }
  }
})

test('all six portraits use known inks and render in order of available space', () => {
  for (const {width, chars, colors} of portrait.variants) {
    assert.equal(colors.length, chars.length)
    assert.equal(welcomeBanner(width, chars.length+14, 1).split('\n').slice(0,-1).join('\n'), chars.join('\n'))
    for (const [i, line] of chars.entries()) {
      for (const [j, glyph] of [...line].entries()) {
        if (glyph !== ' ') assert.ok(Object.hasOwn(portrait.palette, colors[i][j]))
      }
    }
  }
})

test('the launcher and fullscreen welcome share a plain ASCII fallback', () => {
  const file = fileURLToPath(new URL('../../bin/welcome.mjs', import.meta.url))
  const res = spawnSync(process.execPath,[file],{encoding:'utf8',env:{...process.env,NO_COLOR:'1'}})
  assert.equal(res.status,0,res.stderr)
  assert.equal(res.stdout, welcomeBanner(Infinity,Infinity,1)+'\n')
})
