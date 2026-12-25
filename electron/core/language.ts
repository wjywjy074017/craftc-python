import path from 'node:path'
import type { LanguageId } from '../../shared/types'

const LANGUAGE_BY_EXTENSION: Record<string, LanguageId> = {
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.java': 'java',
  '.py': 'python',
}

export const LANGUAGE_LABELS: Record<LanguageId, string> = {
  c: 'C',
  cpp: 'C++',
  java: 'Java',
  python: 'Python',
}

export const LANGUAGE_BY_ID: Record<LanguageId, string> = {
  c: 'c',
  cpp: 'cpp',
  java: 'java',
  python: 'python',
}

export function languageFromPath(filePath: string): LanguageId | null {
  return LANGUAGE_BY_EXTENSION[path.extname(filePath).toLowerCase()] ?? null
}

export function isHeaderPath(filePath: string): boolean {
  return ['.h', '.hpp', '.hh', '.hxx'].includes(
    path.extname(filePath).toLowerCase(),
  )
}

export function isSupportedSource(filePath: string): boolean {
  return languageFromPath(filePath) !== null
}

const RUNNABLE_EXTENSIONS = new Set([
  '.c',
  '.cpp',
  '.cc',
  '.cxx',
  '.java',
  '.py',
])

export function isRunnableSource(filePath: string): boolean {
  return RUNNABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase())
}
