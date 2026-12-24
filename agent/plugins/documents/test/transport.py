"""Use the real relay and CLI. Replace only the visible window with a receipt."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

AGENT = Path(__file__).resolve().parents[3]
for folder in ('catalog', 'private', 'life'):
    sys.path.insert(0, str(AGENT / folder))
import bridge

NODE = str(Path(shutil.which('node')).resolve())


class Transport(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.root = root
        (root / '계획.txt').write_text('이전 제목')
        self.env = dict(PATH=os.environ['PATH'], HOME=str(root), LANG='en_US.UTF-8',
                        QWEN4_WORKSPACE=str(root), QWEN4_SANDBOX_MODE='developer')
        policy = (AGENT / 'sandbox/workspace.sb').read_text() + '\n' + (AGENT / 'sandbox/tool-access.sb').read_text()
        self.command = ['/usr/bin/sandbox-exec', '-D', 'WORKSPACE='+str(root),
                        '-D', 'AGENT='+str(AGENT), '-D', 'CONFIG='+str(AGENT.parent/'config'), '-D', 'PROTECTED_PROJECT='+str(root),
                        '-D', 'TTY=/dev/null', '-D', 'NODE='+NODE, '-p', policy]

    def test_sandbox_uses_read_and_patch_then_open_only(self):
        def receipt(server, file, editor):
            self.assertEqual(server.desktop_project, str(self.root))
            self.assertEqual(file, '계획.txt')
            self.assertFalse(editor)
            return dict(ok=True, message='문서 창 열림')
        with bridge.session_transport(self.command, self.env), patch.object(bridge, 'document_window', side_effect=receipt) as window:
            args = self.command if sys.platform=='darwin' else []
            base = args + [str(AGENT/'bin/qwen'), 'doc']
            opts = dict(cwd=self.root,env=self.env,timeout=15,text=True)
            result = subprocess.check_output(base+['read','계획.txt'],**opts)
            self.assertEqual(json.loads(result)['items'][0]['text'],'이전 제목')
            output = subprocess.check_output(base+['replace','계획.txt','이전','바뀐'],**opts)
            self.assertIn('문서 창 열림',output)
            # the latest file carries the change; the original and v1 are kept in the document's folder
            self.assertEqual((self.root/'계획.txt').read_text(),'바뀐 제목')
            self.assertEqual((self.root/'계획'/'계획(원본).txt').read_text(),'이전 제목')
            self.assertEqual((self.root/'계획'/'계획 v1.txt').read_text(),'바뀐 제목')
            window.assert_called_once()

    def test_sandbox_prints_via_host_but_only_the_caller_writes(self):
        script = '''
import {HwpDocument} from './formats/rhwp.mjs'
import {writeFileSync} from 'node:fs'
const doc=HwpDocument.createEmpty()
doc.createBlankDocument()
doc.insertText(0,0,0,'한컴 변환 테스트')
writeFileSync(process.argv[1],doc.exportHwpx())
doc.free()
'''
        source = self.root/'양식.hwpx'
        subprocess.run([NODE,'--input-type=module','-e',script,str(source)],
                       cwd=AGENT/'plugins/documents',check=True,timeout=10)
        original = source.read_bytes()
        with bridge.session_transport(self.command, self.env):
            args = self.command if sys.platform=='darwin' else []
            base = args + [str(AGENT/'bin/qwen'),'doc','pdf','양식.hwpx','--no-open']
            output = subprocess.check_output(base,cwd=self.root,env=self.env,timeout=30,text=True)
            self.assertIn('PDF 저장',output)
            self.assertTrue((self.root/'양식'/'양식.pdf').read_bytes().startswith(b'%PDF-'))
            self.assertEqual(source.read_bytes(),original)

    def test_forbidden_fields_origin_and_hidden_paths(self):
        with bridge.session_transport(self.command, self.env):
            url=self.env['QWEN4_CATALOG_ENDPOINT']+'/documents/'
            def post(request,headers=None):
                return urllib.request.urlopen(urllib.request.Request(url,json.dumps(request).encode(),headers or {}),timeout=10)
            data=dict(file='.secret.txt',editor=False)
            with self.assertRaises(urllib.error.HTTPError) as denied:
                post(dict(data,edits=[]))
            self.assertEqual(denied.exception.code,403)
            with self.assertRaises(urllib.error.HTTPError) as denied:
                post(data,{'Origin':'https://example.org'})
            self.assertEqual(denied.exception.code,403)
            with post(data) as result:
                self.assertFalse(json.load(result)['ok'])

    def test_shared_session_has_no_window_authority(self):
        self.env['QWEN4_SHARED_SESSION']='isolated'
        with bridge.session_transport(self.command, self.env):
            url=self.env['QWEN4_CATALOG_ENDPOINT']+'/documents/'
            with self.assertRaises(urllib.error.HTTPError):
                urllib.request.urlopen(url,b'{}',timeout=5)


if __name__ == '__main__':
    unittest.main()
