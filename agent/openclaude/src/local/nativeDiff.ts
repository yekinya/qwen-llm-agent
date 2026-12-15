import { createRequire } from 'node:module'
import { join } from 'node:path'
import { type StructuredPatchHunk, structuredPatch } from 'diff'

export const DIFF_TIMEOUT_MS = 5_000

type DiffAddon = { replacementHunks(before: string, after: string, context: number): StructuredPatchHunk[] | null }
const loneSurrogate = /[\uD800-\uDFFF]/u
let addon: DiffAddon | null | undefined
export function patchHunks(path: string, before: string, after: string, ignoreWhitespace: boolean, context: number) {
  const size = before.length + after.length
  if (!ignoreWhitespace && size >= 32_768 && size <= 2_097_152 && process.env.QWEN4_AGENT_DIR) {
    if (addon === undefined) {
      try { addon = createRequire(import.meta.url)(join(process.env.QWEN4_AGENT_DIR, 'bin/agent-native.node')) }
      catch { addon = null }
    }
    // N-API receives UTF-8. Keep lone UTF-16 surrogates on the JS path.
    if (addon?.replacementHunks && !loneSurrogate.test(before) && !loneSurrogate.test(after)) {
      const hunks = addon.replacementHunks(before, after, context)
      if (hunks) return hunks
    }
  }
  return structuredPatch(path, path, before, after, undefined, undefined,
    {ignoreWhitespace, context, timeout: DIFF_TIMEOUT_MS})?.hunks ?? []
}
