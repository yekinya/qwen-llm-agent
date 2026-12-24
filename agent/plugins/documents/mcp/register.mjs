// A harness session publishes its own project. The service cannot discover
// project-local thread registries by enumerating the owner's home directory.
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {request} from '../../../hub/ipc.mjs'
import {headless} from '../../../hub/view.mjs'

export async function register(env,send=packet=>request(packet,undefined,1500)){
  const {QWEN4_PROJECT:workspace,QWEN4_CHANNEL:channel}=env
  if(!workspace||headless(workspace)||env.QWEN4_WORKSPACE!==workspace||
    env.QWEN4_SANDBOX_MODE==='read-only'||!/^[a-f0-9]{32}$/.test(channel)||
    env.QWEN4_THREAD_DIR!==join(workspace,'.agent','threads',channel))return
  await send({op:'spoke_call',args:{app:'documents',tool:'sync_run',input:{scope:{workspace,channel}}}})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  await register(process.env).catch(()=>{}) // offline or disabled: leave the session usable
