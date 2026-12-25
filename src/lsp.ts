import type {
  LanguageId,
  LspCompletion,
  LspDiagnostic,
  LspDiagnosticsPayload,
  LspPosition,
  LspRange,
} from '../shared/types'
import { monaco } from './monaco'

const lspDocuments = new Map<string, LanguageId>()
let providersRegistered = false

function encodePathPart(part: string): string {
  return encodeURIComponent(part)
}

export function buildLspUri(root: string, relativePath: string): string {
  const normalizedRoot = root.replaceAll('\\', '/').replace(/\/+$/, '')
  const normalizedPath = relativePath
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
  const absolute = `${normalizedRoot}/${normalizedPath}`
  const driveMatch = /^([A-Za-z]):\/(.*)$/.exec(absolute)
  if (driveMatch) {
    const segments = driveMatch[2]!.split('/').map(encodePathPart).join('/')
    return `file:///${driveMatch[1]!.toUpperCase()}:/${segments}`
  }
  return `file:///${absolute.split('/').map(encodePathPart).join('/')}`
}

export function registerLspDocument(
  uri: string,
  language: LanguageId,
): void {
  lspDocuments.set(uri, language)
}

export function unregisterLspDocument(uri: string): void {
  lspDocuments.delete(uri)
  clearLspMarkers(uri)
}

function toMonacoRange(range: LspRange): monaco.IRange {
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1,
  }
}

function toLspPosition(position: monaco.Position): LspPosition {
  return {
    line: position.lineNumber - 1,
    character: position.column - 1,
  }
}

function completionKind(kind: number): monaco.languages.CompletionItemKind {
  if (kind <= 1) return monaco.languages.CompletionItemKind.Text
  return Math.min(
    kind - 2,
    monaco.languages.CompletionItemKind.Issue,
  ) as monaco.languages.CompletionItemKind
}

function completionItem(
  item: LspCompletion,
  fallbackRange: monaco.IRange,
): monaco.languages.CompletionItem {
  return {
    label: item.label,
    kind: completionKind(item.kind),
    detail: item.detail || undefined,
    documentation: item.documentation
      ? { value: item.documentation }
      : undefined,
    insertText: item.insertText,
    insertTextRules:
      item.insertTextFormat === 2
        ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
        : undefined,
    range: item.range ? toMonacoRange(item.range) : fallbackRange,
    sortText: item.sortText,
    filterText: item.filterText,
  }
}

export function registerLspProviders(): void {
  if (providersRegistered) return
  providersRegistered = true

  for (const language of ['c', 'cpp', 'java', 'python'] as const) {
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters:
        language === 'python' || language === 'java'
          ? ['.']
          : ['.', '>', ':', '#'],
      async provideCompletionItems(model, position) {
        const registeredLanguage = lspDocuments.get(model.uri.toString())
        if (!registeredLanguage) return { suggestions: [] }
        const response = await window.craftc.lsp.request({
          uri: model.uri.toString(),
          language: registeredLanguage,
          method: 'completion',
          position: toLspPosition(position),
        })
        if (!response) return { suggestions: [] }
        const word = model.getWordUntilPosition(position)
        const fallbackRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        }
        return {
          suggestions: response.completions.map((item) =>
            completionItem(item, fallbackRange),
          ),
        }
      },
    })

    monaco.languages.registerHoverProvider(language, {
      async provideHover(model, position) {
        const registeredLanguage = lspDocuments.get(model.uri.toString())
        if (!registeredLanguage) return null
        const response = await window.craftc.lsp.request({
          uri: model.uri.toString(),
          language: registeredLanguage,
          method: 'hover',
          position: toLspPosition(position),
        })
        if (!response?.hovers.length) return null
        return {
          contents: response.hovers.map((hover) => ({
            value: hover.contents,
          })),
          range: response.hovers[0]?.range
            ? toMonacoRange(response.hovers[0].range)
            : undefined,
        }
      },
    })

    monaco.languages.registerDefinitionProvider(language, {
      async provideDefinition(model, position) {
        const registeredLanguage = lspDocuments.get(model.uri.toString())
        if (!registeredLanguage) return null
        const response = await window.craftc.lsp.request({
          uri: model.uri.toString(),
          language: registeredLanguage,
          method: 'definition',
          position: toLspPosition(position),
        })
        if (!response?.locations.length) return null
        return response.locations.map((location) => ({
          uri: monaco.Uri.parse(location.uri),
          range: toMonacoRange(location.range),
        }))
      },
    })
  }
}

function markerSeverity(
  severity: LspDiagnostic['severity'],
): monaco.MarkerSeverity {
  if (severity === 'error') return monaco.MarkerSeverity.Error
  if (severity === 'warning') return monaco.MarkerSeverity.Warning
  if (severity === 'info') return monaco.MarkerSeverity.Info
  return monaco.MarkerSeverity.Hint
}

function sameUri(left: string, right: string): boolean {
  const normalize = (value: string) => {
    try {
      const decoded = decodeURIComponent(value).replaceAll('\\', '/')
      return /^file:\/\/\/[a-z]:/i.test(decoded)
        ? decoded.toLowerCase()
        : decoded
    } catch {
      return value.replaceAll('\\', '/')
    }
  }
  if (left === right) return true
  try {
    return normalize(left) === normalize(right)
  } catch {
    return false
  }
}

export function applyLspDiagnostics(payload: LspDiagnosticsPayload): void {
  const model = monaco.editor
    .getModels()
    .find((candidate) => sameUri(candidate.uri.toString(), payload.uri))
  if (!model) return
  monaco.editor.setModelMarkers(
    model,
    'craftc-lsp',
    payload.diagnostics.map((diagnostic) => ({
      ...toMonacoRange(diagnostic.range),
      message: diagnostic.message,
      severity: markerSeverity(diagnostic.severity),
      source: diagnostic.source,
    })),
  )
}

export function clearLspMarkers(uri?: string): void {
  for (const model of monaco.editor.getModels()) {
    const modelUri = model.uri.toString()
    if (
      !uri ||
      sameUri(uri, modelUri)
    ) {
      monaco.editor.setModelMarkers(model, 'craftc-lsp', [])
    }
  }
}
