import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  LanguageId,
  RuntimeInfo,
  RuntimeOverrides,
} from '../../shared/types'
import {
  commandVersion,
  resolveOnPath,
  runCommand,
} from './ProcessRunner'
import { runtimeRoots } from './RuntimeLayout'
import { productAllowedLanguages } from '../../shared/product'

interface RuntimeDefinition {
  language: LanguageId
  displayName: string
  command: string | null
  args: string[]
  versionArgs: string[]
  detail: string
}

async function isFile(target: string | null | undefined): Promise<boolean> {
  if (!target) return false
  try {
    return (await fs.stat(target)).isFile()
  } catch {
    return false
  }
}

async function firstFile(
  candidates: Array<string | null | undefined>,
): Promise<string | null> {
  for (const candidate of candidates) {
    if (await isFile(candidate)) return path.resolve(candidate!)
  }
  return null
}

function javaHomeBin(): string | null {
  return process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, 'bin')
    : null
}

export class RuntimeRegistry {
  private overrides: RuntimeOverrides = {}
  private cache: RuntimeInfo[] | null = null
  private readonly commandCwd: string

  constructor(
    private readonly appPath: string,
    private readonly resourcesPath: string,
  ) {
    // 打包后 appPath 指向 app.asar（文件而非目录），不能作为子进程 cwd。
    this.commandCwd = path.resolve(resourcesPath)
  }

  setOverrides(overrides: RuntimeOverrides): void {
    this.overrides = { ...overrides }
    this.cache = null
  }

  async list(force = false): Promise<RuntimeInfo[]> {
    const allowed = productAllowedLanguages()
    if (!force && this.cache) {
      const missing = this.cache.filter((runtime) => !runtime.available)
      if (missing.length === 0) return this.cache
      const refreshed = await Promise.all(
        missing.map((runtime) => this.detect(runtime.language)),
      )
      this.cache = this.cache.map(
        (runtime) =>
          refreshed.find((item) => item.language === runtime.language) ??
          runtime,
      )
      return this.cache
    }
    this.cache = await Promise.all(allowed.map((language) => this.detect(language)))
    return this.cache
  }

  private detect(language: LanguageId): Promise<RuntimeInfo> {
    switch (language) {
      case 'c':
        return this.detectC()
      case 'cpp':
        return this.detectCpp()
      case 'java':
        return this.detectJava()
      case 'python':
        return this.detectPython()
    }
  }

  async get(language: LanguageId): Promise<RuntimeInfo> {
    const all = await this.list()
    const runtime = all.find((item) => item.language === language)
    if (!runtime) {
      throw new Error(
        productAllowedLanguages().includes(language)
          ? `未注册 ${language} 运行时。`
          : `当前版本不包含 ${language} 运行时，请安装对应的专属版本。`,
      )
    }
    return runtime
  }

  private async locate(
    override: string | undefined,
    commandName: string,
    absoluteCandidates: Array<string | null | undefined>,
  ): Promise<string | null> {
    const direct = await firstFile([override, ...absoluteCandidates])
    if (direct) return direct
    return resolveOnPath(commandName, this.commandCwd)
  }

  private async fromDefinition(
    definition: RuntimeDefinition,
  ): Promise<RuntimeInfo> {
    if (!definition.command) {
      return {
        language: definition.language,
        displayName: definition.displayName,
        available: false,
        version: '',
        executable: '',
        detail: definition.detail,
      }
    }
    const version = await commandVersion(
      definition.command,
      definition.versionArgs,
      this.commandCwd,
    )
    return {
      language: definition.language,
      displayName: definition.displayName,
      available: version !== null,
      version: version ?? '',
      executable: definition.command,
      detail:
        version === null
          ? `${definition.displayName} 未检测到。${definition.detail}`
          : `${definition.displayName} 已就绪。`,
    }
  }

  private async detectC(): Promise<RuntimeInfo> {
    const roots = runtimeRoots(this.resourcesPath, this.appPath)
    const command =
      (await firstFile([
        this.overrides.gcc,
        process.env.CRAFTC_GCC,
        ...roots.map((root) =>
          path.join(root, 'mingw64', 'w64devkit', 'bin', 'gcc.exe'),
        ),
      ])) ??
      (await resolveOnPath('gcc.exe', this.commandCwd)) ??
      (await resolveOnPath('gcc', this.commandCwd))
    return this.fromDefinition({
      language: 'c',
      displayName: 'MinGW-w64 GCC',
      command,
      args: [],
      versionArgs: ['--version'],
      detail: '请在设置中指定 gcc.exe，或安装 MinGW-w64。',
    })
  }

  private async detectCpp(): Promise<RuntimeInfo> {
    const roots = runtimeRoots(this.resourcesPath, this.appPath)
    const command =
      (await firstFile([
        this.overrides.gpp,
        process.env.CRAFTC_GPP,
        ...roots.map((root) =>
          path.join(root, 'mingw64', 'w64devkit', 'bin', 'g++.exe'),
        ),
      ])) ??
      (await resolveOnPath('g++.exe', this.commandCwd)) ??
      (await resolveOnPath('g++', this.commandCwd))
    return this.fromDefinition({
      language: 'cpp',
      displayName: 'MinGW-w64 G++',
      command,
      args: [],
      versionArgs: ['--version'],
      detail: '请在设置中指定 g++.exe，或安装 MinGW-w64。',
    })
  }

  private async detectJava(): Promise<RuntimeInfo> {
    const javaHome = javaHomeBin()
    const bundledJavaHomeCandidates = runtimeRoots(
      this.resourcesPath,
      this.appPath,
    ).map((root) => path.join(root, 'jdk'))
    const javac = await firstFile([
      this.overrides.javac,
      process.env.CRAFTC_JAVAC,
      javaHome ? path.join(javaHome, 'javac.exe') : null,
      ...bundledJavaHomeCandidates.map((root) => path.join(root, 'bin', 'javac.exe')),
    ])
    const java = await firstFile([
      this.overrides.java,
      process.env.CRAFTC_JAVA,
      javaHome ? path.join(javaHome, 'java.exe') : null,
      ...bundledJavaHomeCandidates.map((root) => path.join(root, 'bin', 'java.exe')),
    ])
    if (!javac || !java) {
      return {
        language: 'java',
        displayName: 'OpenJDK',
        available: false,
        version: '',
        executable: '',
        detail: 'Java 编译需要同时配置 javac.exe 和 java.exe。',
      }
    }
    const version = await commandVersion(java, ['-version'], this.commandCwd)
    const javacVersion = await commandVersion(javac, ['-version'], this.commandCwd)
    const available = version !== null && javacVersion !== null
    return {
      language: 'java',
      displayName: 'OpenJDK',
      available,
      version: version ?? javacVersion ?? '',
      executable: java,
      compilerExecutable: javac,
      detail: available ? 'OpenJDK 已就绪。' : 'JDK 安装不完整或无法启动。',
    }
  }

  private async detectPython(): Promise<RuntimeInfo> {
    const bundledCandidates = [
      ...runtimeRoots(this.resourcesPath, this.appPath).map((root) =>
        path.join(root, 'python', 'python.exe'),
      ),
      path.join(this.appPath, 'vendor', 'python', 'python.exe'),
    ]
    let command = await firstFile([
      this.overrides.python,
      process.env.CRAFTC_PYTHON,
      ...bundledCandidates,
    ])
    if (!command) {
      command = await resolveOnPath('python.exe', this.commandCwd)
    }
    if (!command) {
      command = await resolveOnPath('python3.exe', this.commandCwd)
    }

    if (!command) {
      const launcher = await resolveOnPath('py.exe', this.commandCwd)
      if (launcher) {
        const result = await runCommand(launcher, ['-3', '-c', 'import sys; print(sys.version)'], {
          cwd: this.commandCwd,
          timeoutMs: 12_000,
          direct: true,
        }).catch(() => null)
        if (result?.exitCode === 0) {
          return {
            language: 'python',
            displayName: 'CPython',
            available: true,
            version: result.stdout.trim().split(/\r?\n/)[0] ?? '',
            executable: launcher,
            detail: '通过 Windows Python Launcher 使用 CPython。',
          }
        }
      }
    }

    return this.fromDefinition({
      language: 'python',
      displayName: 'CPython',
      command,
      args: [],
      versionArgs: ['--version'],
      detail: '请指定 python.exe，或安装内嵌 CPython。',
    })
  }
}
