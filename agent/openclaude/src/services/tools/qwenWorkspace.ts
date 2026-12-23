import { isAbsolute, relative, sep } from 'node:path'
import type { ValidationResult } from '../../Tool.js'
import { getPathsForPermissionCheck } from '../../utils/fsOperations.js'
import { extractGlobBaseDirectory } from '../../utils/glob.js'
import { expandPath } from '../../utils/path.js'

export function isQwenMainReference(path: string): boolean {
  const main = process.env.QWEN4_MAIN_READ_ROOT
  if (!main) return false
  const ref = relative(main.normalize('NFC'), path.normalize('NFC'))
  const top = ref.split(sep)[0]!.toLowerCase()
  return !isAbsolute(ref) && !['..', '.agent', '.agent-local', '.git', '.qwen-local', '.qwen-worktrees'].includes(top)
}

/** A file tool writing outside the project. In full access this is the one write the owner still confirms. */
export function writesOutsideWorkspace(tool: string, input: Record<string, unknown>): boolean {
  const root = process.env.QWEN4_WORKSPACE
  if (!root || !['Edit', 'Write', 'NotebookEdit'].includes(tool)) return false
  const target = input.file_path ?? input.notebook_path ?? input.filePath ?? input.path
  if (typeof target !== 'string' || !target) return false
  return getPathsForPermissionCheck(expandPath(target)).some(path => {
    const local = relative(root.normalize('NFC'), path.normalize('NFC'))
    return local === '..' || local.startsWith('..' + sep) || isAbsolute(local)
  })
}

export function validateQwenWorkspace(
  tool: string,
  input: { notebook_path?: string; filePath?: string; file_path?: string; path?: string; pattern?: string },
): ValidationResult | undefined {
  const root = process.env.QWEN4_WORKSPACE
  if (!root || !['Read', 'Edit', 'Write', 'Glob', 'Grep', 'NotebookEdit', 'LSP'].includes(tool)) return
  if (process.env.QWEN4_SANDBOX_MODE === 'read-only' && ['Edit','Write','NotebookEdit'].includes(tool))
    return { result:false, errorCode:1, message:'읽기 전용 세션입니다. 프로젝트 파일을 변경할 수 없습니다.' }
  if (process.env.QWEN4_SANDBOX_MODE === 'danger-full-access' && !process.env.QWEN4_TREE) return
  const paths = [expandPath(input.file_path ?? input.notebook_path ?? input.filePath ?? input.path ?? '')]
  // Glob treats an absolute pattern as a second, independent search root.
  if (tool === 'Glob' && input.pattern && isAbsolute(input.pattern)) {
    paths.push(extractGlobBaseDirectory(input.pattern).baseDir)
  }
  for (const path of paths.flatMap(getPathsForPermissionCheck)) {
    const local = relative(root.normalize('NFC'), path.normalize('NFC'))
    if (local === '..' || local.startsWith('..' + sep) || isAbsolute(local)) {
      if (['Read', 'Glob', 'Grep'].includes(tool)) {
        if (isQwenMainReference(path)) continue
        if (process.env.QWEN4_TOOL_ACCESS === '1') {
          const project = process.env.QWEN4_PROJECT
          if (!process.env.QWEN4_TREE) continue
          if (project) {
            const reference = relative(project.normalize('NFC'), path.normalize('NFC'))
            if (reference === '..' || reference.startsWith('..' + sep)) continue
          }
        }
      }
      return { result: false, errorCode: 1, message: 'Path is outside the selected Qwen4 workspace.' }
    }
  }
}
