import {readFileSync, statSync} from 'node:fs'
import {join} from 'node:path'

export const iconSizes = [16, 32, 64, 128, 256, 512, 1024]

export function brand() {
  return JSON.parse(readFileSync(new URL('./brand.json', import.meta.url), 'utf8'))
}

export function iconPath(id, size = 1024) {
  if (!Object.hasOwn(brand().apps, id)) throw Error(`등록되지 않은 앱입니다. ${id}`)
  let file
  if (size === 'favicon') file = 'favicon.png'
  else if (size === 'icns') file = 'icon.icns'
  else if (iconSizes.includes(size)) file = `icon-${size}.png`
  else throw Error(`지원하지 않는 아이콘 크기입니다. ${size}`)
  return join(import.meta.dirname, 'dist', id, file)
}

export function appIcon(id, size) {
  const path = iconPath(id, size)
  if (!statSync(path, {throwIfNoEntry: false})?.isFile()) {
    throw Error(`아이콘이 없습니다. branding 폴더에서 node build-icons.mjs ${id} 명령을 실행하세요.`)
  }
  return path
}
