import { linkSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const defaults = fileURLToPath(new URL('../defaults', import.meta.url))
const config = fileURLToPath(new URL('../../config', import.meta.url))

function createFile(source, dest) {
  if (existsSync(dest)) return
  const dir = mkdtempSync(join(dirname(dest), '.initialize-'))
  const temp = join(dir, 'default')
  try {
    copyFileSync(source, temp)
    linkSync(temp, dest)
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function initialize(workspace, state) {
  try {
    writeFileSync(join(workspace, '.agent/cli/.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  createFile(join(config, 'profile.json'), join(workspace, '.agent/cli/profile.json'))
  createFile(join(config, 'settings.json'), join(state, 'settings.json'))
  const skills = join(state, 'skills')
  mkdirSync(skills, { recursive: true, mode: 0o700 })
  for (const name of ['unslop', 'korean-writing']) {
    if (existsSync(join(skills, name))) continue
    const tmp = mkdtempSync(join(state, '.skill-'))
    try {
      cpSync(join(defaults, 'skills', name), join(tmp, name), { recursive: true })
      try { renameSync(join(tmp, name), join(skills, name)) }
      catch (err) { if (!['EEXIST', 'ENOTEMPTY'].includes(err.code)) throw err }
    } finally { rmSync(tmp, { recursive: true, force: true }) }
  }
  const profile = JSON.parse(readFileSync(join(workspace, '.agent/cli/profile.json'), 'utf8'))
  if (typeof profile.language !== 'string' || typeof profile.systemPrompt !== 'string' ||
      !Array.isArray(profile.routes) || !Array.isArray(profile.plugins)) throw Error('profile.json 설정 형식을 확인하세요.')
  for (const name of ['skillInstallerTool', 'programInstallerTool']) {
    if (profile[name] !== undefined && (typeof profile[name] !== 'string' || !/^mcp__[\w-]+__[\w-]+$/.test(profile[name]))) {
      throw Error(name + '에는 등록한 MCP 도구의 전체 이름을 지정하세요.')
    }
  }
  for (const r of profile.routes) {
    if (!r || (r.args !== undefined && (typeof r.args !== 'string' || !r.command)) || (typeof r.prefix === 'string') === (typeof r.phrase === 'string') || !(r.prefix ?? r.phrase)?.trim() ||
        (typeof r.command === 'string') === (typeof r.tool === 'string') ||
        !/^[\w:-]+$/.test(r.command ?? r.tool)) throw Error('routes에는 prefix 또는 phrase, 그리고 command 또는 tool 이름이 필요합니다.')
  }
  const catalogs = join(workspace, '.agent/cli/catalog')
  const receipts = join(catalogs, 'installed')
  profile.catalogBinDirs = []
  if (existsSync(receipts)) {
    for (const file of readdirSync(receipts).filter(f => /^[a-f0-9]{16}\.json$/.test(f)).sort()) {
      const {kind} = JSON.parse(readFileSync(join(receipts, file), 'utf8'))
      const plugin = '.agent/cli/catalog/plugins/' + file.slice(0, -5)
      const binDir = join(catalogs, 'tools', file.slice(0, -5), 'node_modules/.bin')
      if (kind === 'npx' && existsSync(binDir) && realpathSync(binDir) === binDir) profile.catalogBinDirs.push(binDir)
      if (['codex', 'claude'].includes(kind) && existsSync(join(workspace, plugin))) profile.plugins.push(plugin)
    }
  }
  profile.plugins = [...new Set(profile.plugins)].map(p => {
    const value = p.replace(/^\.qwen-local(?=\/|$)/, '.agent/cli')
    const path = realpathSync(join(workspace, value))
    const rel = relative(workspace, path)
    if (isAbsolute(p) || rel === '..' || rel.startsWith('..' + sep)) throw Error('플러그인 경로가 폴더 밖입니다.')
    return path
  })
  return profile
}
