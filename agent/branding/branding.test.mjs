import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {pathToFileURL} from 'node:url'
import {brand} from './brand.mjs'

const ids = ['mail', 'contacts', 'calendar', 'documents', 'hangul', 'disk', 'agent']
const sizes = [16, 32, 64, 128, 256, 512, 1024]
const root = import.meta.dirname

test('브랜드와 앱별 이름, 강조색 및 그라데이션 색을 정의한다', () => {
  const {name, shortName, accent, apps} = brand()
  const color = /^#[0-9a-f]{6}$/i
  assert.ok(name.trim() && shortName.trim())
  assert.match(accent, color)
  assert.deepEqual(Object.keys(apps).sort(), [...ids].sort())
  for (const app of Object.values(apps)) {
    assert.ok(app.name.trim())
    assert.match(app.from, color)
    assert.match(app.to, color)
  }
})

test('모든 앱 SVG가 같은 캔버스, 색 자리표시자와 공통 표지를 쓴다', () => {
  for (const id of ids) {
    const svg = readFileSync(join(root, 'apps', id + '.svg'), 'utf8')
    assert.match(svg, /viewBox="0 0 1024 1024"/, id)
    for (const stop of ['{{from}}', '{{to}}']) assert.ok(svg.includes(`stop-color="${stop}"`), id)
    assert.ok(svg.includes('../logo.svg#mark'), id)
  }
})

// 실제 dist와 분리하고 상위 폴더의 설치된 resvg를 사용한다.
function fixture(t) {
  const dir = mkdtempSync(join(root, '.test-icons-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  for (const file of ['apps', 'logo.svg', 'brand.json', 'brand.mjs', 'build-icons.mjs']) {
    cpSync(join(root, file), join(dir, file), {recursive: true})
  }
  const build = (...args) => execFileSync(process.execPath, [join(dir, 'build-icons.mjs'), ...args], {stdio: 'pipe'})
  return {dir, build}
}

function png(path, size) {
  const bytes = readFileSync(path)
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a', path)
  assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', path)
  assert.equal(bytes.readUInt32BE(16), size, path)
  assert.equal(bytes.readUInt32BE(20), size, path)
  return bytes
}

test('전체 빌드는 크기별 PNG와 파비콘을 만들고 같은 입력에서 바이트가 같다', t => {
  const {dir, build} = fixture(t)
  build()
  renameSync(join(dir, 'dist'), join(dir, 'first'))
  build()
  for (const id of ids) {
    const out = join(dir, 'dist', id)
    for (const size of sizes) png(join(out, `icon-${size}.png`), size)
    assert.deepEqual(png(join(out, 'favicon.png'), 64), readFileSync(join(out, 'icon-64.png')))
    const icns = join(out, 'icon.icns')
    if (process.platform === 'darwin') {
      const set = join(dir, id + '.iconset')
      execFileSync('/usr/bin/iconutil', ['-c', 'iconset', '-o', set, icns])
      for (const size of [16, 32, 128, 256, 512]) {
        png(join(set, `icon_${size}x${size}.png`), size)
        png(join(set, `icon_${size}x${size}@2x.png`), size * 2)
      }
    } else assert.ok(!existsSync(icns))
    const first = join(dir, 'first', id)
    assert.deepEqual(readdirSync(out).sort(), readdirSync(first).sort())
    for (const file of readdirSync(out)) {
      assert.ok(readFileSync(join(out, file)).equals(readFileSync(join(first, file))), join(id, file))
    }
  }
})

test('선택한 앱만 생성하고 설정 변경과 생성 안내를 반영한다', async t => {
  const {dir, build} = fixture(t)
  const {appIcon, brand} = await import(pathToFileURL(join(dir, 'brand.mjs')))
  assert.throws(() => appIcon('mail', 32), /node build-icons\.mjs mail/)
  assert.throws(() => appIcon('mail', 33), /크기/)
  assert.throws(() => build('mail', '../other'), /등록되지 않은 앱/)
  assert.ok(!existsSync(join(dir, 'dist')))
  build('mail', 'hangul')
  assert.deepEqual(readdirSync(join(dir, 'dist')).sort(), ['hangul', 'mail'])
  assert.equal(appIcon('mail', 32), join(dir, 'dist', 'mail', 'icon-32.png'))
  const before = png(appIcon('mail', 'favicon'), 64)
  const config = brand()
  const {from, to} = config.apps.mail
  config.apps.mail = {name: '새 이름', from: to, to: from}
  writeFileSync(join(dir, 'brand.json'), JSON.stringify(config))
  build('mail')
  assert.equal(brand().apps.mail.name, '새 이름')
  assert.ok(!before.equals(png(appIcon('mail', 'favicon'), 64)))
})
