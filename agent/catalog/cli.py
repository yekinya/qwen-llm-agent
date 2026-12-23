"""Project catalog commands. All project mutations run in the workspace sandbox."""
import argparse
import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bridge import CONTEXT7_ENV
import local_skills
from providers import Index, automatic, install_method, target, SHA, PACKAGE, atomic, search, url, valid_repo, normalized_query, skills, verify

HELP = """카탈로그 명령
/catalog search 이름 [program|plugin|skill|cli|npm|git|brew|npx|codex|claude]
/catalog install 이름 [방식] 또는 후보ID [--save-dev]
/catalog search 스킬ID skill [local|git]
/catalog install owner/repo#스킬ID skill git
/catalog sources
/catalog list"""


def run(args, cwd, env, timeout=180):
    p = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if p.returncode:
        message = (p.stderr or p.stdout).strip().splitlines()
        raise ValueError('\n'.join(message[-5:]).replace(env.get('QWEN4_CATALOG_ENDPOINT', 'unlikely://'), '[catalog]')[:700])
    return p.stdout.strip()


def write_json(file, value):
    atomic(file, json.dumps(value, ensure_ascii=False).encode())


def checkout(row, stage, plugin):
    repo, sha = row['origin'], row['ref']
    if not valid_repo(repo) or not re.fullmatch(SHA, sha):
        raise ValueError('GitHub 원본 또는 커밋 형식 오류')
    work = stage / 'checkout'
    work.mkdir()
    env = dict(os.environ, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null', GIT_TERMINAL_PROMPT='0',
               GIT_CEILING_DIRECTORIES=str(stage))
    def git(*args):
        return run(['/usr/bin/git', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never', *args], work, env)
    git('init', '-q')
    git('remote', 'add', 'origin', url('git', repo + '.git'))
    path = row.get('path', '.')
    if path != '.' and (path.startswith('/') or not all(re.fullmatch(r'[\w.-]+', s) and s not in ('.','..') for s in path.split('/'))):
        raise ValueError('플러그인 경로 오류')
    if plugin and path != '.':
        git('config', 'remote.origin.promisor', 'true')
        git('config', 'remote.origin.partialclonefilter', 'blob:none')
        git('sparse-checkout', 'set', '--no-cone', '/' + path + '/')
    fetch_args = ['--filter=blob:none'] if plugin and path != '.' else []
    git('fetch', '-q', '--depth=1', *fetch_args, 'origin', sha)
    git('checkout', '-q', '--detach', 'FETCH_HEAD')
    if git('rev-parse', 'HEAD') != sha:
        raise ValueError('Git 커밋 불일치')
    git('remote', 'set-url', 'origin', 'https://github.com/' + repo + '.git')
    if not plugin:
        return work
    src = work / path
    if row['kind'] == 'skill':
        if not src.resolve().is_relative_to(work) or not (src / 'SKILL.md').is_file():
            raise ValueError('요청한 SKILL.md를 찾지 못했습니다.')
        if path == '.':
            clean = stage / 'skill'
            shutil.copytree(src, clean, symlinks=True, ignore=shutil.ignore_patterns('.git'))
            return clean
        return src
    manifest = src / ('.codex-plugin' if row['kind'] == 'codex' else '.claude-plugin') / 'plugin.json'
    if not src.resolve().is_relative_to(work) or not manifest.resolve().is_relative_to(src.resolve()):
        raise ValueError('플러그인 경로가 저장소를 벗어납니다.')
    if not manifest.is_file() or json.loads(manifest.read_text()).get('name') != row['name']:
        raise ValueError('원본 플러그인 매니페스트의 이름을 확인할 수 없습니다.')
    for folder, dirs, files in os.walk(src):
        if '.git' in dirs:
            dirs.remove('.git')
        for name in dirs + files:
            if (Path(folder) / name).is_symlink():
                raise ValueError('심볼릭 링크가 있는 플러그인은 자동 등록할 수 없습니다.')
    dest = stage / 'plugin'
    shutil.copytree(src, dest, ignore=shutil.ignore_patterns('.git'))
    return dest


def npm_install(index, row, dest, save_dev=False):
    name, version = row['name'], row['ref']
    if not re.fullmatch(PACKAGE, name) or not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+[a-zA-Z0-9.+-]*', version):
        raise ValueError('npm 이름 또는 버전 오류')
    npm = shutil.which('npm')
    if not npm:
        raise ValueError('이 Mac에서 npm을 찾지 못했습니다.')
    env = dict(os.environ, npm_config_cache=str(index.root / '.agent-local/.npm'), npm_config_userconfig='/dev/null',
               npm_config_globalconfig=str(index.cache / 'empty-global.npmrc'), npm_config_registry=url('npm', ''), npm_config_replace_registry_host='always',
               npm_config_omit_lockfile_registry_resolved='true', npm_config_fetch_retries='1', npm_config_fetch_timeout='20000')
    # No lifecycle scripts run; verify the downloaded identity against the registry receipt.
    run([npm, 'install', '--prefix', str(dest), '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact',
         '--package-lock=true', *(['--save-dev'] if save_dev else []), '--', name + '@' + version], dest, env)
    record = json.loads((dest / 'package-lock.json').read_text())['packages']['node_modules/' + name]
    if record.get('version') != version or record.get('integrity') != row['integrity']:
        raise ValueError('설치한 npm 버전 또는 무결성 값이 색인과 다릅니다.')


def selected(index, key):
    if not re.fullmatch('[0-9a-f]{16}', key):
        raise ValueError('search 결과에 표시된 후보 ID를 입력하세요.')
    candidate = index.cache / 'candidates' / (key + '.json')
    if not candidate.exists() or time.time() - candidate.stat().st_mtime > 86400:
        raise ValueError('현재 프로젝트에서 다시 검색하고 표시된 후보를 선택하세요.')
    row = json.loads(candidate.read_text())
    if hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()[:16] != key or row['kind'] not in index.enabled:
        raise ValueError('후보를 다시 검색하세요.')
    return row


def install(index, key, save_dev=False):
    row = selected(index, key)
    catalog = index.root / '.agent/cli/catalog'
    receipt = catalog / 'installed' / (key + '.json')
    kind = row['kind']
    if save_dev and kind != 'npm':
        raise ValueError('--save-dev는 프로젝트 npm 패키지에만 사용할 수 있습니다.')
    if kind == 'brew':
        command = shlex.join(['qwen', 'catalog', 'brew', row['group'], row['name'], row['ref']])
        return f"Homebrew {row['origin']} · {row['name']} {row['ref']}\nMac 터미널에서 실행하세요.\n{command}"
    catalog.mkdir(parents=True, exist_ok=True)
    with (catalog / '.install.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        message = install_locked(index, catalog, receipt, key, row, save_dev)
        if kind in ('npm', 'npx') and row['name'] == '@upstash/context7-mcp' and row.get('upstream') == 'upstash/context7':
            prefix = index.root if kind == 'npm' else catalog / 'tools' / key
            message += register_context7(index.root, prefix)
        return message


def register_context7(root, prefix):
    package = prefix / 'node_modules/@upstash/context7-mcp'
    manifest = json.loads((package / 'package.json').read_text())
    if manifest.get('mcpName') != 'io.github.upstash/context7':
        return ''
    entry = (package / manifest['bin']['context7-mcp']).resolve(strict=True)
    entry.relative_to(package.resolve())
    server = {'type':'stdio', 'command':'node', 'args':[str(entry.relative_to(root))],
              'env':{'CONTEXT7_API_URL':'${' + CONTEXT7_ENV + '}'}}
    path = root / '.agent/cli/mcp.json'
    config = {}
    for config_path in (root / '.mcp.json', path):
        if config_path.exists():
            existing = json.loads(config_path.read_text())
            if not isinstance(existing, dict) or not isinstance(existing.get('mcpServers', {}), dict):
                raise ValueError(f'프로젝트 MCP 설정 형식을 확인하세요 · {config_path}')
            if 'context7' in existing.get('mcpServers', {}):
                return '\n프로젝트 MCP 설정에 context7 등록됨'
            if config_path == path:
                config = existing
    config.setdefault('mcpServers', {})['context7'] = server
    write_json(path, config)
    return '\n프로젝트 MCP에 context7 등록 · 다음 Qwen 세션부터 사용'


def install_locked(index, catalog, receipt, key, row, save_dev=False):
    kind = row['kind']
    plugin = kind in ('codex', 'claude')
    category = 'plugins' if plugin else ('repos' if kind == 'git' else 'tools')
    dest = (catalog / category / key) if kind != 'npm' else index.root
    if kind == 'skill':
        dest = index.root / '.agent/cli/config/skills' / row['name']
        if not re.fullmatch(local_skills.NAME, row['name']) or dest.resolve() != dest:
            raise ValueError('스킬 설치 경로 오류')
    if plugin:
        for entry in (catalog / 'installed').glob('*.json'):
            old = json.loads(entry.read_text())
            if old['kind'] in ('codex','claude') and old['name'] == row['name'] and old['id'] != key and (index.root / old['location']).exists():
                raise ValueError('이 프로젝트에 같은 이름의 플러그인이 등록되어 있습니다 · ' + old['id'])
    if receipt.exists() and dest.exists():
        if kind == 'npm':
            manifest = index.root / 'node_modules' / row['name'] / 'package.json'
            project = index.root / 'package.json'
            declared = json.loads(project.read_text()) if project.exists() else {}
            groups = ['devDependencies'] if save_dev else ['dependencies', 'devDependencies']
            if (any(row['name'] in declared.get(group, {}) for group in groups) and manifest.exists()
                    and json.loads(manifest.read_text()).get('version') == row['ref']):
                return '이미 설치됨 · ' + row['name'] + ' · ' + str(dest)
        else:
            return '이미 설치됨 · ' + row['name'] + ' · ' + str(dest)
    publication = dict(row, id=key, location=str(dest.relative_to(index.root)))
    pending = index.cache / 'pending' / (key + '.json')
    if dest.exists() and kind != 'npm':
        if pending.exists() and json.loads(pending.read_text()) == [dest.stat().st_dev, dest.stat().st_ino]:
            write_json(receipt, publication)
            pending.unlink()
            return '설치 확인 · ' + str(dest)
        raise ValueError('이미 사용 중인 설치 경로 · ' + str(dest))
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=index.cache) as temp:
        stage = Path(temp)
        built = None
        if kind in ('npm','npx'):
            prefix = index.root if kind == 'npm' else stage / 'tool'
            prefix.mkdir(exist_ok=True)
            npm_install(index, row, prefix, save_dev)
            if kind == 'npx':
                built = prefix
        elif kind == 'skill':
            source = local_skills.stage_local(index.root, row, stage) if row.get('local') else checkout(row, stage, True)
            skills = stage / '.agent/cli/config/skills'
            skills.mkdir(parents=True)
            run([sys.executable, '-IB', str(Path(__file__).resolve().parent / 'install-skill.py'),
                 row['name'], str(source)], stage, dict(os.environ, QWEN4_WORKSPACE=str(stage)))
            built = skills / row['name']
        else:
            built = checkout(row, stage, plugin)
        if built:
            st = built.stat()
            write_json(pending, [st.st_dev, st.st_ino])
            built.rename(dest)
        write_json(receipt, publication)
        pending.unlink(missing_ok=True)
    detail = ''
    if plugin:
        detail = '\n다음 qwen 세션에서 플러그인을 로드합니다.'
    if kind == 'npx':
        detail = '\n실행 파일 · ' + ', '.join(str(dest / 'node_modules/.bin' / b) for b in row['bins'])
    return '설치 완료 · ' + row['name'] + ' · ' + row['ref'] + '\n' + str(dest) + detail


def discovery(index, query, filters):
    # Keep a standalone filter's native meaning (e.g. git = repository).
    # With an artifact type, intersect its compatible install methods instead.
    filters = list(dict.fromkeys(filters))
    filters.sort(key=lambda f: f in ('npm','git','brew'))
    rows, warnings = [], []
    skill = filters in (['skill'], ['skill', 'local'], ['skill', 'git'])
    if skill and 'skill' not in index.enabled:
        raise ValueError('스킬 카탈로그가 비활성화되어 있습니다.')
    if skill and 'git' not in filters:
        rows, warnings = local_skills.discover(index.root, normalized_query(query))
        for row in rows:
            row['id'] = hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()[:16]
    local = bool(rows)
    if skill and '#' in query and 'local' not in filters:
        repo, name = query.split('#', 1)
        if not valid_repo(repo) or not re.fullmatch(local_skills.NAME, name):
            raise ValueError('owner/repo#스킬ID 형식으로 지정하세요.')
        for candidate in skills(index, name, repo):
            if candidate['name'] == name:
                row, issue = verify(index, candidate)
                if row:
                    rows.append(row)
                if issue:
                    warnings.append(issue)
    elif not local and 'local' not in filters:
        rows, remote = search(index, query, *filters)
        warnings.extend(remote)
    for row in rows:
        write_json(index.cache / 'candidates' / (row['id'] + '.json'),
                   {k:v for k,v in row.items() if k not in ('id','discoveredBy','webAuto')})
    chosen = (rows[0] if len(rows)==1 else None) if local or (skill and '#' in query) else automatic(rows, query)
    if not chosen and rows and 'brew' in filters and rows[0]['name'].lower() == query.lower():
        chosen = rows[0]
    return dict(rows=[dict(r, label=install_method(r), display=describe(r)) for r in rows],
                selected=chosen['id'] if chosen else None, warnings=warnings)


def choices(result):
    if result['rows']:
        return '\n'.join(row['display'] for row in result['rows'])
    return '\n'.join(['설치 후보 없음', *result['warnings'][:3]])


def main(argv):
    if argv in (['--help'], ['-h']):
        return HELP
    p = argparse.ArgumentParser(add_help=False)
    p.add_argument('op', nargs='?', default='help')
    p.add_argument('args', nargs='*')
    p.add_argument('--save-dev', action='store_true')
    opt = p.parse_args(argv)
    if opt.save_dev and opt.op != 'install':
        raise ValueError('--save-dev는 install에서만 사용할 수 있습니다.')
    if opt.op in ('help', '--help'):
        return HELP
    index = Index(Path(os.environ.get('QWEN4_WORKSPACE', os.getcwd())).resolve())
    if opt.op == 'sources' and not opt.args:
        sources = {**index.markets, 'skill':['프로젝트·사용자 로컬 스킬', *index.skills], 'brew':['Homebrew Formulae / Casks'],
                   'npm':['npm Registry'], 'npx':['npm Registry · bin 제공 패키지'], 'git':['GitHub 공개 저장소']}
        return '\n'.join(k + ' · ' + ', '.join(sources[k]) for k in index.enabled)
    if opt.op == 'list' and not opt.args:
        files = sorted((index.root / '.agent/cli/catalog/installed').glob('*.json'))
        return '\n'.join(describe(json.loads(f.read_text())) for f in files) or '프로젝트 카탈로그 설치 이력이 없습니다.'
    if opt.op == 'info-json' and len(opt.args) == 1:
        return json.dumps(selected(index, opt.args[0]), ensure_ascii=False)
    if opt.op == 'install' and len(opt.args) == 1 and re.fullmatch('[0-9a-f]{16}', opt.args[0]):
        return install(index, opt.args[0], opt.save_dev)
    if opt.op in ('install','search','search-json') and 1 <= len(opt.args) <= 3:
        result = discovery(index, opt.args[0], opt.args[1:])
        if opt.op == 'search-json':
            return json.dumps(result, ensure_ascii=False)
        if opt.op == 'install' and result['selected']:
            row = next(row for row in result['rows'] if row['id'] == result['selected'])
            return row['display'] + '\n' + install(index, row['id'], opt.save_dev)
        if opt.op == 'install' and result['rows']:
            return '\n'.join(row['display'] + ' · /catalog install ' + row['id'] for row in result['rows'])
        return choices(result)
    raise ValueError(HELP)


def describe(row):
    return install_method(row) + ' · ' + target(row)


if __name__ == '__main__':
    try:
        print(main(sys.argv[1:]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print('카탈로그 · ' + str(error), file=sys.stderr)
        sys.exit(1)
