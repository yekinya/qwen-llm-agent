import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import childProcess from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'

const skip=!existsSync(new URL('../../addons/google-mail/plugin.json',import.meta.url))

test('OAuth uses owner consent, loopback state, PKCE, verified refresh and a minimal API probe',{skip},async t=>{
  // Leave the real loopback HTTP server intact. Intercept the browser and
  // every external request, including token exchange. Never use a real client.
  const scope='https://www.googleapis.com/auth/gmail.readonly'
  const fields=['demo.apps.googleusercontent.com','dummy-secret']
  const request=globalThis.fetch
  let popup=0, exchange=0, probe=0, challenge, wrongState, deny=false
  const spawn=t.mock.method(childProcess,'execFile',(bin,[url],opts,callback)=>{
    popup++
    const page=new URL(url)
    const params=page.searchParams
    assert.equal(page.origin,'https://accounts.google.com')
    assert.equal(params.get('scope'),scope)
    assert.equal(params.get('code_challenge_method'),'S256')
    assert.ok(!url.includes(fields[1]))
    const redirect=params.get('redirect_uri')
    assert.match(redirect,/^http:\/\/127\.0\.0\.1:\d+$/)
    challenge=params.get('code_challenge')
    const complete=async()=>{
      wrongState=(await request(redirect+'/?state=other&code=wrong')).status
      const answer=await request(redirect+'/?state='+params.get('state')+'&'+(deny?'error=access_denied':'code=fake-code'))
      assert.equal(answer.status,200)
    }
    complete().then(()=>callback(null),callback)
  })
  syncBuiltinESMExports()
  t.after(()=>{spawn.mock.restore();syncBuiltinESMExports()})
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url==='https://oauth2.googleapis.com/token'){
      const p=opts.body
      if(p.get('grant_type')==='authorization_code'){
        exchange++
        assert.equal(p.get('code'),'fake-code')
        assert.equal(createHash('sha256').update(p.get('code_verifier')).digest('base64url'),challenge)
        return Response.json({refresh_token:'fake-refresh',scope})
      }
      assert.equal(p.get('grant_type'),'refresh_token')
      assert.equal(p.get('refresh_token'),'fake-refresh')
      return Response.json({access_token:'fake-access',scope})
    }
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=historyId')
    assert.equal(opts.headers.Authorization,'Bearer fake-access')
    probe++
    return Response.json({historyId:'test'})
  })
  const {default:mail}=await import('../../addons/google-mail/index.mjs')
  const result=await mail({action:'connect',scope,fields})
  assert.equal(wrongState,400)
  assert.equal(result.verified,true)
  assert.deepEqual(result.credentials,{client_id:fields[0],client_secret:fields[1],refresh_token:'fake-refresh'})
  const again=await mail({action:'authorize',scope,credentials:result.credentials})
  assert.equal(again.reused,true)
  assert.equal(popup,1)
  assert.equal(probe,2)
  deny=true
  assert.deepEqual(await mail({action:'authorize',scope,fields}),{reason:'denied'})
  assert.equal(exchange,1)
  assert.equal(probe,2)
})
