import { contextBridge, ipcRenderer } from 'electron'
import type {
  AiRequest,
  AiProviderConfig,
  Breakpoint,
  CraftcApi,
  CreateEntryRequest,
  DebugBreakpointRequest,
  DebugEvent,
  DebugStartPayload,
  DeleteEntryRequest,
  LspCloseRequest,
  LspDiagnosticsPayload,
  LspDocumentRequest,
  LspFeatureRequest,
  LspServerStatus,
  RenameEntryRequest,
  RunEvent,
  RunRequest,
  RuntimeOverrides,
  SaveFileInput,
  SaveChatHistoryRequest,
  ThemeMode,
  UpdateState,
} from '../shared/types'

const api: CraftcApi = {
  workspace: {
    getState: () => ipcRenderer.invoke('workspace:getState'),
    chooseRoot: () => ipcRenderer.invoke('workspace:chooseRoot'),
    refresh: () => ipcRenderer.invoke('workspace:refresh'),
    readFile: (request) => ipcRenderer.invoke('workspace:readFile', request),
    save: (request: SaveFileInput) =>
      ipcRenderer.invoke('workspace:save', request),
    saveAll: (files: SaveFileInput[]) =>
      ipcRenderer.invoke('workspace:saveAll', files),
    create: (request: CreateEntryRequest) =>
      ipcRenderer.invoke('workspace:create', request),
    rename: (request: RenameEntryRequest) =>
      ipcRenderer.invoke('workspace:rename', request),
    remove: (request: DeleteEntryRequest) =>
      ipcRenderer.invoke('workspace:remove', request),
  },
  runtime: {
    list: () => ipcRenderer.invoke('runtime:list'),
    refresh: () => ipcRenderer.invoke('runtime:refresh'),
    getOverrides: () => ipcRenderer.invoke('runtime:getOverrides'),
    saveOverrides: (overrides: RuntimeOverrides) =>
      ipcRenderer.invoke('runtime:saveOverrides', overrides),
  },
  update: {
    getState: () => ipcRenderer.invoke('update:getState'),
    check: (manual?: boolean) =>
      ipcRenderer.invoke('update:check', manual === true),
    download: () => ipcRenderer.invoke('update:download'),
    cancelDownload: () => ipcRenderer.invoke('update:cancelDownload'),
    install: () => ipcRenderer.invoke('update:install'),
    openReleasePage: (url: string) =>
      ipcRenderer.invoke('update:openReleasePage', url),
    onState: (listener: (state: UpdateState) => void) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        state: UpdateState,
      ) => listener(state)
      ipcRenderer.on('update:state', wrapped)
      return () => ipcRenderer.removeListener('update:state', wrapped)
    },
  },
  run: {
    start: (request: RunRequest) => ipcRenderer.invoke('run:start', request),
    stop: (sessionId: string) => ipcRenderer.invoke('run:stop', sessionId),
    writeInput: (sessionId: string, input: string) =>
      ipcRenderer.invoke('run:writeInput', sessionId, input),
    resize: (sessionId: string, cols: number, rows: number) =>
      ipcRenderer.invoke('run:resize', sessionId, cols, rows),
    onEvent: (listener: (event: RunEvent) => void) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: RunEvent) =>
        listener(payload)
      ipcRenderer.on('run:event', wrapped)
      return () => ipcRenderer.removeListener('run:event', wrapped)
    },
  },
  ai: {
    getApiKeyState: () => ipcRenderer.invoke('ai:getApiKeyState'),
    saveApiKey: (apiKey: string) =>
      ipcRenderer.invoke('ai:saveApiKey', apiKey),
    clearApiKey: () => ipcRenderer.invoke('ai:clearApiKey'),
    getProviderConfig: () => ipcRenderer.invoke('ai:getProviderConfig'),
    saveProviderConfig: (config: AiProviderConfig) =>
      ipcRenderer.invoke('ai:saveProviderConfig', config),
    testConnection: () => ipcRenderer.invoke('ai:testConnection'),
    getCacheInfo: () => ipcRenderer.invoke('ai:getCacheInfo'),
    clearCache: () => ipcRenderer.invoke('ai:clearCache'),
    request: (request: AiRequest) => ipcRenderer.invoke('ai:request', request),
    cancel: () => ipcRenderer.invoke('ai:cancel'),
    onDelta: (listener: (delta: string) => void) => {
      const wrapped = (_event: Electron.IpcRendererEvent, delta: string) =>
        listener(delta)
      ipcRenderer.on('ai:delta', wrapped)
      return () => ipcRenderer.removeListener('ai:delta', wrapped)
    },
    apply: (previewToken: string) =>
      ipcRenderer.invoke('ai:apply', previewToken),
    discard: (previewToken: string) =>
      ipcRenderer.invoke('ai:discard', previewToken),
  },
  chatHistory: {
    list: () => ipcRenderer.invoke('chatHistory:list'),
    save: (request: SaveChatHistoryRequest) =>
      ipcRenderer.invoke('chatHistory:save', request),
    delete: (sessionIds: string[]) =>
      ipcRenderer.invoke('chatHistory:delete', sessionIds),
  },
  appearance: {
    setThemeMode: (mode: ThemeMode) =>
      ipcRenderer.invoke('appearance:setThemeMode', mode),
  },
  lsp: {
    getStatuses: () => ipcRenderer.invoke('lsp:getStatuses'),
    syncDocument: (request: LspDocumentRequest) =>
      ipcRenderer.invoke('lsp:syncDocument', request),
    closeDocument: (request: LspCloseRequest) =>
      ipcRenderer.invoke('lsp:closeDocument', request),
    request: (request: LspFeatureRequest) =>
      ipcRenderer.invoke('lsp:request', request),
    onStatus: (listener: (status: LspServerStatus) => void) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        status: LspServerStatus,
      ) => listener(status)
      ipcRenderer.on('lsp:status', wrapped)
      return () => ipcRenderer.removeListener('lsp:status', wrapped)
    },
    onDiagnostics: (listener: (payload: LspDiagnosticsPayload) => void) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        payload: LspDiagnosticsPayload,
      ) => listener(payload)
      ipcRenderer.on('lsp:diagnostics', wrapped)
      return () => ipcRenderer.removeListener('lsp:diagnostics', wrapped)
    },
  },
  debug: {
    start: (request: DebugStartPayload) =>
      ipcRenderer.invoke('debug:start', request),
    stop: () => ipcRenderer.invoke('debug:stop'),
    getStatus: () => ipcRenderer.invoke('debug:getStatus'),
    continueExecution: () => ipcRenderer.invoke('debug:continue'),
    next: () => ipcRenderer.invoke('debug:next'),
    step: () => ipcRenderer.invoke('debug:step'),
    finish: () => ipcRenderer.invoke('debug:finish'),
    setBreakpoint: (request: DebugBreakpointRequest) =>
      ipcRenderer.invoke('debug:setBreakpoint', request),
    removeBreakpoint: (id: number) =>
      ipcRenderer.invoke('debug:removeBreakpoint', id),
    backtrace: () => ipcRenderer.invoke('debug:backtrace'),
    locals: () => ipcRenderer.invoke('debug:locals'),
    evaluate: (expression: string) =>
      ipcRenderer.invoke('debug:evaluate', expression),
    sendRaw: (command: string) =>
      ipcRenderer.invoke('debug:sendRaw', command),
    onEvent: (listener: (event: DebugEvent) => void) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: DebugEvent) =>
        listener(payload)
      ipcRenderer.on('debug:event', wrapped)
      return () => ipcRenderer.removeListener('debug:event', wrapped)
    },
  },
}

contextBridge.exposeInMainWorld('craftc', api)
