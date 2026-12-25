import { promises as fs } from 'node:fs'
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

interface JavaSourceIdentity {
  packageName: string
  className: string
}

function inspectJavaSource(source: string, filePath: string): JavaSourceIdentity {
  const packageName =
    source.match(/^\s*package\s+([A-Za-z_][\w.]*)\s*;/m)?.[1] ?? ''
  const publicClass =
    source.match(/\bpublic\s+(?:final\s+|abstract\s+)?class\s+([A-Za-z_]\w*)/)
      ?.[1] ?? ''
  const anyClass =
    source.match(/\bclass\s+([A-Za-z_]\w*)/)?.[1] ?? ''
  const className =
    publicClass ||
    anyClass ||
    path.basename(filePath, path.extname(filePath))
  return {
    packageName,
    className: packageName ? `${packageName}.${className}` : className,
  }
}

export class JavaEngine implements LanguageEngine {
  readonly language = 'java' as const

  constructor(readonly runtime: RuntimeInfo) {}

  async compile(
    context: EngineContext,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<CompileResult> {
    if (!this.runtime.available || !this.runtime.executable) {
      throw new Error(this.runtime.detail)
    }
    const source = await fs.readFile(context.filePath, 'utf8')
    const identity = inspectJavaSource(source, context.filePath)
    const hasMain = /\bstatic\s+void\s+main\s*\(/.test(source)
    await fs.mkdir(context.buildPath, { recursive: true })
    const javacPath =
      this.runtime.compilerExecutable ||
      path.join(path.dirname(this.runtime.executable), 'javac.exe')
    const startedAt = Date.now()
    const result = await runCommand(
      javacPath,
      [
        '-encoding',
        'UTF-8',
        '-d',
        context.buildPath,
        '-sourcepath',
        context.root,
        context.filePath,
      ],
      {
        cwd: context.root,
        timeoutMs: 120_000,
        signal,
        onOutput: output,
      },
    )
    const packagePath = identity.packageName
      ? identity.packageName.replaceAll('.', path.sep)
      : ''
    const simpleClassName =
      identity.className.split('.').at(-1) ?? identity.className
    const classFile = path.join(
      context.buildPath,
      packagePath,
      `${simpleClassName}.class`,
    )
    let generated = false
    try {
      generated = (await fs.stat(classFile)).isFile()
    } catch {
      generated = false
    }
    return {
      success: result.exitCode === 0 && generated && hasMain,
      executable:
        result.exitCode === 0 && generated ? context.buildPath : null,
      mainClass:
        result.exitCode === 0 && generated && hasMain
          ? identity.className
          : null,
      output:
        `${result.stdout}${result.stderr}` +
        (result.exitCode === 0 && !generated
          ? '\njavac 未生成新的主类文件。'
          : result.exitCode === 0 && !hasMain
            ? '\n当前 Java 文件没有可运行的 main 方法。'
            : ''),
      durationMs: Date.now() - startedAt,
    }
  }

  async run(
    context: EngineContext,
    compiled: CompileResult,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<RunningEngineProcess> {
    if (!compiled.success || !compiled.executable || !compiled.mainClass) {
      throw new Error('Java 编译失败或未找到主类。')
    }
    let stopped = false
    const running = startProcess(
      this.runtime.executable,
      [
        '-Dfile.encoding=UTF-8',
        '-Dstdout.encoding=UTF-8',
        '-Dstderr.encoding=UTF-8',
        '-cp',
        compiled.executable,
        compiled.mainClass,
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
