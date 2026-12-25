import type { FileNode, LanguageId } from '../shared/types'

const LANGUAGE_BY_EXTENSION: Record<string, LanguageId> = {
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  java: 'java',
  py: 'python',
}

export function languageFromPath(filePath: string): LanguageId | null {
  const extension = filePath.split('.').at(-1)?.toLowerCase()
  return extension ? LANGUAGE_BY_EXTENSION[extension] ?? null : null
}

const RUNNABLE_EXTENSIONS = new Set([
  'c',
  'cpp',
  'cc',
  'cxx',
  'java',
  'py',
])

export function isRunnableSourcePath(filePath: string): boolean {
  const extension = filePath.split('.').at(-1)?.toLowerCase()
  return extension ? RUNNABLE_EXTENSIONS.has(extension) : false
}

export function isCompilationEntryPath(filePath: string): boolean {
  // 只有可运行的 C/C++ 源文件才会成为当前编译入口。
  const language = languageFromPath(filePath)
  return (
    isRunnableSourcePath(filePath) &&
    (language === 'c' || language === 'cpp')
  )
}

export function monacoLanguage(language: LanguageId | null): string {
  if (language === 'python') return 'python'
  if (language === 'java') return 'java'
  if (language === 'cpp') return 'cpp'
  return 'c'
}

export function languageLabel(language: LanguageId | null): string {
  switch (language) {
    case 'c':
      return 'C'
    case 'cpp':
      return 'C++'
    case 'java':
      return 'Java'
    case 'python':
      return 'Python'
    default:
      return 'Text'
  }
}

export function flattenFiles(nodes: FileNode[]): FileNode[] {
  return nodes.flatMap((node) =>
    node.isDirectory ? flattenFiles(node.children) : [node],
  )
}

export function basename(relativePath: string): string {
  return relativePath.split('/').at(-1) ?? relativePath
}

export function joinRelative(parent: string, child: string): string {
  const normalizedChild = child.replaceAll('\\', '/').replace(/^\/+/, '')
  if (!parent) return normalizedChild
  return `${parent.replace(/\/+$/, '')}/${normalizedChild}`
}

export interface WorkspaceTabSnapshot {
  tabs: string[]
  activePath: string
}

export function workspaceTabStorageKey(projectRoot: string): string {
  return `craftc-open-tabs:${projectRoot}`
}

export interface StoredDebugBreakpoint {
  relativePath: string
  line: number
  enabled: boolean
}

export function debugBreakpointsStorageKey(projectRoot: string): string {
  return `craftc-debug-breakpoints:${projectRoot}`
}

export function parseStoredDebugBreakpoints(
  raw: string | null,
  availablePaths: Iterable<string>,
): StoredDebugBreakpoint[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const available = new Set(availablePaths)
    const seen = new Set<string>()
    return parsed
      .flatMap((value) => {
        if (!value || typeof value !== 'object') return []
        const item = value as Partial<StoredDebugBreakpoint>
        if (
          typeof item.relativePath !== 'string' ||
          !available.has(item.relativePath) ||
          !Number.isInteger(item.line) ||
          (item.line ?? 0) < 1
        ) {
          return []
        }
        const language = languageFromPath(item.relativePath)
        if (language !== 'c' && language !== 'cpp') return []
        const key = `${item.relativePath}:${item.line}`
        if (seen.has(key)) return []
        seen.add(key)
        return [
          {
            relativePath: item.relativePath,
            line: item.line!,
            enabled: item.enabled !== false,
          },
        ]
      })
      .sort(
        (left, right) =>
          left.relativePath.localeCompare(right.relativePath, 'en') ||
          left.line - right.line,
      )
  } catch {
    return []
  }
}

export function pathMatchesRelativePath(
  relativePath: string,
  candidatePath: string,
): boolean {
  const relative = relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
  const candidate = candidatePath.replaceAll('\\', '/')
  return candidate === relative || candidate.endsWith(`/${relative}`)
}

export function parseWorkspaceTabSnapshot(
  raw: string | null,
  availablePaths: Iterable<string>,
): WorkspaceTabSnapshot | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as {
      tabs?: unknown
      activePath?: unknown
    }
    if (!Array.isArray(parsed.tabs)) return null
    const available = new Set(availablePaths)
    const tabs = [
      ...new Set(
        parsed.tabs.filter(
          (value): value is string =>
            typeof value === 'string' && available.has(value),
        ),
      ),
    ]
    if (tabs.length === 0) return null
    const activePath =
      typeof parsed.activePath === 'string' &&
      tabs.includes(parsed.activePath)
        ? parsed.activePath
        : tabs[0]!
    return { tabs, activePath }
  } catch {
    return null
  }
}

export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw
    .replace(
      /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
      '',
    )
    .trim()
}

export function truncateStderrForAi(stderr: string): string {
  // AI 只需要首尾诊断线索，终端仍保留并显示完整 stderr。
  if (stderr.length <= 3_000) return stderr
  const omitted = stderr.length - 3_000
  return `${stderr.slice(0, 1_500)}\n\n[... 中间已省略 ${omitted} 个字符 ...]\n\n${stderr.slice(-1_500)}`
}

/** 从终端（含 PTY）混合输出中提取 Python Traceback，并清理 ANSI 控制符。 */
export function extractPythonTraceback(output: string): string {
  const plain = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
  const marker = 'Traceback (most recent call last):'
  const index = plain.lastIndexOf(marker)
  if (index >= 0) return plain.slice(index).trim()
  const lines = plain
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const exceptionLine = [...lines]
    .reverse()
    .find((line) => /^[A-Za-z_][\w.]*(?:Error|Exception):/.test(line))
  return exceptionLine ?? ''
}
