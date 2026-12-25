import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type {
  LanguageId,
  RunEvent,
  RunMode,
  RunRequest,
  RunStarted,
  TerminalMode,
} from '../../shared/types'
import { ProjectService } from './ProjectService'
import { RuntimeRegistry } from './RuntimeRegistry'
import { isRunnableSource, languageFromPath } from './language'
import { parseCompilerDiagnostics } from './CompilerDiagnostics'
import { resetBuildDirectory } from './BuildDirectory'
import type {
  LanguageEngine,
  RunningEngineProcess,
} from './engines/LanguageEngine'
import { NativeCEngine } from './engines/NativeCEngine'
import { PythonEngine } from './engines/PythonEngine'
import { JavaEngine } from './engines/JavaEngine'
import { PRODUCT, productAllowsLanguage } from '../../shared/product'

interface ActiveRun {
  sessionId: string
  language: LanguageId
  controller: AbortController
  process: RunningEngineProcess | null
}

export class RunCoordinator {
  private readonly activeRuns = new Map<string, ActiveRun>()

  constructor(
    private readonly runtimes: RuntimeRegistry,
    private readonly emit: (event: RunEvent) => void,
  ) {}

  async start(request: RunRequest): Promise<RunStarted> {
    const language = languageFromPath(request.relativePath)
    if (!language) throw new Error('当前文件不是受支持的语言。')
    if (!productAllowsLanguage(language)) {
      throw new Error(
        `${PRODUCT?.productName ?? '当前版本'} 仅支持 ${PRODUCT?.mark ?? ''} 语言，请在对应专属版中打开该文件。`,
      )
    }
    if (!isRunnableSource(request.relativePath)) {
      throw new Error('头文件不能直接运行，请切换到对应的 C/C++ 源文件。')
    }
    const mode: RunMode = request.mode ?? 'run'
    if (mode === 'repl' && language !== 'python') {
      throw new Error('交互式 REPL 当前仅支持 Python。')
    }
    const runtime = await this.runtimes.get(language)
    if (!runtime.available) throw new Error(runtime.detail)

    const project = new ProjectService(request.root)
    const filePath = project.resolve(request.relativePath)
    const sessionId = randomUUID()
    const active: ActiveRun = {
      sessionId,
      language,
      controller: new AbortController(),
      process: null,
    }
    this.activeRuns.set(sessionId, active)
    void this.execute(
      project,
      language,
      runtime,
      request.relativePath,
      filePath,
      mode,
      active,
    )
    const terminalMode: TerminalMode =
      process.platform === 'win32' ? 'pty' : 'pipe'
    return { sessionId, language, mode, terminalMode }
  }

  stop(sessionId: string): boolean {
    const active = this.activeRuns.get(sessionId)
    if (!active) return false
    active.controller.abort()
    active.process?.stop()
    return true
  }

  writeInput(sessionId: string, input: string): boolean {
    return this.activeRuns.get(sessionId)?.process?.write(input) ?? false
  }

  resize(sessionId: string, cols: number, rows: number): boolean {
    const processHandle = this.activeRuns.get(sessionId)?.process
    if (!processHandle) return false
    processHandle.resize(cols, rows)
    return true
  }

  stopAll(): void {
    for (const run of this.activeRuns.values()) {
      run.controller.abort()
      run.process?.stop()
    }
    this.activeRuns.clear()
  }

  private engineFor(
    language: LanguageId,
    runtime: Awaited<ReturnType<RuntimeRegistry['get']>>,
  ): LanguageEngine {
    switch (language) {
      case 'c':
        return new NativeCEngine('c', runtime, 'c17')
      case 'cpp':
        return new NativeCEngine('cpp', runtime, 'c++17')
      case 'java':
        return new JavaEngine(runtime)
      case 'python':
        return new PythonEngine(runtime)
    }
  }

  private async execute(
    project: ProjectService,
    language: LanguageId,
    runtime: Awaited<ReturnType<RuntimeRegistry['get']>>,
    relativePath: string,
    filePath: string,
    mode: RunMode,
    active: ActiveRun,
  ): Promise<void> {
    const startedAt = Date.now()
    const buildPath = path.join(
      project.root,
      '.craftc',
      'build',
      language,
    )
    await resetBuildDirectory(buildPath)
    const context = {
      root: project.root,
      relativePath,
      filePath,
      buildPath,
      mode,
    }
    const engine = this.engineFor(language, runtime)
    const emitOutput = (stream: 'stdout' | 'stderr', data: string) => {
      this.emit({
        sessionId: active.sessionId,
        type: stream,
        data,
      })
    }

    try {
      this.emit({
        sessionId: active.sessionId,
        type: 'phase',
        phase: 'compiling',
        message:
          language === 'python'
            ? '正在检查 Python 语法…'
            : `正在清理旧构建并使用 ${runtime.displayName} 编译…`,
      })
      const compiled = await engine.compile(
        context,
        emitOutput,
        active.controller.signal,
      )
      if (active.controller.signal.aborted) {
        this.emit({
          sessionId: active.sessionId,
          type: 'exit',
          exitCode: 130,
          signal: 'SIGTERM',
          durationMs: Date.now() - startedAt,
        })
        return
      }
      if (!compiled.success) {
        this.emit({
          sessionId: active.sessionId,
          type: 'diagnostics',
          diagnostics: parseCompilerDiagnostics(
            compiled.output,
            language,
            project.root,
          ),
        })
        this.emit({
          sessionId: active.sessionId,
          type: 'error',
          message: '编译或语法检查失败。',
        })
        this.emit({
          sessionId: active.sessionId,
          type: 'exit',
          exitCode: 1,
          signal: null,
          durationMs: Date.now() - startedAt,
        })
        return
      }
      this.emit({
        sessionId: active.sessionId,
        type: 'diagnostics',
        diagnostics: [],
      })

      this.emit({
        sessionId: active.sessionId,
        type: 'phase',
        phase: 'running',
        message:
          mode === 'repl'
            ? 'Python REPL 已启动，请输入表达式…'
            : '程序正在运行，可直接在终端中输入…',
      })
      const processHandle = await engine.run(
        context,
        compiled,
        emitOutput,
        active.controller.signal,
      )
      active.process = processHandle
      if (active.controller.signal.aborted) processHandle.stop()

      const result = await processHandle.exit
      this.emit({
        sessionId: active.sessionId,
        type: 'exit',
        exitCode: result.exitCode,
        signal: result.signal,
        durationMs: Date.now() - startedAt,
      })
    } catch (error) {
      if (active.controller.signal.aborted) {
        this.emit({
          sessionId: active.sessionId,
          type: 'exit',
          exitCode: 130,
          signal: 'SIGTERM',
          durationMs: Date.now() - startedAt,
        })
      } else {
        this.emit({
          sessionId: active.sessionId,
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
        this.emit({
          sessionId: active.sessionId,
          type: 'exit',
          exitCode: 1,
          signal: null,
          durationMs: Date.now() - startedAt,
        })
      }
    } finally {
      this.activeRuns.delete(active.sessionId)
      this.emit({
        sessionId: active.sessionId,
        type: 'phase',
        phase: 'finished',
        message: '运行会话已结束。',
      })
    }
  }
}
