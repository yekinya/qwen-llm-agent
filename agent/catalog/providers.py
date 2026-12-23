"""Catalog adapters return data only. Installation dispatch is separate."""
import concurrent.futures
import hashlib
import json
import http.client
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from bridge import HOSTS, REPO
from web_search import source_hints

DEFAULT_MARKETS = {'codex': ['openai/plugins', 'upstash/context7'],
                   'claude': ['anthropics/claude-plugins-official', 'upstash/context7']}
MANIFEST = {'codex': '.agents/plugins/marketplace.json', 'claude': '.claude-plugin/marketplace.json'}
KINDS = ('codex', 'claude', 'skill', 'brew', 'npm', 'npx', 'git')
SKILLS = ['openai/skills', 'anthropics/skills', 'upstash/context7']
PACKAGE = r'(?:@[a-z0-9][a-z0-9_.-]*/)?[a-z0-9][a-z0-9_.-]*'
SHA = r'[0-9a-f]{40}'
FILTERS = {'plugin': ('codex', 'claude'), 'cli': ('brew', 'npx'), 'repo': ('git',),
           'program': ('npm', 'npx', 'git', 'brew')}
METHOD = {'npm':'npm', 'npx':'npm', 'git':'git', 'codex':'git', 'claude':'git', 'skill':'git', 'brew':'brew'}
PRIORITY = ('npm', 'git', 'brew', '기타')
LIMIT = 5


def install_method(row):
    if row.get('local') and row['kind'] == 'skill':
        return 'local'
    return METHOD.get(row['kind'], '기타')


def target(row):
    if install_method(row) == 'local':
        return row['origin'] + ' · ' + row['ref'][:12]
    if install_method(row) == 'git':
        if row['kind'] == 'git' or row['origin'].lower().endswith('/' + row['name'].lower()):
            return row['origin']
        return row['origin'] + ' · ' + row['name']
    return row['name']


def normalized_query(query):
    value = query.strip().lower()
    if value.startswith('https://github.com/'):
        return parsed_repo(value.rstrip('/')) or value
    if ' ' in value:
        return re.sub(r'[ /]+', '-', value)
    return value.removesuffix('.git') if valid_repo(value) else value


def matches_target(row, query):
    origin = (row.get('upstream') or row['origin']).lower()
    if valid_repo(query):
        return origin == query
    return (row['name'].lower() == query or origin.split('/')[-1] == query
            or (row['kind'] in ('npm','npx') and row['name'] + '@' + row['ref'] == query)
            or (row['kind'] in ('npm','npx') and row['name'].split('/')[-1] == query))


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(data)
    os.replace(out.name, path)


def url(host, path):
    relay = os.environ.get('QWEN4_CATALOG_ENDPOINT')
    return f'{relay}/{host}/{path}' if relay else f'https://{HOSTS[host]}/{path}'


class Index:
    def __init__(self, root):
        self.root = root
        self.locks = {}
        self.lock = threading.Lock()
        self.cache = root / '.agent-local/catalog.noindex'
        for path in (self.cache, root / '.agent/cli/catalogs.json', root / '.agent/cli/catalog'):
            path.resolve().relative_to(root)
        config = root / '.agent/cli/catalogs.json'
        settings = json.loads(config.read_text()) if config.exists() else {}
        self.enabled = settings.get('enabled', list(KINDS))
        if not isinstance(self.enabled, list) or any(p not in KINDS for p in self.enabled):
            raise ValueError('catalogs.json · enabled 목록을 확인하세요.')
        extra_skills = settings.get('skillRepositories', [])
        if not isinstance(extra_skills, list) or len(extra_skills) > 16 or not all(valid_repo(r) for r in extra_skills):
            raise ValueError('skillRepositories에는 owner/repo 목록을 지정하세요.')
        self.skills = list(dict.fromkeys(SKILLS + extra_skills))
        self.markets = {}
        for kind, official in DEFAULT_MARKETS.items():
            extra = settings.get('marketplaces', {}).get(kind, [])
            if not isinstance(extra, list) or len(extra) > 16 or not all(valid_repo(r) for r in extra):
                raise ValueError('marketplaces에는 owner/repo 목록을 지정하세요.')
            self.markets[kind] = list(dict.fromkeys(official + extra))

    def fetch(self, host, path, ttl=900, optional=False, plain=False):
        key = hashlib.sha256((host + '/' + path).encode()).hexdigest()
        with self.lock:
            lock = self.locks.setdefault(key, threading.Lock())
        with lock:
            data = self._bytes(self.cache / 'http' / key, host, path, ttl, optional)
        return None if data is None else data.decode() if plain else json.loads(data)

    def _bytes(self, file, host, path, ttl, optional):
        missing = file.with_suffix('.404')
        if optional and missing.exists() and time.time() - missing.stat().st_mtime < min(ttl, 900):
            return None
        file.resolve().relative_to(self.root)
        if file.exists() and time.time() - file.stat().st_mtime < ttl:
            data = file.read_bytes()
        else:
            req = urllib.request.Request(url(host, path), headers={'User-Agent': 'qwen-local-catalog/1'})
            try:
                with urllib.request.urlopen(req, timeout=10) as res:
                    data = res.read(8 * 1024 * 1024 + 1)
            except urllib.error.HTTPError as e:
                if e.code == 404 and optional:
                    atomic(missing, b'')
                    return None
                raise
            if len(data) > 8 * 1024 * 1024:
                raise ValueError('색인 크기 제한')
            atomic(file, data)
        return data

    def revision(self, repo, ref):
        if re.fullmatch(SHA, ref):
            return ref
        def resolve():
            try:
                j = self.fetch('api', f'repos/{repo}/commits/{urllib.parse.quote(ref, safe="")}')
                return j['sha']
            except urllib.error.HTTPError as e:
                if e.code not in (403, 429):
                    raise
            target = url('git', repo + '.git')
            refs = ['HEAD'] if ref == 'HEAD' else ['refs/heads/' + ref, 'refs/tags/' + ref, 'refs/tags/' + ref + '^{}']
            result = git(self.cache, 'ls-remote', '--exit-code', target, *refs)
            return result.splitlines()[-1].split()[0]
        sha = self.git_cached('revision/' + repo + '/' + ref, 900, resolve)
        if not re.fullmatch(SHA, sha):
            raise ValueError('커밋 확인 실패')
        return sha

    def git_cached(self, key, ttl, read):
        path = self.cache / 'git' / hashlib.sha256(key.encode()).hexdigest()
        with self.lock:
            lock = self.locks.setdefault('git/' + key, threading.Lock())
        with lock:
            if path.exists() and time.time() - path.stat().st_mtime < ttl:
                return json.loads(path.read_text())
            self.cache.mkdir(parents=True, exist_ok=True)
            value = read()
            atomic(path, json.dumps(value).encode())
            return value


def git(cwd, *args):
    env = dict(os.environ, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null',
               GIT_TERMINAL_PROMPT='0', GIT_CEILING_DIRECTORIES=str(cwd))
    p = subprocess.run(['/usr/bin/git', '-c', 'core.hooksPath=/dev/null', *args], cwd=cwd, env=env,
                       capture_output=True, text=True, timeout=35)
    if p.returncode:
        raise ValueError('공개 Git 원본 조회 실패')
    return p.stdout


def skill_paths(index, repo, sha):
    def read():
        try:
            tree = index.fetch('api', f'repos/{repo}/git/trees/{sha}?recursive=1', ttl=86400)
            if not tree.get('truncated'):
                return [n['path'] for n in tree['tree'] if n['type'] == 'blob' and n['path'].split('/')[-1] == 'SKILL.md']
        except urllib.error.HTTPError as e:
            if e.code not in (403, 429):
                raise
        with tempfile.TemporaryDirectory(dir=index.cache) as temp:
            git(temp, 'init', '-q', '--bare')
            git(temp, 'fetch', '-q', '--depth=1', '--filter=blob:none', '--no-tags', url('git', repo + '.git'), sha)
            paths = git(temp, 'ls-tree', '-r', '--name-only', 'FETCH_HEAD')
            return [path for path in paths.splitlines() if path.split('/')[-1] == 'SKILL.md']
    return index.git_cached('skills/' + repo + '/' + sha, 86400, read)



def valid_repo(repo):
    return isinstance(repo, str) and bool(re.fullmatch(REPO, repo)) and not any(
        x in ('.', '..') or x.startswith('-') for x in repo.split('/'))


def parsed_repo(value):
    repo = re.sub(r'^https://github\.com/', '', value).removesuffix('.git')
    return repo if valid_repo(repo) else None


def market(index, query, kind, repo):
    revision = index.revision(repo, 'HEAD')
    j = index.fetch('raw', f'{repo}/{revision}/{MANIFEST[kind]}', optional=True)
    if not j and (not query or query == repo.split('/')[-1].lower()):
        metadata = '.codex-plugin/plugin.json' if kind == 'codex' else '.claude-plugin/plugin.json'
        root = index.fetch('raw', f'{repo}/{revision}/{metadata}', optional=True)
        if root and isinstance(root.get('name'), str):
            j = {'plugins': [{'name':root['name'], 'source':'.'}]}
    rows = []
    for entry in (j or {}).get('plugins', []):
        name = entry.get('name', '')
        if not re.fullmatch(r'[a-z0-9][\w.-]*', name, re.I) or query not in name.lower():
            continue
        src = entry.get('source')
        src = {'source': 'local', 'path': src} if isinstance(src, str) else src
        if not isinstance(src, dict):
            continue
        path = src.get('path', '.').removeprefix('./').rstrip('/') or '.'
        if path != '.' and any(not re.fullmatch(r'[\w.-]+', s) or s in ('.','..') or s.startswith('-') for s in path.split('/')):
            continue
        if src.get('source') == 'local':
            origin, rev = repo, revision
        elif src.get('source') in ('github', 'url', 'git', 'git-subdir'):
            origin = parsed_repo(src.get('repo') or src.get('url') or '')
            if not origin:
                continue
            rev = src.get('sha') or src.get('ref') or 'HEAD'
        else:
            continue
        rows.append(dict(kind=kind, name=name, origin=origin, path=path, ref=rev, catalog=repo))
    return rows


def declared_skill(index, repo, sha, path):
    body = index.fetch('raw', f'{repo}/{sha}/{path}', optional=True, plain=True, ttl=86400)
    header = (body or '').split('---', 2)
    if len(header) == 3 and not header[0].strip():
        match = re.search(r"""^name:[ \t]*['"]?([a-z0-9][a-z0-9._-]*)['"]?[ \t]*$""", header[1], re.M)
        return match[1] if match else None


def skills(index, query, repo):
    sha = index.revision(repo, 'HEAD')
    rows = []
    for skill_file in skill_paths(index, repo, sha):
        path = skill_file.split('/')
        if len(path) == 1:
            name = declared_skill(index, repo, sha, 'SKILL.md')
            if not name:
                continue
        else:
            name = path[-2]
        if re.fullmatch(r'[a-z0-9][a-z0-9._-]*', name) and query.replace(' ', '-') in name:
            rows.append(dict(kind='skill', name=name, origin=repo, path='/'.join(path[:-1]) or '.', ref=sha))
    preferred = {}
    for row in sorted(rows, key=lambda r: (not r['path'].startswith('skills/'), len(r['path']), r['path'])):
        preferred.setdefault(row['name'], row)
    return list(preferred.values())


def package_origin(package):
    repository = package.get('repository') or {}
    link = repository.get('url', '') if isinstance(repository, dict) else str(repository)
    source = re.search(r'github[.]com[/:]([\w.-]+/[\w.-]+)', link)
    return parsed_repo(source[1]) if source else None


def packages(index, query, kinds, exact=False):
    encode = lambda value: urllib.parse.quote(value, safe='')
    # Exact registry lookup works even for a new/scoped package missing from search.
    pinned = re.fullmatch('(' + PACKAGE + r')@(\d+\.\d+\.\d+[a-zA-Z0-9.+-]*)', query)
    version = pinned[2] if pinned else 'latest'
    if pinned:
        query = pinned[1]
    names = [query] if re.fullmatch(PACKAGE, query) else []
    if not exact and not pinned and (not query.startswith('@') or not names):
        hits = index.fetch('npm', '-/v1/search?' + urllib.parse.urlencode({'text': query, 'size': 5}))
        names = list(dict.fromkeys(names + [x['package']['name'] for x in hits['objects']]))
    rows = []
    for name in names:
        if not re.fullmatch(PACKAGE, name) or query not in name:
            continue
        j = index.fetch('npm', encode(name) + '/' + encode(version), optional=True)
        if not j or j.get('name') != name or not j.get('dist', {}).get('integrity'):
            continue
        upstream = package_origin(j)
        for kind in kinds:
            if kind == 'npx' and not j.get('bin'):
                continue
            rows.append(dict(kind=kind, name=name, origin='npm/' + name, ref=j['version'],
                             integrity=j['dist']['integrity'], upstream=upstream, publisher=(j.get('_npmUser') or {}).get('name', ''),
                             bins=list(j['bin'])[:8] if isinstance(j.get('bin'), dict) else ([name.split('/')[-1]] if j.get('bin') else [])))
    return rows


def homebrew(index, query, group):
    if not re.fullmatch(r'[\w@+.-]+', query):
        return []
    exact = index.fetch('brew', f'api/{group}/{query}.json', optional=True)
    if exact:
        matches = [query]
    else:
        listing = index.fetch('brew', group + '/', ttl=86400, plain=True)
        matches = sorted(set(re.findall(r'href="/' + group + r'/([\w@+.-]+)"', listing)), key=lambda s:(len(s),s))
        matches = [n for n in matches if query in n][:3]
    rows = []
    for n in matches:
        j = exact or index.fetch('brew', f'api/{group}/{n}.json')
        if (j.get('token') or j.get('name')) != n:
            continue
        rows.append(dict(kind='brew', name=n, origin='homebrew/' + ('cask' if group == 'cask' else 'core'),
                         group=group, ref=j['version'] if group == 'cask' else j['versions']['stable']))
    return rows


def github(index, query):
    if valid_repo(query):
        try:
            item = index.fetch('api', 'repos/' + query, optional=True)
            items = [item] if item else []
        except urllib.error.HTTPError as e:
            if e.code not in (403, 429):
                raise
            return [dict(kind='git', name=query.split('/')[-1], origin=query, ref=index.revision(query, 'HEAD'))]
    else:
        # Resolve the publisher's repository before falling back to GitHub name search.
        known = set(index.skills).union(*index.markets.values())
        repos = sorted(repo for repo in known if repo.lower().split('/')[-1] == query)
        if not repos and re.fullmatch(PACKAGE, query) and any(k in index.enabled for k in ('npm','npx')):
            try:
                package = index.fetch('npm', urllib.parse.quote(query, safe='') + '/latest', optional=True)
                upstream = package_origin(package) if package and package.get('name') == query else None
                if upstream:
                    repos.append(upstream)
            except (OSError, ValueError, http.client.HTTPException):
                pass  # The public GitHub catalog is independently usable.
        if repos:
            return [dict(kind='git', name=query, origin=repo, ref='HEAD') for repo in repos]
        j = index.fetch('api', 'search/repositories?' + urllib.parse.urlencode({'q': query + ' in:name', 'per_page': 5}))
        items = j['items']
    return [dict(kind='git', name=j['name'], origin=j['full_name'], ref=j['default_branch'])
            for j in items if valid_repo(j['full_name']) and not j.get('archived') and query in j['full_name'].lower()]


def marketplace_jobs(index, query, active):
    for kind in ('codex', 'claude'):
        if kind not in active:
            continue
        scoped = valid_repo(query)
        for repo in ([query] if scoped else index.markets[kind]):
            yield 'git/' + repo, market, ('' if scoped else query, kind, repo)


def skill_jobs(index, query, active):
    if 'skill' in active:
        scoped = valid_repo(query)
        for repo in ([query] if scoped else index.skills):
            yield 'git/' + repo, skills, ('' if scoped else query, repo)


def brew_jobs(index, query, active):
    if 'brew' in active:
        for group in ('formula', 'cask'):
            yield 'brew/' + group, homebrew, (query, group)


def npm_jobs(index, query, active):
    kinds = [k for k in ('npm', 'npx') if k in active]
    if kinds:
        yield '/'.join(kinds), packages, (query, kinds)


def github_jobs(index, query, active):
    if 'git' in active:
        yield 'git', github, (query,)


# Each adapter declares independent lookups; the resolver owns ranking and selection.
ADAPTERS = (marketplace_jobs, skill_jobs, brew_jobs, npm_jobs, github_jobs)


def probe_hint(index, hint, query, active):
    kind, name = hint
    if kind == 'npm' and re.fullmatch(PACKAGE, name):
        kinds = [k for k in ('npm','npx') if k in active]
        return packages(index, name, kinds, exact=True) if kinds else []
    if kind in ('formula','cask') and 'brew' in active and re.fullmatch(r'[a-z0-9][a-z0-9@+.-]*', name):
        return [r for r in homebrew(index, name, kind) if r['name'] == name]
    if kind != 'git' or not valid_repo(name) or not any(k in active for k in ('git','skill','codex','claude')):
        return []
    try:
        repo = index.fetch('api', 'repos/' + name, optional=True)
        if (not repo or repo.get('full_name', '').lower() != name.lower() or repo.get('fork')
                or repo.get('archived') or repo.get('private')):
            return []
        ref = repo['default_branch']
    except urllib.error.HTTPError as error:
        if error.code not in (403, 429):
            raise
        # Anonymous API quotas do not apply to the public Git transport.
        ref = index.revision(name, 'HEAD')
    rows = []
    if 'git' in active:
        rows.append(dict(kind='git', name=name.split('/')[1], origin=name, ref=ref))
    if 'skill' in active:
        sha = index.revision(name, 'HEAD')
        for folder in ('skills', '.claude/skills', '.agents/skills'):
            path = folder + '/' + query
            # Check the publisher's declaration before enumerating a potentially large collection.
            if declared_skill(index, name, sha, path + '/SKILL.md') == query:
                rows.append(dict(kind='skill', name=query, origin=name, path=path, ref=sha))
                break
        else:
            rows.extend(skills(index, query, name))
    for fmt in ('codex', 'claude'):
        if fmt in active:
            rows.extend(market(index, query, fmt, name))
    return rows


def discover_web(index, query, provider, active):
    hints, warnings = source_hints(index, query, provider, active)
    rows = []
    eligible = {}
    # Verify independent origins first, bounded even if a search engine returns many results.
    compatible = {'git':{'git','skill','claude','codex'}, 'npm':{'npm','npx'}, 'formula':{'brew'}, 'cask':{'brew'}}
    ranked = sorted((h for h in hints if compatible.get(h[0], set()).intersection(active)),
                    key=lambda hint: -len(hints[hint]))[:LIMIT]
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        probes = {hint:pool.submit(probe_hint, index, hint, query, active) for hint in ranked}
        for hint, future in probes.items():
            try:
                for candidate in future.result():
                    row, warning = verify(index, candidate)
                    if warning:
                        warnings.append(warning)
                    if not row:
                        continue
                    row['discoveredBy'] = sorted(hints[hint])
                    rows.append(row)
                    repo_name = hint[1].lower().split('/')[-1]
                    # A same-named skill in a collection is a candidate, not a publisher match.
                    if (matches_target(row, query) and (row['kind'] in ('npm', 'npx')
                            or repo_name in (query, query + '-skill', query + '-plugin', query + '-cli'))):
                        publisher = (install_method(row), row.get('upstream') or row['origin'])
                        eligible[publisher] = max(eligible.get(publisher, 0), len(hints[hint]))
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, http.client.HTTPException) as error:
                warnings.append(hint[1] + ' · 원본 확인 실패 · ' + str(error)[:80])
    for row in rows:
        method = install_method(row)
        highest = max((score for (m, _), score in eligible.items() if m == method), default=0)
        sources = {origin for (m, origin), score in eligible.items() if m == method and score == highest}
        row['webAuto'] = sources == {row.get('upstream') or row['origin']}
    if not rows and provider != 'skill':
        warnings.extend('웹 검색 참고 링크 · ' + value for kind, value in hints if kind == 'link')
    return rows, warnings


def search(index, query, provider=None, method=None):
    query = normalized_query(query)
    if not re.fullmatch(r'[@a-z0-9][a-z0-9_@./+ -]{0,127}', query) or '..' in query:
        raise ValueError('패키지 이름 또는 GitHub owner/repo를 입력하세요.')
    active = [k for k in FILTERS.get(provider, (provider,)) if k in index.enabled] if provider else index.enabled
    if method:
        if method in PRIORITY:
            active = [kind for kind in active if METHOD.get(kind, '기타') == method]
        else:
            active = [kind for kind in active if kind in FILTERS.get(method, (method,))]
    if not active and (provider or method):
        raise ValueError('사용할 수 없는 검색 범위 · ' + ' '.join(filter(None, (provider, method))))
    jobs = [job for adapter in ADAPTERS for job in adapter(index, query, active)]
    rows, warnings = [], []
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        futures = {pool.submit(fn, index, *args): label for label, fn, args in jobs}
        for f in concurrent.futures.as_completed(futures):
            try:
                rows.extend(f.result())
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, http.client.HTTPException) as e:
                warnings.append(futures[f] + ' · ' + str(getattr(e, 'reason',e))[:100])
    # Exact-name public repositories may publish their own manifests outside the seeded markets.
    formats = [k for k in ('codex', 'claude', 'skill') if k in active and not any(r['kind'] == k for r in rows)]
    if formats and 'git' in index.enabled and not valid_repo(query):
        try:
            repositories = [r for r in rows if r['kind'] == 'git'] if 'git' in active else github(index, query)
            origins = [r['origin'] for r in repositories if r['name'].lower() == query][:2]
            with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
                probes = {pool.submit(skills, index, query, repo) if k == 'skill' else
                          pool.submit(market, index, query, k, repo):repo for k in formats for repo in origins}
                for future, repo in probes.items():
                    try:
                        rows.extend(future.result())
                    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, http.client.HTTPException):
                        warnings.append(repo + ' · 공개 배포 목록 확인 실패')
        except (OSError, ValueError, KeyError, http.client.HTTPException):
            warnings.append('GitHub 추가 검색 제한 · owner/repo를 지정하면 직접 확인합니다.')
    known_origins = {r['origin'].lower() for r in rows if r['kind'] in ('codex','claude','skill')}
    def rank(row):
        origin = (row.get('upstream') or row['origin']).lower()
        name = row['name'].lower()
        return (not matches_target(row, query), PRIORITY.index(install_method(row)),
                valid_repo(query) and provider in (None,'git','repo') and row['kind'] != 'git',
                (provider in ('npm','npx') and name != query), origin not in known_origins, name != query, origin.split('/')[-1] != query,
                KINDS.index(row['kind']), len(name), name, origin, row.get('catalog',''), row.get('path',''))
    def usable_artifact(row):
        return provider != 'program' or row['kind'] not in ('npm','npx') or bool(row.get('bins'))

    usable = {m for m in ('git','npm') if shutil.which(m)}
    rows = [r for r in rows if install_method(r) not in ('git','npm') or install_method(r) in usable]
    shortlist = sorted(filter(usable_artifact, rows), key=rank)[:40]
    routes = {}
    installed = set()
    installed_dir = index.root / '.agent/cli/catalog/installed'
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for row, warning in pool.map(lambda r: verify(index, r), shortlist):
            if warning:
                warnings.append(warning)
            if not row:
                continue
            route = (install_method(row), target(row))
            if (installed_dir / (row['id'] + '.json')).is_file():
                installed.add(row['id'])
            if route not in routes or row['id'] in installed:
                routes[route] = row
    if active and not valid_repo(query) and not any(matches_target(r, query) for r in routes.values()):
        extra, issues = discover_web(index, query, provider, active)
        warnings.extend(issues)
        for row in filter(usable_artifact, extra):
            method = install_method(row)
            if method not in ('npm','git') or method in usable:
                routes.setdefault((method, target(row)), row)
    verified = sorted(routes.values(), key=lambda r: (PRIORITY.index(install_method(r)), r['id'] not in installed,
                                                       not r.get('webAuto', True)))
    # Exact package, upstream project or explicit repository wins over text-search lookalikes.
    matches = [row for row in verified if matches_target(row, query)]
    visible = (matches + [r for r in verified if r not in matches])[:LIMIT]
    return sorted(visible, key=lambda r: PRIORITY.index(install_method(r))), sorted(set(warnings))


def automatic(rows, query):
    query = normalized_query(query)
    for row in rows:
        method = install_method(row)
        if valid_repo(query) and len(rows) > 1 and row['name'].lower() != query.split('/')[-1]:
            continue
        if row.get('webAuto', True) and matches_target(row, query) and method in ('npm', 'git') and shutil.which(method):
            return row
    return None


def verify(index, row):
    try:
        if row['kind'] == 'skill':
            folder = row['path'] + '/' if row['path'] != '.' else ''
            if declared_skill(index, row['origin'], row['ref'], folder + 'SKILL.md') != row['name']:
                return None, None
        if row['kind'] in ('codex','claude','git'):
            row['ref'] = index.revision(row['origin'], row['ref'])
        if row['kind'] in ('codex','claude'):
            folder = row['path'].strip('/') + '/' if row['path'] != '.' else ''
            metadata = '.codex-plugin/plugin.json' if row['kind'] == 'codex' else '.claude-plugin/plugin.json'
            path = row['origin'] + '/' + row['ref'] + '/' + folder + metadata
            manifest = index.fetch('raw', path, ttl=86400, optional=True)
            if not manifest or manifest.get('name') != row['name']:
                return None, None
    except (OSError, ValueError, AttributeError, KeyError, subprocess.SubprocessError, http.client.HTTPException):
        return None, row['origin'] + '/' + row['name'] + ' · 원본 확인 실패'
    row['id'] = hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()[:16]
    return row, None
