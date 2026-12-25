import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  AiAction,
  AiConversationMessage,
  AiResponse,
  ApiKeyState,
  ChatHistorySession,
  LanguageId,
  LspDiagnosticsPayload,
  LspServerStatus,
  ProjectState,
  RunEvent,
  RunMode,
  RuntimeInfo,
  TerminalMode,
  UpdateState,
} from '../shared/types'
import { AiPanel } from './components/AiPanel'
import { ChatHistoryDialog } from './components/ChatHistoryDialog'
import { DiffModal } from './components/DiffModal'
import { EditorPane } from './components/EditorPane'
import { Icon } from './components/Icon'
import { DebugPanel } from './debug/DebugPanel'
import { useDebugSession } from './debug/useDebugSession'
import type { DebugStatus } from '../shared/debug-types'

/** 调试面板自动高度：随会话状态伸缩，避免空面板占据半屏。 */
function autoDebugHeight(status: DebugStatus): number {
  if (status === 'paused') return 300
  if (status === 'running' || status === 'starting') return 200
  return 160
}
import { FileTree } from './components/FileTree'
import { ConfirmDialog } from './components/ConfirmDialog'
import { LanguageHome } from './components/LanguageHome'
import { NameDialog } from './components/NameDialog'
import { SettingsModal } from './components/SettingsModal'
import { TerminalPane, type TerminalHandle } from './components/TerminalPane'
import { UpdateDialog } from './components/UpdateDialog'
import { applyLspDiagnostics } from './lsp'
import { LANGUAGE_PROFILES } from './languageProfiles'
import {
  PRODUCT,
  PRODUCT_ID,
  PRODUCT_NAME,
  productAllowsLanguage,
} from '../shared/product'
import { monaco } from './monaco'
import { useTheme } from './theme'
import {
  basename,
  errorMessage,
  extractPythonTraceback,
  flattenFiles,
  joinRelative,
  isCompilationEntryPath,
  isRunnableSourcePath,
  languageFromPath,
  languageLabel,
  monacoLanguage,
  parseWorkspaceTabSnapshot,
  pathMatchesRelativePath,
  truncateStderrForAi,
  workspaceTabStorageKey,
} from './utils'

const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[38;5;244m',
  green: '\x1b[38;5;114m',
  red: '\x1b[38;5;203m',
  yellow: '\x1b[38;5;221m',
  cyan: '\x1b[38;5;81m',
}

const UPDATE_SKIP_STORAGE_KEY = 'craftc:update:skippedVersion'

function readSkippedUpdateVersion(): string {
  try {
    return window.localStorage.getItem(UPDATE_SKIP_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function writeSkippedUpdateVersion(version: string): void {
  try {
    window.localStorage.setItem(UPDATE_SKIP_STORAGE_KEY, version)
  } catch {
    // 本地存储不可用时不影响手动检查更新。
  }
}

function clearSkippedUpdateVersion(): void {
  try {
    window.localStorage.removeItem(UPDATE_SKIP_STORAGE_KEY)
  } catch {
    // 本地存储不可用时不影响更新流程。
  }
}

function shouldPromptUpdate(state: UpdateState): boolean {
  if (!state.release) return false
  if (state.status !== 'available' && state.status !== 'downloaded') {
    return false
  }
  return readSkippedUpdateVersion() !== state.release.version
}

type NameDialogState =
  | {
      mode: 'create'
      parentPath: string
      isDirectory: boolean
    }
  | {
      mode: 'rename'
      from: string
    }

interface ConfirmState {
  title: string
  message: string
  confirmLabel: string
  danger: boolean
  onConfirm: () => void
}

export default function App() {
  const [project, setProject] = useState<ProjectState | null>(null)
  const [tabs, setTabs] = useState<string[]>([])
  const [activePath, setActivePath] = useState('')
  const [contents, setContents] = useState<Record<string, string>>({})
  const [savedContents, setSavedContents] = useState<Record<string, string>>({})
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>([])
  const [running, setRunning] = useState(false)
  const [terminalMode, setTerminalMode] =
    useState<TerminalMode>('pipe')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiResponse, setAiResponse] = useState<AiResponse | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiStreamingText, setAiStreamingText] = useState('')
  const [aiHistory, setAiHistory] = useState<AiConversationMessage[]>([])
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(
    null,
  )
  const [chatHistorySessions, setChatHistorySessions] = useState<
    ChatHistorySession[]
  >([])
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false)
  const [chatHistoryBusy, setChatHistoryBusy] = useState(false)
  const [diagnosticCount, setDiagnosticCount] = useState(0)
  const [nameDialog, setNameDialog] = useState<NameDialogState | null>(null)
  const [nameDialogBusy, setNameDialogBusy] = useState(false)
  const [nameDialogError, setNameDialogError] = useState<string | null>(null)
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [showDiff, setShowDiff] = useState(false)
  const [applyingPatch, setApplyingPatch] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [updateState, setUpdateState] = useState<UpdateState | null>(null)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const updateInstallIntentRef = useRef(false)
  const updateSaveAllRef = useRef<(quiet?: boolean) => Promise<boolean>>(
    async () => true,
  )
  const updateDirtyPathsRef = useRef<string[]>([])
  const [apiKeyState, setApiKeyState] = useState<ApiKeyState | null>(null)
  const [lspStatuses, setLspStatuses] = useState<LspServerStatus[]>([])
  const [terminalVisible, setTerminalVisible] = useState(true)
  const [explorerOpen, setExplorerOpen] = useState(false)
  const [terminalHeight, setTerminalHeight] = useState(260)
  // null = 自动高度（随调试状态伸缩）；数字 = 用户拖拽后的固定高度。
  const [debugHeight, setDebugHeight] = useState<number | null>(null)
  const [debugCompact, setDebugCompact] = useState(true)
  const terminalBeforeDebugRef = useRef(true)
  const [statusMessage, setStatusMessage] = useState('准备就绪')
  const [homeLanguage, setHomeLanguage] = useState<LanguageId | null>(
    PRODUCT ? PRODUCT.language : null,
  )
  const [aiDraft, setAiDraft] = useState<{
    key: number
    action: AiAction
    instruction: string
  } | null>(null)
  const aiDraftSequenceRef = useRef(0)
  const [toast, setToast] = useState<string | null>(null)
  const {
    mode: themeMode,
    resolved: resolvedTheme,
    setMode: setThemeMode,
  } = useTheme()
  const terminalRef = useRef<TerminalHandle>(null)
  const terminalErrorsRef = useRef('')
  const terminalOutputRef = useRef('')
  const [hasTerminalError, setHasTerminalError] = useState(false)
  const activePathRef = useRef(activePath)
  activePathRef.current = activePath
  const projectRootRef = useRef(project?.root ?? '')
  projectRootRef.current = project?.root ?? ''
  const workspaceHydratedRef = useRef(false)
  const sessionRef = useRef<string | null>(null)
  sessionRef.current = sessionId

  const activeContent = activePath ? contents[activePath] ?? '' : ''
  const activeLanguage = languageFromPath(activePath)
  const aiAssistantLanguage = activeLanguage ?? homeLanguage
  // 语言首页不显示无关终端，打开或恢复源码 Tab 后再按原状态显示。
  const showTerminal =
    terminalVisible && (Boolean(activePath) || tabs.length > 0)
  const allSourceFiles = useMemo(
    () =>
      flattenFiles(project?.tree ?? [])
        .filter(
          (file) =>
            !file.isDirectory &&
            languageFromPath(file.relativePath) !== null,
        )
        .map((file) => file.relativePath),
    [project?.tree],
  )
  const [debugOpen, setDebugOpen] = useState(false)
  const debugSourcePaths = useMemo(
    () =>
      flattenFiles(project?.tree ?? [])
        .filter((file) => {
          const language = languageFromPath(file.relativePath)
          return language === 'c' || language === 'cpp'
        })
        .map((file) => file.relativePath),
    [project?.tree],
  )
  const debug = useDebugSession(project?.root ?? '', debugSourcePaths)
  const activeDebugBreakpoints = useMemo(
    () =>
      debug.breakpoints.filter(
        (breakpoint) => breakpoint.relativePath === activePath,
      ),
    [activePath, debug.breakpoints],
  )
  const currentRuntime = runtimes.find(
    (runtime) => runtime.language === activeLanguage,
  )
  const currentLspStatus =
    lspStatuses.find((status) => status.language === activeLanguage) ??
    (activeLanguage === 'cpp'
      ? lspStatuses.find((status) => status.language === 'c')
      : undefined)
  const dirtyPaths = useMemo(
    () =>
      Object.keys(contents).filter(
        (filePath) => contents[filePath] !== savedContents[filePath],
      ),
    [contents, savedContents],
  )
  updateDirtyPathsRef.current = dirtyPaths

  useEffect(() => {
    document.title = PRODUCT_NAME
    if (PRODUCT_ID !== 'full') {
      document.documentElement.dataset.product = PRODUCT_ID
    }
  }, [])

  useEffect(() => {
    setAiHistory([])
    setActiveChatSessionId(null)
    setAiResponse(null)
    setAiError(null)
    setAiStreamingText('')
  }, [activePath])

  const startTerminalResize = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = terminalHeight
    const move = (moveEvent: PointerEvent) => {
      setTerminalHeight(
        Math.max(150, Math.min(560, startHeight + startY - moveEvent.clientY)),
      )
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  const startDebugResize = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = debugHeight ?? autoDebugHeight(debug.status)
    const move = (moveEvent: PointerEvent) => {
      setDebugHeight(
        Math.max(150, Math.min(640, startHeight + startY - moveEvent.clientY)),
      )
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current))
    }, 3600)
  }, [])

  const clearDiagnostics = useCallback(() => {
    for (const model of monaco.editor.getModels()) {
      monaco.editor.setModelMarkers(model, 'craftc', [])
    }
  }, [])

  const applyDiagnostics = useCallback(
    (diagnostics: Array<{
      file: string
      line: number
      column: number | null
      severity: 'error' | 'warning' | 'info'
      message: string
    }>) => {
      clearDiagnostics()
      for (const model of monaco.editor.getModels()) {
        const modelPath = model.uri.path
          .replace(/^\//, '')
          .replaceAll('\\', '/')
        const matching = diagnostics.filter(
          (diagnostic) =>
            diagnostic.file.replace(/^\.\//, '') === modelPath ||
            modelPath.endsWith(`/${diagnostic.file}`),
        )
        monaco.editor.setModelMarkers(
          model,
          'craftc',
          matching.map((diagnostic) => ({
            startLineNumber: Math.max(1, diagnostic.line),
            startColumn: Math.max(1, diagnostic.column ?? 1),
            endLineNumber: Math.max(1, diagnostic.line),
            endColumn: Math.max(2, (diagnostic.column ?? 1) + 1),
            message: diagnostic.message,
            severity:
              diagnostic.severity === 'error'
                ? monaco.MarkerSeverity.Error
                : diagnostic.severity === 'warning'
                  ? monaco.MarkerSeverity.Warning
                  : monaco.MarkerSeverity.Info,
          })),
        )
      }
    },
    [clearDiagnostics],
  )

  const openFile = useCallback(async (relativePath: string) => {
    if (!relativePath) return
    setActivePath(relativePath)
    if (Object.hasOwn(contents, relativePath)) return
    try {
      const text = await window.craftc.workspace.readFile({ relativePath })
      setTabs((current) =>
        current.includes(relativePath) ? current : [...current, relativePath],
      )
      setContents((current) => ({ ...current, [relativePath]: text }))
      setSavedContents((current) => ({ ...current, [relativePath]: text }))
    } catch (error) {
      showToast(`无法打开文件：${errorMessage(error)}`)
    }
  }, [contents, showToast])

  const acceptProjectState = useCallback(
    async (state: ProjectState, resetFiles: boolean) => {
      workspaceHydratedRef.current = false
      setProject(state)
      setActiveChatSessionId(null)
      try {
        setChatHistorySessions(await window.craftc.chatHistory.list())
      } catch (error) {
        setChatHistorySessions([])
        showToast(`读取对话历史失败：${errorMessage(error)}`)
      }
      if (resetFiles) {
        setTabs([])
        setActivePath('')
        setContents({})
        setSavedContents({})
        const files = flattenFiles(state.tree).filter(
          (node) => !node.isDirectory,
        )
        const availablePaths = files.map((node) => node.relativePath)
        let snapshot: ReturnType<typeof parseWorkspaceTabSnapshot> = null
        try {
          snapshot = parseWorkspaceTabSnapshot(
            window.localStorage.getItem(workspaceTabStorageKey(state.root)),
            availablePaths,
          )
        } catch {
          snapshot = null
        }
        // 初次打开工程或没有恢复快照时先展示语言首页，不自动抢占用户语言选择。
        const restoredTabs = snapshot?.tabs ?? []
        const preferred =
          snapshot?.activePath ?? restoredTabs[0] ?? ''
        for (const candidate of [
          preferred,
          ...restoredTabs,
        ].filter(Boolean)) {
          try {
            const text = await window.craftc.workspace.readFile({
              relativePath: candidate,
            })
            setTabs(restoredTabs)
            setActivePath(candidate)
            setContents({ [candidate]: text })
            setSavedContents({ [candidate]: text })
            break
          } catch {
            // 文件可能已在外部删除，继续尝试下一个可用 Tab。
          }
        }
      }
      workspaceHydratedRef.current = true
    },
    [showToast],
  )

  useEffect(() => {
    const root = project?.root
    if (!root || !workspaceHydratedRef.current) return
    try {
      const key = workspaceTabStorageKey(root)
      if (tabs.length === 0) {
        window.localStorage.removeItem(key)
      } else {
        window.localStorage.setItem(
          key,
          JSON.stringify({ tabs, activePath }),
        )
      }
    } catch {
      // UI 状态无法持久化时不应影响代码编辑和运行。
    }
  }, [activePath, project?.root, tabs])

  useEffect(() => {
    if (!activePath || Object.hasOwn(contents, activePath)) return
    void openFile(activePath)
  }, [activePath, contents, openFile])

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      window.craftc.workspace.getState(),
      window.craftc.runtime.list(),
      window.craftc.ai.getApiKeyState(),
      window.craftc.lsp.getStatuses(),
    ])
      .then(async ([state, detectedRuntimes, keyState, detectedLspStatuses]) => {
        if (cancelled) return
        setRuntimes(detectedRuntimes)
        setApiKeyState(keyState)
        setLspStatuses(detectedLspStatuses)
        await acceptProjectState(state, true)
      })
      .catch((error) => showToast(errorMessage(error)))
    return () => {
      cancelled = true
    }
  }, [acceptProjectState, showToast])

  useEffect(() => {
    const refreshRuntimes = () => {
      void window.craftc.runtime
        .list()
        .then(setRuntimes)
        .catch(() => undefined)
    }
    window.addEventListener('focus', refreshRuntimes)
    return () => window.removeEventListener('focus', refreshRuntimes)
  }, [])

  useEffect(() => {
    let cancelled = false
    const unsubscribe = window.craftc.update.onState((next) => {
      if (cancelled) return
      setUpdateState(next)
      if (shouldPromptUpdate(next)) {
        setUpdateDialogOpen(true)
      }
    })
    void window.craftc.update
      .getState()
      .then((initial) => {
        if (cancelled) return
        setUpdateState(initial)
        if (shouldPromptUpdate(initial)) {
          setUpdateDialogOpen(true)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const updateStatus = (nextStatus: LspServerStatus) => {
      setLspStatuses((current) => {
        const existing = current.findIndex(
          (status) => status.language === nextStatus.language,
        )
        if (existing < 0) return [...current, nextStatus]
        return current.map((status, index) =>
          index === existing ? nextStatus : status,
        )
      })
    }
    const removeStatus = window.craftc.lsp.onStatus(updateStatus)
    const updateDiagnostics = window.craftc.lsp.onDiagnostics(
      (payload: LspDiagnosticsPayload) => applyLspDiagnostics(payload),
    )
    return () => {
      removeStatus()
      updateDiagnostics()
    }
  }, [])

  useEffect(() => {
    return window.craftc.run.onEvent((event: RunEvent) => {
      if (sessionRef.current && event.sessionId !== sessionRef.current) return
      if (event.type === 'diagnostics') {
        applyDiagnostics(event.diagnostics)
        setDiagnosticCount(event.diagnostics.length)
        if (event.diagnostics.length > 0) {
          setStatusMessage(`发现 ${event.diagnostics.length} 个编译诊断`)
        }
        return
      }
      const terminal = terminalRef.current
      if (!terminal) return
      if (event.type === 'stdout') {
        terminal.write(event.data)
        terminalOutputRef.current = `${terminalOutputRef.current}${event.data}`.slice(
          -20_000,
        )
      } else if (event.type === 'stderr') {
        terminal.write(event.data)
        terminalErrorsRef.current = `${terminalErrorsRef.current}${event.data}`.slice(
          -20_000,
        )
        terminalOutputRef.current = `${terminalOutputRef.current}${event.data}`.slice(
          -20_000,
        )
        if (event.data.trim()) setHasTerminalError(true)
      } else if (event.type === 'phase') {
        if (event.phase === 'compiling') {
          terminal.write(
            `\r\n${ANSI.dim}◆ ${event.message}${ANSI.reset}\r\n`,
          )
        } else if (event.phase === 'running') {
          terminal.write(
            `\r\n${ANSI.green}▶ ${event.message}${ANSI.reset}\r\n`,
          )
        } else if (event.phase === 'finished') {
          terminal.write(`\r\n${ANSI.dim}■ 会话结束${ANSI.reset}\r\n`)
        }
        setStatusMessage(event.message)
      } else if (event.type === 'error') {
        terminal.write(
          `\r\n${ANSI.red}✖ ${event.message}${ANSI.reset}\r\n`,
        )
        terminalErrorsRef.current = `${terminalErrorsRef.current}\n${event.message}`.slice(
          -20_000,
        )
        setHasTerminalError(true)
        setStatusMessage(event.message)
      } else if (event.type === 'exit') {
        setRunning(false)
        setSessionId(null)
        const successful = event.exitCode === 0
        if (!successful && languageFromPath(activePathRef.current) === 'python') {
          setHasTerminalError(true)
        }
        terminal.write(
          `\r\n${successful ? ANSI.green : ANSI.yellow}` +
            `进程结束：${event.exitCode ?? event.signal} · ${event.durationMs} ms` +
            `${ANSI.reset}\r\n`,
        )
        setStatusMessage(
          successful
            ? `运行完成 · ${event.durationMs} ms`
            : `进程异常退出 · ${event.exitCode ?? event.signal}`,
        )
      }
    })
  }, [applyDiagnostics])

  useEffect(() => {
    return window.craftc.ai.onDelta((delta) => {
      setAiStreamingText((current) => current + delta)
    })
  }, [])

  const saveAll = useCallback(async (quiet = false) => {
    const files = tabs
      .filter((filePath) => dirtyPaths.includes(filePath))
      .map((relativePath) => ({
        relativePath,
        content: contents[relativePath] ?? '',
      }))
    if (files.length === 0) {
      if (!quiet) showToast('当前没有需要保存的修改。')
      return true
    }
    try {
      const result = await window.craftc.workspace.saveAll(files)
      setSavedContents((current) => {
        const next = { ...current }
        for (const file of files) next[file.relativePath] = file.content
        return next
      })
      setStatusMessage(
        result.changed.length > 0
          ? `已原子保存 ${result.changed.length} 个文件`
          : '文件内容未变化',
      )
      if (!quiet) {
        showToast(
          result.changed.length > 0
            ? `已原子保存 ${result.changed.length} 个文件`
            : '文件内容未变化，已跳过写盘。',
        )
      }
      return true
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`)
      return false
    }
  }, [contents, dirtyPaths, showToast, tabs])
  updateSaveAllRef.current = saveAll

  const runActive = useCallback(async (mode: RunMode = 'run') => {
    if (!activePathRef.current || running) return
    if (!isRunnableSourcePath(activePathRef.current)) {
      showToast('当前 Tab 不是受支持的 C、C++、Java 或 Python 文件。')
      return
    }
    if (!(await saveAll(true))) return
    setTerminalVisible(true)
    terminalRef.current?.clear()
    terminalErrorsRef.current = ''
    terminalOutputRef.current = ''
    setHasTerminalError(false)
    clearDiagnostics()
    setDiagnosticCount(0)
    try {
      const started = await window.craftc.run.start({
        root: project?.root ?? '',
        relativePath: activePathRef.current,
        mode,
      })
      setSessionId(started.sessionId)
      setTerminalMode(started.terminalMode)
      setRunning(true)
      setStatusMessage(
        `${languageLabel(started.language)} ${mode === 'repl' ? 'REPL' : '运行'}会话已启动${started.terminalMode === 'pty' ? ' · PTY' : ''}`,
      )
      void window.craftc.runtime
        .list()
        .then(setRuntimes)
        .catch(() => undefined)
    } catch (error) {
      showToast(`无法运行：${errorMessage(error)}`)
      void window.craftc.runtime
        .list()
        .then(setRuntimes)
        .catch(() => undefined)
    }
  }, [clearDiagnostics, project?.root, running, saveAll, showToast])

  const stopActive = useCallback(async () => {
    if (!sessionId) return
    await window.craftc.run.stop(sessionId)
    setStatusMessage('已请求停止进程树')
  }, [sessionId])

  const checkForUpdates = useCallback(async () => {
    try {
      setStatusMessage('正在检查更新…')
      const result = await window.craftc.update.check(true)
      setUpdateState(result)
      if (result.status === 'available' || result.status === 'downloaded') {
        setUpdateDialogOpen(true)
      } else if (result.status === 'up-to-date') {
        showToast(`当前已是最新版本 v${result.currentVersion}`)
      } else if (result.status === 'error') {
        showToast(result.error || '检查更新失败')
      }
    } catch (error) {
      showToast(`检查更新失败：${errorMessage(error)}`)
    }
  }, [showToast])

  const applyDownloadedUpdate = useCallback(async () => {
    if (!updateInstallIntentRef.current) return
    if (updateDirtyPathsRef.current.length > 0) {
      const saved = await updateSaveAllRef.current(true)
      if (!saved) {
        updateInstallIntentRef.current = false
        showToast('未保存的修改保存失败，已取消安装更新。')
        return
      }
    }
    if (!updateInstallIntentRef.current) return
    try {
      const result = await window.craftc.update.install()
      if (result.status === 'error') {
        updateInstallIntentRef.current = false
        showToast(result.error || '安装更新失败')
      }
    } catch (error) {
      updateInstallIntentRef.current = false
      showToast(`安装更新失败：${errorMessage(error)}`)
    }
  }, [showToast])

  const startUpdateDownload = useCallback(async () => {
    updateInstallIntentRef.current = true
    clearSkippedUpdateVersion()
    try {
      const result = await window.craftc.update.download()
      if (result.status === 'downloaded') {
        if (updateInstallIntentRef.current) {
          await applyDownloadedUpdate()
        } else {
          showToast(
            `v${result.release?.version ?? ''} 更新包已下载并通过校验，可在“设置 → 软件更新”中安装。`,
          )
        }
      } else if (result.status === 'error') {
        updateInstallIntentRef.current = false
        showToast(result.error || '更新下载失败，请稍后重试。')
      }
    } catch (error) {
      updateInstallIntentRef.current = false
      showToast(`更新失败：${errorMessage(error)}`)
    }
  }, [applyDownloadedUpdate, showToast])

  const installDownloadedUpdate = useCallback(async () => {
    updateInstallIntentRef.current = true
    clearSkippedUpdateVersion()
    await applyDownloadedUpdate()
  }, [applyDownloadedUpdate])

  const closeUpdateDialog = useCallback(() => {
    updateInstallIntentRef.current = false
    setUpdateDialogOpen(false)
  }, [])

  const skipUpdateVersion = useCallback(() => {
    const version = updateState?.release?.version
    if (version) writeSkippedUpdateVersion(version)
    updateInstallIntentRef.current = false
    setUpdateDialogOpen(false)
  }, [updateState])

  const openUpdateReleasePage = useCallback(
    async (url: string) => {
      try {
        await window.craftc.update.openReleasePage(url)
      } catch (error) {
        showToast(errorMessage(error))
      }
    },
    [showToast],
  )

  const chooseWorkspace = async (): Promise<ProjectState | null> => {
    try {
      const state = await window.craftc.workspace.chooseRoot()
      if (state) {
        setHomeLanguage(PRODUCT ? PRODUCT.language : null)
        await acceptProjectState(state, true)
        setExplorerOpen(false)
        setStatusMessage(`已打开 ${state.root}`)
      }
      return state
    } catch (error) {
      showToast(errorMessage(error))
      return null
    }
  }

  const createStarterForLanguage = async (
    language: LanguageId,
    fileName?: string,
    content?: string,
  ): Promise<string | null> => {
    const profile = LANGUAGE_PROFILES[language]
    const targetFile = fileName ?? profile.fileName
    const targetContent = content ?? profile.starter
    const activeProject = project ?? (await chooseWorkspace())
    if (!activeProject) return null

    const existing = flattenFiles(activeProject.tree).find(
      (node) =>
        !node.isDirectory && node.relativePath === targetFile,
    )
    if (existing) {
      await openFile(existing.relativePath)
      showToast(`已打开 ${profile.label} 入门文件：${existing.relativePath}`)
      return existing.relativePath
    }

    try {
      const next = await window.craftc.workspace.create({
        relativePath: targetFile,
        isDirectory: false,
      })
      setProject(next)
      await window.craftc.workspace.save({
        relativePath: targetFile,
        content: targetContent,
      })
      await openFile(targetFile)
      setStatusMessage(`${profile.label} 入门文件已创建`)
      showToast(`已创建并打开 ${targetFile}`)
      return targetFile
    } catch (error) {
      showToast(`创建 ${targetFile} 失败：${errorMessage(error)}`)
      return null
    }
  }

  const askAiForLanguage = async (language: LanguageId) => {
    const relativePath = await createStarterForLanguage(language)
    if (!relativePath) return
    const profile = LANGUAGE_PROFILES[language]
    aiDraftSequenceRef.current += 1
    setAiDraft({
      key: aiDraftSequenceRef.current,
      action: 'generate',
      instruction:
        PRODUCT?.examplePrompt && language === PRODUCT.language
          ? PRODUCT.examplePrompt
          : profile.ai.generate,
    })
    setAiOpen(true)
    setStatusMessage(`${profile.label} AI 示例任务已准备`)
  }

  const refreshProject = useCallback(async () => {
    const state = await window.craftc.workspace.refresh()
    setProject(state)
    return state
  }, [])

  const createEntry = (parent: string, isDirectory: boolean) => {
    setNameDialogError(null)
    setNameDialog({ mode: 'create', parentPath: parent, isDirectory })
  }

  const renameEntry = (from: string) => {
    setNameDialogError(null)
    setNameDialog({ mode: 'rename', from })
  }

  const submitNameDialog = async (value: string) => {
    if (!nameDialog) return
    setNameDialogBusy(true)
    setNameDialogError(null)
    try {
      if (nameDialog.mode === 'create') {
        const relativePath = joinRelative(nameDialog.parentPath, value)
        const state = await window.craftc.workspace.create({
          relativePath,
          isDirectory: nameDialog.isDirectory,
        })
        setProject(state)
        setNameDialog(null)
        if (!nameDialog.isDirectory) await openFile(relativePath)
        showToast(
          `已创建${nameDialog.isDirectory ? '文件夹' : '文件'}：${relativePath}`,
        )
        return
      }

      const from = nameDialog.from
      const to = value.replaceAll('\\', '/')
      if (to === from) {
        setNameDialog(null)
        return
      }
      const state = await window.craftc.workspace.rename({ from, to })
      setProject(state)
      setTabs((current) =>
        current.map((filePath) => (filePath === from ? to : filePath)),
      )
      setContents((current) => {
        const next = { ...current }
        if (Object.hasOwn(next, from)) {
          next[to] = next[from]!
          delete next[from]
        }
        return next
      })
      setSavedContents((current) => {
        const next = { ...current }
        if (Object.hasOwn(next, from)) {
          next[to] = next[from]!
          delete next[from]
        }
        return next
      })
      if (activePath === from || activePath.startsWith(`${from}/`)) {
        setActivePath(`${to}${activePath.slice(from.length)}`)
      }
      setNameDialog(null)
      showToast(`已重命名：${to}`)
    } catch (error) {
      setNameDialogError(errorMessage(error))
    } finally {
      setNameDialogBusy(false)
    }
  }

  const deleteEntry = async (relativePath: string) => {
    try {
      const state = await window.craftc.workspace.remove({ relativePath })
      setProject(state)
      setTabs((current) => current.filter((path) => !path.startsWith(relativePath)))
      setContents((current) => {
        const next = { ...current }
        for (const key of Object.keys(next)) {
          if (key.startsWith(relativePath)) delete next[key]
        }
        return next
      })
      setSavedContents((current) => {
        const next = { ...current }
        for (const key of Object.keys(next)) {
          if (key.startsWith(relativePath)) delete next[key]
        }
        return next
      })
      if (activePath.startsWith(relativePath)) setActivePath('')
      showToast(`已删除：${relativePath}`)
    } catch (error) {
      showToast(errorMessage(error))
    }
  }

  const closeTabNow = (relativePath: string) => {
    if (tabs.length === 1 && tabs[0] === relativePath) {
      setHomeLanguage(PRODUCT ? PRODUCT.language : null)
    }
    setTabs((current) => {
      const next = current.filter((path) => path !== relativePath)
      if (activePath === relativePath) {
        setActivePath(next.at(-1) ?? '')
      }
      return next
    })
    setContents((current) => {
      const next = { ...current }
      delete next[relativePath]
      return next
    })
    setSavedContents((current) => {
      const next = { ...current }
      delete next[relativePath]
      return next
    })
  }

  const closeTab = (relativePath: string) => {
    if (contents[relativePath] !== savedContents[relativePath]) {
      setConfirmState({
        title: '关闭未保存文件？',
        message: `${basename(relativePath)} 尚未保存，继续关闭会丢失当前修改。`,
        confirmLabel: '仍然关闭',
        danger: true,
        onConfirm: () => {
          setConfirmState(null)
          closeTabNow(relativePath)
        },
      })
      return
    }
    closeTabNow(relativePath)
  }

  const requestAi = async (action: AiAction, instruction: string) => {
    if (!activePath) {
      setAiError('请先打开一个受支持的源码文件。')
      return
    }
    setAiBusy(true)
    setAiError(null)
    setAiResponse(null)
    setAiStreamingText('')
    // 请求期间可能切换工程，保存时必须回到发起请求的工程。
    const requestProjectRoot = project?.root ?? ''
    const requestSessionId = activeChatSessionId
    try {
      const pythonTraceback =
        activeLanguage === 'python'
          ? extractPythonTraceback(terminalOutputRef.current)
          : ''
      const terminalError =
        terminalErrorsRef.current.trim() || pythonTraceback
      const errorContext =
        action === 'fix' && terminalError
          ? `\n\n[最近一次终端错误]\n${truncateStderrForAi(terminalError)}`
          : ''
      const response = await window.craftc.ai.request({
        root: project?.root ?? '',
        relativePath: activePath,
        action,
        instruction: `${instruction.trim()}${errorContext}`,
        history: aiHistory,
      })
      setAiResponse(response)
      const visibleInstruction =
        instruction.trim() ||
        (action === 'chat'
          ? '请结合当前工程回答。'
          : '请完成当前 AI 任务。')
      // 保留完整会话供主进程摘要压缩，单次请求仍由 AiService 限制为 8 条。
      const nextHistory: AiConversationMessage[] = [
        ...aiHistory,
        {
          role: 'user' as const,
          content: visibleInstruction,
          createdAt: new Date().toISOString(),
        },
        {
          role: 'assistant' as const,
          content: response.response,
          createdAt: new Date().toISOString(),
        },
      ]
      setAiHistory(nextHistory)
      try {
        const saved = await window.craftc.chatHistory.save({
          sessionId: requestSessionId,
          projectRoot: requestProjectRoot,
          messages: nextHistory,
        })
        if (projectRootRef.current === requestProjectRoot) {
          setActiveChatSessionId(saved.session.id)
          setChatHistorySessions(saved.sessions)
        }
      } catch (error) {
        showToast(`对话历史保存失败：${errorMessage(error)}`)
      }
      if (response.warning) showToast(response.warning)
    } catch (error) {
      const message = errorMessage(error)
      setAiError(message)
      if (message.includes('API Key')) {
        setSettingsOpen(true)
      }
    } finally {
      setAiBusy(false)
    }
  }

  const cancelAi = () => {
    void window.craftc.ai.cancel()
    setAiBusy(false)
    setAiError('已停止本次 AI 生成。')
  }

  const closeAiResponse = () => {
    if (aiBusy) cancelAi()
    if (aiResponse?.previewToken) {
      void window.craftc.ai.discard(aiResponse.previewToken)
    }
    setShowDiff(false)
    setAiResponse(null)
    setAiError(null)
    setAiStreamingText('')
  }

  const newAiConversation = () => {
    if (aiBusy) cancelAi()
    setAiResponse(null)
    setAiError(null)
    setAiStreamingText('')
    setAiHistory([])
    setActiveChatSessionId(null)
  }

  const openChatHistory = async () => {
    setChatHistoryOpen(true)
    try {
      setChatHistorySessions(await window.craftc.chatHistory.list())
    } catch (error) {
      showToast(`读取对话历史失败：${errorMessage(error)}`)
    }
  }

  const deleteChatHistorySessions = async (sessionIds: string[]) => {
    setChatHistoryBusy(true)
    try {
      const result = await window.craftc.chatHistory.delete(sessionIds)
      setChatHistorySessions(result.sessions)
      if (activeChatSessionId && sessionIds.includes(activeChatSessionId)) {
        setActiveChatSessionId(null)
      }
      showToast(`已删除 ${sessionIds.length} 条对话历史`)
    } catch (error) {
      showToast(`删除对话历史失败：${errorMessage(error)}`)
    } finally {
      setChatHistoryBusy(false)
    }
  }

  const requestDeleteChatHistory = (sessionIds: string[]) => {
    if (sessionIds.length === 0) return
    setConfirmState({
      title: '删除对话历史',
      message: `将删除 ${sessionIds.length} 条对话历史。此操作只修改当前工程的 chat-history.json，不影响 AI 缓存、工程快照或代码文件。`,
      confirmLabel: `删除 ${sessionIds.length} 条`,
      danger: true,
      onConfirm: () => {
        setConfirmState(null)
        void deleteChatHistorySessions(sessionIds)
      },
    })
  }

  const applyAiPatch = async () => {
    const token = aiResponse?.previewToken
    if (!token) return
    setApplyingPatch(true)
    try {
      const result = await window.craftc.ai.apply(token)
      if (result.success) {
        const affected = aiResponse.patches.map((patch) => patch.relativePath)
        for (const relativePath of affected) {
          try {
            const text = await window.craftc.workspace.readFile({
              relativePath,
            })
            setContents((current) => ({ ...current, [relativePath]: text }))
            setSavedContents((current) => ({ ...current, [relativePath]: text }))
            setTabs((current) =>
              current.includes(relativePath)
                ? current
                : [...current, relativePath],
            )
          } catch {
            // 文件可能已在应用过程中被删除；刷新工程树即可反映。
          }
        }
        await refreshProject()
        clearDiagnostics()
        setDiagnosticCount(0)
        terminalErrorsRef.current = ''
        terminalOutputRef.current = ''
        setHasTerminalError(false)
        setStatusMessage('AI 修改已应用，编译诊断已清除')
        setShowDiff(false)
        setAiResponse(null)
        showToast(`${result.message} 已创建本地快照。`)
      } else {
        showToast(`应用失败：${result.message}`)
      }
    } catch (error) {
      showToast(errorMessage(error))
    } finally {
      setApplyingPatch(false)
    }
  }

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveAll()
      } else if (event.key === 'F5') {
        // 调试暂停时 F5=继续运行（VS Code 惯例）；否则正常运行。
        if (debug.status === 'paused') {
          event.preventDefault()
          void debug.doContinue()
        } else if (debug.status === 'running' || debug.status === 'starting') {
          event.preventDefault() // 调试中不重复运行
        } else {
          event.preventDefault()
          void runActive()
        }
      } else if (event.key === 'F9') {
        // 调试快捷键：暂停时 F9=继续；运行中不重复启动；否则启动调试。
        event.preventDefault()
        if (debug.status === 'paused') {
          void debug.doContinue()
        } else if (debug.status === 'running' || debug.status === 'starting') {
          // 已在调试中，不重复启动
        } else if (activePath && (activeLanguage === 'c' || activeLanguage === 'cpp')) {
          if (debug.breakpoints.length === 0) {
            debug.setMessage('提示：尚未设置断点，程序将直接运行到结束。点击行号左侧圆点可设断点。')
          }
          terminalBeforeDebugRef.current = terminalVisible
          setTerminalVisible(false)
          setDebugOpen(true)
          setDebugCompact(true)
          void debug.start(activePath, debug.breakpoints)
        }
      } else if (event.key === 'F10' && debug.status === 'paused') {
        event.preventDefault()
        void debug.stepOver()
      } else if (event.key === 'F11' && debug.status === 'paused') {
        event.preventDefault()
        if (event.shiftKey) void debug.stepOut()
        else void debug.stepInto()
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [
    runActive,
    saveAll,
    debug,
    activePath,
    activeLanguage,
    terminalVisible,
  ])

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className={`brand-mark ${PRODUCT ? 'is-product' : ''}`}>
            {PRODUCT ? PRODUCT.mark : 'C'}
          </div>
          <div>
            <strong>{PRODUCT ? PRODUCT.productName : 'CraftC'}</strong>
            <span>{PRODUCT ? '专属版' : 'PRO'}</span>
          </div>
        </div>

        <button
          className="toolbar-button explorer-toggle"
          onClick={() => setExplorerOpen((current) => !current)}
          title="工程资源管理器"
          aria-label="打开或关闭工程资源管理器"
          aria-pressed={explorerOpen}
        >
          <Icon name="menu" />
        </button>
        <button
          className="toolbar-button"
          onClick={chooseWorkspace}
          title="选择工程目录"
          aria-label="选择工程目录"
        >
          <Icon name="folder" />
          <span className="toolbar-label">打开工程</span>
        </button>
        <button
          className="toolbar-button"
          onClick={() => {
            setActivePath('')
            setHomeLanguage(PRODUCT ? PRODUCT.language : null)
            setAiOpen(false)
            setDebugOpen(false)
          }}
          title={PRODUCT ? '返回工作台首页' : '返回语言首页'}
          aria-label={PRODUCT ? '返回工作台首页' : '返回语言首页'}
        >
          <Icon name="home" />
          <span className="toolbar-label">{PRODUCT ? '工作台首页' : '语言首页'}</span>
        </button>
        <button
          className="toolbar-button"
          onClick={() => void saveAll()}
          disabled={!activePath}
          title="Ctrl+S"
          aria-label="保存全部"
        >
          <Icon name="save" />
          <span className="toolbar-label">保存全部</span>
          {dirtyPaths.length > 0 && <b className="badge">{dirtyPaths.length}</b>}
        </button>

        <div className="toolbar-spacer" />

        <button
          className="toolbar-button theme-toggle"
          onClick={() =>
            setThemeMode(resolvedTheme === 'dark' ? 'light' : 'dark')
          }
          title={resolvedTheme === 'dark' ? '切换到白天模式' : '切换到黑夜模式'}
          aria-label={resolvedTheme === 'dark' ? '切换到白天模式' : '切换到黑夜模式'}
        >
          <Icon name={resolvedTheme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <button
          className="toolbar-button"
          onClick={() => setSettingsOpen(true)}
          title="设置"
          aria-label="打开设置"
        >
          <Icon name="settings" />
        </button>
        <button
          className={`toolbar-button ai-button ${aiAssistantLanguage ? `language-tone-${aiAssistantLanguage}` : ''} ${aiOpen ? 'active' : ''}`}
          onClick={() => setAiOpen((current) => !current)}
          title={aiOpen ? '关闭 AI 助手' : '打开 AI 助手'}
          aria-label={aiOpen ? '关闭 AI 助手' : '打开 AI 助手'}
          aria-pressed={aiOpen}
        >
          <Icon name="sparkles" />
          <span className="toolbar-label">AI 助手</span>
        </button>
        {running ? (
          <button className="stop-button" onClick={() => void stopActive()}>
            <Icon name="stop" size={13} />
            停止
          </button>
        ) : (
          <>
            {activeLanguage === 'python' && (
              <button
                className="repl-button"
                onClick={() => void runActive('repl')}
                disabled={!isRunnableSourcePath(activePath)}
                title="启动 Python 交互式 REPL"
              >
                <Icon name="terminal" size={14} />
                REPL
              </button>
            )}
            <button
              className="run-button"
              onClick={() => void runActive()}
              disabled={!activePath || !isRunnableSourcePath(activePath)}
              title="F5"
            >
              <Icon name="play" size={14} />
              运行
            </button>
          </>
        )}
      </header>

      <div className="workspace-layout">
        {explorerOpen && (
          <button
            className="mobile-drawer-backdrop"
            onClick={() => setExplorerOpen(false)}
            aria-label="关闭资源管理器"
          />
        )}
        <FileTree
          root={project?.root ?? ''}
          nodes={project?.tree ?? []}
          activePath={activePath}
          onOpen={(node) => {
            setExplorerOpen(false)
            void openFile(node.relativePath)
          }}
          onCreate={(parent, isDirectory) =>
            void createEntry(parent, isDirectory)
          }
          onRename={(relativePath) => void renameEntry(relativePath)}
          onDelete={(relativePath) => {
            setConfirmState({
              title: '删除工程内容？',
              message: `${relativePath} 将被永久删除，此操作无法撤销。`,
              confirmLabel: '删除',
              danger: true,
              onConfirm: () => {
                setConfirmState(null)
                void deleteEntry(relativePath)
              },
            })
          }}
          mobileOpen={explorerOpen}
          onMobileClose={() => setExplorerOpen(false)}
        />

        <main
          className="main-column"
          style={{
            gridTemplateRows: [
              '44px',
              'minmax(0, 1fr)',
              ...(debugOpen && (activeLanguage === 'c' || activeLanguage === 'cpp')
                ? [
                    debugCompact
                      ? '92px'
                      : `min(${debugHeight ?? Math.max(280, autoDebugHeight(debug.status))}px, 34vh)`,
                  ]
                : []),
              ...(showTerminal ? [`${terminalHeight}px`] : []),
            ].join(' '),
          }}
        >
          <div className="tabbar">
            <div className="tabs-scroll">
              {tabs.map((relativePath) => (
                <button
                  key={relativePath}
                  className={`editor-tab ${activePath === relativePath ? 'active' : ''}`}
                  onClick={() => setActivePath(relativePath)}
                  title={relativePath}
                >
                  {contents[relativePath] !== savedContents[relativePath] && (
                    <span className="dirty-dot">●</span>
                  )}
                  <span>{basename(relativePath)}</span>
                  {activePath === relativePath &&
                    isCompilationEntryPath(relativePath) && (
                      <span
                        className="compile-entry-marker"
                        title="当前编译入口"
                        aria-label="当前编译入口"
                      >
                        ▶
                      </span>
                    )}
                  <span
                    className="tab-close"
                    role="button"
                    tabIndex={0}
                    onClick={(event) => {
                      event.stopPropagation()
                      closeTab(relativePath)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') closeTab(relativePath)
                    }}
                  >
                    ×
                  </span>
                </button>
              ))}
            </div>
            {!running &&
              (diagnosticCount > 0 ||
                (activeLanguage === 'python' && hasTerminalError)) && (
              <button
                className="quick-fix-button"
                onClick={() => {
                  setAiOpen(true)
                  void requestAi(
                    'fix',
                    '请根据最近的编译错误修复当前工程，保持现有文件结构，提供可直接编译的完整文件。',
                  )
                }}
                disabled={aiBusy}
                title={
                  diagnosticCount > 0
                    ? '使用 AI 分析并修复当前编译错误'
                    : '使用 AI 分析并修复当前 Python 运行错误'
                }
              >
                <span>🪄</span>
                <span>AI 一键修复</span>
                {diagnosticCount > 0 && <b>{diagnosticCount}</b>}
              </button>
            )}
            {(activePath || tabs.length > 0) && (
              <button
                className="terminal-toggle"
                onClick={() => setTerminalVisible((current) => !current)}
              >
                {terminalVisible ? '收起终端' : '展开终端'}
              </button>
            )}
            {activeLanguage === 'c' || activeLanguage === 'cpp' ? (
              <button
                className={`terminal-toggle ${debug.status === 'paused' || debug.status === 'running' ? 'debug-active' : ''}`}
                onClick={() => {
                  if (debug.status === 'paused' || debug.status === 'running' || debug.status === 'starting') {
                    void debug.stop()
                    setDebugOpen(false)
                    setTerminalVisible(terminalBeforeDebugRef.current)
                  } else if (debugOpen) {
                    setDebugOpen(false)
                    setTerminalVisible(terminalBeforeDebugRef.current)
                  } else {
                    terminalBeforeDebugRef.current = terminalVisible
                    setTerminalVisible(false)
                    setDebugOpen(true)
                    setDebugCompact(true)
                  }
                }}
                title="调试当前 C/C++ 文件（编译带符号信息并启动 gdb）"
              >
                {debug.status === 'paused' || debug.status === 'running' || debug.status === 'starting'
                  ? '■ 停止调试'
                  : '🐞 调试'}
              </button>
            ) : null}
          </div>

          <div className="editor-region">
            {activePath ? (
              <EditorPane
                root={project?.root ?? ''}
                path={activePath}
                language={monacoLanguage(activeLanguage)}
                lspLanguage={
                  productAllowsLanguage(activeLanguage) ? activeLanguage : null
                }
                theme={resolvedTheme}
                value={activeContent}
                saved={activeContent === (savedContents[activePath] ?? '')}
                onChange={(value) =>
                  setContents((current) => ({
                    ...current,
                    [activePath]: value,
                  }))
                }
                breakpointLines={activeDebugBreakpoints.map((item) => item.line)}
                stopLine={
                  debug.status === 'paused' &&
                  debug.currentFrame &&
                  pathMatchesRelativePath(
                    activePath,
                    debug.currentFrame.file,
                  )
                    ? debug.currentFrame.line
                    : null
                }
                onToggleBreakpoint={
                  activeLanguage === 'c' || activeLanguage === 'cpp'
                    ? (line) => void debug.toggleBreakpoint(activePath, line)
                    : undefined
                }
              />
            ) : null}
          </div>

          {!activePath && (
            <div className="welcome language-welcome">
              <LanguageHome
                selectedLanguage={homeLanguage}
                lockedLanguage={PRODUCT ? PRODUCT.language : null}
                productName={PRODUCT ? PRODUCT.productName : null}
                projectRoot={project?.root ?? ''}
                sourceFiles={allSourceFiles}
                runtimes={runtimes}
                lspStatuses={lspStatuses}
                onSelectLanguage={setHomeLanguage}
                onResetLanguage={() => setHomeLanguage(null)}
                onOpenProject={() => void chooseWorkspace()}
                onOpenFile={(relativePath) => void openFile(relativePath)}
                onCreateStarter={(language, fileName, content) =>
                  void createStarterForLanguage(language, fileName, content)
                }
                onAskAi={(language) => void askAiForLanguage(language)}
              />
            </div>
          )}

          {debugOpen && (activeLanguage === 'c' || activeLanguage === 'cpp') && (
            <div className={`debug-dock ${debugCompact ? 'compact' : ''}`}>
              <div
                className="debug-resizer"
                onPointerDown={startDebugResize}
                onDoubleClick={() => setDebugHeight(null)}
                title="拖动调整调试面板高度，双击恢复自动高度"
              />
              <div className="debug-start-bar">
                {debug.status === 'idle' ||
                debug.status === 'exited' ||
                debug.status === 'error' ? (
                  <button
                    className="primary-button"
                    onClick={() =>
                      void debug.start(
                        activePath,
                        debug.breakpoints,
                      )
                    }
                    disabled={!activePath}
                  >
                    ▶ 启动调试（当前 {activeDebugBreakpoints.length} / 总计{' '}
                    {debug.breakpoints.length} 个断点）
                  </button>
                ) : null}
                <span className="debug-hint">
                  点击行号左侧圆点设置/取消断点；启动后自动编译（带 -g 符号）并运行至首个断点。
                </span>
                <button
                  className="debug-detail-toggle"
                  onClick={() => setDebugCompact((current) => !current)}
                  title={debugCompact ? '展开调用栈、变量和 MI 控制台' : '收起调试详情'}
                >
                  {debugCompact ? '展开详情' : '收起详情'}
                </button>
                <button
                  className="debug-close"
                  onClick={() => {
                    void debug.stop()
                    setDebugOpen(false)
                    setTerminalVisible(terminalBeforeDebugRef.current)
                  }}
                  title="关闭调试面板"
                >
                  ✕ 关闭
                </button>
              </div>
              <DebugPanel
                status={debug.status}
                message={debug.message}
                stack={debug.stack}
                locals={debug.locals}
                console={debug.console}
                stopReason={debug.stopReason}
                canControl={debug.status === 'paused'}
                onContinue={() => void debug.doContinue()}
                onStepOver={() => void debug.stepOver()}
                onStepInto={() => void debug.stepInto()}
                onStepOut={() => void debug.stepOut()}
                onClearConsole={debug.clearConsole}
                onSendRaw={(command) => void debug.sendRaw(command)}
                onSelectFrame={debug.selectFrame}
              />
            </div>
          )}

          {showTerminal && (
            <section className="terminal-panel">
              <div
                className="terminal-resizer"
                onPointerDown={startTerminalResize}
                onDoubleClick={() => setTerminalHeight(260)}
                title="拖动调整终端高度，双击恢复"
              />
              <div className="terminal-heading">
                <span>TERMINAL</span>
                <div>
                  <button
                    onClick={() => terminalRef.current?.zoomOut()}
                    title="缩小终端文字"
                  >
                    A−
                  </button>
                  <button
                    onClick={() => terminalRef.current?.zoomIn()}
                    title="放大终端文字"
                  >
                    A＋
                  </button>
                  <button onClick={() => terminalRef.current?.clear()}>
                    清屏
                  </button>
                </div>
              </div>
              <TerminalPane
                ref={terminalRef}
                theme={resolvedTheme}
                interactive={running}
                rawInput={running && terminalMode === 'pty'}
                onStop={() => void stopActive()}
                onResize={(cols, rows) => {
                  if (sessionRef.current) {
                    void window.craftc.run.resize(
                      sessionRef.current,
                      cols,
                      rows,
                    )
                  }
                }}
                onInput={(data) => {
                  if (sessionRef.current) {
                    void window.craftc.run.writeInput(
                      sessionRef.current,
                      data,
                    )
                  }
                }}
              />
            </section>
          )}
        </main>

        {aiOpen && (
          <>
            <button
              className="mobile-panel-backdrop"
              onClick={() => {
                closeAiResponse()
                setAiOpen(false)
              }}
              aria-label="关闭 AI 助手"
            />
            <AiPanel
            response={aiResponse}
            error={aiError}
            busy={aiBusy}
            streamingText={aiStreamingText}
            conversationCount={aiHistory.length / 2}
            historyCount={chatHistorySessions.length}
            language={aiAssistantLanguage}
            requestDraft={aiDraft}
            onRequest={(action, instruction) =>
              void requestAi(action, instruction)
            }
            onCancel={cancelAi}
            onShowDiff={() => setShowDiff(true)}
            onNewConversation={newAiConversation}
            onOpenHistory={() => void openChatHistory()}
            onClose={() => {
              closeAiResponse()
              setAiOpen(false)
            }}
            />
          </>
        )}
      </div>

      <footer className="statusbar">
        <span className={running ? 'status-live' : ''}>
          {running ? '●' : '○'} {statusMessage}
        </span>
        <div>
          <span>{languageLabel(activeLanguage)}</span>
          <span>
            {currentRuntime?.available
              ? currentRuntime.version || currentRuntime.displayName
              : currentRuntime?.detail || '未选择运行时'}
          </span>
          {activeLanguage && currentLspStatus && (
            <span
              className={`lsp-status lsp-${currentLspStatus.state}`}
              title={currentLspStatus.message}
            >
              LSP · {currentLspStatus.serverName} ·{' '}
              {currentLspStatus.state === 'ready'
                ? '已连接'
                : currentLspStatus.state === 'starting'
                  ? '启动中'
                  : currentLspStatus.state === 'error'
                    ? '异常'
                    : currentLspStatus.state === 'unavailable'
                      ? '缺失'
                      : '待启动'}
            </span>
          )}
          <span>UTF-8 / GB18030</span>
          <span>{project?.root ?? ''}</span>
        </div>
      </footer>

      {showDiff && aiResponse && aiResponse.patches.length > 0 && (
        <DiffModal
          patches={aiResponse.patches}
          language={aiAssistantLanguage}
          theme={resolvedTheme}
          busy={applyingPatch}
          onApply={() => void applyAiPatch()}
          onClose={() => setShowDiff(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          apiKeyState={apiKeyState}
          runtimes={runtimes}
          themeMode={themeMode}
          resolvedTheme={resolvedTheme}
          updateState={updateState}
          onClose={() => setSettingsOpen(false)}
          onThemeModeChange={setThemeMode}
          onApiKeySaved={setApiKeyState}
          onRuntimesSaved={setRuntimes}
          onCheckUpdate={() => void checkForUpdates()}
          onShowUpdate={() => setUpdateDialogOpen(true)}
        />
      )}

      {updateDialogOpen && updateState?.release && (
        <UpdateDialog
          state={updateState}
          onClose={closeUpdateDialog}
          onSkip={skipUpdateVersion}
          onDownload={() => void startUpdateDownload()}
          onInstall={() => void installDownloadedUpdate()}
          onCancelDownload={() => {
            updateInstallIntentRef.current = false
            void window.craftc.update.cancelDownload().catch((error) => {
              showToast(`取消下载失败：${errorMessage(error)}`)
            })
          }}
          onOpenRelease={(url) => void openUpdateReleasePage(url)}
        />
      )}

      {nameDialog && (
        <NameDialog
          title={
            nameDialog.mode === 'create'
              ? nameDialog.isDirectory
                ? '新建文件夹'
                : '新建文件'
              : '重命名'
          }
          description={
            nameDialog.mode === 'create'
              ? `创建位置：${nameDialog.parentPath || '工程根目录'}`
              : `输入新的工程相对路径：${nameDialog.from}`
          }
          initialValue={
            nameDialog.mode === 'rename' ? nameDialog.from : ''
          }
          placeholder={
            nameDialog.mode === 'create' && nameDialog.isDirectory
              ? '例如 src/components'
              : '例如 src/main.c'
          }
          confirmLabel={
            nameDialog.mode === 'create' ? '创建' : '确认重命名'
          }
          busy={nameDialogBusy}
          error={nameDialogError}
          onCancel={() => {
            if (!nameDialogBusy) setNameDialog(null)
          }}
          onSubmit={(value) => void submitNameDialog(value)}
        />
      )}

      {chatHistoryOpen && (
        <ChatHistoryDialog
          sessions={chatHistorySessions}
          activeSessionId={activeChatSessionId}
          busy={chatHistoryBusy}
          onDelete={requestDeleteChatHistory}
          onClose={() => setChatHistoryOpen(false)}
        />
      )}

      {/* 确认框最后渲染，确保始终覆盖已打开的历史弹窗。 */}
      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          danger={confirmState.danger}
          onCancel={() => setConfirmState(null)}
          onConfirm={confirmState.onConfirm}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
