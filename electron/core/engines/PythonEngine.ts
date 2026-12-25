import { promises as fs } from 'node:fs'
import type { RuntimeInfo } from '../../../shared/types'
import { runCommand, startProcess } from '../ProcessRunner'
import type {
  CompileResult,
  EngineContext,
  EngineOutput,
  LanguageEngine,
  RunningEngineProcess,
} from './LanguageEngine'

export class PythonEngine implements LanguageEngine {
  readonly language = 'python' as const

  constructor(readonly runtime: RuntimeInfo) {}

  private baseArgs(): string[] {
    return this.runtime.executable.toLowerCase().endsWith('py.exe')
      ? ['-3']
      : []
  }

  async compile(
    context: EngineContext,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<CompileResult> {
    if (!this.runtime.available || !this.runtime.executable) {
      throw new Error(this.runtime.detail)
    }
    await fs.mkdir(context.buildPath, { recursive: true })
    const startedAt = Date.now()
    const checkScript = [
      'import pathlib, sys',
      'path = pathlib.Path(sys.argv[1])',
      "compile(path.read_text(encoding='utf-8'), str(path), 'exec')",
    ].join('; ')
    const result = await runCommand(
      this.runtime.executable,
      [...this.baseArgs(), '-c', checkScript, context.filePath],
      {
        cwd: context.root,
        timeoutMs: 60_000,
        signal,
        onOutput: output,
      },
    )
    return {
      success: result.exitCode === 0,
      executable: result.exitCode === 0 ? context.filePath : null,
      mainClass: null,
      output: `${result.stdout}${result.stderr}`,
      durationMs: Date.now() - startedAt,
    }
  }

  async run(
    context: EngineContext,
    compiled: CompileResult,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<RunningEngineProcess> {
    if (!compiled.success) throw new Error('Python 语法检查失败。')
    let stopped = false
    const running = startProcess(
      this.runtime.executable,
      [
        ...this.baseArgs(),
        ...(context.mode === 'repl' ? ['-i'] : []),
        '-u',
        context.filePath,
      ],
      {
        cwd: context.root,
        onOutput: output,
        onExit: () => undefined,
        onError: (error) => output('stderr', `${error.message}\n`),
      },
    )
    const abort = () => {
      stopped = true
      running.stop()
    }
    signal.addEventListener('abort', abort, { once: true })
    return {
      exit: running.exit,
      stop: () => {
        if (!stopped) running.stop()
      },
      write: running.write,
      resize: running.resize,
    }
  }
}
