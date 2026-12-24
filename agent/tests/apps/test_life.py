import base64
import datetime
import http.client
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'life'))
import app
import authorization
import control
import engine
import presentation
import storage
import vault

NODE=shutil.which('node')


class LifeTests(unittest.TestCase):
    def test_renamed_install_preserves_only_its_own_profile(self):
        legacy=self.workspace.resolve()/'qwen4'
        agent=self.workspace.resolve()/'geurim-agent'/'agent'
        agent.mkdir(parents=True)
        old_id=storage.installation_id(legacy/'agent')
        new_id=storage.installation_id(agent)
        vault.ROOT.mkdir(exist_ok=True)
        (vault.ROOT/f'life-v1-{old_id}.enc').touch()
        self.assertNotEqual(old_id,new_id)
        self.assertEqual(storage.installation_id(agent),new_id)
        legacy.symlink_to(agent.parent)
        self.assertEqual(storage.installation_id(agent),old_id)
        (vault.ROOT/f'life-v1-{new_id}.enc').touch()
        self.assertEqual(storage.installation_id(agent),new_id)

    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.workspace=Path(tmp.name)/'project'
        self.workspace.mkdir()
        self.key=storage.project_key(self.workspace)
        patcher=patch.object(vault,'ROOT',Path(tmp.name)/'private')
        patcher.start()
        self.addCleanup(patcher.stop)
        keys={}
        def keychain(create,service=vault.SERVICE):
            if create:
                keys.setdefault(service,os.urandom(32))
            return keys[service]
        patcher=patch.object(vault,'keychain',side_effect=keychain)
        self.chain=patcher.start()
        self.addCleanup(patcher.stop)
        self.store=storage.Store(NODE)
        self.addCleanup(lambda:self.store.close())

    def call(self,op,**fields):
        return app.operate(self.store,dict(workspace=self.workspace,op=op,**fields))

    def turn(self,op,session='one',**fields):
        return self.call(op,session=session,**fields)

    def test_continuity_after_restart_is_private_selected_and_project_scoped(self):
        selected='sample-private-selection'
        initial=self.turn('text',text='first\n'+selected)
        self.assertEqual(initial['count'],2)
        chosen=self.turn('select',index=2)
        self.assertEqual(chosen['rows'][0]['title'],selected)
        self.turn('text',session='other',text='separate result')
        self.assertNotIn(selected.encode(),(vault.ROOT/storage.PROFILE).read_bytes())
        self.store.close()
        self.store=storage.Store(NODE)
        self.assertEqual(self.turn('view')['id'],chosen['id'])
        self.assertNotIn(selected,self.turn('context')['message'])
        self.assertNotIn(selected,self.turn('plan')['message'])
        self.assertTrue(self.turn('view',session='fresh')['error'])
        self.assertTrue(app.operate(self.store,dict(session='one',workspace=self.workspace.parent,op='view'))['error'])
        self.assertTrue(self.turn('select',index=5)['error'])
        self.assertTrue(self.turn('save',format='pdf')['error'])
        self.assertEqual(self.turn('view',key=initial['id'])['id'],initial['id'])
        self.assertIn(initial['id'],self.turn('resume',session='new')['message'])
        self.assertTrue(self.store.read(self.key)['reports'][initial['id']]['private'])
        self.call('forget',key=initial['id'])
        self.assertTrue(self.turn('view',session='new')['error'])

    def test_session_vault_refs_revalidated_but_no_secret_in_recall_or_wiki(self):
        ref=vault.seal(NODE,[['password','dummy-value-only']])[0].split(':')[-1][:-1]
        self.turn('checkpoint',work=dict(goal='safe task',phase='중단',remaining='check last step'))
        self.turn('recall',refs=[['password',ref]])
        context=self.turn('recall',followup=True)
        self.assertIn('비밀번호 보관됨',context['message'])
        self.assertEqual(context['work']['remaining'],'check last step')
        self.assertNotIn('work',self.turn('recall',session='other',followup=True))
        self.assertNotIn(ref,str(context))
        self.assertNotIn('dummy-value-only',str(self.store.read(self.key)))
        with vault.records(NODE,True) as db:
            db['items'].pop(ref)
        self.assertIn('재확인 필요',self.turn('context')['message'])
        self.assertFalse(list(self.workspace.rglob('*')))

    @unittest.skipUnless((ROOT/'addons/naver-web/plugin.json').exists(),'optional plugin')
    def test_partial_failure_only_retries_presentation_and_never_reuses_login(self):
        result=dict(rows=[dict(title='private ranking',url='',summary='',source='naver-web',value='')],
                    private=True,plan=['검색'],results={'naver-web':'ok'})
        with patch.object(app,'run_plan',return_value=result) as collect, \
             patch.object(app,'save',side_effect=[ValueError(),('selected-123456.pdf.enc','opened')]) as render:
            self.assertTrue(self.turn('query',selector='naver-web',query='sample',interactive=True,format='pdf')['error'])
            self.assertIn('원본',self.turn('plan')['message'])
            self.store.close()
            self.store=storage.Store(NODE)
            self.assertIn('opened',self.turn('continue')['message'])
            self.assertEqual(render.call_count,2)
            self.assertIn('저장 문서',self.turn('context')['message'])
            self.turn('continue')
            self.assertEqual(render.call_count,2)
            self.assertTrue(self.turn('repeat')['error'])
            self.assertTrue(self.turn('watch-current',minutes=5)['error'])
            self.assertEqual(collect.call_count,1)
            self.assertTrue(self.turn('query',selector='absent',query='test')['error'])
            self.assertTrue(self.turn('view')['error'])
            self.assertIn('미설치',self.turn('plan')['message'])

    def test_multiple_providers_preserve_unrelated_rows_and_continue_after_failure(self):
        entries={name:dict(id=name,capability='analyze' if name=='rank' else 'search',
                 group='items' if name in ('items','rank') else 'web',default=True,version='1')
                 for name in ('items','other','bad','rank')}
        def invoke(node,entry,action,**fields):
            if entry['id']=='bad':
                raise RuntimeError()
            if action=='analyze':
                return dict(rows=[])
            return dict(rows=[dict(title=entry['id'])])
        with patch.object(engine,'packages',return_value=entries),patch.object(engine,'execute',side_effect=invoke):
            result=engine.run_plan(NODE,storage.empty(),'items','keywords',selected=['items','bad','other','missing'])
        self.assertIn('조회 제외',result['results']['missing'])
        self.assertEqual([r['title'] for r in result['rows']],['other'])
        self.assertIn('bad',result['results'])

    @unittest.skipUnless((ROOT/'addons/google-calendar/plugin.json').exists(),'optional plugin')
    def test_calendar_connection_does_not_create_jobs_or_trigger_delivery(self):
        result=self.turn('read-agenda',selector='google-calendar',view=True,format='xlsx')
        self.assertIn('qwen life connect',result['message'])
        self.assertIn('지정 형식 렌더링',self.turn('plan')['message'])
        self.assertTrue(self.turn('recall')['resumable'])
        self.turn('checkpoint',work=dict(goal='다른 작업',phase='완료'))
        self.assertFalse(self.turn('recall')['resumable'])
        self.call('enable',selector='google-calendar')
        self.assertIn('계정 연결 필요',self.turn('check',selector='google-calendar')['message'])
        self.assertIn('계정 연결 필요',self.turn('continue')['message'])
        self.assertNotIn('보류 → 보류',self.turn('context')['message'])
        with patch('workflow.credentials',return_value={}),patch.object(app,'save',return_value=('calendar-123456.xlsx.enc','opened')) as save,patch.object(app,'read_agenda',return_value=dict(events=[dict(
            id='event',title='private-event',start='2026-12-16T09:00:00+09:00')])) as agenda:
            result=self.turn('continue')
            self.assertEqual(result['count'],1)
            self.assertEqual(save.call_args.args[-1],'xlsx')
            self.assertEqual(save.call_count,1)
            self.assertEqual(agenda.call_args.args[-1],'both')
        self.assertNotIn('private-event',self.turn('context')['message'])
        self.assertTrue(self.store.read(self.key)['reports'][result['id']]['private'])
        self.assertFalse(self.store.read(self.key)['jobs'])
        self.call('enable',selector='slack')
        with patch('workflow.credentials',return_value={}):
            self.assertIn('개인 자료',self.turn('send-plan',selector='slack')['message'])

    @unittest.skipUnless((ROOT/'addons/google-mail/plugin.json').exists(),'optional plugin')
    def test_owner_oauth_verifies_encrypts_and_resumes_only_requested_read(self):
        selector='google-mail'
        value={'refresh_token':'FAKE-token-private','client_id':'test','client_secret':'FAKE-secret-private'}
        waiting=self.turn('read-agenda',selector=selector,period='today')
        self.assertTrue(waiting['error'])
        with patch.object(authorization,'execute',return_value=dict(verified=True,credentials=value)) as grant, \
             patch.object(app,'read_agenda',return_value={'events':[dict(id='mock',start='2026-12-17',title='test')]}) as read:
            result=self.turn('link',selector=selector)
            self.assertTrue(result['connected'])
            self.assertEqual(result['count'],1)
            read.assert_called_once()
            self.assertEqual(read.call_args.args[-1],'today')
            self.assertEqual(grant.call_args.args[-1],'authorize')
            self.assertIsNone(grant.call_args.kwargs['credentials'])
            self.turn('continue')
            self.assertEqual(grant.call_count,1)
            self.assertEqual(read.call_count,1)
        self.assertEqual(storage.credentials(NODE,self.key,selector),value)
        self.assertTrue(storage.enabled(self.store.read(self.key),storage.packages()[selector]))
        plan=self.turn('plan')['message']
        self.assertIn('오너 로그인',plan)
        self.assertIn('일정 표시',plan)
        self.assertNotIn('FAKE-',str([result,plan,self.store.read(self.key)]))
        self.assertNotIn(b'FAKE-',(vault.ROOT/vault.FILE).read_bytes())
        with self.assertRaises(KeyError):
            storage.credentials(NODE,'another-project',selector)
        self.assertFalse(self.store.read(self.key)['jobs'])

    @unittest.skipUnless((ROOT/'addons/google-mail/plugin.json').exists(),'optional plugin')
    def test_decline_or_unverified_grant_never_activates_or_replays(self):
        name='google-mail'
        with patch.object(authorization,'execute',side_effect=[dict(reason='denied'),dict(credentials={'unsafe':True})]) as run:
            for fields in [dict(scope='untrusted'),dict(fields=['fake']),dict(credentials={})]:
                with self.assertRaises(ValueError):
                    self.turn('link',selector=name,**fields)
            self.assertTrue(self.turn('link',selector='no-such-plugin')['error'])
            run.assert_not_called()
            self.assertIn('취소',self.turn('link',selector=name)['message'])
            self.assertFalse(self.turn('recall')['resumable'])
            self.turn('continue')
            run.assert_called_once()
            self.assertTrue(self.turn('link',selector=name)['error'])
            self.assertNotIn(name,self.store.read(self.key)['enabled'])
            self.assertFalse((vault.ROOT/vault.FILE).exists())

    def test_preload_and_workspace_isolation(self):
        phrase='fake-personal-label'
        with self.store.edit(self.key) as state:
            job=engine.register(state,'watch','source',phrase)
        self.assertNotIn(phrase.encode(),(vault.ROOT/storage.PROFILE).read_bytes())
        self.assertFalse((vault.ROOT/vault.FILE).exists())
        self.store.close()
        self.store=storage.Store(NODE)
        calls=self.chain.call_count
        self.assertIn(phrase,self.call('show',key='jobs')['rows'][0]['title'])
        self.assertEqual(calls,self.chain.call_count)
        self.assertFalse(self.store.read('another')['jobs'])
        self.call('pause',key=job)
        self.assertTrue(self.store.read(self.key)['jobs'][job]['paused'])

    def test_no_plugins_no_external_activity(self):
        with patch.object(app,'packages',return_value={}),patch.object(engine,'packages',return_value={}),patch.object(engine,'execute') as invoke:
            self.assertIn('없음',self.call('plugins')['message'])
            with self.assertRaises(ValueError):
                self.call('query',query='sample',selector='unplugged')
            self.assertTrue(self.call('show',key='stats')['rows'])
            invoke.assert_not_called()

    @unittest.skipUnless((ROOT/'addons/desktop/plugin.json').exists(),'optional plugin')
    def test_control_requires_owner_scope_and_rechecks_it_after_approval(self):
        def command(*args):
            return self.call('control',selector='desktop',args=list(args))
        with patch.object(control,'execute') as worker:
            self.assertTrue(self.call('enable',selector='desktop')['error'])
            self.assertTrue(command('capture')['error'])
            self.assertTrue(command('authorize','all')['error'])
            self.assertTrue(command('revoke')['error'])
            worker.assert_not_called()
            worker.return_value=dict(ok=False,message='권한 없음')
            self.assertTrue(self.call('authorize',selector='desktop',args=['all'])['error'])
            self.assertNotIn('desktop',self.call('plugins')['active'])
            worker.return_value=dict(ok=True,message='허용')
            self.call('authorize',selector='desktop',args=['input'])
            self.assertIn('desktop',self.call('plugins')['active'])
            self.assertTrue(app.operate(self.store,dict(op='control',workspace=self.workspace.parent,
                selector='desktop',args=['click','1','2']))['error'])
            self.assertFalse(self.call('watch',selector='desktop',query='click 1 2').get('id'))
            def approval(node,entry,action,**kw):
                self.assertEqual(action,'approve')
                self.assertEqual(kw['scopeName'],'input')
                self.assertTrue(command('click','1','2')['error'])
                self.call('disable',selector='desktop')
                return dict(ok=True,ticket={'mock':True})
            worker.side_effect=approval
            self.assertIn('변경',command('click','1','2')['message'])
            self.assertNotIn('desktop',self.call('plugins')['active'])
            self.assertEqual(worker.call_count,3)

    @unittest.skipUnless((ROOT/'addons/desktop/plugin.json').exists(),'optional plugin')
    def test_capture_is_only_passed_to_local_preview(self):
        data=b'\xff\xd8\xffPRIVATE-DISPLAY-CONTENT'
        with patch.object(control,'execute',side_effect=[
            dict(ok=True,message='허용'), dict(ok=True,ticket={'mock':True}),
            dict(ok=True,message='캡처 완료',image=base64.b64encode(data).decode())]) as worker, \
             patch.object(control,'local_page',return_value='private-view-url') as preview, \
             patch.object(control,'desktop',return_value=True) as show:
            self.call('authorize',selector='desktop',args=['capture'])
            result=self.call('control',selector='desktop',args=['capture'])
            self.assertEqual(worker.call_args.args[2],'perform')
            preview.assert_called_once_with(data,'image/jpeg',ttl=120)
            show.assert_called_once_with('private-view-url')
            self.assertEqual(set(result),{'message'})
            self.assertNotIn('private-view-url',result['message'])
            self.assertNotIn('PRIVATE-DISPLAY-CONTENT',str(self.store.read(self.key)))
            self.assertEqual(list(self.workspace.iterdir()),[])

    def test_control_pins_driver_and_rejects_symlinks(self):
        plugin=self.workspace/'sample'
        plugin.mkdir()
        (plugin/'plugin.json').write_text('{"id":"sample","capability":"control","default":true}')
        (plugin/'index.mjs').write_text('export default ()=>{}')
        helper=plugin/'driver.swift'
        helper.write_text('a')
        entry=storage.packages(self.workspace)['sample']
        state=storage.empty()
        self.assertFalse(storage.enabled(state,entry))
        state['enabled']['sample']=entry['version']
        helper.write_text('b')
        self.assertFalse(storage.enabled(state,storage.packages(self.workspace)['sample']))
        (plugin/'link').symlink_to(helper)
        self.assertFalse(storage.packages(self.workspace))

    def test_export_encrypted_at_rest_with_open_and_reopen(self):
        secret='original-hidden-label'
        with patch.object(app,'display',return_value='preview') as preview,patch.object(presentation,'display',return_value='preview') as opened:
            info=self.call('text',text=secret,format='xlsx')
            self.assertEqual(opened.call_count,1)
            path=next(vault.ROOT.glob('*.xlsx.enc'))
            self.assertIn(path.name,info['message'])
            self.assertNotIn(secret.encode(),path.read_bytes())
            self.assertFalse(list(self.workspace.rglob('*.xlsx')))
            self.call('reopen',key=path.name)
            self.assertIn(secret.encode(),preview.call_args.kwargs['content'])
        self.assertEqual(path.stat().st_mode&0o777,0o600)

    def test_display_fallback_and_ephemeral_http_headers(self):
        with patch.object(presentation,'desktop',return_value=False),patch.object(presentation,'embedded',return_value=False):
            result=presentation.display(NODE,b'<b>ok</b>')
        url=urlsplit(result.split(' ')[-1])
        conn=http.client.HTTPConnection(url.hostname,url.port,timeout=3)
        conn.request('GET',url.path)
        response=conn.getresponse()
        self.assertIn('no-store',response.headers['Cache-Control'])
        self.assertEqual(response.read(),b'<b>ok</b>')
        conn.close()
        conn=http.client.HTTPConnection(url.hostname,url.port,timeout=3)
        conn.request('GET','/')
        self.assertEqual(conn.getresponse().status,404)
        conn.close()

    def test_schedule_dedup_changes_and_ignored_feedback(self):
        now=1760000000
        state=storage.empty()
        key=engine.register(state,'watch','feed','words',now=now)
        self.assertEqual(engine.register(state,'watch','feed','words',now=now),key)
        data=dict(rows=[dict(url='https://example.org/',title='same',value='1')])
        self.assertTrue(engine.apply_result(state,key,data,now))
        self.assertFalse(engine.apply_result(state,key,data,now+120))
        self.assertAlmostEqual(engine.score(state['jobs'][key],now+45*86400),.5)
        for n in range(3):
            engine.apply_result(state,key,None,now+300*n)
        self.assertTrue(state['jobs'][key]['paused'])

    def test_morning_one_hour_and_rescheduled_events(self):
        state=storage.empty()
        at=int(datetime.datetime.fromisoformat('2026-10-15T10:00:00+09:00').timestamp())
        e=dict(id='one',title='scheduled',at=at,all_day=False)
        state['events']={'a':[e],'b':[dict(e)]}
        self.assertFalse(engine.reminders(state,at-7201))
        self.assertTrue(engine.reminders(state,at-7200))
        self.assertFalse(engine.reminders(state,at-7100))
        self.assertTrue(engine.reminders(state,at-3600))
        self.assertFalse(engine.reminders(state,at-3599))
        self.assertEqual(len(state['notices']),2)
        state['events']={'a':[dict(e,at=at+3600)]}
        self.assertTrue(engine.reminders(state,at))

    def test_one_shot_and_repeat(self):
        stamp=int(datetime.datetime.fromisoformat('2026-01-01T09:00:00+09:00').timestamp())
        with patch.object(app.time,'time',return_value=stamp):
            one=self.call('remind',key='2026-01-01T10:00',query='sample-once')
            daily=self.call('daily',key='10:00',query='sample-recur')
        calls=[]
        scheduler=engine.Scheduler(self.store,lambda:calls.append(1))
        with patch.object(engine.time,'time',return_value=stamp+3600):
            scheduler.tick(stamp+3600)
            scheduler.pool.shutdown()
        state=self.store.read(self.key)
        self.assertEqual(2,len(calls))
        self.assertNotIn(one['id'],state['jobs'])
        self.assertEqual(state['jobs'][daily['id']]['due'],stamp+3600+86400)

    def test_partial_success_runs_available_analyzer_only(self):
        entries={name:dict(id=name,capability='analyze' if name=='ranker' else 'search',group='general',
                    version=name,default=True) for name in ('first','next','ranker')}
        def invoke(node,p,action,**fields):
            if p['id']=='first':
                raise RuntimeError()
            if action=='analyze':
                return dict(rows=fields['rows'])
            return dict(rows=[dict(title='verified',url='https://example.org/')])
        with patch.object(engine,'execute',side_effect=invoke),patch.object(engine,'packages',return_value=entries):
            state=storage.empty()
            data=engine.run_plan(NODE,state,'general','select')
            self.assertEqual('verified',data['rows'][0]['title'])
            self.assertNotEqual('ok',data['results']['first'])
            state['enabled']['ranker']=False
            second=engine.run_plan(NODE,state,'general','select')
            self.assertNotIn('ranker',second['results'])

    def test_private_results_not_publishable(self):
        with self.store.edit(self.key) as s:
            key=engine.report(s,dict(rows=[dict(title='private')],private=True))
        with self.assertRaises(ValueError):
            self.call('publish',key=key)
