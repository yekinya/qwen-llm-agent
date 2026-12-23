import {readFileSync} from 'node:fs'
import {withMail} from './client.mjs'
const token=readFileSync(0,'ascii')
if(!/^[0-9a-f]{48}$/.test(token)) throw Error('잘못된 연결 요청입니다.')
await withMail(call=>call('account_import',{token}))
