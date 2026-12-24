"""Read-only HTTPS transport for public registries from an otherwise offline CLI."""
import contextlib
import http.client
import http.server
import re
import secrets
import socket
import threading
import urllib.parse
import json
from pathlib import Path
import subprocess
import os
import signal
import time

HOSTS = {'npm': 'registry.npmjs.org', 'api': 'api.github.com', 'raw': 'raw.githubusercontent.com',
         'brew': 'formulae.brew.sh', 'git': 'github.com',
         'web': 'lite.duckduckgo.com', 'skillsearch': 'www.skills.sh'}
SEARCH_PATHS = {'web': 'lite/', 'skillsearch': 'api/search'}
CONTEXT7_ENV = 'QWEN4_CONTEXT7_API_URL'
CONTEXT7_READS = ('/api/v2/libs/search', '/api/v2/context')
REPO = r'[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+'
LIMIT = 128 * 1024 * 1024


RUN_LIMIT = 256 * 1024
SECRET_REF = re.compile(r'secret:([A-Za-z][A-Za-z0-9_-]{0,39})\.(?:user|password)')
SEALED_REF = re.compile(r'\[private:(?:user|password|email|phone):p[0-9a-f]{16}\]')


def flow_request(data, project, node, logins=None, sessions=None):
    """Attach the stored logins a flow names and its saved, decrypted browser state."""
    request = {k: data[k] for k in ('url', 'steps', 'size') if k in data}
    if data.get('show') is True:
        request['show'] = True   # the owner wants to watch the work browser's window
    values = [step['value'] for step in data['steps'] if isinstance(step, dict) and isinstance(step.get('value'), str)]
    names = sorted({m[1] for v in values for m in [SECRET_REF.fullmatch(v)] if m})
    sealed = sorted({v for v in values if SEALED_REF.fullmatch(v)})
    if sealed:
        # A value the owner gave in the conversation. The session holds only its reference.
        try:
            from vault import sealed_values
            request['secrets'] = sealed_values(node, sealed)
        except KeyError as missing:
            return {'errors': ['보관된 참조 없음 · ' + str(missing.args[0]) + ' · 오너가 값을 다시 알려주거나 /login 별칭 으로 등록해야 합니다.']}
        except Exception:
            return {'errors': ['개인 보관소를 열 수 없습니다 · qwen secret status 로 확인하세요.']}
    site = site_of(data['url'])
    if site:
        # A site outside this machine starts from the state its last login left. Stored values are typed
        # there only by qwen browser login, which binds them to the site they belong to.
        if names or sealed or data.get('session'):
            return {'errors': ['외부 사이트 흐름에는 보관 값과 --session 을 쓰지 않습니다 · 먼저 qwen browser login ' + data['url'].split('?')[0][:120]]}
        import vault
        try:
            state = vault.read_state(node, vault.site_state(site))
        except Exception:
            state = None
        try:
            shown = vault.site_window(node, site)
        except Exception:
            shown = False
        return {**request, 'keepState': True, **({'state': state} if state else {}), **({'window': True} if shown else {})}
    local = site_of(data['url'], True)
    if local and not data.get('session'):
        # A local app the owner logged in to with qwen browser login starts from that state too.
        try:
            import vault
            state = vault.read_state(node, vault.site_state(local))
        except Exception:
            state = None
        if state:
            request.update(state=state, keepState=True)
            with contextlib.suppress(Exception):
                if vault.site_window(node, local):
                    request['window'] = True
    if names or data.get('session'):
        if logins is None:
            from vault import login_values as logins, load_state as sessions
        if names:
            try:
                request['secrets'] = {**request.get('secrets', {}), **logins(node, project, names)}
            except KeyError as missing:
                return {'errors': ['보관된 로그인 없음 · ' + str(missing.args[0]) + ' · 오너가 이 세션에서 /login ' + str(missing.args[0]) + ' 을 입력하거나 프로젝트 폴더의 터미널에서 qwen secret login ' + str(missing.args[0]) + ' 을 실행해야 합니다.']}
            except Exception:
                return {'errors': ['개인 보관소를 열 수 없습니다 · qwen secret status 로 확인하세요.']}
        if data.get('session'):
            try:
                state = sessions(node, project, data['session'])
            except Exception:
                state = None  # An unreadable saved state means the flow logs in again.
            request['keepState'] = True
            if state:
                request['state'] = state
    return request


def keep_state(body, project, node, name, save=None):
    """Take the browser state out of a flow result and store it encrypted. It never reaches the session."""
    result = json.loads(body)
    state = result.pop('state', None)
    if state and (result.get('ok') or name.startswith('site:')):
        try:
            if save is None and name.startswith('site:'):
                import vault
                vault.write_state(node, vault.site_state(name[5:]), state)
            else:
                if save is None:
                    from vault import save_state as save
                save(node, project, name, state)
        except Exception:
            result['saved'] = False
    return json.dumps(result, ensure_ascii=False).encode()


LOCAL = ('127.0.0.1', 'localhost', '::1')

def site_of(url, local=False):
    """The key a site's login and browser state are kept under. An app on this machine is keyed by its port."""
    try:
        parts = urllib.parse.urlsplit(url)
        host, port = (parts.hostname or '').lower(), parts.port
    except ValueError:
        return None
    if host in LOCAL:
        return host + ':' + str(port) if local and port else None
    return registrable(host) or None


# Suffixes under which anyone can register a name: the site is one label more than these.
SECOND_LEVEL = {'co.kr', 'or.kr', 'go.kr', 'ne.kr', 're.kr', 'ac.kr', 'pe.kr', 'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'co.uk', 'org.uk',
                'ac.uk', 'com.au', 'net.au', 'org.au', 'com.cn', 'net.cn', 'com.tw', 'com.hk', 'co.nz', 'com.br', 'co.in', 'com.sg'}
# Hosting where every subdomain belongs to someone else.
SHARED_HOSTS = ('github.io', 'vercel.app', 'netlify.app', 'pages.dev', 'herokuapp.com', 'web.app', 'firebaseapp.com', 'blogspot.com',
                'azurewebsites.net', 'cloudfront.net', 'workers.dev', 'glitch.me', 'onrender.com', 'fly.dev', 'appspot.com')

def registrable(host):
    """One login covers a site's subdomains: www., login., buy., mail. share the session of the domain the site registered."""
    host = host.lower().rstrip('.')
    if not host or re.fullmatch(r'[\d.]+|\[?[0-9a-f:]+\]?', host):
        return host
    labels = host.split('.')
    for shared in SHARED_HOSTS:
        if host.endswith('.' + shared):
            return '.'.join(labels[-(shared.count('.') + 2):])
    return '.'.join(labels[-3:] if '.'.join(labels[-2:]) in SECOND_LEVEL else labels[-2:])


def site_login_job(server, job, url, success, own=False, self_login=False):
    # The owner's login to one site. The password is typed by the host browser,
    # kept only if the site accepts it, and dropped if the site refuses it.
    import vault
    key, result = job['site'], None
    try:
        # The owner logs in themselves: when they asked to now, or chose it for this site before and gave no account since.
        pending = server.site_pending.get(key)
        self_login = self_login or bool(pending and pending.get('self')) or pending is None and vault.site_self(server.node, key)
        creds = None if self_login else pending or vault.site_login(server.node, key)
        try:
            state = vault.read_state(server.node, vault.site_state(key))
        except Exception:
            state = None
        try:
            shown = vault.site_window(server.node, key)
        except Exception:
            shown = False
        request = {'url': url, **({'credentials': creds} if creds else {}), **({'state': state} if state else {}),
                   **({'success': success} if success else {}), **({'window': 'own' if own or shown == 'own' else True} if shown or own else {}),
                   **({'self': True, 'window': 'own'} if self_login else {}), 'profile': str(vault.site_profile(key))}
        runner = Path(__file__).resolve().parents[1] / 'visual/site.mjs'
        proc = subprocess.Popen([server.inspector, str(runner)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, cwd=str(runner.parent), env={'HOME': server.home, 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin',
                'QWEN4_RUNTIME': getattr(server, 'runtime_profile', '')})
        job['proc'] = proc
        timer = threading.Timer(370 if self_login else 250, proc.kill)
        timer.start()
        try:
            proc.stdin.write((json.dumps(request) + '\n').encode())
            proc.stdin.flush()
            for line in proc.stdout:
                try:
                    message = json.loads(line)
                except ValueError:
                    continue
                if message.get('event') in ('otp', 'approval', 'window', 'own'):
                    job['state'] = message['event']
                    job['why'] = 'self' if message.get('self') else message.get('why') or (('pasted ' if message.get('pasted') else '') + str(message.get('browser', '')))[:60]
                elif isinstance(message.get('done'), dict):
                    result = message['done']
        finally:
            timer.cancel()
            proc.kill()
            proc.wait()
        if not isinstance(result, dict):
            result = {'ok': False, 'reason': 'error'}
        state = result.pop('state', None)
        if result.get('ok'):
            if state:
                vault.write_state(server.node, vault.site_state(key), state)
                with contextlib.suppress(Exception):
                    from live_host import live_cookies
                    live_cookies(server, key, state)
            if self_login:
                vault.self_logged_in(server.node, key, url)
                result['stored'] = False
                result['self'] = True
            elif result.get('own'):
                # Logged in with the owner's own browser. What they typed there was not watched; an account already given is kept as it is.
                vault.store_site(server.node, key, creds['user'] if creds else None, creds['password'] if creds else None, url, None, True, True)
                result['stored'] = bool(creds)
            elif result.get('window') and not result.get('already'):
                # The owner logged in themselves. The account is kept only if what they sent is what was filled in.
                typed = bool(creds) and result.get('typed') is True
                vault.store_site(server.node, key, creds['user'] if typed else None, creds['password'] if typed else None, url, None, True)
                result['stored'] = typed
            elif creds and not result.get('already'):
                vault.store_site(server.node, key, creds['user'], creds['password'], url, result.get('second'))
                result['stored'] = True
            else:
                result['stored'] = bool(creds)
            server.site_pending.pop(key, None)
        elif self_login:
            result['self'] = True      # the owner's own attempt: nothing is concluded about the site or an account
        elif result.get('window') and result.get('reason') != 'error':
            # Not finished in the window. Nothing is concluded about the account, and the site keeps its window.
            # A login the owner could not finish in the automated window is often a site refusing automation
            # without a visible check: the next attempt opens the browser nothing remote-controls.
            own = bool(result.get('own')) or result.get('reason') in ('window-timeout', 'window-closed')
            with contextlib.suppress(Exception):
                vault.mark_window(server.node, key, url, own)
            if own and not result.get('own'):
                result['next'] = 'own'
        elif result.get('reason') == 'rejected' and creds:
            vault.drop_site(server.node, key)
            server.site_pending.pop(key, None)
            result['dropped'] = True
        if 'need' not in result:
            vault.note_access(server.node, dict(kind='site', target=key, ok=bool(result.get('ok')),
                method=('self' if self_login else 'own-browser' if result.get('own') else 'window' if result.get('window') else 'form') + ('+' + result['second'] if result.get('second') else ''), reason=result.get('reason')))
    except Exception:
        result = {'ok': False, 'reason': 'error'}
    finally:
        if (server.site_pending.get(key) or {}).get('self'):
            server.site_pending.pop(key, None)
        job.update(state='done', result={**(result or {'ok': False, 'reason': 'error'}), 'site': key}, proc=None, at=time.time())
        server.checking.release()


def owner_login(server, data, store=None, names=None):
    # The owner typed these into the session's own input dialog. The route is
    # write-only: it stores a login or lists alias names, and never returns a value.
    if store is None:
        from vault import store_login as store, login_names as names
    if set(data) == {'list'}:
        return {'names': names(server.node, server.flow_project)}
    if set(data) == {'site', 'user', 'password'}:
        # Held in memory until the site accepts it. Only then does it reach the vault.
        import vault
        site, user, password = data['site'], data['user'], data['password']
        if (not isinstance(site, str) or not vault.SITE.fullmatch(site) or not all(isinstance(v, str) and 0 < len(v) <= 4096
                and not re.search(r'[\x00-\x1f]', v) for v in (user, password))):
            raise ValueError()
        server.site_pending[site] = {'user': user, 'password': password}
        # New information from the owner: what failed before says nothing about this attempt.
        with contextlib.suppress(Exception):
            import vault
            vault.clear_failures(server.node, site)
        return {'ok': True, 'names': []}
    if set(data) == {'site', 'self'} and data['self'] is True:
        # The owner chose to log in themselves: the next login of this site opens a window with nothing filled in.
        import vault
        if not isinstance(data['site'], str) or not vault.SITE.fullmatch(data['site']):
            raise ValueError()
        vault.mark_self(server.node, data['site'])
        server.site_pending[data['site']] = {'self': True}   # the command that asked runs again, this time as the owner's own login
        return {'ok': True, 'names': []}
    if 'remote' in data and not set(data) - {'remote', 'secret', 'user'}:
        from remote import pending
        return pending(server, data)
    if set(data) == {'otp'}:
        # The owner's one-time code, or None when they gave up. It goes to the waiting browser only.
        job = getattr(server, 'site_job', None)
        proc = job and job.get('proc')
        if not proc or not (data['otp'] is None or isinstance(data['otp'], str) and re.fullmatch(r'[\w -]{4,12}', data['otp'])):
            raise ValueError()
        proc.stdin.write((json.dumps({'otp': data['otp']}) + '\n').encode())
        proc.stdin.flush()
        return {'ok': True, 'names': []}
    if set(data) != {'alias', 'user', 'password'}:
        raise ValueError()
    store(server.node, data['alias'], server.flow_project, data['user'], data['password'])
    return {'ok': True, 'names': names(server.node, server.flow_project)}


def run_outside(server, data):
    # One command the owner approved in the session, run like the owner's own
    # terminal. The key reaches the CLI in a file that the CLI reads and deletes
    # before it starts any tool, never in the environment, so a command started
    # by the model cannot call this route.
    command, cwd = data.get('command'), data.get('cwd')
    seconds = data.get('timeout', 120)
    if (set(data) - {'command', 'cwd', 'timeout'} or not isinstance(command, str) or not 0 < len(command) <= 8000
            or not isinstance(cwd, str) or not os.path.isabs(cwd) or not os.path.isdir(cwd)
            or not isinstance(seconds, int) or isinstance(seconds, bool) or not 1 <= seconds <= 600):
        raise ValueError()
    if '.qwen4-private' in command or 'com.qwen.localmail' in command or re.search(r'Library/Keychains|\bsecurity\s+(?:find|dump|export|unlock|delete)', command):
        return {'refused': '개인 보관소, 메일 데이터와 키체인은 세션에서 열 수 없습니다.'}
    if not server.running.acquire(blocking=False):
        return {'refused': '다른 승인 명령이 실행 중입니다.'}
    started = time.time()
    try:
        child = subprocess.Popen(['/bin/bash', '-c', command], cwd=cwd, env=server.run_env, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
        timed_out = False
        try:
            out, err = child.communicate(timeout=seconds)
        except subprocess.TimeoutExpired:
            timed_out = True
            with contextlib.suppress(OSError):
                os.killpg(child.pid, signal.SIGKILL)
            out, err = child.communicate()
        result = {'code': child.returncode, 'timedOut': timed_out,
                  'stdout': out[-RUN_LIMIT:].decode('utf-8', 'replace'), 'stderr': err[-RUN_LIMIT:].decode('utf-8', 'replace')}
    finally:
        server.running.release()
    with contextlib.suppress(OSError):
        with open(server.run_log, 'a', encoding='utf-8') as log:
            log.write(json.dumps({'at': time.strftime('%Y-%m-%dT%H:%M:%S%z', time.localtime(started)), 'cwd': cwd, 'command': command,
                                  'code': result['code'], 'timedOut': timed_out, 'seconds': round(time.time() - started, 1)},
                                 ensure_ascii=False) + '\n')
    return result


def workbench(server, data):
    """A closed set of local UI requests. Never pass a path, password or confirmation."""
    entry = Path(__file__).resolve().parents[1] / 'plugins/workbench.mjs'
    if not isinstance(data,dict) or set(data)-{'tool','action','provider','address'}:
        raise ValueError()
    mail = data.get('tool') == 'mail' and data.get('action') == 'connect'
    if 'address' in data and (not mail or not isinstance(data['address'], str)):
        raise ValueError()
    env = {k: os.environ[k] for k in ('HOME','TMPDIR','LANG','DISPLAY','WAYLAND_DISPLAY',
           'XDG_RUNTIME_DIR','XAUTHORITY','DBUS_SESSION_BUS_ADDRESS') if k in os.environ}
    env['PATH']='/usr/bin:/bin:/usr/sbin:/sbin'
    if not server.checking.acquire(blocking=False):
        return dict(error=True,message='다른 로컬 작업이 진행 중입니다.')
    try:
        # Only the write-only owner login route can populate remote_pending.
        # The model-facing endpoint cannot pass an owner object or select another remote.
        if mail and isinstance(data.get('provider'), str) and re.fullmatch('[a-z]+', data['provider']):
            address = data.get('address', '')
            alias = 'mail:' + data['provider'] + (':' + address.replace('+', '/') if address else '')
            owner = getattr(server, 'remote_pending', {}).pop(alias, None)
            if owner:
                data = dict(data, owner=owner)
        p = subprocess.run([server.node,str(entry),'--host'],cwd=server.desktop_project,env=env,
            input=json.dumps(data).encode(),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,check=True,timeout=610)
        return json.loads(p.stdout)
    finally:
        server.checking.release()


def document_window(server, file, editor=False, optional=False, render=None, version=None):
    """Open a viewer or return a rendering. No host-side write or executable input."""
    entry = Path(__file__).resolve().parents[1] / 'plugins/documents/src/host.mjs'
    if not entry.is_file() and optional:
        return None
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'TMPDIR', 'LANG', 'DISPLAY',
           'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY') if k in os.environ}
    env['QWEN4_RUNTIME'] = getattr(server, 'runtime_profile', '')
    result = subprocess.run([server.node, str(entry)], cwd=server.desktop_project, env=env,
        input=json.dumps(dict(file=file, editor=editor, optional=optional, render=render, version=version)).encode(),
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=95)
    return json.loads(result.stdout)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def browser_live(self):
        # The work browser: a command for the live browser of a site. Replies carry no browser state.
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 256 * 1024:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError()
            from live_host import live_request
            reply = live_request(self.server, data, site_of)
        except (ValueError, TypeError):
            return self.send_error(400)
        except Exception:
            return self.send_error(503)
        body = json.dumps(reply, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def browser_flow(self):
        # A user flow on a local app. Stored logins are resolved here, on the
        # host, and travel to the browser on standard input only.
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 131072:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if (not isinstance(data, dict) or set(data) - {'url', 'steps', 'size', 'session'}
                    or not isinstance(data.get('url'), str) or not isinstance(data.get('steps'), list)
                    or not all(isinstance(data.get(k, ''), str) for k in ('size', 'session'))):
                raise ValueError()
            request = flow_request(data, self.server.flow_project, self.server.node)
        except (ValueError, TypeError):
            return self.send_error(400)
        if isinstance(request, dict) and 'errors' in request:
            body = json.dumps({'ok': False, 'steps': [], 'total': len(data['steps']), 'shots': [], **request}, ensure_ascii=False).encode()
        else:
            if not self.server.checking.acquire(blocking=False):
                return self.send_error(429)
            try:
                runner = Path(__file__).resolve().parents[1] / 'visual/flow.mjs'
                def attempt():
                    return subprocess.run([self.server.inspector, str(runner)], input=json.dumps(request).encode(),
                        cwd=str(runner.parent), env={'HOME': self.server.home, 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin',
                            'QWEN4_RUNTIME': getattr(self.server, 'runtime_profile', '')},
                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=150)
                result = attempt()
                if result.returncode or len(result.stdout) > 48 * 1024 * 1024:
                    return self.send_error(502)
                outside = site_of(data['url'])
                try:
                    turned_away = bool(json.loads(result.stdout).get('blocked'))
                except ValueError:
                    turned_away = False
                if outside and not request.get('window') and turned_away:
                    # The site turned the windowless browser away. Remember that, and run the same steps in a window.
                    with contextlib.suppress(Exception):
                        import vault
                        vault.mark_window(self.server.node, outside)
                    request['window'] = True
                    again = attempt()
                    if not again.returncode and len(again.stdout) <= 48 * 1024 * 1024:
                        result = again
                body = result.stdout
                if request.get('keepState'):
                    site = site_of(data['url'], not data.get('session'))
                    body = keep_state(body, self.server.flow_project, self.server.node, 'site:' + site if site else data['session'])
                if outside:
                    # Where the work went on a logged-in site, so the next request can open that page directly.
                    with contextlib.suppress(Exception):
                        done = json.loads(body)
                        if done.get('ok') and not done.get('blocked') and site_of(done.get('url') or '') == outside:
                            import vault
                            vault.note_page(self.server.node, outside, done['url'], done.get('title'))
            except (OSError, subprocess.TimeoutExpired):
                return self.send_error(504)
            finally:
                self.server.checking.release()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def browser_site(self):
        # Start a site login, ask how it is going, or list what the owner has connected.
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 8192:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError()
            job = getattr(self.server, 'site_job', None)
            if set(data) == {'list'}:
                from vault import access_list
                reply = access_list(self.server.node)
            elif set(data) == {'poll'}:
                if not job:
                    raise ValueError()
                reply = {'state': job['state'], **({'result': job['result']} if job['state'] == 'done' else {}),
                         **({'why': job['why']} if job.get('why') else {})}
                if job['state'] == 'done':
                    job['collected'] = True
            elif 'login' in data and not set(data) - {'login', 'success', 'new', 'own', 'self'}:
                url, success = data['login'], data.get('success')
                site = site_of(url, True) if isinstance(url, str) and len(url) <= 2048 else None
                if not site or not (success is None or isinstance(success, str) and 0 < len(success) <= 200):
                    raise ValueError()
                same = job and job.get('site') == site
                if data.get('new') is True and data.get('self') is not True and site not in self.server.site_pending:
                    # The owner wants to replace what is kept: ask first, log in with the answer.
                    reply = {'state': 'done', 'site': site, 'result': {'ok': False, 'need': 'login', 'site': site, 'replace': True}}
                    self.server.site_job = {'state': 'done', 'site': site, 'proc': None, 'result': reply['result'], 'collected': True}
                elif same and job['state'] != 'done':
                    # The command that started this login was cut off while the owner was still at it: carry on with the same one.
                    reply = {'state': job['state'], 'site': site, 'attached': True, **({'why': job['why']} if job.get('why') else {})}
                elif same and not job.get('collected') and time.time() - job.get('at', 0) < 120:
                    reply = {'state': 'running', 'site': site, 'attached': True}
                else:
                    if not self.server.checking.acquire(blocking=False):
                        return self.send_error(429)
                    job = self.server.site_job = {'state': 'running', 'site': site, 'proc': None}
                    threading.Thread(target=site_login_job, args=(self.server, job, url, success, data.get('own') is True, data.get('self') is True), daemon=True).start()
                    reply = {'state': 'running', 'site': site}
            else:
                raise ValueError()
        except (ValueError, TypeError):
            return self.send_error(400)
        except Exception:
            return self.send_error(503)
        body = json.dumps(reply, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def owner_run(self, action=run_outside):
        if self.command != 'POST' or self.headers.get('Origin') or self.headers.get('Transfer-Encoding'):
            return self.send_error(403)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 16384:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError()
            body = json.dumps(action(self.server, data), ensure_ascii=False).encode()
        except (ValueError, TypeError):
            return self.send_error(400)
        except OSError:
            return self.send_error(502)
        except Exception:
            return self.send_error(503)  # The vault or the keychain could not be opened.
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def private_request(self, route):
        # Separate, single-use authority for the owner-selected account. The
        # ordinary catalog token can only deposit values or read public pages.
        if self.command != 'POST' or self.headers.get('Origin') or self.headers.get('Transfer-Encoding'):
            return self.send_error(403)
        try:
            size = int(self.headers.get('Content-Length','0'))
            if not 0 < size <= (262144 if route in ('seal','desktop') else 8192):
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            from vault import seal, browse
            if route == 'documents':
                if not isinstance(data, dict) or not isinstance(data.get('file'), str):
                    return self.send_error(403)
                opening = set(data) == {'file', 'editor'} and isinstance(data['editor'], bool)
                printing = (set(data) == {'file', 'render', 'version'} and data['render'] == 'pdf'
                            and isinstance(data['version'], str) and len(data['version']) == 64)
                if not (opening or printing):
                    return self.send_error(403)
                if not self.server.checking.acquire(blocking=False):
                    return self.send_error(429)
                try:
                    result = document_window(self.server, **data)
                finally:
                    self.server.checking.release()
            elif route == 'desktop' and isinstance(data,dict) and data.get('op')=='workbench':
                data.pop('session',None)
                data.pop('op')
                result=workbench(self.server,data)
            elif route == 'desktop':
                from service import request
                if not isinstance(data,dict):
                    return self.send_error(403)
                fields=set(data)-{'session'}
                if data.get('op')=='control':
                    if fields!={'op','selector','args'}:
                        return self.send_error(403)
                elif data.get('op')=='link':
                    if 'session' not in data or fields!={'op','selector'}:
                        return self.send_error(403)
                elif data.get('op')=='recall':
                    if 'session' not in data or fields!={'op','refs','followup'}:
                        return self.send_error(403)
                elif data.get('op')=='checkpoint':
                    if 'session' not in data or fields!={'op','work'}:
                        return self.send_error(403)
                elif data.get('op')=='blocked':
                    if 'session' not in data or fields!={'op','refs'}:
                        return self.send_error(403)
                elif (data.get('op') not in
                    ('query','watch','open','file','text','save','view','web','plugins','status',
                     'resume','context','plan','continue','repeat','select','check','send-plan','blocked','account-result',
                     'read-agenda','watch-current','schedule','remind','daily','reopen')
                    or not fields<=set('op selector query view interactive minutes format key file text url index period sources'.split())):
                    return self.send_error(403)
                if not self.server.checking.acquire(blocking=False):
                    return self.send_error(429)
                try:
                    result = None
                    if data['op']=='file' and not data.get('format') and data.get('view') is True:
                        result = document_window(self.server, data.get('file'), optional=True)
                    if result is None:
                        result=request(self.server.node,self.server.desktop_project,**data)
                    if data['op']=='recall':
                        result={k:v for k,v in result.items() if k in ('message','work','active','installed','resumable')}
                        result['accountReady']=bool(self.server.account)
                    else:
                        result={k:v for k,v in result.items() if k in ('message','id','count','connected')}
                finally:
                    self.server.checking.release()
            elif route == 'seal':
                result = seal(self.server.node, data)
            else:
                if not self.server.inspector or not isinstance(data, dict):
                    return self.send_error(403)
                if not self.server.checking.acquire(blocking=False):
                    return self.send_error(429)
                try:
                    if route == 'account':
                        alias = self.server.account
                        if not alias or data != {'name':alias}:
                            return self.send_error(403)
                        self.server.account = None
                        result = browse(self.server.node, 'account', alias)
                    elif data.get('kind') in ('read','search') and set(data)=={'kind','input'}:
                        allowed=None
                        project=getattr(self.server,'reader_project',None)
                        if project:
                            from service import request
                            allowed=request(self.server.node,project,'plugins').get('active',[])
                        result = browse(self.server.node, data['kind'], data['input'],allowed)
                    else:
                        return self.send_error(403)
                finally:
                    self.server.checking.release()
            body = json.dumps(result,ensure_ascii=False).encode()
        except Exception as exc:
            if route!='reader':
                return self.send_error(422)
            body=json.dumps({'failure':'timeout' if isinstance(exc,subprocess.TimeoutExpired) else 'unavailable'}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(body)

    def relay(self):
        parts = self.path.split('/', 3)
        run_key = getattr(self.server, 'run_key', None)
        if run_key and len(parts)==4 and parts[2:] == ['run',''] and secrets.compare_digest(parts[1], run_key):
            return self.owner_run()
        if run_key and len(parts)==4 and parts[2:] == ['login',''] and secrets.compare_digest(parts[1], run_key):
            return self.owner_run(owner_login)
        if len(parts)==4 and parts[2:] == ['desktop',''] and parts[1] == getattr(self.server,'desktop_key',None):
            return self.private_request('desktop')
        if len(parts)==4 and parts[2:] == ['account',''] and parts[1] == getattr(self.server,'owner_key',None):
            return self.private_request('account')
        if len(parts)==4 and parts[2:] == ['seal',''] and parts[1] == getattr(self.server,'seal_key',None):
            return self.private_request('seal')
        if len(parts) != 4 or parts[1] != self.server.key:
            return self.send_error(404)
        provider, path = parts[2:]
        if provider == 'workbench' and not path and getattr(self.server, 'desktop_project', None):
            return self.owner_run(workbench)
        if provider == 'documents' and not path and getattr(self.server, 'desktop_project', None):
            return self.private_request(provider)
        if not path and provider == 'reader':
            return self.private_request(provider)
        # The project server runs inside Seatbelt. The host accepts only a
        # local URL and an inspection recipe, never a path, JS, or a command.
        if provider == 'inspect' and not path and self.command == 'POST' and self.server.inspector:
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size < 2048:
                    raise ValueError()
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict) or not all(isinstance(data.get(k), str) for k in ('url', 'kind')):
                    raise ValueError()
                capture = data['kind'] == 'capture'
                if capture:
                    # The inspector validates the option allowlist, coordinates and time budget.
                    opts = data.get('options')
                    if (set(data) != {'url', 'kind', 'options'} or not isinstance(opts, list)
                            or len(opts) > 14 or not all(isinstance(o, str) and len(o) <= 40 for o in opts)):
                        raise ValueError()
                elif set(data) != {'url','kind'}:
                    raise ValueError()
            except (ValueError, TypeError):
                return self.send_error(400)
            if not self.server.checking.acquire(blocking=False):
                return self.send_error(429)
            try:
                runner = Path(__file__).resolve().parents[1] / 'visual/inspect.mjs'
                result = subprocess.run([self.server.inspector, str(runner), json.dumps(data)],
                    cwd=str(runner.parent), env={'HOME':self.server.home, 'PATH':'/usr/bin:/bin:/usr/sbin:/sbin',
                        'QWEN4_RUNTIME':getattr(self.server, 'runtime_profile', '')},
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=44)
                # Up to five lossless 1080p frames with base64 overhead.
                if result.returncode or len(result.stdout)>(56 if capture else 4)*1024*1024:
                    return self.send_error(502)
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(result.stdout)
            except (OSError, subprocess.TimeoutExpired):
                self.send_error(504)
            finally:
                self.server.checking.release()
            return
        if provider == 'site' and not path and self.command == 'POST' and self.server.inspector:
            return self.browser_site()
        if provider == 'access' and not path and self.command == 'POST' and getattr(self.server, 'remote_pending', None) is not None:
            from remote import access
            return self.owner_run(access)
        if provider == 'google' and not path and self.command == 'POST' and getattr(self.server, 'remote_pending', None) is not None:
            from account import google
            return self.owner_run(google)
        if provider == 'flow' and not path and self.command == 'POST' and self.server.inspector:
            return self.browser_flow()
        if provider == 'live' and not path and self.command == 'POST' and self.server.inspector:
            return self.browser_live()
        url = urllib.parse.urlsplit('/' + path)
        if any(s in ('.', '..') for s in urllib.parse.unquote(url.path).split('/')):
            return self.send_error(400)
        host = HOSTS.get(provider)
        if provider in SEARCH_PATHS:
            if (self.command != 'GET' or path.partition('?')[0] != SEARCH_PATHS[provider]
                    or self.headers.get('Content-Length', '0') != '0' or len(path) > 1024):
                return self.send_error(403)
        if provider == 'context7' and self.server.context7:
            if (self.command != 'GET' or '/' + path.partition('?')[0] not in CONTEXT7_READS
                    or '#' in path or self.headers.get('Content-Length', '0') != '0'):
                return self.send_error(403)
            host = 'context7.com'
        if not host:
            return self.send_error(404)
        git = provider == 'git'
        if git and not re.fullmatch(REPO + r'\.git/(info/refs\?service=git-upload-pack|git-upload-pack)', path):
            return self.send_error(403)
        if self.command == 'POST' and not (git and path.endswith('/git-upload-pack')):
            return self.send_error(405)
        conn = http.client.HTTPSConnection(host, timeout=20)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 <= size <= 1024 * 1024:
                return self.send_error(413)
            headers = {'User-Agent': 'qwen-local-catalog/1', 'Accept': self.headers.get('Accept', '*/*')}
            for key in ('Git-Protocol', 'Content-Type'):
                if git and key in self.headers:
                    headers[key] = self.headers[key]
            if git and self.headers.get('Content-Encoding') == 'gzip':
                headers['Content-Encoding'] = 'gzip'
            conn.request(self.command, '/' + path, self.rfile.read(size) if size else None, headers)
            res = conn.getresponse()
            if 300 <= res.status < 400 or int(res.getheader('Content-Length') or 0) > LIMIT:
                return self.send_error(502)
            self.send_response(res.status)
            for key in ('Content-Type', 'Content-Length', 'Cache-Control', 'ETag'):
                if res.getheader(key):
                    self.send_header(key, res.getheader(key))
            self.end_headers()
            total = 0
            while True:
                block = res.read(65536)
                if not block:
                    break
                total += len(block)
                if total > LIMIT:
                    break
                self.wfile.write(block)
        except (OSError, ValueError, http.client.HTTPException):
            self.close_connection = True
        finally:
            conn.close()

    do_GET = do_POST = relay


@contextlib.contextmanager
def session_transport(command, env, context7=False):
    # Non-sandbox test harnesses do not need the relay.
    if '-p' not in command or command[0] != '/usr/bin/sandbox-exec':
        yield
        return
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        server.key = secrets.token_urlsafe(24)
        server.context7 = context7
        server.inspector = None
        server.node = next((v[5:] for v in command if v.startswith('NODE=')),None)
        server.account = None
        server.reader_project=env.get('QWEN4_WORKSPACE')
        server.flow_project=env.get('QWEN4_PROJECT') or env.get('QWEN4_WORKSPACE')
        server.site_pending={}
        server.remote_pending={}
        server.site_job=None
        if (env.get('QWEN4_SANDBOX_MODE') in ('developer','danger-full-access') and env.get('QWEN4_WORKSPACE')
                and not env.get('QWEN4_TREE') and not env.get('QWEN4_SHARED_SESSION')):
            server.desktop_key=secrets.token_urlsafe(32)
            server.desktop_project=env['QWEN4_WORKSPACE']
            env['QWEN4_WORKBENCH']='1'
            env['QWEN4_LIFE_ENDPOINT']=f'http://127.0.0.1:{server.server_port}/{server.desktop_key}/desktop/'
        server.seal_key = secrets.token_urlsafe(32)
        env['QWEN4_PRIVATE_ENDPOINT'] = f'http://127.0.0.1:{server.server_port}/{server.seal_key}/seal/'
        if env.get('QWEN4_BROWSER_ACCOUNT') and env.get('QWEN4_SANDBOX_MODE') == 'developer':
            server.owner_key = secrets.token_urlsafe(32)
            server.account = env['QWEN4_BROWSER_ACCOUNT']
            env['QWEN4_OWNER_ENDPOINT'] = f'http://127.0.0.1:{server.server_port}/{server.owner_key}/account/'
        if env.get('QWEN4_SANDBOX_MODE') in ('developer', 'danger-full-access'):
            server.inspector = server.node
            server.runtime_profile = env.get('QWEN4_RUNTIME', '')
            server.home = env['HOME']
            server.checking = threading.Lock()
            env['QWEN4_INSPECT_ENDPOINT'] = f'http://127.0.0.1:{server.server_port}/{server.key}/inspect/'
        port = server.server_port
        env['QWEN4_CATALOG_ENDPOINT'] = f'http://127.0.0.1:{port}/{server.key}'
        # A command the sandbox stopped can run outside it once the owner approves.
        # Only a main session with an owner to ask gets this route.
        key_file = None
        if (env.get('QWEN4_SANDBOX_MODE') in ('workspace-write', 'developer', 'danger-full-access')
                and env.get('QWEN4_APPROVAL') in ('untrusted', 'on-request') and env.get('QWEN4_WORKSPACE')
                and not env.get('QWEN4_TREE') and not env.get('QWEN4_SHARED_SESSION')):
            server.run_key = secrets.token_urlsafe(32)
            server.running = threading.Lock()
            server.run_env = {k: v for k, v in env.items() if not k.startswith('QWEN4_')}
            server.run_log = os.path.join(env.get('QWEN4_LEARNING') or env['QWEN4_WORKSPACE'], 'owner-runs.jsonl')
            state = os.path.join(env['QWEN4_WORKSPACE'], '.agent-local')
            os.makedirs(state, exist_ok=True)
            key_file = os.path.join(state, 'owner-run-' + secrets.token_hex(8) + '.key')
            with os.fdopen(os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as out:
                out.write(server.run_key)
            env['QWEN4_RUN_KEY_FILE'] = key_file
        if context7:
            env[CONTEXT7_ENV] = env['QWEN4_CATALOG_ENDPOINT'] + '/context7/api'
        command[command.index('-p') + 1] += f'\n(allow network-outbound (remote tcp "localhost:{port}"))'
        stopped = threading.Event()

        def serve():
            while not stopped.is_set():
                server.handle_request()

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        try:
            yield
        finally:
            # Open work browsers end with the session, each keeping the login it holds for the next one.
            for browser in list(getattr(server, 'live', {}).values()):
                with contextlib.suppress(Exception):
                    browser.close()
            if key_file:
                with contextlib.suppress(OSError):
                    os.unlink(key_file)
            stopped.set()
            with socket.create_connection(server.server_address, timeout=1):
                pass
            thread.join()
