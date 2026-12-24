import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {home} from '../../hub/paths.mjs'

export function paths(keyDir=home){
  // Keys stay in the installation's persistent home even for a long socket path.
  let dir=keyDir
  if(Buffer.byteLength(join(dir,'svc','x'.repeat(32)+'.sock'))>=103){
    const suffix=createHash('sha256').update(dir).digest('hex').slice(0,24)
    dir=join('/private/tmp','qw-'+process.getuid()+'-'+suffix)
  }
  return {dir,keyDir,socket:join(dir,'model.sock'),token:join(keyDir,'model.token'),
    protected:join(dir,'svc'),admin:join(keyDir,'model.admin')}
}
