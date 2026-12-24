import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
import urllib.request
import http.server

agent=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(agent/'plugins/disk'),str(agent/'plugins/disk/src'),str(agent/'catalog'),str(agent/'private')]
import main, review, scan, bridge

class DiskTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home=Path(temp.name).resolve()
        for module in [main,review,scan]:
            change=patch.object(module,'HOME',self.home)
            change.start()
            self.addCleanup(change.stop)

    def test_denied(self):
        for rel in ['.ssh','Library/Mail','Library/Caches','Library/Application Support',
                    'Library/Unity/Asset Store-5.x','Library/Developer/Xcode/DerivedData',
                    'Library/Caches/../UnityCache','/Library/Caches','Library/Application Support/App/UnityCache']:
            self.assertFalse(review.allowed(rel,'review'))
        self.assertTrue(review.allowed('Library/Unity/Asset Store-5.x','backup'))
        path=self.home/'.npm'
        path.mkdir()
        (path/'_cacache').symlink_to(self.home)
        with self.assertRaises(ValueError):
            review.safe_root('.npm/_cacache','review')

    def test_unity(self):
        rel='Library/Caches/example/UnityCache'
        folder=self.home/rel
        folder.mkdir(parents=True)
        f=folder/'__data'
        f.write_bytes(b'unity')
        out=review.backup(folder)
        self.assertEqual((out/'__data').read_bytes(),b'unity')
        self.assertEqual(review.inventory(folder,True,True),review.inventory(out,True,True))
        (folder/'save.json').write_text('{}')
        with self.assertRaises(ValueError):
            review.inventory(folder,True)
        os.link(f,self.home/'extra')
        with self.assertRaises(ValueError):
            review.inventory(folder)

    @patch.object(review.sys,'platform','darwin')
    def test_confirmation_and_change(self):
        cache=self.home/'.npm/_cacache'
        cache.mkdir(parents=True)
        data={'rebuild':[(10,'~/.npm/_cacache','rebuild')],'unity':[],'protected':[]}
        with patch.object(review.subprocess,'run') as command:
            with patch.object(review,'dialog',side_effect=[1,0]):
                self.assertIn('취소',review.review(data,'review'))
            def dialog(source,args):
                if source==review.CONFIRM:
                    (cache/'changed').write_text('test')
                return 1
            with patch.object(review,'dialog',dialog), self.assertRaises(ValueError):
                review.review(data,'review')
            command.assert_not_called()
            with self.assertRaises(ValueError):
                review.inventory(cache,expected=review.cache_format('.npm/_cacache'))
            (cache/'changed').unlink()
            (cache/'tmp').mkdir()
            (cache/'tmp'/'01234567-89ab-cdef-0123-456789abcdef').write_text('test')
            with patch.object(review,'dialog',side_effect=[1,1]):
                review.review(data,'review')
            command.assert_called_once_with(['/usr/bin/trash',str(cache)],check=True,capture_output=True)

    def test_index(self):
        stream=io.BytesIO(b'[1,2,{"progname":"ncdu"},\n[{"name":"home"},\n[{"name":".npm"},\n[{"name":"_cacache"},\n{"name":"f","dsize":256,"hlnkc":true,"ino":7}]],\n{"name":"g","dsize":256,"hlnkc":true,"ino":7},\n{"name":"hidden","read_error":true}]]\n')
        result=dict(files=0,skipped=0,dirs=[],rebuild=[])
        self.assertEqual(scan.collect(stream,self.home,result),256)
        self.assertEqual(result['rebuild'][0][:2],(256,'~/.npm/_cacache'))
        self.assertEqual(result['skipped'],1)
        self.assertNotIn('</script><img',main.report({'value':'</script><img'}))

class BridgeTests(unittest.TestCase):
    def test_host_routes(self):
        with tempfile.TemporaryDirectory() as root, http.server.ThreadingHTTPServer(('127.0.0.1',0),bridge.Handler) as server:
            path=Path(root)/'.agent/cli'
            path.mkdir(parents=True)
            (path/'profile.json').write_text('{"disabledPlugins":["mail","disk"]}')
            server.node=shutil.which('node')
            server.key='local'
            server.desktop_key='owner'
            server.desktop_project=root
            server.checking=threading.Lock()
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                for route,args in [('local/workbench/',{}),('owner/desktop/',{'op':'workbench','session':'one'})]:
                    req=urllib.request.Request(f'http://127.0.0.1:{server.server_port}/'+route,
                        data=json.dumps(dict(tool='mail',action='status',**args)).encode())
                    with urllib.request.urlopen(req,timeout=5) as response:
                        self.assertIn('비활성',json.load(response)['message'])
                with self.assertRaises(ValueError):
                    bridge.workbench(server,dict(tool='disk',action='review',path='/tmp'))
            finally:
                server.shutdown()

if __name__=='__main__':
    unittest.main()
