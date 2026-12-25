import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import type { RuntimeInfo } from '../../../shared/types'
import { runCommand, startProcess } from '../ProcessRunner'
import type {
  CompileResult,
  EngineContext,
  EngineOutput,
  LanguageEngine,
  RunningEngineProcess,
} from './LanguageEngine'

export interface TurtleScriptInfo {
  /** 源码导入了 turtle 或使用了 turtle.* API。 */
  isTurtle: boolean
  /** 源码已自行调用 done/mainloop/exitonclick/bye，会保持绘图窗口。 */
  autoOpensWindow: boolean
}

const TURTLE_IMPORT = /^[ \t]*(?:import[ \t]+turtle\b|from[ \t]+turtle[ \t]+import\b)/mu
const TURTLE_USAGE = /\bturtle[ \t]*\.[ \t]*[A-Za-z_]/u
const TURTLE_KEEP_OPEN =
  /\b(?:turtle|screen|wn|window|s)[ \t]*\.[ \t]*(?:done|mainloop|exitonclick|bye)[ \t]*\(|\.\s*(?:done|mainloop|exitonclick|bye)\s*\(|\b(?:mainloop|done)[ \t]*\([ \t]*\)/u

/**
 * 判断 Python 源码是否属于“小海龟”代码，以及它是否已经自己保持窗口。
 * 未调用 done()/mainloop() 的 turtle 脚本在普通 Python 里会立刻退出、窗口一闪而过；
 * CraftC Python 会在运行末尾自动调用 turtle.done()，让绘图窗口自动打开并保持。
 */
export function inspectTurtleScript(source: string): TurtleScriptInfo {
  const code = source.replace(/\r\n/g, '\n')
  const isTurtle = TURTLE_IMPORT.test(code) || TURTLE_USAGE.test(code)
  if (!isTurtle) return { isTurtle: false, autoOpensWindow: true }
  // 去掉注释行，避免注释里提到 done() 造成误判。
  const withoutComments = code
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')
  const autoOpensWindow = TURTLE_KEEP_OPEN.test(withoutComments)
  return { isTurtle: true, autoOpensWindow }
}

// 运行 turtle 脚本且源码没有自行保持窗口时，用 runpy 执行后在同一个进程内调用 turtle.done()。
const TURTLE_AUTO_OPEN_WRAPPER = [
  'import runpy, sys',
  'target = sys.argv[1]',
  'sys.argv = [target]',
  'try:',
  '    runpy.run_path(target, run_name="__main__")',
  'except SystemExit:',
  '    pass',
  'try:',
  '    import turtle',
  '    turtle.done()',
  'except Exception:',
  '    pass',
].join('\n')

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
    // 内置 CPython 附带 Tcl/Tk 运行时（turtle / tkinter），显式指向 tcl8.6 / tk8.6。
    const runtimeDir = path.dirname(this.runtime.executable)
    const tclRoot = path.join(runtimeDir, 'tcl')
    const tclLibrary = path.join(tclRoot, 'tcl8.6')
    const tkLibrary = path.join(tclRoot, 'tk8.6')
    const env: NodeJS.ProcessEnv = {}
    if (existsSync(tclLibrary)) env.TCL_LIBRARY = tclLibrary
    if (existsSync(tkLibrary)) env.TK_LIBRARY = tkLibrary

    let turtleAutoOpen = false
    if (context.mode !== 'repl') {
      try {
        const source = await fs.readFile(context.filePath, 'utf8')
        const turtle = inspectTurtleScript(source)
        turtleAutoOpen = turtle.isTurtle && !turtle.autoOpensWindow
      } catch {
        turtleAutoOpen = false
      }
    }
    if (turtleAutoOpen) {
      output(
        'stdout',
        '检测到小海龟代码：已自动打开绘图窗口，关闭窗口即可结束运行。\n',
      )
    }

    const args = turtleAutoOpen
      ? [...this.baseArgs(), '-u', '-c', TURTLE_AUTO_OPEN_WRAPPER, context.filePath]
      : [
          ...this.baseArgs(),
          ...(context.mode === 'repl' ? ['-i'] : []),
          '-u',
          context.filePath,
        ]
    const running = startProcess(
      this.runtime.executable,
      args,
      {
        cwd: context.root,
        env,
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
