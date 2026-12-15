"""Return source hints from public search results; callers verify each installable artifact."""
import concurrent.futures
import http.client
import re
import urllib.parse
from html.parser import HTMLParser


class ResultLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag != 'a' or 'result-link' not in (attrs.get('class') or '').split():
            return
        url = urllib.parse.urlsplit(attrs.get('href') or '')
        if url.hostname in ('duckduckgo.com', 'lite.duckduckgo.com') and url.path == '/l/':
            link = urllib.parse.parse_qs(url.query).get('uddg', [''])[0]
            url = urllib.parse.urlsplit(link)
        if url.scheme == 'https' and url.netloc == url.hostname and len(self.links) < 10:
            self.links.append(url)


def web_links(index, query, scope):
    keywords = query + (' skill github official' if scope == 'skill' else ' ' + (scope or 'software') + ' official install')
    page = index.fetch('web', 'lite/?' + urllib.parse.urlencode({'q':keywords}), plain=True, ttl=300)
    parser = ResultLinks()
    parser.feed(page)
    if not parser.links and not re.search(r'no results', page, re.I):
        raise ValueError('검색 응답에 결과 목록이 없습니다.')
    hints = []
    for url in parser.links:
        parts = urllib.parse.unquote(url.path).strip('/').split('/')
        if url.hostname in ('github.com', 'www.github.com') and len(parts) >= 2:
            hints.append(('git', '/'.join(parts[:2]).removesuffix('.git')))
        elif url.hostname in ('npmjs.com', 'www.npmjs.com') and parts[0] == 'package':
            hints.append(('npm', '/'.join(parts[1:])))
        elif url.hostname == 'formulae.brew.sh' and len(parts) == 2 and parts[0] in ('formula', 'cask'):
            hints.append((parts[0], parts[1]))
        elif len(url.path) < 300:
            hints.append(('link', url._replace(query='', fragment='').geturl()))
    return hints


def skill_directory(index, query):
    data = index.fetch('skillsearch', 'api/search?' + urllib.parse.urlencode({'q':query, 'limit':5}), ttl=900)
    return [('git', entry['source']) for entry in data['skills']
            if entry.get('skillId') == query and isinstance(entry.get('source'), str)]


def source_hints(index, query, scope, active):
    warnings = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        requests = [('DuckDuckGo', pool.submit(web_links, index, query, scope))]
        if 'skill' in active:
            requests.append(('skills.sh', pool.submit(skill_directory, index, query)))
        hints = {}
        for source, job in requests:
            try:
                for hint in job.result():
                    hints.setdefault(hint, set()).add(source)
            except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException) as error:
                warnings.append(source + ' · ' + str(error)[:100])
    return hints, warnings
