"""Owner-only decisions. The model cannot supply paths, selections or confirmation."""
import hashlib
import os
import re
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unicodedata
from scan import HOME, REBUILD, classify

ASSETS='Library/Unity/Asset Store-5.x'
# Match complete paths relative to a known cache. A personal file in the same
# directory makes the entire folder ineligible for a bulk move.
CACHE_FORMATS={
    'npm':re.compile(r'(?:content-v2/sha512/(?:[0-9a-f]{2}/){2}[0-9a-f]{124}|index-v5/(?:[0-9a-f]{2}/){2}[0-9a-f]{60}|tmp/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})'),
    'pip':re.compile(r'(?:[0-9a-f]/){5}[0-9a-f]{56}(?:\.body)?'),
    'brew':re.compile(r'[0-9a-f]{64}--[^\n/]+'),
    'mail':re.compile(r'Version [0-9]+/(?:salt|(?:Blobs|Records)/(?:[0-9A-Fa-f]+/)*[0-9A-Fa-f]{32,128}(?:-blob)?)')
}

def cache_format(rel):
    if rel not in REBUILD:
        return None
    if rel=='.npm/_cacache':
        return CACHE_FORMATS['npm']
    if rel.endswith('pip/http-v2'):
        return CACHE_FORMATS['pip']
    if rel.endswith('Homebrew/downloads'):
        return CACHE_FORMATS['brew']
    return CACHE_FORMATS['mail']
CHOOSE='''
on run choices
    set answer to choose from list choices with title "Qwen · 저장 공간" with prompt "대상 한 개를 선택하세요. 원본·프로젝트는 정리에서 제외됩니다." OK button name "검토" cancel button name "취소"
    if answer is false then return "0"
    repeat with i from 1 to count choices
        if (item i of choices) is (item 1 of answer) then return i as text
    end repeat
    return "0"
end run
'''
CONFIRM='''
on run argv
    display dialog (item 1 of argv) with title "Qwen · 소유자 확인" buttons {"취소", "계속"} default button "취소" cancel button "취소" with icon caution
    return "1"
end run
'''

def dialog(source,args):
    p=subprocess.run(['/usr/bin/osascript','-e',source,*args],capture_output=True,text=True)
    if p.returncode and '-128' not in p.stderr:
        raise RuntimeError('확인 창을 표시하지 못해 작업을 중단했습니다.')
    return int(p.stdout.strip()) if not p.returncode else 0

def movable_unity(rel):
    parts=rel.split('/')
    return (parts[:2]==['Library','Caches'] and len(parts) in (4,5)
            and parts[-1]=='UnityCache' and all(p and p not in ('.','..') for p in parts))

def allowed(rel,action):
    if not rel or any(p in ('','.','..') for p in rel.split('/')) or any(unicodedata.category(c) in ('Cc','Cf','Cs') for c in rel):
        return False
    if action=='backup':
        return rel==ASSETS or classify(rel)=='unity'
    return action=='review' and (rel in REBUILD or movable_unity(rel))

def safe_root(rel,action):
    path=HOME/rel
    if not allowed(rel,action) or path.resolve(strict=True)!=path or HOME not in path.parents:
        raise ValueError('허용되지 않은 경로입니다.')
    if not path.is_dir() or path.stat().st_dev!=HOME.stat().st_dev:
        raise ValueError('별도 디스크와 링크는 제외합니다.')
    return path

def inventory(path,unity=False,hashes=False,expected=None):
    # Fail closed for unreadable files, links, special nodes or another owner's data.
    result={}
    dev=path.stat().st_dev
    def visit(item):
        st=item.lstat()
        if st.st_dev!=dev or st.st_uid!=os.getuid() or getattr(st,'st_flags',0) & 0x60006:
            raise ValueError('보호된 항목을 발견했습니다.')
        name=str(item.relative_to(path))
        if stat.S_ISDIR(st.st_mode):
            result[name]='dir' if hashes else (st.st_ino,st.st_mtime_ns)
            for child in item.iterdir():
                visit(child)
        elif stat.S_ISREG(st.st_mode) and st.st_nlink==1:
            if expected and not expected.fullmatch(name):
                raise ValueError('캐시 형식과 다른 파일이 있어 폴더 전체를 보존했습니다.')
            if unity and item.name not in ('__data','__info'):
                raise ValueError('게임 리소스 외 파일을 발견해 정리에서 제외합니다.')
            if hashes:
                h=hashlib.sha256()
                with os.fdopen(os.open(item,os.O_RDONLY|os.O_NOFOLLOW),'rb') as f:
                    for block in iter(lambda:f.read(1024*1024),b''):
                        h.update(block)
                result[name]=h.digest()
            else:
                result[name]=(st.st_ino,st.st_mtime_ns,st.st_size)
        else:
            raise ValueError('링크 또는 특수 파일은 제외합니다.')
    visit(path)
    return result

def backup(path):
    dest=HOME/'QwenBackups'
    dest.mkdir(mode=0o700,exist_ok=True)
    if dest.resolve()!=dest or dest.stat().st_uid!=os.getuid() or dest.stat().st_mode & 0o077:
        raise ValueError('백업 폴더 소유자와 권한을 확인하세요.')
    folder=Path(tempfile.mkdtemp(prefix='unity-',dir=dest))
    target=folder/path.name
    manifest=inventory(path,hashes=True)
    shutil.copytree(path,target,symlinks=True)
    if inventory(target,hashes=True)!=manifest or inventory(path,hashes=True)!=manifest:
        raise ValueError('백업 검증에 실패했습니다. 원본을 유지합니다.')
    (folder/'source.txt').write_text(str(path.relative_to(HOME)),encoding='utf8')
    return target

def review(data,action):
    if sys.platform!='darwin':
        return '이 시스템은 읽기 전용 분석만 지원합니다.'
    candidates=[(size,path[2:]) for key in ('rebuild','unity','protected')
                for size,path,kind in data[key] if path.startswith('~/') and allowed(path[2:],action)]
    if not candidates:
        return '안전 기준에 맞는 대상이 없습니다. 변경한 파일이 없습니다.'
    choice=dialog(CHOOSE,[f'{i+1}.  {size/2**30:.2f} GiB    ~/{rel}' for i,(size,rel) in enumerate(candidates)])
    if not 1<=choice<=len(candidates):
        return '선택을 취소했습니다.'
    size,rel=candidates[choice-1]
    path=safe_root(rel,action)
    moving=action=='review'
    unity=movable_unity(rel)
    expected=cache_format(rel)
    snapshot=inventory(path,unity=moving and unity,expected=expected)
    purpose=('백업을 검증한 뒤 휴지통으로 이동' if unity else '휴지통으로 이동') if moving else '별도 백업'
    if not dialog(CONFIRM,[f'{path}\n{size/2**30:.2f} GiB · {purpose}\n관련 앱을 종료한 뒤 계속하세요. 휴지통은 비우지 않습니다.']):
        return '확인을 취소했습니다.'
    target=None
    if not moving or unity:
        target=backup(safe_root(rel,action))
    if moving:
        if snapshot!=inventory(safe_root(rel,action),unity=unity,expected=expected):
            raise ValueError('파일이 변경되어 이동을 중단했습니다.')
        subprocess.run(['/usr/bin/trash',str(path)],check=True,capture_output=True)
    if target:
        subprocess.run(['/usr/bin/open','-R',str(target)],capture_output=True)
    return ('백업 검증 완료 · ~/QwenBackups ' if target else '')+('휴지통 이동 완료 · 한 폴더' if moving else '')
