"""Local disk plugin entry point. No paths are accepted on the command line."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0,str(Path(__file__).resolve().parent/'src'))
from scan import HOME, REBUILD, scan

def report(data):
    labels={'~/'+rel:label for rel,label in REBUILD.items()}
    snapshot=json.dumps(dict(data,labels=labels),ensure_ascii=True).replace('<',r'\u003c')
    return Path(__file__).with_name('report.html').read_text(encoding='utf8').replace('__REPORT__',snapshot)

def publish(data,show):
    parent=HOME/'.qwen4-private'
    root=parent/'reports'
    for path in (parent,root):
        path.mkdir(mode=0o700,exist_ok=True)
        if path.resolve()!=path or path.stat().st_uid!=os.getuid() or path.stat().st_mode & 0o077:
            raise ValueError('보고서 폴더의 소유자와 권한을 확인하세요.')
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=root,delete=False) as f:
        f.write(report(data))
    out=root/'storage.html'
    os.replace(f.name,out)
    free=data['disk'][2]/2**30
    size=sum(r[0] for r in data['rebuild'])/2**30
    message=(f"여유 {free:.2f} GiB · 캐시 검토 후보 {size:.2f} GiB · 제외 {data['skipped']}건 · 변경 없음\n"
             "~/.qwen4-private/reports/storage.html")
    if show:
        exe='/usr/bin/open' if sys.platform=='darwin' else '/usr/bin/xdg-open'
        if not os.access(exe,os.X_OK) or subprocess.run([exe,str(out)],capture_output=True).returncode:
            message+='\n보고서는 저장됐지만 브라우저를 열지 못했습니다.'
    return message

def run(action):
    if action not in ('scan','report','backup','review'):
        raise ValueError('지원하지 않는 작업입니다.')
    data=scan()
    if action in ('scan','report'):
        return publish(data,action=='scan')
    from review import review
    return review(data,action)

if __name__=='__main__':
    os.umask(0o077)
    try:
        print(run(sys.argv[1]))
    except (ValueError,RuntimeError) as exc:
        print(exc if type(exc) in (ValueError,RuntimeError) else '분석 형식을 확인하세요.')
        sys.exit(1)
    except (OSError,subprocess.SubprocessError):
        print('실행 또는 저장 실패 · 디스크 여유 공간과 권한을 확인하세요. 자동 재시도하지 않습니다.')
        sys.exit(1)
