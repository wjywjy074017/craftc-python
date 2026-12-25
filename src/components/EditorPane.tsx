import { useEffect, useMemo, useRef } from 'react'
import Editor, { type BeforeMount, type OnMount } from '@monaco-editor/react'
import type { LanguageId } from '../../shared/types'
import { registerEditorSnippets } from '../monaco'
import {
  buildLspUri,
  registerLspDocument,
  registerLspProviders,
  unregisterLspDocument,
} from '../lsp'
import type { ResolvedTheme } from '../theme'

interface EditorPaneProps {
  root: string
  path: string
  language: string
  lspLanguage: LanguageId | null
  theme: ResolvedTheme
  value: string
  saved: boolean
  onChange: (value: string) => void
  // v0.4.0 调试器：全部可选，缺省行为与旧版完全一致。
  breakpointLines?: number[]
  stopLine?: number | null
  onToggleBreakpoint?: (line: number) => void
}

export function EditorPane({
  root,
  path,
  language,
  lspLanguage,
  theme,
  value,
  saved,
  onChange,
  breakpointLines,
  stopLine,
  onToggleBreakpoint,
}: EditorPaneProps) {
  const lspVersion = useRef(0)
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null)
  const breakpointCollectionRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null)
  const stopCollectionRef = useRef<
    ReturnType<Parameters<OnMount>[0]['createDecorationsCollection']> | null
  >(null)
  const toggleRef = useRef(onToggleBreakpoint)
  toggleRef.current = onToggleBreakpoint
  const lspUri = useMemo(
    () => (root && lspLanguage ? buildLspUri(root, path) : ''),
    [root, path, lspLanguage],
  )

  const beforeMount: BeforeMount = () => {
    registerEditorSnippets()
    registerLspProviders()
  }

  useEffect(() => {
    if (!lspUri || !lspLanguage) return
    registerLspDocument(lspUri, lspLanguage)
    return () => {
      unregisterLspDocument(lspUri)
      void window.craftc.lsp.closeDocument({
        uri: lspUri,
        language: lspLanguage,
      })
    }
  }, [lspUri, lspLanguage])

  useEffect(() => {
    if (!lspUri || !lspLanguage || !root) return
    const timer = window.setTimeout(() => {
      lspVersion.current += 1
      void window.craftc.lsp
        .syncDocument({
          uri: lspUri,
          root,
          relativePath: path,
          language: lspLanguage,
          content: value,
          version: lspVersion.current,
          saved,
        })
        .catch(() => undefined)
    }, 160)
    return () => window.clearTimeout(timer)
  }, [lspUri, lspLanguage, root, path, value, saved])

  // 断点/暂停行装饰：仅在启用调试相关 props 时生效。
  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    let breakpointCollection = breakpointCollectionRef.current
    let stopCollection = stopCollectionRef.current
    if (!breakpointCollection) {
      breakpointCollection = editor.createDecorationsCollection([])
      breakpointCollectionRef.current = breakpointCollection
    }
    if (!stopCollection) {
      stopCollection = editor.createDecorationsCollection([])
      stopCollectionRef.current = stopCollection
    }
    breakpointCollection.set(
      (breakpointLines ?? []).map((line) => ({
        range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
        options: { isWholeLine: false, className: 'debug-bp-line', glyphMarginClassName: 'debug-bp-glyph' },
      })),
    )
    stopCollection.set(
      stopLine
        ? [
            {
              range: { startLineNumber: stopLine, startColumn: 1, endLineNumber: stopLine, endColumn: 1 },
              options: { isWholeLine: true, className: 'debug-stop-line', glyphMarginClassName: 'debug-stop-glyph' },
            },
          ]
        : [],
    )
  }, [breakpointLines, stopLine])

  const handleMount: OnMount = (editor) => {
    editorRef.current = editor
    if (!onToggleBreakpoint) return
    editor.updateOptions({ glyphMargin: true })
    editor.onMouseDown((event) => {
      if (
        event.target.type === 2 && // GLYPH_MARGIN
        event.target.position &&
        toggleRef.current
      ) {
        toggleRef.current(event.target.position.lineNumber)
      }
    })
  }

  return (
    <Editor
      path={path}
      language={language}
      value={value}
      beforeMount={beforeMount}
      onMount={handleMount}
      onChange={(nextValue) => onChange(nextValue ?? '')}
      theme={theme === 'dark' ? 'craftc-dark' : 'craftc-light'}
      loading={<div className="editor-loading">正在加载本地编辑器…</div>}
      options={{
        automaticLayout: true,
        fontFamily:
          "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
        fontSize: 14,
        lineHeight: 22,
        minimap: { enabled: false },
        padding: { top: 12, bottom: 18 },
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        cursorSmoothCaretAnimation: 'on',
        renderLineHighlight: 'all',
        bracketPairColorization: { enabled: true },
        guides: {
          bracketPairs: true,
          indentation: true,
          highlightActiveIndentation: true,
        },
        stickyScroll: { enabled: true },
        tabSize: 4,
        insertSpaces: true,
        detectIndentation: false,
        wordWrap: 'off',
        contextmenu: true,
        quickSuggestions: {
          other: true,
          comments: true,
          strings: false,
        },
        suggestOnTriggerCharacters: true,
        formatOnPaste: false,
        mouseWheelZoom: true,
        ...(onToggleBreakpoint ? { glyphMargin: true } : {}),
      }}
    />
  )
}
