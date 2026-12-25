import path from 'node:path'
import type { LanguageId } from '../../shared/types'
import { languageFromPath } from './language'

export interface ParsedAiPatch {
  relativePath: string
  language: LanguageId
  code: string
}

export interface PatchParseResult {
  patches: ParsedAiPatch[]
  warning: string | null
}

interface CodeFence {
  marker: string
  code: string
  start: number
  end: number
}

function normalizeFencedCode(raw: string): string {
  return raw
    .replace(/^\r?\n/, '')
    .replace(/[ \t]+$/gm, '')
}

const FILE_HEADER =
  /^[ \t]*#{1,6}[ \t]*(?:FILE|文件)[ \t]*[:：][ \t]*([^\r\n]+?)[ \t]*$/gim
const FENCED_CODE =
  /```([A-Za-z0-9_+#.-]*)[^\r\n]*\r?\n([\s\S]*?)```/g

function languageFromMarker(marker: string): LanguageId | null {
  switch (marker.toLowerCase()) {
    case 'c':
      return 'c'
    case 'cpp':
    case 'c++':
    case 'cxx':
      return 'cpp'
    case 'java':
      return 'java'
    case 'python':
    case 'py':
    case 'python3':
      return 'python'
    default:
      return null
  }
}

function findNearestFileHeader(text: string, beforeIndex: number): string | null {
  FILE_HEADER.lastIndex = 0
  let latest: { index: number; value: string } | null = null
  for (const match of text.matchAll(FILE_HEADER)) {
    const index = match.index ?? 0
    if (index >= beforeIndex) break
    const candidate = match[1]?.trim().replace(/^['"`]|['"`]$/g, '')
    if (!candidate) continue
    latest = { index, value: candidate }
  }
  return latest?.value ?? null
}

function parseFences(markdown: string): CodeFence[] {
  const fences: CodeFence[] = []
  for (const match of markdown.matchAll(FENCED_CODE)) {
    const start = match.index ?? 0
    fences.push({
      marker: match[1] ?? '',
      code: normalizeFencedCode(match[2] ?? ''),
      start,
      end: start + match[0].length,
    })
  }
  return fences
}

function normalizePatchPath(value: string): string {
  return path.posix
    .normalize(value.trim().replaceAll('\\', '/'))
    .replace(/^\.\//, '')
}

export function parseAiPatches(
  markdown: string,
  activeRelativePath: string,
  allowCrossLanguage = false,
): PatchParseResult {
  const expectedLanguage = languageFromPath(activeRelativePath)
  if (!expectedLanguage) {
    return { patches: [], warning: '当前文件语言不受支持。' }
  }

  const fences = parseFences(markdown)
  if (fences.length === 0) {
    return {
      patches: [],
      warning: 'AI 返回中未找到带语言标记的代码块，内容已丢弃。',
    }
  }

  const patches: ParsedAiPatch[] = []
  const rejected: string[] = []
  for (const fence of fences) {
    const fencedLanguage = languageFromMarker(fence.marker)
    if (!fencedLanguage) {
      rejected.push('代码块缺少受支持的语言标记')
      continue
    }
    if (!allowCrossLanguage && fencedLanguage !== expectedLanguage) {
      rejected.push(
        `代码块语言 ${fence.marker} 与当前 ${expectedLanguage} 文件不匹配`,
      )
      continue
    }
    if (!fence.code) {
      rejected.push('代码块内容为空')
      continue
    }

    const headerPath = findNearestFileHeader(markdown, fence.start)
    const relativePath = headerPath
      ? normalizePatchPath(headerPath)
      : normalizePatchPath(activeRelativePath)
    if (
      path.posix.isAbsolute(relativePath) ||
      relativePath === '..' ||
      relativePath.startsWith('../')
    ) {
      rejected.push('代码块包含非法工程路径')
      continue
    }
    if (languageFromPath(relativePath) !== fencedLanguage) {
      rejected.push(
        `文件 ${relativePath} 的扩展名与代码块语言 ${fence.marker} 不一致`,
      )
      continue
    }
    patches.push({
      relativePath,
      language: fencedLanguage,
      code: fence.code,
    })
  }

  const distinct = patches.filter(
    (patch, index, all) =>
      all.findIndex(
        (candidate) =>
          candidate.relativePath.toLowerCase() ===
          patch.relativePath.toLowerCase(),
      ) === index,
  )

  if (distinct.length === 0) {
    const hasSupportedMarker = fences.some(
      (fence) => languageFromMarker(fence.marker) !== null,
    )
    return {
      patches: [],
      warning: hasSupportedMarker
        ? rejected[0] ??
          'AI 返回中没有可安全应用的带语言标记代码块，内容已丢弃。'
        : 'AI 返回中未找到带语言标记的受支持代码块，内容已丢弃。',
    }
  }

  return {
    patches: distinct,
    warning: rejected.length > 0 ? `${rejected[0]}，其余有效代码块已保留。` : null,
  }
}
