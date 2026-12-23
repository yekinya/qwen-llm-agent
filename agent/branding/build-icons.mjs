import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Resvg} from '@resvg/resvg-js'
import {brand, iconSizes} from './brand.mjs'

const {apps} = brand()
const requested = process.argv.slice(2)
const ids = requested.length ? [...new Set(requested)] : Object.keys(apps)
for (const id of ids) {
  if (!Object.hasOwn(apps, id)) throw Error(`등록되지 않은 앱입니다. ${id}`)
}

const logo = readFileSync(new URL('./logo.svg', import.meta.url), 'utf8')
function iconSvg(id) {
  const {from, to} = apps[id]
  const svg = readFileSync(new URL(`./apps/${id}.svg`, import.meta.url), 'utf8')
  // resvg에서는 외부 SVG의 <use> 참조를 같은 문서 안에서 해석하도록 한다.
  return svg.replace('<defs>', '<defs>' + logo)
    .replaceAll('../logo.svg#mark', '#mark')
    .replaceAll('{{from}}', from)
    .replaceAll('{{to}}', to)
}

// 각 행은 기본 크기, 일반 해상도와 Retina용 ICNS 항목 코드다.
const macSizes = [
  [16, 'icp4', 'ic11'], [32, 'icp5', 'ic12'], [128, 'ic07', 'ic13'],
  [256, 'ic08', 'ic14'], [512, 'ic09', 'ic10'],
]

function chunk(type, data) {
  const header = Buffer.alloc(8)
  header.write(type)
  header.writeUInt32BE(8 + data.length, 4)
  return Buffer.concat([header, data])
}

function buildIcns(id, dir) {
  const temp = mkdtempSync(join(tmpdir(), 'branding-'))
  try {
    const set = join(temp, `${id}.iconset`)
    const output = join(dir, 'icon.icns')
    mkdirSync(set)
    for (const [size] of macSizes) {
      const name = join(set, `icon_${size}x${size}`)
      copyFileSync(join(dir, `icon-${size}.png`), name + '.png')
      copyFileSync(join(dir, `icon-${size * 2}.png`), name + '@2x.png')
    }
    try {
      execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', output, set], {stdio: 'pipe'})
    } catch (error) {
      // 샌드박스에서 정상 iconset도 거부할 때 같은 PNG를 ICNS 컨테이너에 직접 담는다.
      if (!error.stderr?.includes('Invalid Iconset')) throw error
      const parts = macSizes.flatMap(([size, normal, retina]) => [
        chunk(normal, readFileSync(join(dir, `icon-${size}.png`))),
        chunk(retina, readFileSync(join(dir, `icon-${size * 2}.png`))),
      ])
      writeFileSync(output, chunk('icns', Buffer.concat(parts)))
    }
  } finally {
    rmSync(temp, {recursive: true, force: true})
  }
}

for (const id of ids) {
  const dir = join(import.meta.dirname, 'dist', id)
  mkdirSync(dir, {recursive: true})
  const svg = iconSvg(id)
  // The brand badge is noise at small sizes, as macOS app icons carry none there.
  const plain = svg.replace(/<g id="badge"[\s\S]*?<\/g>/, '')
  for (const size of iconSizes) {
    const renderer = new Resvg(size >= 128 ? svg : plain, {fitTo: {mode: 'width', value: size}, font: {loadSystemFonts: false}})
    writeFileSync(join(dir, `icon-${size}.png`), renderer.render().asPng())
  }
  copyFileSync(join(dir, 'icon-64.png'), join(dir, 'favicon.png'))
  if (process.platform === 'darwin') buildIcns(id, dir)
}
