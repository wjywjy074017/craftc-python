import { createTwoFilesPatch } from 'diff'
import type { AiPatchFile } from '../../shared/types'
import type { ParsedAiPatch } from './AiPatchParser'

export function createPatchPreviews(
  patches: ParsedAiPatch[],
  originalFiles: Map<string, string>,
): AiPatchFile[] {
  return patches.map((patch) => {
    const original = originalFiles.get(patch.relativePath) ?? ''
    return {
      relativePath: patch.relativePath,
      language: patch.language,
      original,
      proposed: patch.code,
      diff: createTwoFilesPatch(
        patch.relativePath,
        patch.relativePath,
        original,
        patch.code,
        '本地原文件',
        'AI 建议',
        { context: 4 },
      ),
    }
  })
}
