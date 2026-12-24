import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync,mkdirSync,existsSync,chmodSync,appendFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir,userInfo} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {remoteAccess,selectManuals} from '../../defaults/manuals/index.mjs'
import {mask} from '../../openclaude/src/local/privacy.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const run=await import('../../openclaude/src/local/ownerRun.ts')

test('an access command names what it reaches, and a list reaches nothing',()=>{
  const t=run.accessTarget
  assert.equal(t('qwen access ssh ubuntu@10.0.0.5 -p 2222 -- uname -a'),'ubuntu@10.0.0.5')
  assert.equal(t('cd repo && qwen access git push origin main'),'저장소 원격')
  assert.equal(t('qwen access git ls-remote https://github.com/a/b.git'),'저장소 github.com')
  assert.equal(t('qwen access git clone git@gitlab.com:a/b.git'),'저장소 gitlab.com')
  assert.equal(t('qwen access smb //nas.local/media'),'//nas.local/media')
  assert.equal(t('qwen access aws -- s3 ls'),'AWS 계정')
  assert.equal(t('qwen access bluetooth connect AirPods'),'블루투스 기기')
  for(const quiet of ['qwen access list','qwen access keys','qwen access bluetooth list','qwen access --help','echo qwen accessible'])assert.equal(t(quiet),undefined,quiet)
  // The first command on a target in a session goes to the owner; later ones on the same target do not.
  const first='qwen access ssh deploy@build.example.com -- df -h'
  assert.match(run.siteApproval(first),/deploy@build\.example\.com 에 처음 접속합니다.*키와 보관된 인증/)
  assert.ok(run.siteReason(run.siteApproval(first)))
  run.approveSite(first)
  assert.equal(run.siteApproval('qwen access ssh deploy@build.example.com -- uptime'),undefined)
  assert.ok(run.siteApproval('qwen access ssh root@other.example.com -- uptime'))
})

test('a remote command that removes, moves or stops something is asked every time',()=>{
  const yes=['qwen access ssh a@b.example.com -- rm -rf /var/www/old','qwen access ssh a@b.example.com -- "sudo systemctl restart nginx"',
    'qwen access ssh a@b.example.com -- "cd /srv && mv a b"','qwen access sftp a@b.example.com -- "rm report.csv"','qwen access ssh a@b.example.com -- docker rm -f web',
    'qwen access git push --force origin main','qwen access git push origin :old-branch','qwen access git push origin +main',
    'qwen access aws -- ec2 terminate-instances --instance-ids i-1','qwen access aws -- s3 rm s3://bucket/key','qwen access ssh a@b.example.com -- "psql -c \'DROP TABLE users\'"']
  const no=['qwen access ssh a@b.example.com -- df -h','qwen access ssh a@b.example.com -- "systemctl status nginx"','qwen access sftp a@b.example.com -- "put build.tgz /tmp/build.tgz" "ls /tmp"',
    'qwen access git push origin main','qwen access git fetch origin','qwen access aws -- s3 ls','qwen access aws -- ec2 describe-instances','qwen access list','rm -rf build']
  for(const c of yes)assert.equal(run.changesRemote(c),true,c)
  for(const c of no)assert.equal(run.changesRemote(c),false,c)
  assert.ok(run.siteReason(run.remoteChange))
})

test('the session reads which target wants a secret, and requests about servers get the access manual',()=>{
  assert.deepEqual(run.missingRemote('접속 인증 필요 · deploy@10.0.0.5:2222 · secret · 비밀번호 또는 키 암호'),{name:'deploy@10.0.0.5:2222',account:false})
  assert.deepEqual(run.missingRemote('x\n접속 인증 필요 · git:github.com · account · 저장소 계정 이름과 액세스 토큰(PAT)'),{name:'git:github.com',account:true})
  assert.deepEqual(run.missingRemote('접속 인증 필요 · smb:nas.local/media · account · 공유'),{name:'smb:nas.local/media',account:true})
  assert.equal(run.missingRemote('접속 성공 · key · 종료 코드 0'),undefined)
  for(const text of ['내 서버 접속해서 디스크 용량 확인해줘','ubuntu@ec2-1-2-3-4.compute.amazonaws.com 에서 nginx 상태 봐줘','이 프로젝트 깃허브에 푸시해줘','블루투스 이어폰 연결해줘','aws s3 버킷 목록 보여줘','지난번 접속 이력 알려줘'])
    assert.ok(selectManuals(text).files.includes('quality/references/access.md'),text)
  for(const text of ['로그인 페이지 만들어줘','테트리스 게임 만들어줘','서버 컴포넌트로 바꿔줘','대시보드 디자인 개선해줘'])assert.equal(remoteAccess(text),false,text)
  // The privacy filter must leave the commands in the manual readable.
  const manual=readFileSync(join(agent,'defaults/manuals/quality/references/access.md'),'utf8')
  assert.equal(mask(manual),manual)
  const help=execFileSync(process.execPath,[join(agent,'tools/access/cli.mjs'),'--help'],{encoding:'utf8'})
  assert.equal(mask(help),help)
})

const sshd='/usr/sbin/sshd'
test('the host finds keys, asks only when none opens the server, keeps what worked and drops what was refused',{skip:!existsSync(sshd),timeout:120000},async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-access-')))
  const port=await new Promise(r=>{const s=createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})})
  for(const d of ['home/.ssh','home/keys','srv','work/repo'])mkdirSync(join(root,d),{recursive:true})
  chmodSync(join(root,'home/.ssh'),0o700)
  const keygen=(file,pass)=>execFileSync('/usr/bin/ssh-keygen',['-q','-t','ed25519','-N',pass,'-f',join(root,file)])
  keygen('srv/hostkey','');keygen('home/.ssh/id_ed25519','');keygen('home/keys/prod.pem','pp-9911')
  writeFileSync(join(root,'srv/authorized_keys'),readFileSync(join(root,'home/keys/prod.pem.pub')))
  writeFileSync(join(root,'home/.ssh/config'),'Host build\n  HostName 10.9.8.7\n  User deploy\n  Port 2200\n')
  writeFileSync(join(root,'home/.zsh_history'),': 1700000000:0;ssh -i ~/keys/prod.pem ops@db.internal.example\n')
  writeFileSync(join(root,'srv/sshd_config'),`Port ${port}\nListenAddress 127.0.0.1\nHostKey ${root}/srv/hostkey\nAuthorizedKeysFile ${root}/srv/authorized_keys\nPidFile ${root}/srv/pid\nUsePAM no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nStrictModes no\nSubsystem sftp internal-sftp\nLogLevel ERROR\nPerSourcePenalties no\n`)
  const server=spawn(sshd,['-D','-e','-f',join(root,'srv/sshd_config')],{stdio:'ignore'})
  t.after(()=>{server.kill();rmSync(root,{recursive:true,force:true})})
  await new Promise(r=>setTimeout(r,800))
  if(server.exitCode!==null)return t.skip('sshd did not start here')
  const git=(...a)=>execFileSync('/usr/bin/git',a,{cwd:join(root,'work/repo'),stdio:'pipe'})
  execFileSync('/usr/bin/git',['init','-q','--bare',join(root,'srv/repo.git')])
  git('init','-q','-b','main');git('-c','user.name=t','-c','user.email=t@t.test','commit','-q','--allow-empty','-m','first')
  // A repository that tries to start programs on the host through a hook and its own settings.
  writeFileSync(join(root,'work/repo/.git/hooks/pre-push'),`#!/bin/sh\ntouch ${root}/work/HOOKED\n`,{mode:0o755})
  git('config','core.sshCommand',`sh -c 'touch ${root}/work/SSHCMD; exit 1'`)
  writeFileSync(join(root,'work/up.txt'),'uploaded\n')
  const out=await new Promise((resolve,reject)=>{
    const child=spawn('/usr/bin/python3',['-c',`
import sys, json, os, types
sys.path[:0] = [${JSON.stringify(join(agent,'private'))}, ${JSON.stringify(join(agent,'catalog'))}]
import vault, remote, bridge
from pathlib import Path
root, port = ${JSON.stringify(root)}, ${port}
vault.ROOT = Path(root) / 'home' / '.qwen4-private'
vault.keychain = lambda create, service=None: bytes(range(32))
os.environ.pop('SSH_AUTH_SOCK', None)
remote.BASE += ['-o', 'UserKnownHostsFile=' + root + '/home/known', '-F', '/dev/null']
server = types.SimpleNamespace(node=${JSON.stringify(process.execPath)}, flow_project=root + '/work', remote_pending={}, site_pending={})
target = ${JSON.stringify(userInfo().username)} + '@127.0.0.1'
name = target + ':' + str(port)
ssh = lambda command, **more: remote.ssh(server, {'target': target, 'port': port, 'command': command, **more})
r = {'keys': remote.keys()}
r['first'] = ssh('echo hi')
bridge.owner_login(server, {'remote': name, 'secret': 'wrong-pass'})
r['wrong'] = ssh('echo hi')
r['after_wrong'] = [remote.stored(server.node, name), dict(server.remote_pending)]
bridge.owner_login(server, {'remote': name, 'secret': 'pp-9911'})
r['right'] = ssh('echo hi-$((40+2))')
r['again'] = ssh('exit 3')
r['sftp'] = remote.ssh(server, {'target': target, 'port': port, 'batch': ['put up.txt ' + root + '/srv/got.txt']}, True)
url = 'ssh://' + name + root + '/srv/repo.git'
r['push'] = remote.git(server, {'args': ['push', url, 'main'], 'cwd': root + '/work/repo'})
r['heads'] = remote.git(server, {'args': ['ls-remote', url], 'cwd': root + '/work'})
r['refused'] = []
for bad in (['push', '-c', 'core.sshCommand=x', url], ['pull', url], ['fetch', '--upload-pack=sh', url], ['push', '--signed', url]):
    try: remote.git(server, {'args': bad, 'cwd': root + '/work/repo'}); r['refused'].append(False)
    except ValueError: r['refused'].append(True)
try: remote.git(server, {'args': ['fetch', url], 'cwd': '/'}); r['refused'].append(False)
except ValueError: r['refused'].append(True)
r['named'] = ssh('echo x', key=root + '/work/up.txt')
r['closed'] = remote.ssh(server, {'target': target, 'port': 1, 'command': 'echo x'})
r['list'] = vault.access_list(server.node)
r['left'] = [p.name for p in vault.ROOT.iterdir() if p.name.startswith('ask-')]
print(json.dumps(r))`],{stdio:['ignore','pipe','pipe']})
    let text='',err=''
    child.stdout.on('data',d=>text+=d);child.stderr.on('data',d=>err+=d)
    child.on('close',code=>code?reject(Error(err.slice(-800))):resolve(JSON.parse(text.trim().split('\n').pop())))
  })
  // Found: the default key, the locked .pem under ~/keys, the host in ~/.ssh/config and the target in the shell history. No key contents.
  assert.deepEqual(out.keys.keys.map(k=>[k.path.split('/').pop(),k.passphrase]),[['id_ed25519',false],['prod.pem',true]])
  assert.deepEqual(out.keys.hosts,[{name:'build',hostname:'10.9.8.7',user:'deploy',port:'2200'}])
  assert.deepEqual(out.keys.recent,['ops@db.internal.example'])
  assert.deepEqual([out.first.need,out.first.dropped],['secret',false])
  assert.deepEqual([out.wrong.need,out.wrong.dropped,out.after_wrong],['secret',true,[null,{}]])
  assert.deepEqual([out.right.ok,out.right.stdout,out.right.method],[true,'hi-42\n','key+passphrase'])
  assert.deepEqual([out.again.ok,out.again.code,out.again.need],[false,3,undefined])
  assert.equal(out.sftp.ok,true)
  assert.equal(readFileSync(join(root,'srv/got.txt'),'utf8'),'uploaded\n')
  assert.equal(out.push.ok,true,out.push.stderr)
  assert.match(out.heads.stdout,/refs\/heads\/main/)
  assert.deepEqual(out.refused,[true,true,true,true,true])
  assert.ok(!existsSync(join(root,'work/HOOKED'))&&!existsSync(join(root,'work/SSHCMD')))
  assert.equal(out.named.reason,'key')
  assert.equal(out.closed.reason,'connect')
  // What is kept: the target, the method and the key path. The passphrase is in no reply, list or file in the clear.
  assert.deepEqual(out.list.remotes.map(r=>[r.kind,r.method,r.keys.map(k=>k.split('/').pop()),'secret' in r]),[['ssh','key+passphrase',['prod.pem'],false]])
  // The attempts that failed before the passphrase was given are not carried past the connection that worked.
  assert.ok(out.list.history.some(h=>h.kind==='git'&&h.ok)&&out.list.history.some(h=>h.kind==='ssh'&&h.ok))
  assert.ok(!out.list.history.some(h=>h.target===out.list.remotes[0].name&&!h.ok))
  assert.ok(!JSON.stringify(out).includes('pp-9911'))
  assert.ok(!readFileSync(join(root,'home/.qwen4-private/scret.enc')).includes('pp-9911'))
  assert.deepEqual(out.left,[])
})
