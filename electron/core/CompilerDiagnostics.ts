import path from 'node:path'
import type {
  CompilerDiagnostic,
  LanguageId,
} from '../../shared/types'

const SOURCE_DIAGNOSTIC =
  /^(.+?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note|错误|警告|注意)\s*[:：]\s*(.+)$/i
const PYTHON_FILE = /^\s*File "(.+)", line (\d+)/i
const PYTHON_ERROR =
  /^(?:SyntaxError|[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception)):\s*(.+)$/i

function mapSeverity(
  severity: string,
): CompilerDiagnostic['severity'] {
  const normalized = severity.toLowerCase()
  if (normalized === 'warning' || normalized === '警告') return 'warning'
  if (normalized === 'note' || normalized === '注意') return 'info'
  return 'error'
}

function normalizeFile(file: string, root?: string): string {
  const cleaned = file.trim().replace(/^['"]|['"]$/g, '')
  if (!root) return cleaned.replaceAll('\\', '/')
  const relative = path.relative(root, path.resolve(cleaned))
  return relative.replaceAll('\\', '/')
}

export function parseCompilerDiagnostics(
  output: string,
  language: LanguageId,
  root?: string,
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = []
  let pythonFile: { file: string; line: number } | null = null

  for (const rawLine of output.split(/\r?\n/)) {
    const sourceMatch = rawLine.match(SOURCE_DIAGNOSTIC)
    if (sourceMatch) {
      diagnostics.push({
        file: normalizeFile(sourceMatch[1]!, root),
        line: Number(sourceMatch[2]),
        column: sourceMatch[3] ? Number(sourceMatch[3]) : null,
        severity: mapSeverity(sourceMatch[4]!),
        message: sourceMatch[5]!.trim(),
      })
      continue
    }
    if (language !== 'python') continue

    const fileMatch = rawLine.match(PYTHON_FILE)
    if (fileMatch) {
      pythonFile = {
        file: normalizeFile(fileMatch[1]!, root),
        line: Number(fileMatch[2]),
      }
      continue
    }
    const errorMatch = rawLine.trim().match(PYTHON_ERROR)
    if (errorMatch && pythonFile) {
      diagnostics.push({
        file: pythonFile.file,
        line: pythonFile.line,
        column: null,
        severity: 'error',
        message: rawLine.trim(),
      })
      pythonFile = null
    }
  }

  return diagnostics.filter(
    (diagnostic, index, all) =>
      all.findIndex(
        (candidate) =>
          candidate.file === diagnostic.file &&
          candidate.line === diagnostic.line &&
          candidate.column === diagnostic.column &&
          candidate.message === diagnostic.message,
      ) === index,
  )
}
