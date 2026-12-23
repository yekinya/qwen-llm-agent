import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import {mkdtemp, mkdir, readFile, rm, stat, utimes, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const run = promisify(execFile)
const cli = fileURLToPath(new URL('../../catalog/cli.py', import.meta.url))
const sha = '1'.repeat(40)

test('Context7 registration preserves project MCP settings and is idempotent', async () => {
  const check = String.raw`
import json, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from cli import register_context7, write_json
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory).resolve()
    package = root / 'node_modules/@upstash/context7-mcp'
    package.mkdir(parents=True)
    entry = package / 'index.js'
    entry.touch()
    path = root / '.agent/cli/mcp.json'
    other = {'command':'node', 'args':['other.js']}
    write_json(path, {'mcpServers':{'other':other}})
    manifest = {'bin':{'context7-mcp':'index.js'}}
    write_json(package / 'package.json', manifest)
    assert register_context7(root, root) == ''
    manifest['mcpName'] = 'io.github.upstash/context7'
    write_json(package / 'package.json', manifest)
    alternate = root / '.mcp.json'
    write_json(alternate, {'mcpServers':{'context7':other}})
    assert '등록됨' in register_context7(root, root)
    assert 'context7' not in json.loads(path.read_text())['mcpServers']
    alternate.unlink()
    register_context7(root, root)
    servers = json.loads(path.read_text())['mcpServers']
    assert servers['other'] == other
    assert servers['context7']['args'] == [str(entry.relative_to(root))]
    before = path.read_bytes()
    assert '등록됨' in register_context7(root, root)
    assert path.read_bytes() == before
`
  await run('/usr/bin/python3',['-IB','-c',check,dirname(cli)])
})

test('catalog verifies the selected plugin format and commit, scopes sources, and expires selections', async t => {
  const root = await mkdtemp(join(tmpdir(), 'qwen-catalog-'))
  const server = createServer((req, res) => {
    const paths = new Map([
      ['/api/repos/owner/tools/commits/HEAD', {sha}],
      ['/api/search/repositories?q=outside+in%3Aname&per_page=5',
        {items:[{name:'outside',full_name:'publisher/outside',default_branch:'main'}]}],
      ['/api/repos/publisher/outside/commits/HEAD', {sha}],
      ['/raw/publisher/outside/' + sha + '/.codex-plugin/plugin.json', {name:'outside'}],
      ['/raw/owner/tools/' + sha + '/.agents/plugins/marketplace.json',
        {plugins:[{name:'demo',source:{source:'local',path:'./plugin'}}, {name:'wrong',source:'./missing'}]}],
      ['/raw/owner/tools/' + sha + '/plugin/.codex-plugin/plugin.json', {name:'demo'}],
      ['/raw/owner/tools/' + sha + '/.claude-plugin/marketplace.json', {plugins:[{name:'demo',source:'../outside'}]}],
    ])
    const value = paths.get(req.url)
    res.writeHead(value ? 200 : 404, {'Content-Type':'application/json'}).end(JSON.stringify(value ?? {}))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, {recursive:true,force:true})
  })
  const env = {...process.env, QWEN4_WORKSPACE:root, QWEN4_CATALOG_ENDPOINT:'http://127.0.0.1:' + server.address().port}
  const invoke = (...args) => run('/usr/bin/python3', ['-IB',cli,...args], {cwd:root,env})
  const search = async () => JSON.parse((await invoke('search-json','owner/tools','plugin')).stdout)
  const {rows} = await search()
  assert.deepEqual(rows.map(r => [r.kind,r.name,r.ref]), [['codex','demo',sha]])
  assert.deepEqual((await search()).rows, rows)
  assert.match((await invoke('list')).stdout,/이력이 없습니다/)
  const id = rows[0].id
  const cached = join(root,'.agent-local/catalog.noindex/candidates',id + '.json')
  const good = await readFile(cached)
  assert.equal(JSON.parse((await invoke('info-json',id)).stdout).name, 'demo')
  await writeFile(cached,JSON.stringify({...JSON.parse(good),name:'different'}))
  await assert.rejects(invoke('install',id), /다시 검색/)
  await writeFile(cached,good)
  await utimes(cached,0,0)
  await assert.rejects(invoke('install',id), /다시 검색/)
  const config = join(root,'.agent/cli/catalogs.json')
  await mkdir(dirname(config),{recursive:true})
  await writeFile(config,'{"enabled":["git","codex"]}')
  const extra = JSON.parse((await invoke('search-json','outside','plugin')).stdout)
  assert.deepEqual(extra.rows.map(r => [r.name,r.origin,r.path]), [['outside','publisher/outside','.']])
  await writeFile(config,'{"enabled":["git"]}')
  await assert.rejects(search(), /사용할 수 없는 검색 범위/)
  await assert.rejects(stat(join(root,'.agent/cli/catalog/plugins')), {code:'ENOENT'})
})

test('install methods are ranked, limited and selected using the available installer and owner scope', async () => {
  const check = String.raw`
import sys
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import providers as p
class Index:
    root = p.Path(sys.argv[1])
    enabled = [kind for kind in p.KINDS if kind != 'skill']
    def revision(self, repo, ref): return 'f' * 40
    def fetch(self, *args, **kwargs): return {'name':'demo'}
def fixture(index, query, active):
    rows = [{'kind':k, 'name':'demo', 'ref':'1', 'origin':'org/demo', 'path':k} for k in ('codex','claude')]
    rows += [{'kind':k,'name':'demo','ref':'1.0.0','origin':'npm/demo','upstream':'org/demo'} for k in ('npm','npx')]
    rows += [{'kind':'git','name':'demo','ref':'main','origin':'org/demo'},
             {'kind':'brew','name':'demo','ref':'1','origin':'homebrew/core'}]
    rows += [{'kind':'npm','name':'demo-' + str(i),'ref':'1','origin':'npm/demo-' + str(i)} for i in range(7)]
    yield 'fixture', lambda index: [r for r in rows if r['kind'] in active], ()
idx = Index()
with patch.object(p, 'ADAPTERS', (fixture,)), patch.object(p.shutil, 'which', side_effect=lambda x: '/bin/' + x):
    rows, _ = p.search(idx,'demo')
    assert len(rows) == 5
    assert [p.install_method(r) for r in rows] == ['npm','npm','npm','git','brew']
    assert len({(p.install_method(r),p.target(r)) for r in rows}) == 5
    assert p.automatic(rows,'demo')['kind'] == 'npm'
    assert p.automatic(rows,'missing') is None
    rows, _ = p.search(idx,'demo','plugin','git')
    assert len(rows) == 1 and p.install_method(p.automatic(rows,'demo')) == 'git'
    with patch.object(p.shutil,'which',side_effect=lambda x: '/bin/git' if x == 'git' else None):
        rows,_ = p.search(idx,'demo')
        assert p.install_method(p.automatic(rows,'demo')) == 'git'
`
  await run('/usr/bin/python3',['-IB','-c',check,dirname(cli)])
})

test('a catalog miss expands to web search, checks the original declaration and distinguishes same-name publishers', async () => {
  const check = String.raw`
import sys, tempfile
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, sys.argv[1])
import providers as p
from cli import discovery, selected
class Index:
    enabled = ['skill']
    skills = []
    markets = {}
    mirror_listed = False
    def revision(self, repo, ref): return 'a' * 40
    def fetch(self, host, path, **kwargs):
        if host == 'web':
            self.web_calls += 1
            return ''.join('<a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2F' + o + '%2Fnova-ui-skill">result</a>'
                           for o in ('mirror','publisher','bad'))
        if host == 'skillsearch':
            owners = ['publisher','mirror'] if self.mirror_listed else ['publisher']
            return {'skills':[{'skillId':'nova-ui','source':o+'/nova-ui-skill'} for o in owners]}
        if host == 'api':
            return {'full_name':path.removeprefix('repos/'), 'name':'nova-ui-skill','default_branch':'main','fork':False}
        if host == 'raw':
            if '/.claude/skills/' not in path:
                return None
            return '---\nname: ' + ('mismatch' if path.startswith('bad/') else 'nova-ui') + '\n---\n'
        raise AssertionError((host,path))
with tempfile.TemporaryDirectory() as d, patch.object(p,'skill_paths',return_value=['.claude/skills/nova-ui/SKILL.md']):
    idx = Index()
    idx.root = Path(d)
    idx.cache = idx.root / 'cache'
    idx.web_calls = 0
    result = discovery(idx,'Nova UI',['skill'])
    assert idx.web_calls == 1
    assert len(result['rows']) == 2
    row = selected(idx, result['selected'])
    assert row['origin'] == 'publisher/nova-ui-skill' and row['ref'] == 'a' * 40
    assert result['rows'][0]['discoveredBy'] == ['DuckDuckGo','skills.sh']
    idx.mirror_listed = True
    assert discovery(idx,'Nova UI',['skill'])['selected'] is None
    idx.skills = ['publisher/nova-ui-skill']
    assert discovery(idx,'Nova UI',['skill'])['selected'] == result['selected']
    assert idx.web_calls == 2
`
  await run('/usr/bin/python3',['-IB','-c',check,dirname(cli)])
})
