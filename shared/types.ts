import type {
  Breakpoint,
  DebugBreakpointRequest,
  DebugEvent,
  DebugStartPayload,
  DebugStatus,
  StackFrame,
  VariableObject,
} from './debug-types'
export type {
  Breakpoint,
  DebugBreakpointRequest,
  DebugEvent,
  DebugStartPayload,
  DebugStatus,
  StackFrame,
  VariableObject,
} from './debug-types'

export type LanguageId = 'c' | 'cpp' | 'java' | 'python'

export type LspMethod = 'completion' | 'hover' | 'definition'
export type LspServerState =
  | 'stopped'
  | 'starting'
  | 'ready'
  | 'error'
  | 'unavailable'

export type AiAction =
  | 'generate'
  | 'explain'
  | 'comment'
  | 'review'
  | 'fix'
  | 'chat'

export type RunMode = 'run' | 'repl'
export type TerminalMode = 'pipe' | 'pty'
export type ThemeMode = 'system' | 'light' | 'dark'

export interface CompilerDiagnostic {
  file: string
  line: number
  column: number | null
  severity: 'error' | 'warning' | 'info'
  message: string
}

export interface FileNode {
  name: string
  relativePath: string
  absolutePath: string
  isDirectory: boolean
  children: FileNode[]
}

export interface RuntimeInfo {
  language: LanguageId
  displayName: string
  available: boolean
  version: string
  executable: string
  compilerExecutable?: string
  detail: string
}

export interface RuntimeOverrides {
  gcc?: string
  gpp?: string
  javac?: string
  java?: string
  python?: string
}

export interface UpdateReleaseInfo {
  version: string
  tagName: string
  name: string
  notes: string
  publishedAt: string
  htmlUrl: string
  installerName: string
  installerSize: number
  downloadUrl: string
  downloadUrls: string[]
  checksumsUrl: string
  checksumUrls: string[]
  sha256: string
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'

export interface UpdateState {
  status: UpdateStatus
  currentVersion: string
  release: UpdateReleaseInfo | null
  progress: number
  downloadedBytes: number
  totalBytes: number
  error: string
  checkedAt: string
  /** 最近一次失败发生在哪一步：'download' 重新下载；'install' 安装包仍有效，可直接重试安装。 */
  failedStage?: 'download' | 'install'
}

export interface RunRequest {
  root: string
  relativePath: string
  mode?: RunMode
}

export type RunEvent =
  | {
      sessionId: string
      type: 'phase'
      phase: 'detecting' | 'compiling' | 'running' | 'finished'
      message: string
    }
  | {
      sessionId: string
      type: 'stdout' | 'stderr'
      data: string
    }
  | {
      sessionId: string
      type: 'exit'
      exitCode: number | null
      signal: string | null
      durationMs: number
    }
  | {
      sessionId: string
      type: 'error'
      message: string
    }
  | {
      sessionId: string
      type: 'diagnostics'
      diagnostics: CompilerDiagnostic[]
    }

export interface RunStarted {
  sessionId: string
  language: LanguageId
  mode: RunMode
  terminalMode: TerminalMode
}

export interface AiRequest {
  root: string
  relativePath: string
  action: AiAction
  instruction: string
  history?: AiConversationMessage[]
}

export interface AiConversationMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt?: string
}

export interface ChatHistoryMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

export interface ChatHistorySession {
  id: string
  createdAt: string
  updatedAt: string
  messages: ChatHistoryMessage[]
}

export interface SaveChatHistoryRequest {
  sessionId?: string | null
  projectRoot?: string
  messages: AiConversationMessage[]
}

export interface SaveChatHistoryResult {
  session: ChatHistorySession
  sessions: ChatHistorySession[]
  wrote: boolean
}

export interface DeleteChatHistoryResult {
  sessions: ChatHistorySession[]
  wrote: boolean
}

export interface AiPatchFile {
  relativePath: string
  language: LanguageId
  original: string
  proposed: string
  diff: string
}

export interface AiResponse {
  response: string
  patches: AiPatchFile[]
  previewToken: string | null
  warning: string | null
  cached: boolean
  usage: AiUsage | null
}

export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  promptCacheHitTokens: number
  promptCacheMissTokens: number
}

export interface AiApplyResult {
  success: boolean
  message: string
  appliedFiles: string[]
  snapshotPath: string | null
}

export interface SaveFileInput {
  relativePath: string
  content: string
}

export interface SaveResult {
  changed: string[]
  skipped: string[]
}

export interface ProjectState {
  root: string
  tree: FileNode[]
}

export interface ApiKeyState {
  configured: boolean
  secureStorageAvailable: boolean
}

export interface AiProviderConfig {
  endpoint: string
  model: string
}

export interface AiConnectionResult {
  ok: boolean
  message: string
  latencyMs: number
  endpoint: string
  model: string
  usage: AiUsage | null
}

export interface AiCacheInfo {
  entries: number
  bytes: number
  location: string
}

export interface OpenFileRequest {
  relativePath: string
}

export interface LspDocumentRequest {
  uri: string
  root: string
  relativePath: string
  language: LanguageId
  content: string
  version: number
  saved: boolean
}

export interface LspCloseRequest {
  uri: string
  language: LanguageId
}

export interface LspFeatureRequest {
  uri: string
  language: LanguageId
  method: LspMethod
  position: {
    line: number
    character: number
  }
}

export interface LspServerStatus {
  language: LanguageId
  serverName: string
  state: LspServerState
  message: string
}

export interface LspPosition {
  line: number
  character: number
}

export interface LspRange {
  start: LspPosition
  end: LspPosition
}

export interface LspDiagnostic {
  uri: string
  severity: 'error' | 'warning' | 'info' | 'hint'
  message: string
  range: LspRange
  source: string
}

export interface LspDiagnosticsPayload {
  uri: string
  diagnostics: LspDiagnostic[]
}

export interface LspCompletion {
  label: string
  detail: string
  documentation: string
  kind: number
  insertText: string
  insertTextFormat: 1 | 2
  sortText: string
  filterText: string
  range: LspRange | null
}

export interface LspHover {
  contents: string
  range: LspRange | null
}

export interface LspLocation {
  uri: string
  range: LspRange
}

export interface LspFeatureResult {
  completions: LspCompletion[]
  hovers: LspHover[]
  locations: LspLocation[]
}

export interface CreateEntryRequest {
  relativePath: string
  isDirectory: boolean
}

export interface RenameEntryRequest {
  from: string
  to: string
}

export interface DeleteEntryRequest {
  relativePath: string
}

export interface CraftcApi {
  workspace: {
    getState(): Promise<ProjectState>
    chooseRoot(): Promise<ProjectState | null>
    refresh(): Promise<ProjectState>
    readFile(request: OpenFileRequest): Promise<string>
    save(request: SaveFileInput): Promise<SaveResult>
    saveAll(files: SaveFileInput[]): Promise<SaveResult>
    create(request: CreateEntryRequest): Promise<ProjectState>
    rename(request: RenameEntryRequest): Promise<ProjectState>
    remove(request: DeleteEntryRequest): Promise<ProjectState>
  }
  runtime: {
    list(): Promise<RuntimeInfo[]>
    refresh(): Promise<RuntimeInfo[]>
    getOverrides(): Promise<RuntimeOverrides>
    saveOverrides(overrides: RuntimeOverrides): Promise<RuntimeInfo[]>
  }
  update: {
    getState(): Promise<UpdateState>
    check(manual?: boolean): Promise<UpdateState>
    download(): Promise<UpdateState>
    cancelDownload(): Promise<UpdateState>
    install(): Promise<UpdateState>
    openReleasePage(url: string): Promise<void>
    onState(listener: (state: UpdateState) => void): () => void
  }
  run: {
    start(request: RunRequest): Promise<RunStarted>
    stop(sessionId: string): Promise<boolean>
    writeInput(sessionId: string, input: string): Promise<boolean>
    resize(sessionId: string, cols: number, rows: number): Promise<boolean>
    onEvent(listener: (event: RunEvent) => void): () => void
  }
  ai: {
    getApiKeyState(): Promise<ApiKeyState>
    saveApiKey(apiKey: string): Promise<ApiKeyState>
    clearApiKey(): Promise<ApiKeyState>
    getProviderConfig(): Promise<AiProviderConfig>
    saveProviderConfig(config: AiProviderConfig): Promise<AiProviderConfig>
    testConnection(): Promise<AiConnectionResult>
    getCacheInfo(): Promise<AiCacheInfo>
    clearCache(): Promise<AiCacheInfo>
    request(request: AiRequest): Promise<AiResponse>
    cancel(): Promise<void>
    onDelta(listener: (delta: string) => void): () => void
    apply(previewToken: string): Promise<AiApplyResult>
    discard(previewToken: string): Promise<void>
  }
  chatHistory: {
    list(): Promise<ChatHistorySession[]>
    save(request: SaveChatHistoryRequest): Promise<SaveChatHistoryResult>
    delete(sessionIds: string[]): Promise<DeleteChatHistoryResult>
  }
  appearance: {
    setThemeMode(mode: ThemeMode): Promise<{
      mode: ThemeMode
      resolved: 'light' | 'dark'
    }>
  }
  lsp: {
    getStatuses(): Promise<LspServerStatus[]>
    syncDocument(request: LspDocumentRequest): Promise<LspServerStatus>
    closeDocument(request: LspCloseRequest): Promise<boolean>
    request(request: LspFeatureRequest): Promise<LspFeatureResult | null>
    onStatus(listener: (status: LspServerStatus) => void): () => void
    onDiagnostics(
      listener: (payload: LspDiagnosticsPayload) => void,
    ): () => void
  }
  debug: {
    start(request: DebugStartPayload): Promise<void>
    stop(): Promise<void>
    getStatus(): Promise<DebugStatus>
    continueExecution(): Promise<void>
    next(): Promise<void>
    step(): Promise<void>
    finish(): Promise<void>
    setBreakpoint(request: DebugBreakpointRequest): Promise<Breakpoint>
    removeBreakpoint(id: number): Promise<void>
    backtrace(): Promise<StackFrame[]>
    locals(): Promise<VariableObject[]>
    evaluate(expression: string): Promise<string>
    sendRaw(command: string): Promise<string>
    onEvent(listener: (event: DebugEvent) => void): () => void
  }
}
