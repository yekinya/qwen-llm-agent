// /yolo: the owner asked not to be asked. Questions take the recommended option
// and approvals are granted for this session. The switch lives in this process
// only, so nothing the model runs or writes can turn it on.
let on = false
export const yolo = () => on
export function setYolo(value: boolean) { on = value; return on }
export const yoloReason = 'YOLO · 오너가 켠 자동 승인'

/** Deleting or moving the owner's files outside the project is still asked, whatever the mode. */
export function removesFiles(command: string): boolean {
  return /(?:^|[\s;&|(`]|\$\()(?:sudo\s+)?(?:rm|rmdir|unlink|mv|shred|srm|trash|dd|diskutil|mkfs\S*)(?=\s|$)|\s-delete\b|\bgit\s+clean\b|\s--delete\b|--remove-source-files\b|\bos\.(?:remove|unlink|rmdir|rename)\b|shutil\.(?:rmtree|move)\b|\bfs\.(?:rm|unlink|rename)\w*\b/.test(command)
}
