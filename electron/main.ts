import {
  appendFileSync,
  mkdirSync,
  promises as fs,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  shell,
} from 'electron'
import type {
  AiRequest,
  CreateEntryRequest,
  DeleteEntryRequest,
  LspDiagnostic,
  LspDiagnosticsPayload,
  LspDocumentRequest,
  LspFeatureRequest,
  LspServerStatus,
  RenameEntryRequest,
  RunEvent,
  RunRequest,
  SaveChatHistoryRequest,
  SaveFileInput,
  ThemeMode,
} from '../shared/types'
import type {
  DebugBreakpointRequest,
  DebugEvent,
  DebugStartPayload,
} from '../shared/debug-types'
import { AiService } from './core/AiService'
import { AiSettingsStore } from './core/AiSettingsStore'
import { ChatHistoryService } from './core/ChatHistoryService'
import { LspManager } from './core/LspManager'
import { ProjectService } from './core/ProjectService'
import { RunCoordinator } from './core/RunCoordinator'
import { RuntimeRegistry } from './core/RuntimeRegistry'
import { DebugService } from './core/DebugService'
import { UpdateService } from './core/UpdateService'
import { PRODUCT, PRODUCT_NAME } from '../shared/product'

let mainWindow: BrowserWindow | null = null
let projectRoot = ''
let runCoordinator: RunCoordinator | null = null
let lspManager: LspManager | null = null
let debugService: DebugService | null = null
let updateService: UpdateService | null = null

// 专属版使用独立的用户数据目录（%APPDATA%\<产品名>），与完整版和其他专属版互不干扰。
if (PRODUCT) {
  app.setName(PRODUCT.productName)
  app.setPath('userData', path.join(app.getPath('appData'), PRODUCT.productName))
}
if (process.env.CRAFTC_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.CRAFTC_USER_DATA_DIR))
}

interface SavedWindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

function windowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function loadWindowState(): Partial<SavedWindowState> {
  try {
    const raw = JSON.parse(
      readFileSync(windowStatePath(), 'utf8'),
    ) as Partial<SavedWindowState> | null
    if (typeof raw?.width !== 'number' || typeof raw?.height !== 'number') {
      return {}
    }
    return raw
  } catch {
    return {}
  }
}

function saveWindowState(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  const maximized = window.isMaximized()
  const bounds = maximized ? window.getNormalBounds() : window.getBounds()
  try {
    writeFileSync(
      windowStatePath(),
      `${JSON.stringify({ ...bounds, maximized }, null, 2)}\n`,
      'utf8',
    )
  } catch {
    // 窗口状态只是体验优化，写入失败不应影响退出。
  }
}

function installDiagnosticsLogging(): void {
  const write = (level: string, error: unknown): void => {
    try {
      const dir = path.join(app.getPath('userData'), 'logs')
      mkdirSync(dir, { recursive: true })
      const detail =
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      appendFileSync(
        path.join(dir, 'main.log'),
        `[${new Date().toISOString()}] ${level}: ${detail}\n`,
        'utf8',
      )
    } catch {
      // 日志不可写时保持静默，避免二次崩溃。
    }
  }
  process.on('uncaughtException', (error) => write('uncaughtException', error))
  process.on('unhandledRejection', (reason) => write('unhandledRejection', reason))
  app.on('render-process-gone', (_event, _contents, details) => {
    write('render-process-gone', JSON.stringify(details))
  })
  app.on('child-process-gone', (_event, details) => {
    write('child-process-gone', JSON.stringify(details))
  })
}

installDiagnosticsLogging()

// 单实例：同一工程被两个进程同时写会导致文件互相覆盖，只保留第一个实例。
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const window = mainWindow
    if (!window || window.isDestroyed()) {
      createWindow()
      return
    }
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })
}

const DEFAULT_STARTER_FILES: Record<string, string> = {
  'main.c': `#include <stdio.h>\n\nint main(void) {\n    printf("你好，CraftC Pro！\\n");\n    return 0;\n}\n`,
  'main.cpp': `#include <iostream>\n\nint main() {\n    std::cout << "你好，C++17！" << std::endl;\n    return 0;\n}\n`,
  'Main.java': `public class Main {\n    public static void main(String[] args) {\n        System.out.println("你好，Java！");\n    }\n}\n`,
  'main.py': `def main() -> None:\n    print("你好，Python！")\n\n\nif __name__ == "__main__":\n    main()\n`,
  'README.md': `# CraftC Pro Starter\n\n点击右上角“运行”，编辑器会根据当前 Tab 自动选择 C、C++、Java 或 Python 引擎。\n`,
}

const STARTER_BY_LANGUAGE: Record<string, { fileName: string; content: string }> = {
  c: {
    fileName: 'main.c',
    content: `#include <stdio.h>\n\nint main(void) {\n    printf("你好，%PRODUCT%！\\n");\n    return 0;\n}\n`,
  },
  cpp: {
    fileName: 'main.cpp',
    content: `#include <iostream>\n\nint main() {\n    std::cout << "你好，%PRODUCT%！" << std::endl;\n    return 0;\n}\n`,
  },
  java: {
    fileName: 'Main.java',
    content: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("你好，%PRODUCT%！");\n    }\n}\n`,
  },
  python: {
    fileName: 'main.py',
    content: `def main() -> None:\n    print("你好，%PRODUCT%！")\n\n\nif __name__ == "__main__":\n    main()\n`,
  },
}

function starterFiles(): Record<string, string> {
  if (!PRODUCT) return DEFAULT_STARTER_FILES
  const starter = STARTER_BY_LANGUAGE[PRODUCT.language]!
  const files: Record<string, string> = {
    [starter.fileName]: starter.content.replaceAll('%PRODUCT%', PRODUCT.productName),
    'README.md': `# ${PRODUCT.productName} Starter\n\n${PRODUCT.description}\n\n点击右上角“运行”，${PRODUCT.productName} 会使用内置工具链编译并运行当前 ${PRODUCT.mark} 文件。AI 助手已针对 ${PRODUCT.mark} 语言定制。\n`,
  }
  if (PRODUCT.language === 'python') {
    files['turtle_demo.py'] = `"""小海龟绘图示例：用内置 turtle 标准库画一个彩色螺旋。"""\nimport turtle\n\n\ndef main() -> None:\n    screen = turtle.Screen()\n    screen.title("CraftC Python · 小海龟绘图")\n    screen.bgcolor("#faf9f5")\n    pen = turtle.Turtle()\n    pen.speed(0)\n    pen.width(3)\n    colors = ["#b96a44", "#c9805a", "#d9a278", "#8a8c5c", "#7d97ab"]\n    for index in range(120):\n        pen.pencolor(colors[index % len(colors)])\n        pen.forward(index * 2)\n        pen.left(59)\n    pen.hideturtle()\n    turtle.done()\n\n\nif __name__ == "__main__":\n    main()\n`
    files['star_demo.py'] = `"""小海龟五角星示例：用内置 turtle 标准库画一个五角星。"""\nimport turtle\n\n\ndef main() -> None:\n    screen = turtle.Screen()\n    screen.title("CraftC Python · 小海龟五角星")\n    screen.bgcolor("#faf9f5")\n    pen = turtle.Turtle()\n    pen.speed(6)\n    pen.pencolor("#b96a44")\n    pen.width(4)\n    for _ in range(5):\n        pen.forward(180)\n        pen.right(144)\n    pen.hideturtle()\n    turtle.done()\n\n\nif __name__ == "__main__":\n    main()\n`
  }
  return files
}

async function readWorkspaceConfig(): Promise<string | null> {
  try {
    const configPath = path.join(app.getPath('userData'), 'workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as {
      root?: string
    }
    return config.root ?? null
  } catch {
    return null
  }
}

async function writeWorkspaceConfig(root: string): Promise<void> {
  const userData = app.getPath('userData')
  await fs.mkdir(userData, { recursive: true })
  await fs.writeFile(
    path.join(userData, 'workspace.json'),
    `${JSON.stringify({ root }, null, 2)}\n`,
    'utf8',
  )
}

async function ensureStarterWorkspace(): Promise<string> {
  const configured = await readWorkspaceConfig()
  if (configured) {
    const service = new ProjectService(configured)
    await service.ensureRoot()
    return service.root
  }

  const root = path.join(
    app.getPath('documents'),
    PRODUCT?.starterDirName ?? 'CraftC Pro Projects',
    'Starter',
  )
  const service = new ProjectService(root)
  await service.ensureRoot()
  const entries = await fs.readdir(root)
  if (entries.length === 0) {
    for (const [fileName, content] of Object.entries(starterFiles())) {
      await fs.writeFile(path.join(root, fileName), content, 'utf8')
    }
  }
  await writeWorkspaceConfig(root)
  return root
}

function emitRunEvent(event: RunEvent): void {
  const window = mainWindow
  if (window && !window.isDestroyed()) {
    window.webContents.send('run:event', event)
  }
}

function emitLspStatus(status: LspServerStatus): void {
  const window = mainWindow
  if (window && !window.isDestroyed()) {
    window.webContents.send('lsp:status', status)
  }
}

function emitLspDiagnostics(payload: LspDiagnosticsPayload): void {
  const window = mainWindow
  if (window && !window.isDestroyed()) {
    window.webContents.send('lsp:diagnostics', payload)
  }
}

function emitDebugEvent(event: DebugEvent): void {
  const window = mainWindow
  if (window && !window.isDestroyed()) {
    window.webContents.send('debug:event', event)
  }
}

function setThemeMode(
  mode: ThemeMode,
): { mode: ThemeMode; resolved: 'light' | 'dark' } {
  if (mode !== 'system' && mode !== 'light' && mode !== 'dark') {
    throw new Error('不支持的主题模式。')
  }
  nativeTheme.themeSource = mode
  const resolved = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(resolved === 'dark' ? '#0d1117' : '#f3f6fa')
  }
  return { mode, resolved }
}

async function registerIpcHandlers(): Promise<void> {
  const settings = new AiSettingsStore(app.getPath('userData'))
  const runtimes = new RuntimeRegistry(app.getAppPath(), process.resourcesPath)
  runtimes.setOverrides(await settings.getRuntimeOverrides())
  const ai = new AiService(
    settings,
    path.join(app.getPath('userData'), 'ai-cache'),
  )
  updateService = new UpdateService(app.getVersion(), {
    emit: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update:state', state)
      }
    },
    onQuit: () => app.quit(),
    userAgentProduct: PRODUCT ? PRODUCT.repo : undefined,
    defaultAppExeName: PRODUCT?.appExeName,
  })
  runCoordinator = new RunCoordinator(runtimes, emitRunEvent)
  debugService = new DebugService(
    runtimes,
    process.resourcesPath,
    app.getAppPath(),
    emitDebugEvent,
  )
  lspManager = new LspManager(
    process.resourcesPath,
    app.getAppPath(),
    emitLspStatus,
    emitLspDiagnostics,
  )

  ipcMain.handle('workspace:getState', async () => {
    return new ProjectService(projectRoot).getState()
  })
  ipcMain.handle('workspace:chooseRoot', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: `选择 ${PRODUCT_NAME} 工程目录`,
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return null
    projectRoot = path.resolve(result.filePaths[0])
    await writeWorkspaceConfig(projectRoot)
    return new ProjectService(projectRoot).getState()
  })
  ipcMain.handle('workspace:refresh', async () => {
    return new ProjectService(projectRoot).getState()
  })
  ipcMain.handle(
    'workspace:readFile',
    async (_event, request: { relativePath: string }) => {
      return new ProjectService(projectRoot).readFile(request.relativePath)
    },
  )
  ipcMain.handle(
    'workspace:save',
    async (_event, request: SaveFileInput) => {
      return new ProjectService(projectRoot).save([request])
    },
  )
  ipcMain.handle(
    'workspace:saveAll',
    async (_event, files: SaveFileInput[]) => {
      return new ProjectService(projectRoot).save(files)
    },
  )
  ipcMain.handle(
    'workspace:create',
    async (_event, request: CreateEntryRequest) => {
      return new ProjectService(projectRoot).create(request)
    },
  )
  ipcMain.handle(
    'workspace:rename',
    async (_event, request: RenameEntryRequest) => {
      return new ProjectService(projectRoot).rename(request)
    },
  )
  ipcMain.handle(
    'workspace:remove',
    async (_event, request: DeleteEntryRequest) => {
      return new ProjectService(projectRoot).remove(request.relativePath)
    },
  )

  ipcMain.handle('runtime:list', async () => runtimes.list())
  ipcMain.handle('runtime:refresh', async () => runtimes.list(true))
  ipcMain.handle('runtime:getOverrides', async () => {
    return settings.getRuntimeOverrides()
  })
  ipcMain.handle('runtime:saveOverrides', async (_event, overrides) => {
    const saved = await settings.saveRuntimeOverrides(overrides)
    runtimes.setOverrides(saved)
    return runtimes.list(true)
  })

  ipcMain.handle('update:getState', async () => updateService!.getState())
  ipcMain.handle('update:check', async (_event, manual?: boolean) =>
    updateService!.check(manual === true),
  )
  ipcMain.handle('update:download', async () => updateService!.download())
  ipcMain.handle('update:cancelDownload', async () =>
    updateService!.cancelDownload(),
  )
  ipcMain.handle('update:install', async () => updateService!.install())
  ipcMain.handle(
    'update:openReleasePage',
    async (_event, url: string) => updateService!.openReleasePage(url),
  )

  ipcMain.handle('run:start', async (_event, request: RunRequest) => {
    return runCoordinator!.start({
      ...request,
      root: projectRoot,
    })
  })
  ipcMain.handle('run:stop', async (_event, sessionId: string) => {
    return runCoordinator!.stop(sessionId)
  })
  ipcMain.handle(
    'run:writeInput',
    async (_event, sessionId: string, input: string) => {
      return runCoordinator!.writeInput(sessionId, input)
    },
  )
  ipcMain.handle(
    'run:resize',
    async (_event, sessionId: string, cols: number, rows: number) => {
      return runCoordinator!.resize(sessionId, cols, rows)
    },
  )

  ipcMain.handle('ai:getApiKeyState', async () => settings.getApiKeyState())
  ipcMain.handle('ai:saveApiKey', async (_event, apiKey: string) => {
    return settings.saveApiKey(apiKey)
  })
  ipcMain.handle('ai:clearApiKey', async () => settings.clearApiKey())
  ipcMain.handle('ai:getProviderConfig', async () => {
    return settings.getAiProviderConfig()
  })
  ipcMain.handle(
    'ai:saveProviderConfig',
    async (_event, config: { endpoint: string; model: string }) => {
      return settings.saveAiProviderConfig(config)
    },
  )
  ipcMain.handle('ai:testConnection', async () => ai.testConnection())
  ipcMain.handle('ai:getCacheInfo', async () => ai.getCacheInfo())
  ipcMain.handle('ai:clearCache', async () => ai.clearCache())
  ipcMain.handle('ai:request', async (_event, request: AiRequest) => {
    return ai.request({
      ...request,
      root: projectRoot,
    }, (delta) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('ai:delta', delta)
      }
    })
  })
  ipcMain.handle('ai:cancel', async () => {
    ai.cancel()
  })
  ipcMain.handle('ai:apply', async (_event, previewToken: string) => {
    return ai.apply(previewToken)
  })
  ipcMain.handle('ai:discard', async (_event, previewToken: string) => {
    ai.discard(previewToken)
  })
  ipcMain.handle('chatHistory:list', async () => {
    return new ChatHistoryService(projectRoot).list()
  })
  ipcMain.handle(
    'chatHistory:save',
    async (_event, request: SaveChatHistoryRequest) => {
      const root = request.projectRoot
        ? path.resolve(request.projectRoot)
        : projectRoot
      return new ChatHistoryService(root).save(request)
    },
  )
  ipcMain.handle(
    'chatHistory:delete',
    async (_event, sessionIds: string[]) => {
      return new ChatHistoryService(projectRoot).delete(sessionIds)
    },
  )
  ipcMain.handle('appearance:setThemeMode', async (_event, mode: ThemeMode) => {
    return setThemeMode(mode)
  })

  ipcMain.handle('lsp:getStatuses', async () => lspManager!.getStatuses())
  ipcMain.handle(
    'lsp:syncDocument',
    async (_event, request: LspDocumentRequest) => {
      return lspManager!.syncDocument({ ...request, root: projectRoot })
    },
  )
  ipcMain.handle(
    'lsp:closeDocument',
    async (_event, request: { uri: string; language: LspDocumentRequest['language'] }) => {
      return lspManager!.closeDocument(request.language, request.uri)
    },
  )
  ipcMain.handle(
    'lsp:request',
    async (_event, request: LspFeatureRequest) => {
      return lspManager!.request(request)
    },
  )

  ipcMain.handle(
    'debug:start',
    async (_event, request: DebugStartPayload) => {
      return debugService!.start({
        root: projectRoot,
        relativePath: request.relativePath,
        breakpoints: request.breakpoints,
      })
    },
  )
  ipcMain.handle('debug:stop', async () => debugService!.stop())
  ipcMain.handle('debug:getStatus', async () => debugService!.getStatus())
  ipcMain.handle('debug:continue', async () => debugService!.continue())
  ipcMain.handle('debug:next', async () => debugService!.next())
  ipcMain.handle('debug:step', async () => debugService!.step())
  ipcMain.handle('debug:finish', async () => debugService!.finish())
  ipcMain.handle(
    'debug:setBreakpoint',
    async (_event, request: DebugBreakpointRequest) => {
      return debugService!.setBreakpoint(
        projectRoot,
        request.relativePath,
        request.line,
      )
    },
  )
  ipcMain.handle('debug:removeBreakpoint', async (_event, id: number) => {
    return debugService!.removeBreakpoint(id)
  })
  ipcMain.handle('debug:backtrace', async () => debugService!.backtrace())
  ipcMain.handle('debug:locals', async () => debugService!.listLocalVariables())
  ipcMain.handle('debug:evaluate', async (_event, expression: string) => {
    return debugService!.evaluate(expression)
  })
  ipcMain.handle('debug:sendRaw', async (_event, command: string) => {
    return debugService!.sendRaw(command)
  })
}

function createWindow(): void {
  const saved = loadWindowState()
  const position =
    typeof saved.x === 'number' && typeof saved.y === 'number'
      ? { x: saved.x, y: saved.y }
      : {}
  mainWindow = new BrowserWindow({
    width: saved.width ?? 1440,
    height: saved.height ?? 900,
    ...position,
    minWidth: 360,
    minHeight: 560,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1117' : '#f3f6fa',
    title: PRODUCT_NAME,
    show: false,
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  if (saved.maximized) mainWindow.maximize()
  mainWindow.on('close', () => {
    const window = mainWindow
    if (window && !window.isDestroyed()) saveWindowState(window)
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())

  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl)
  } else {
    void mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'))
  }
}

app.whenReady().then(async () => {
  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(
        nativeTheme.shouldUseDarkColors ? '#0d1117' : '#f3f6fa',
      )
    }
  })
  projectRoot = await ensureStarterWorkspace()
  await registerIpcHandlers()
  createWindow()
  if (
    app.isPackaged &&
    process.env.CRAFTC_DISABLE_UPDATE_CHECK !== '1' &&
    mainWindow
  ) {
    const delay = Number(process.env.CRAFTC_UPDATE_CHECK_DELAY_MS ?? 3500)
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void updateService?.check(false)
      }, Number.isFinite(delay) ? delay : 3500)
    })
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  runCoordinator?.stopAll()
  debugService?.stopAll()
  updateService?.dispose()
  void lspManager?.stopAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
