"""Read ncdu's JSON export as a stream. No index of all personal files is kept."""
import heapq
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

HOME = Path.home()
# Independent of any model output, HTML, project files or requested paths.
REBUILD = {
    'Library/Caches/Homebrew/downloads': 'Homebrew 다운로드',
    'Library/Caches/pip/http-v2': 'pip 다운로드',
    '.cache/pip/http-v2': 'pip 다운로드',
    '.npm/_cacache': 'npm 다운로드',
    'Library/Caches/com.qwen.localmail/WebKit/NetworkCache': 'Qwen 메일 웹 캐시',
    'Library/Caches/com.qwen.localmail/Cache': 'Qwen 메일 표시 캐시',
}
PROTECTED = ('Library/Mail', 'Library/Containers/com.apple.mail', 'Library/Application Support/com.qwen.localmail',
             'Library/Developer/Xcode/Archives', 'Library/Application Support/MobileSync/Backup',
             'Library/Unity/Asset Store-5.x')
CACHE = ('Library/Caches', '.cache', 'Library/Developer/Xcode/DerivedData')
UNITY = ('Library/Unity/cache', 'Library/Caches/Unity', 'Library/Caches/com.unity3d.UnityEditor',
         'Library/Application Support/Unity', '.cache/unity3d', '.config/unity3d')

def classify(rel):
    if rel in REBUILD:
        return 'rebuild'
    if rel in PROTECTED:
        return 'protected'
    if rel in UNITY or (rel.startswith(('Library/Caches/','Library/Application Support/','Library/Containers/',
                                       '.cache/','.config/unity3d/')) and rel.endswith('/UnityCache')):
        return 'unity'
    return None

def keep(items, size, path, category, maximum=18):
    if size:
        heapq.heappush(items, (size, path, category))
        if len(items) > maximum:
            heapq.heappop(items)

def collect(stream, root, result):
    header = json.loads(next(stream).strip().rstrip(b',')+b']')
    if header[0] != 1 or header[2].get('progname') != 'ncdu':
        raise ValueError('ncdu JSON 형식을 확인하세요.')
    stack, links = [], set()
    total = 0
    home = root == HOME
    for raw in stream:
        raw = raw.strip().rstrip(b',')
        if not raw:
            continue
        isdir = raw.startswith(b'[')
        end = raw.rfind(b'}')
        if end < 0:
            obj = None
        else:
            obj = json.loads(raw[int(isdir):end+1].decode('utf8','replace'))
        if obj is not None:
            name = obj['name']
            if stack and ('/' in name or name in ('.','..')):
                raise ValueError('경로 형식 오류')
            if obj.get('read_error') or obj.get('excluded'):
                result['skipped'] += 1
            path = stack[-1][0]+'/'+name if stack else ('~' if home else str(root))
            dev = obj.get('dev',stack[-1][2] if stack else None)
            size = obj.get('dsize',0)
            if obj.get('hlnkc') and 'ino' in obj:
                key = dev,obj['ino']
                if key in links:
                    size = 0
                links.add(key)
            if isdir:
                if stack and name in ('Assets','ProjectSettings','Library'):
                    stack[-1][3][name] = 0
                stack.append([path,size,dev,{}])
            else:
                result['files'] += int(not obj.get('notreg') and not obj.get('excluded') and not obj.get('read_error'))
                if size >= 100*1024**2 and not obj.get('notreg'):
                    keep(result['large'],size,path,'large')
                stack[-1][1] += size
        for _ in range(raw[end+1:].count(b']')):
            if not stack:
                continue
            path,size,_dev,project = stack.pop()
            if not stack:
                total = size
                continue
            stack[-1][1] += size
            if home:
                if path.endswith('/Library'):
                    stack[-1][3]['Library']=size
                if len(project)==3 and project['Library']:
                    keep(result['unity'],project['Library'],path+'/Library','project',80)
                rel = path[2:]
                group = classify(rel)
                if group:
                    keep(result[group],size,path,group,80)
                if rel in CACHE or (len(stack)==3 and rel.startswith('Library/Caches/')):
                    keep(result['cache'],size,path,'cache')
            if len(stack)==1:
                keep(result['dirs'],size,path,'dir',60)
            if len(stack)==2 and home and path.startswith('~/Library/'):
                keep(result['library'],size,path,'dir',25)
    if stack:
        raise ValueError('분석이 끝나지 않았습니다.')
    return total

def scan():
    exe=next((p for p in ['/opt/homebrew/bin/ncdu','/usr/local/bin/ncdu','/usr/bin/ncdu'] if os.access(p,os.X_OK)),None)
    if not exe:
        raise RuntimeError('ncdu 2.x 설치 필요 · macOS에서는 brew install ncdu')
    result={k:[] for k in ['rebuild','protected','unity','cache','large','dirs','library']}
    result.update(files=0,skipped=0,roots={},time=int(time.time()))
    for root in [HOME]+([Path('/Applications'), Path('/Library')] if sys.platform=='darwin' else []):
        if not root.is_dir() or root.is_symlink():
            continue
        with subprocess.Popen([exe,'--ignore-config','-rr','-x','-0','-e','-o','-',str(root)],
             stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL) as proc:
            try:
                size=collect(proc.stdout,root,result)
            except BaseException:
                proc.kill()
                raise
            if proc.wait():
                raise RuntimeError('ncdu 분석을 완료하지 못했습니다.')
            result['roots']['~' if root==HOME else str(root)]=size
    for key in result:
        if isinstance(result[key],list):
            result[key].sort(reverse=True)
    result.update(disk=list(shutil.disk_usage(HOME)),elapsed=int(time.time())-result['time'],
                  system='macOS' if sys.platform=='darwin' else 'Linux')
    return result

if __name__=='__main__':
    print(json.dumps(scan(),ensure_ascii=True))
