// The offline preview has its own in-memory database. No native APIs or network.
import initSqlJs from '../.local/velo/node_modules/sql.js/dist/sql-wasm.js'

let opened
// The address book uses positional placeholders, mail uses numbered ones.
const params = (sql,args) => /\$\d/.test(sql)
  ? Object.fromEntries(args.map((value, i) => ['$' + (i + 1), value ?? null]))
  : args.map(value => value ?? null)

// The installed sql.js build ships FTS4, without FTS5 or its trigram tokenizer.
// Keep a real index and the migration's insert/update/delete triggers.
function compatible(sql) {
  return sql.replace(/USING fts5\(([\s\S]*?),\s*content='messages'[\s\S]*?\)/i, 'USING fts4($1)')
    .replace(/INSERT INTO messages_fts\(messages_fts,[^;]+;/gi, 'DELETE FROM messages_fts WHERE rowid=old.rowid;')
}

async function openDatabase() {
  const wasmBinary = Uint8Array.from(atob(__SQL_WASM__), c => c.charCodeAt(0))
  const SQL = await initSqlJs({wasmBinary})
  const db = new SQL.Database()
  db.run('PRAGMA foreign_keys=ON')
  return {
    async select(sql, args = []) {
      if (/^\s*PRAGMA cipher_version/i.test(sql)) return [{cipher_version:'preview'}]
      const stmt = db.prepare(sql)
      try {
        stmt.bind(params(sql,args))
        const result = []
        while (stmt.step()) result.push(stmt.getAsObject())
        return result
      } finally { stmt.free() }
    },
    async execute(sql, args = []) {
      db.run(compatible(sql), params(sql,args))
      if (args[0]==='assistant.request') void reply(JSON.parse(args[3]))
      if (args[0]==='intent.request') window.dispatchEvent(new CustomEvent('preview-intent',{detail:JSON.parse(args.at(-1))}))
      return {rowsAffected:db.getRowsModified(), lastInsertId:db.exec('SELECT last_insert_rowid()')[0].values[0][0]}
    },
  }
}

const Database = { async load() { return opened ??= openDatabase() } }
export default Database

export class WebviewWindow {
  async once(event, cb){ if(event==="tauri://created") cb() }
}
const listeners=new Set()
export async function listen(name,fn){
  if(name!=='assistant-reply')return ()=>{}
  listeners.add(fn)
  return ()=>listeners.delete(fn)
}
export async function emitTo(){}
async function reply({request_id,text,task,context}){
  const ids=text==='두 통 모두 보관해줘'?['mail:home:t0-0','mail:home:t1-0']:context.refs
  const actions=text.includes('보관')&&ids.length?[{tool:'messages_archive',args:{ids},label:'보관'}]:[]
  const chunks=task==='reply_draft'?['안녕하세요. ','전시장 답사에 참석하겠습니다.']:
    text==='최근 받은 메일 두 통 요약해줘'?['김지윤 님이 금요일 모임을 저녁 7시로 변경했습니다.\n\n','박도현 님은 전시장 답사 참석 여부를 금요일까지 알려 달라고 했습니다.']:
    actions.length?['아래 메일을 보관할까요?']:
    ['전시장 답사 ', '참석 여부를 금요일까지 알려주세요.']
  for(const payload of [...chunks.map(delta=>({delta})),{done:true,actions}]){
    await new Promise(resolve=>setTimeout(resolve,35))
    for(const fn of listeners)fn({payload:{request_id,...payload}})
  }
}
export async function invoke(op,args){
  if(op==='assistant_route')return true
  // Simulate the IMAP acknowledgments used by mail actions without a server.
  if(op==='imap_set_flags'||op==='imap_create_folder')return
  if(op==='imap_move_messages')return {uidvalidity:1,uids:Object.fromEntries(args.uids.map(uid=>[uid,uid+1000]))}
  if(op==='open_compose'){
    window.dispatchEvent(new CustomEvent('preview-compose',{detail:args.request}))
    return
  }
  if(op==='mail_save_attachment'){
    if(cache.has(args.name))return null
    cache.set(args.name,args.bytes)
    return args.name
  }
  if(op==='prepare_preview')return args.name
  if(op==='open_in_documents'||op==='open_window')return
  throw Error('미리보기에서는 사용할 수 없습니다.')
}
export async function markThreadRead(account, thread) {
  const db = await Database.load()
  await db.execute('UPDATE threads SET is_read=1 WHERE account_id=$1 AND id=$2',[account,thread])
  await db.execute('UPDATE messages SET is_read=1 WHERE account_id=$1 AND thread_id=$2',[account,thread])
  return {success:true}
}
export async function starThread(account, thread, ids, enabled) {
  const db = await Database.load()
  await db.execute('UPDATE threads SET is_starred=$3 WHERE account_id=$1 AND id=$2',[account,thread,Number(enabled)])
  return {success:true}
}
export async function getEmailProvider(){
  const noop=async()=>{}
  return {archive:noop,trash:noop,spam:noop,moveToFolder:noop,
    async fetchAttachment(message,part){
      const data=part==='png'?__PNG__:__PDF__
      return {data,size:atob(data).length}
    }}
}
export async function encryptValue(){return null}
export const isEncrypted=()=>false, decryptValue=async()=>null
export async function fetch(){throw Error('외부 요청은 차단됩니다.')}
const cache=new Map()
export const save=async args=>args.defaultPath,openUrl=async()=>{},readTextFile=fetch,writeTextFile=fetch,exists=fetch,BaseDirectory={}
export const join=async(...parts)=>parts.join('/'),mkdir=async()=>{},remove=async path=>cache.delete(path)
export const writeFile=async(path,data)=>cache.set(path,data),readFile=async path=>cache.get(path)
export const openPath=async()=>{},revealItemInDir=async()=>{}

// Never send a network request, even after clicking the remote content banner.
export const remoteImage=()=> 'data:image/png;base64,'+__PNG__

// Calendar runtime is inactive in the offline review window.
export const isTauri=()=>false, getCurrentWindow=()=>({label:"preview"})
export const onAction=async()=>({unregister:async()=>{}}), registerActionTypes=async()=>{}
export const isPermissionGranted=async()=>false, requestPermission=async()=>"denied", sendNotification=()=>{}
// Keep offline filter imports from reaching a real mail provider.
export {fetch as addThreadLabel, fetch as removeThreadLabel,fetch as executeQueuedAction,fetch as removeProvider}

export class LogicalSize { constructor(width,height){ Object.assign(this,{width,height}) } }
export const open=async()=>null,emit=async()=>{}
