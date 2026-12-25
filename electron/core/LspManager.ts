import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  LanguageId,
  LspCompletion,
  LspDiagnostic,
  LspDiagnosticsPayload,
  LspDocumentRequest,
  LspFeatureRequest,
  LspFeatureResult,
  LspHover,
  LspLocation,
  LspPosition,
  LspRange,
  LspServerState,
  LspServerStatus,
} from '../../shared/types'
import { LspTransport } from './LspTransport'
import { runtimeRoots } from './RuntimeLayout'
import {
  PRODUCT,
  PRODUCT_NAME,
  productAllowsLanguage,
} from '../../shared/product'

interface ServerDefinition {
  language: LanguageId
  name: string
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  initializationOptions: Record<string, unknown>
}

interface OpenDocument {
  uri: string
  relativePath: string
  language: LanguageId
  version: number
  saved: boolean
}

interface LspSession {
  root: string
  status: LspServerStatus
  transport: LspTransport
  documents: Map<string, OpenDocument>
  disposeNotification: () => void
}

interface PositionParams {
  textDocument: { uri: string }
  position: LspPosition
}

const SERVER_NAMES: Record<LanguageId, string> = {
  c: 'clangd',
  cpp: 'clangd',
  java: 'Eclipse JDT LS',
  python: 'Pyright',
}

const LANGUAGE_IDS: LanguageId[] = ['c', 'cpp', 'java', 'python']

function asRange(value: unknown): LspRange | null {
  if (!value || typeof value !== 'object') return null
  const range = value as {
    start?: { line?: unknown; character?: unknown }
    end?: { line?: unknown; character?: unknown }
  }
  if (
    typeof range.start?.line !== 'number' ||
    typeof range.start.character !== 'number' ||
    typeof range.end?.line !== 'number' ||
    typeof range.end.character !== 'number'
  ) {
    return null
  }
  return {
    start: {
      line: range.start.line,
      character: range.start.character,
    },
    end: {
      line: range.end.line,
      character: range.end.character,
    },
  }
}

function markdownText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return ''
  const item = value as { value?: unknown }
  return typeof item.value === 'string' ? item.value : ''
}

function normaliseHover(result: unknown): LspHover[] {
  if (!result || typeof result !== 'object') return []
  const hover = result as { contents?: unknown; range?: unknown }
  const rawContents = Array.isArray(hover.contents)
    ? hover.contents
    : [hover.contents]
  const contents = rawContents
    .map((item) => markdownText(item))
    .filter(Boolean)
    .join('\n\n')
  if (!contents) return []
  return [{ contents, range: asRange(hover.range) }]
}

function normaliseLocations(result: unknown): LspLocation[] {
  const values = Array.isArray(result) ? result : result ? [result] : []
  const locations: LspLocation[] = []
  for (const value of values) {
    if (!value || typeof value !== 'object') continue
    const item = value as {
      uri?: unknown
      range?: unknown
      targetUri?: unknown
      targetRange?: unknown
    }
    const uri =
      typeof item.uri === 'string'
        ? item.uri
        : typeof item.targetUri === 'string'
          ? item.targetUri
          : null
    const range = asRange(item.range ?? item.targetRange)
    if (uri && range) locations.push({ uri, range })
  }
  return locations
}

function normaliseCompletions(result: unknown): LspCompletion[] {
  if (!result) return []
  const container = Array.isArray(result)
    ? result
    : typeof result === 'object' && 'items' in result
      ? (result as { items?: unknown }).items
      : []
  const values = Array.isArray(container) ? container : []
  const completions: LspCompletion[] = []
  for (const value of values) {
    if (!value || typeof value !== 'object') continue
    const item = value as {
      label?: unknown
      detail?: unknown
      documentation?: unknown
      kind?: unknown
      insertText?: unknown
      textEdit?: { newText?: unknown; range?: unknown }
      insertTextFormat?: unknown
      sortText?: unknown
      filterText?: unknown
    }
    const label = typeof item.label === 'string' ? item.label : ''
    const insertText =
      typeof item.textEdit?.newText === 'string'
        ? item.textEdit.newText
        : typeof item.insertText === 'string'
          ? item.insertText
          : label
    if (!label || !insertText) continue
    completions.push({
      label,
      detail: typeof item.detail === 'string' ? item.detail : '',
      documentation: markdownText(item.documentation),
      kind: typeof item.kind === 'number' ? item.kind : 1,
      insertText,
      insertTextFormat: item.insertTextFormat === 2 ? 2 : 1,
      sortText: typeof item.sortText === 'string' ? item.sortText : label,
      filterText: typeof item.filterText === 'string' ? item.filterText : label,
      range: asRange(item.textEdit?.range),
    })
  }
  return completions
}

function emptyFeatureResult(): LspFeatureResult {
  return { completions: [], hovers: [], locations: [] }
}

export class LspManager {
  private readonly sessions = new Map<string, LspSession>()

  constructor(
    private readonly resourcesPath: string,
    private readonly appPath: string,
    private readonly onStatus: (status: LspServerStatus) => void,
    private readonly onDiagnostics: (payload: LspDiagnosticsPayload) => void,
  ) {}

  async getStatuses(): Promise<LspServerStatus[]> {
    const uniqueLanguages: LanguageId[] = PRODUCT
      ? [PRODUCT.language]
      : ['c', 'java', 'python']
    const statuses: LspServerStatus[] = []
    for (const language of uniqueLanguages) {
      const session = this.sessions.get(language)
      if (session) {
        statuses.push(session.status)
        continue
      }
      const definition = await this.definition(language)
      statuses.push({
        language,
        serverName: SERVER_NAMES[language],
        state: definition ? 'stopped' : 'unavailable',
        message: definition
          ? `${SERVER_NAMES[language]} 已就绪，打开源码后按需启动`
          : `${SERVER_NAMES[language]} 运行文件缺失`,
      })
    }
    return statuses
  }

  async syncDocument(request: LspDocumentRequest): Promise<LspServerStatus> {
    if (!productAllowsLanguage(request.language)) {
      throw new Error(
        `${PRODUCT_NAME} 仅支持 ${PRODUCT?.mark ?? ''} 语言服务。`,
      )
    }
    const session = await this.ensureSession(request.root, request.language)
    const previous = session.documents.get(request.uri)
    if (!previous) {
      session.transport.notify('textDocument/didOpen', {
        textDocument: {
          uri: request.uri,
          languageId: request.language,
          version: request.version,
          text: request.content,
        },
      })
    } else {
      session.transport.notify('textDocument/didChange', {
        textDocument: { uri: request.uri, version: request.version },
        contentChanges: [{ text: request.content }],
      })
      if (request.saved && !previous.saved) {
        session.transport.notify('textDocument/didSave', {
          textDocument: { uri: request.uri },
          text: request.content,
        })
      }
    }
    session.documents.set(request.uri, {
      uri: request.uri,
      relativePath: request.relativePath,
      language: request.language,
      version: request.version,
      saved: request.saved ?? false,
    })
    return session.status
  }

  async closeDocument(language: LanguageId, uri: string): Promise<boolean> {
    const session = this.sessions.get(language)
    if (!session?.documents.has(uri)) return false
    session.transport.notify('textDocument/didClose', {
      textDocument: { uri },
    })
    session.documents.delete(uri)
    return true
  }

  async request(request: LspFeatureRequest): Promise<LspFeatureResult | null> {
    if (!productAllowsLanguage(request.language)) return null
    const session = this.sessions.get(request.language)
    if (!session || session.status.state !== 'ready') return null
    const method =
      request.method === 'completion'
        ? 'textDocument/completion'
        : request.method === 'hover'
          ? 'textDocument/hover'
          : 'textDocument/definition'
    try {
      const result = await session.transport.request(
        method,
        {
          textDocument: { uri: request.uri },
          position: request.position,
        } satisfies PositionParams,
        8_000,
      )
      const response = emptyFeatureResult()
      if (request.method === 'completion') {
        response.completions = normaliseCompletions(result)
      } else if (request.method === 'hover') {
        response.hovers = normaliseHover(result)
      } else {
        response.locations = normaliseLocations(result)
      }
      return response
    } catch {
      return null
    }
  }

  async stopAll(): Promise<void> {
    const sessions = [...this.sessions.values()]
    this.sessions.clear()
    await Promise.all(sessions.map((session) => session.transport.stop()))
  }

  private async ensureSession(
    root: string,
    language: LanguageId,
  ): Promise<LspSession> {
    const rootKey = path.resolve(root)
    for (const [key, session] of this.sessions) {
      if (session.root !== rootKey) {
        this.sessions.delete(key)
        void session.transport.stop()
      }
    }

    const existing = this.sessions.get(language)
    if (existing) return existing

    const definition = await this.definition(language, rootKey)
    if (!definition) {
      const status = this.makeStatus(
        language,
        'unavailable',
        `${SERVER_NAMES[language]} 运行文件缺失，请重新安装完整版本`,
      )
      this.onStatus(status)
      throw new Error(status.message)
    }

    const transport = new LspTransport({
      command: definition.command,
      args: definition.args,
      cwd: definition.cwd,
      env: definition.env,
      onRequest: (method, params) =>
        this.handleServerRequest(language, definition, method, params),
    })
    const session: LspSession = {
      root: rootKey,
      status: this.makeStatus(
        language,
        'starting',
        `${definition.name} 正在启动…`,
      ),
      transport,
      documents: new Map(),
      disposeNotification: () => undefined,
    }
    this.sessions.set(language, session)
    this.publishStatus(session)
    session.disposeNotification = transport.onNotification((method, params) => {
      if (method === 'textDocument/publishDiagnostics') {
        this.handleDiagnostics(params)
      }
    })

    try {
      transport.start()
      await transport.request(
        'initialize',
        this.initializeParams(rootKey, definition.initializationOptions),
        60_000,
      )
      transport.notify('initialized', {})
      transport.notify('workspace/didChangeConfiguration', {
        settings: {
          python: {
            analysis: {
              autoSearchPaths: true,
              useLibraryCodeForTypes: true,
              diagnosticMode: 'openFilesOnly',
            },
          },
          java: {
            configuration: {
              updateBuildConfiguration: 'interactive',
            },
          },
        },
      })
      session.status = this.makeStatus(
        language,
        'ready',
        `${definition.name} 已连接`,
      )
      this.publishStatus(session)
      return session
    } catch (error) {
      session.status = this.makeStatus(
        language,
        'error',
        error instanceof Error ? error.message : String(error),
      )
      this.publishStatus(session)
      this.sessions.delete(language)
      session.disposeNotification()
      await transport.stop()
      throw error
    }
  }

  private initializeParams(
    root: string,
    initializationOptions: Record<string, unknown>,
  ): Record<string, unknown> {
    const rootUri = this.pathToUri(root)
    return {
      processId: process.pid,
      clientInfo: { name: PRODUCT_NAME, version: '0.5.8' },
      rootPath: root,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(root) }],
      capabilities: {
        workspace: {
          workspaceFolders: true,
          configuration: true,
          didChangeConfiguration: { dynamicRegistration: true },
        },
        textDocument: {
          synchronization: {
            dynamicRegistration: false,
            save: { includeText: true },
          },
          completion: {
            completionItem: {
              snippetSupport: true,
              documentationFormat: ['markdown', 'plaintext'],
              insertReplaceSupport: true,
            },
          },
          hover: {
            contentFormat: ['markdown', 'plaintext'],
          },
          definition: {
            linkSupport: true,
          },
          publishDiagnostics: {
            relatedInformation: true,
            versionSupport: true,
          },
        },
        window: {
          workDoneProgress: true,
        },
      },
      initializationOptions,
      trace: 'off',
    }
  }

  private async definition(
    language: LanguageId,
    root?: string,
  ): Promise<ServerDefinition | null> {
    if (language === 'c' || language === 'cpp') {
      return await this.clangdDefinition(root ?? this.resourcesPath)
    }
    if (language === 'python') return await this.pyrightDefinition(root ?? this.resourcesPath)
    return await this.jdtDefinition(root ?? this.resourcesPath)
  }

  private async clangdDefinition(root: string): Promise<ServerDefinition | null> {
    const roots = runtimeRoots(this.resourcesPath, this.appPath)
    const executable = await this.firstFile([
      ...roots.flatMap((runtimeRoot) => [
        path.join(
          runtimeRoot,
          'lsp',
          'clangd',
          'bin',
          'clangd.exe',
        ),
        path.join(
          runtimeRoot,
          'lsp',
          'clangd',
          'clangd_23.1.0',
          'bin',
          'clangd.exe',
        ),
      ]),
    ])
    if (!executable) return null
    const runtimeRoot =
      roots.find((candidate) =>
        executable.toLowerCase().startsWith(`${candidate.toLowerCase()}${path.sep}`),
      ) ?? roots.at(-1)!
    const compilerBin = path.join(runtimeRoot, 'mingw64', 'w64devkit', 'bin')
    const compilerRoot = path.dirname(compilerBin)
    const gcc = path.join(compilerBin, 'gcc.exe')
    const gpp = path.join(compilerBin, 'g++.exe')
    const compileCommandsDir = path.join(root, '.craftc', 'lsp')
    const includeArguments = await this.compilerIncludeArguments(compilerRoot)
    await this.ensureCompileCommands(
      root,
      gcc,
      gpp,
      compileCommandsDir,
      includeArguments,
    )
    const env = {
      ...process.env,
      PATH: `${compilerBin};${process.env.PATH ?? ''}`,
    }
    return {
      language: 'c',
      name: 'clangd 23.1.0',
      command: executable,
      args: [
        `--compile-commands-dir=${compileCommandsDir}`,
        '--background-index',
        '--clang-tidy',
        '--header-insertion=never',
        '--pch-storage=memory',
        `--query-driver=${gcc},${gpp}`,
      ],
      cwd: root,
      env,
      initializationOptions: {
        clangdFileStatus: true,
      },
    }
  }

  private async pyrightDefinition(root: string): Promise<ServerDefinition | null> {
    const candidates = [
      path.join(
        this.resourcesPath,
        'app.asar.unpacked',
        'node_modules',
        'pyright',
        'langserver.index.js',
      ),
      path.join(this.appPath, 'node_modules', 'pyright', 'langserver.index.js'),
      path.join(
        this.resourcesPath,
        'runtime',
        'lsp',
        'pyright',
        'langserver.index.js',
      ),
    ]
    const script = await this.firstFile(candidates)
    if (!script) return null
    const pythonExecutable = await this.firstFile(
      runtimeRoots(this.resourcesPath, this.appPath).map((runtimeRoot) =>
        path.join(runtimeRoot, 'python', 'python.exe'),
      ),
    )
    const pythonBin = pythonExecutable
      ? path.dirname(pythonExecutable)
      : ''
    return {
      language: 'python',
      name: 'Pyright 1.1.414',
      command: process.execPath,
      args: [script, '--stdio'],
      cwd: root,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PATH: `${pythonBin};${process.env.PATH ?? ''}`,
      },
      initializationOptions: {
        pythonPath: pythonExecutable ?? undefined,
      },
    }
  }

  private async jdtDefinition(root: string): Promise<ServerDefinition | null> {
    const roots = runtimeRoots(this.resourcesPath, this.appPath)
    const candidates = roots.map((runtimeRoot) =>
      path.join(runtimeRoot, 'lsp', 'jdtls'),
    )
    const distribution = await this.firstDirectory(candidates)
    if (!distribution) return null
    const plugins = path.join(distribution, 'plugins')
    let launcher: string | null = null
    try {
      const entries = await fs.readdir(plugins)
      const match = entries.find((entry) =>
        /^org\.eclipse\.equinox\.launcher_.*\.jar$/i.test(entry),
      )
      if (match) launcher = path.join(plugins, match)
    } catch {
      return null
    }
    if (!launcher) return null
    const java = await this.firstFile([
      ...roots.map((runtimeRoot) =>
        path.join(runtimeRoot, 'lsp', 'jre25', 'bin', 'java.exe'),
      ),
      ...roots.map((runtimeRoot) =>
        path.join(runtimeRoot, 'lsp', 'jre21', 'bin', 'java.exe'),
      ),
      ...roots.map((runtimeRoot) =>
        path.join(runtimeRoot, 'jdk', 'bin', 'java.exe'),
      ),
    ])
    if (!java) return null
    const configuration = path.join(distribution, 'config_win')
    const workspaceData = path.join(root, '.craftc', 'lsp', 'jdt-workspace')
    await fs.mkdir(workspaceData, { recursive: true })
    return {
      language: 'java',
      name: 'Eclipse JDT LS 1.64.0',
      command: java,
      args: [
        '-Declipse.application=org.eclipse.jdt.ls.core.id1',
        '-Dosgi.bundles.defaultStartLevel=4',
        '-Declipse.product=org.eclipse.jdt.ls.core.product',
        '-Dlog.level=WARN',
        '-Xmx1G',
        '--add-modules=ALL-SYSTEM',
        '--add-opens=java.base/java.util=ALL-UNNAMED',
        '--add-opens=java.base/java.lang=ALL-UNNAMED',
        '-jar',
        launcher,
        '-configuration',
        configuration,
        '-data',
        workspaceData,
      ],
      cwd: root,
      env: process.env,
      initializationOptions: {
        extendedClientCapabilities: {
          classFileContentsSupport: true,
        },
      },
    }
  }

  private async ensureCompileCommands(
    root: string,
    gcc: string,
    gpp: string,
    outputDirectory: string,
    includeArguments: { c: string[]; cpp: string[] },
  ): Promise<void> {
    const sources = await this.findSources(root)
    const commands = sources.map((source) => {
      const absolute = path.join(root, ...source.split('/'))
      const isCpp = /\.(cc|cpp|cxx)$/i.test(source)
      return {
        directory: root,
        file: source,
        command: `${isCpp ? gpp : gcc} -std=${isCpp ? 'c++17' : 'c17'} ${(isCpp ? includeArguments.cpp : includeArguments.c).join(' ')} -c "${absolute}" -o "${path.join(outputDirectory, `${path.basename(source)}.o`)}"`,
      }
    })
    await fs.mkdir(outputDirectory, { recursive: true })
    const target = path.join(outputDirectory, 'compile_commands.json')
    const content = `${JSON.stringify(commands, null, 2)}\n`
    const previous = await fs.readFile(target, 'utf8').catch(() => '')
    if (previous !== content) await fs.writeFile(target, content, 'utf8')
  }

  private async compilerIncludeArguments(
    compilerRoot: string,
  ): Promise<{ c: string[]; cpp: string[] }> {
    const cIncludes = [path.join(compilerRoot, 'include')]
    const cppIncludes = [...cIncludes]
    try {
      const gccRoot = path.join(compilerRoot, 'lib', 'gcc')
      const targets = await fs.readdir(gccRoot)
      for (const target of targets) {
        const targetRoot = path.join(gccRoot, target)
        const versions = await fs.readdir(targetRoot)
        for (const version of versions.sort().reverse()) {
          const versionRoot = path.join(targetRoot, version)
          cIncludes.push(
            path.join(versionRoot, 'include'),
            path.join(versionRoot, 'include-fixed'),
          )
          const cppRoot = path.join(versionRoot, 'include', 'c++')
          cppIncludes.push(
            cppRoot,
            path.join(cppRoot, target),
            path.join(cppRoot, 'backward'),
          )
        }
      }
    } catch {
      // 若工具链布局不同，仍保留基础 include 和 query-driver 探测。
    }
    const format = async (directories: string[]): Promise<string[]> => {
      const existing: string[] = []
      for (const directory of directories) {
        try {
          if ((await fs.stat(directory)).isDirectory()) {
            existing.push(`-isystem "${directory}"`)
          }
        } catch {
          // 可选头文件目录不存在时跳过。
        }
      }
      return existing
    }
    return {
      c: await format(cIncludes),
      cpp: await format(cppIncludes),
    }
  }

  private async findSources(root: string): Promise<string[]> {
    const ignored = new Set([
      '.craftc',
      '.git',
      'node_modules',
      'build',
      'dist',
      'dist-electron',
      'release',
    ])
    const result: string[] = []
    const visit = async (directory: string, relative: string): Promise<void> => {
      if (result.length >= 300) return
      let entries
      try {
        entries = await fs.readdir(directory, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const childRelative = relative
          ? `${relative}/${entry.name}`
          : entry.name
        if (entry.isDirectory()) {
          if (!ignored.has(entry.name.toLowerCase())) {
            await visit(path.join(directory, entry.name), childRelative)
          }
        } else if (/\.(c|cc|cpp|cxx)$/i.test(entry.name)) {
          result.push(childRelative)
        }
        if (result.length >= 300) return
      }
    }
    await visit(root, '')
    return result
  }

  private handleDiagnostics(params: unknown): void {
    if (!params || typeof params !== 'object') return
    const payload = params as { uri?: unknown; diagnostics?: unknown }
    if (typeof payload.uri !== 'string' || !Array.isArray(payload.diagnostics)) {
      return
    }
    const diagnostics: LspDiagnostic[] = []
    for (const value of payload.diagnostics) {
      if (!value || typeof value !== 'object') continue
      const item = value as {
        severity?: unknown
        message?: unknown
        range?: unknown
        source?: unknown
      }
      const range = asRange(item.range)
      if (!range || typeof item.message !== 'string') continue
      diagnostics.push({
        uri: payload.uri,
        severity:
          item.severity === 1
            ? 'error'
            : item.severity === 2
              ? 'warning'
              : item.severity === 3
                ? 'info'
                : 'hint',
        message: item.message,
        range,
        source: typeof item.source === 'string' ? item.source : 'LSP',
      })
    }
    this.onDiagnostics({ uri: payload.uri, diagnostics })
  }

  private handleServerRequest(
    language: LanguageId,
    definition: ServerDefinition,
    method: string,
    params: unknown,
  ): unknown {
    if (method !== 'workspace/configuration') return null
    const items =
      (params as { items?: Array<{ section?: unknown }> } | undefined)?.items ??
      []
    return items.map((item) => {
      const section =
        typeof item.section === 'string' ? item.section.toLowerCase() : ''
      if (language === 'python' && section.startsWith('python')) {
        return {
          pythonPath: definition.initializationOptions.pythonPath,
          analysis: {
            autoSearchPaths: true,
            diagnosticMode: 'openFilesOnly',
            typeCheckingMode: 'basic',
            useLibraryCodeForTypes: true,
          },
        }
      }
      if (language === 'java' && section.startsWith('java')) {
        return {
          configuration: {
            updateBuildConfiguration: 'interactive',
          },
          import: {
            gradle: { enabled: true },
            maven: { enabled: true },
          },
        }
      }
      return null
    })
  }

  private publishStatus(session: LspSession): void {
    this.onStatus({ ...session.status })
  }

  private makeStatus(
    language: LanguageId,
    state: LspServerState,
    message: string,
  ): LspServerStatus {
    return {
      language,
      serverName: SERVER_NAMES[language],
      state,
      message,
    }
  }

  private async firstFile(candidates: string[]): Promise<string | null> {
    for (const candidate of candidates) {
      try {
        if ((await fs.stat(candidate)).isFile()) return candidate
      } catch {
        // 继续检查下一个候选路径。
      }
    }
    return null
  }

  private async firstDirectory(candidates: string[]): Promise<string | null> {
    for (const candidate of candidates) {
      try {
        if ((await fs.stat(candidate)).isDirectory()) return candidate
      } catch {
        // 继续检查下一个候选路径。
      }
    }
    return null
  }

  private pathToUri(target: string): string {
    const normalized = path.resolve(target).replaceAll('\\', '/')
    return `file:///${normalized
      .split('/')
      .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
      .join('/')}`
  }
}
