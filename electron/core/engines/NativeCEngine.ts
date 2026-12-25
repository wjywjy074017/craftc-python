import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { LanguageId, RuntimeInfo } from '../../../shared/types'
import { runCommand, startProcess } from '../ProcessRunner'
import {
  selectNativeSources,
  writeArgumentFile,
} from '../SourceDiscovery'
import {
  safeBuildName,
  type CompileResult,
  type EngineContext,
  type EngineOutput,
  type LanguageEngine,
  type RunningEngineProcess,
} from './LanguageEngine'

export class NativeCEngine implements LanguageEngine {
  constructor(
    readonly language: Extract<LanguageId, 'c' | 'cpp'>,
    readonly runtime: RuntimeInfo,
    private readonly std: 'c17' | 'c++17',
  ) {}

  async compile(
    context: EngineContext,
    output: EngineOutput,
    signal: AbortSignal,
  ): Promise<CompileResult> {
    if (!this.runtime.available || !this.runtime.executable) {
      throw new Error(this.runtime.detail)
    }
    const startedAt = Date.now()
    await fs.mkdir(context.buildPath, { recursive: true })
    const executable = path.join(
      context.buildPath,
      `${safeBuildName(path.basename(context.relativePath, path.extname(context.relativePath)))}.exe`,
    )
    const sources = await selectNativeSources(
      context.root,
      context.filePath,
      this.language === 'c'
        ? ['.c']
        : ['.cpp', '.cc', '.cxx', '.c'],
    )
    const argumentFile = await writeArgumentFile(
      path.join(context.buildPath, 'sources.rsp'),
      sources,
    )
    const includeDirectories = [context.root, path.join(context.root, 'include')]
    const existingIncludes: string[] = []
    for (const includeDirectory of includeDirectories) {
      try {
        if ((await fs.stat(includeDirectory)).isDirectory()) {
          existingIncludes.push(`-I${includeDirectory}`)
        }
      } catch {
        // 可选目录不存在时忽略。
      }
    }
    const args = [
      `-std=${this.std}`,
      '-O0',
      '-g',
      '-finput-charset=UTF-8',
      '-fexec-charset=UTF-8',
      ...existingIncludes,
      `@${argumentFile}`,
      '-o',
      executable,
    ]
    const result = await runCommand(this.runtime.executable, args, {
      cwd: context.root,
      timeoutMs: 120_000,
      signal,
      onOutput: output,
      env: {
        LANG: 'zh_CN.UTF-8',
        LC_ALL: 'zh_CN.UTF-8',
      },
    })
    let generated = false
    try {
      const stats = await fs.stat(executable)
      generated = stats.isFile() && stats.size > 0
    } catch {
      generated = false
    }
    return {
      success: result.exitCode === 0 && generated,
      executable: result.exitCode === 0 && generated ? executable : null,
      mainClass: null,
      output:
        `${result.stdout}${result.stderr}` +
        (result.exitCode === 0 && !generated
          ? '\n编译器未生成新的可执行文件。'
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
    if (!compiled.success || !compiled.executable) {
      throw new Error('编译失败，无法运行。')
    }
    let stopped = false
    const running = startProcess(compiled.executable, [], {
      cwd: context.root,
      onOutput: output,
      onExit: () => undefined,
      onError: (error) => output('stderr', `${error.message}\n`),
      env: {
        LANG: 'zh_CN.UTF-8',
        LC_ALL: 'zh_CN.UTF-8',
      },
    })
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
