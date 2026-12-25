// 主进程调试会话控制器（v0.4.0 调试器 M1）。
// 仅支持 C/C++（gdb）。采用纯附加设计：不修改 RunCoordinator/引擎，
// 调试编译复用 NativeCEngine 已有的 -g -O0，使用独立 build 子目录避免与运行冲突。
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import type {
  Breakpoint,
  DebugEvent,
  DebugLanguage,
  DebugStatus,
  MiParsed,
  StackFrame,
  VariableObject,
} from '../../shared/debug-types'
import {
  asTuple,
  getArray,
  getNum,
  getRecordTuple,
  getStr,
  parseMiLine,
} from './GdbMiParser'
import { ProjectService } from './ProjectService'
import { RuntimeRegistry } from './RuntimeRegistry'
import { runtimeRoots } from './RuntimeLayout'
import { resolveOnPath } from './ProcessRunner'
import { NativeCEngine } from './engines/NativeCEngine'
import type { CompileResult, EngineContext } from './engines/LanguageEngine'
import { PRODUCT, productAllowsLanguage } from '../../shared/product'

interface PendingCommand {
  resolve: (parsed: MiParsed) => void
  reject: (error: Error) => void
}

export interface DebugStartRequest {
  root: string
  relativePath: string
  breakpoints: Array<{
    relativePath: string
    line: number
    enabled: boolean
  }>
}

export class DebugService {
  private gdb: ChildProcessWithoutNullStreams | null = null
  private status: DebugStatus = 'idle'
  private token = 1
  private readonly pending = new Map<number, PendingCommand>()
  private readonly breakpoints = new Map<number, Breakpoint>()
  private nextBkptId = 1
  private buffer = ''
  private currentExecutable: string | null = null

  constructor(
    private readonly runtimes: RuntimeRegistry,
    private readonly resourcesPath: string,
    private readonly appPath: string,
    private readonly emit: (event: DebugEvent) => void,
  ) {}

  getStatus(): DebugStatus {
    return this.status
  }

  private setStatus(status: DebugStatus, message?: string): void {
    this.status = status
    this.emit({ type: 'status', status, message })
  }

  private async locateGdb(): Promise<string | null> {
    const roots = runtimeRoots(this.resourcesPath, this.appPath)
    for (const root of roots) {
      const candidate = path.join(root, 'mingw64', 'w64devkit', 'bin', 'gdb.exe')
      try {
        if ((await fs.stat(candidate)).isFile()) return candidate
      } catch {
        // 继续尝试下一个根。
      }
    }
    return resolveOnPath('gdb.exe', process.cwd())
  }

  /** 复用 NativeCEngine 编译出带符号的可执行文件（独立 debug 目录）。 */
  private async compileDebug(
    project: ProjectService,
    language: DebugLanguage,
    relativePath: string,
    filePath: string,
  ): Promise<CompileResult> {
    const runtime = await this.runtimes.get(language)
    if (!runtime.available) throw new Error(runtime.detail)
    const buildPath = path.join(
      project.root,
      '.craftc',
      'build',
      `debug-${language}`,
    )
    await fs.rm(buildPath, { recursive: true, force: true })
    await fs.mkdir(buildPath, { recursive: true })
    const context: EngineContext = {
      root: project.root,
      relativePath,
      filePath,
      buildPath,
      mode: 'run',
    }
    const engine = new NativeCEngine(
      language,
      runtime,
      language === 'c' ? 'c17' : 'c++17',
    )
    return engine.compile(
      context,
      (stream, data) =>
        this.emit({ type: stream === 'stderr' ? 'error' : 'console', data }),
      new AbortController().signal,
    )
  }

  async start(request: DebugStartRequest): Promise<void> {
    this.stopGdb()
    this.breakpoints.clear()
    this.nextBkptId = 1
    this.setStatus('starting', '正在准备调试构建…')

    const ext = path.extname(request.relativePath).toLowerCase()
    const language: DebugLanguage = ext === '.cpp' || ext === '.cc' || ext === '.cxx' ? 'cpp' : 'c'
    if (!productAllowsLanguage(language)) {
      throw new Error(
        `${PRODUCT?.productName ?? '当前版本'} 不支持调试该语言，请使用 C 或 C++ 专属版。`,
      )
    }
    const project = new ProjectService(request.root)
    const filePath = project.resolve(request.relativePath)

    const compiled = await this.compileDebug(
      project,
      language,
      request.relativePath,
      filePath,
    )
    if (!compiled.success || !compiled.executable) {
      this.setStatus('error', '编译失败，无法开始调试。')
      this.emit({ type: 'error', message: '编译失败，无法开始调试。' })
      return
    }
    this.currentExecutable = compiled.executable

    const gdbPath = await this.locateGdb()
    if (!gdbPath) {
      this.setStatus('error', '未找到内置 gdb.exe，无法调试。')
      this.emit({ type: 'error', message: '未找到内置 gdb.exe。' })
      return
    }

    this.spawnGdb(gdbPath, project.root)
    this.setStatus('ready', '调试器已就绪，正在装载符号…')

    await this.sendCommand(`-file-exec-and-symbols ${quoteMi(compiled.executable)}`)

    // 先设断点，避免错过 main。
    const registered: Breakpoint[] = []
    for (const bp of request.breakpoints) {
      const record = this.createBreakpointRecord(
        bp.relativePath,
        bp.line,
        project,
      )
      if (!bp.enabled) {
        record.verified = false
        this.breakpoints.set(record.id, record)
        this.emit({ type: 'breakpoint', breakpoint: record })
        registered.push(record)
        continue
      }
      const result = await this.sendCommand(
        `-break-insert ${quoteMi(`${record.file}:${record.line}`)}`,
      )
      const bkpt =
        result.kind === 'result'
          ? getRecordTuple(result.values, 'bkpt')
          : null
      if (bkpt) {
        record.verified = true
        record.id = getNum(bkpt, 'number') ?? record.id
        this.breakpoints.set(record.id, record)
      } else {
        record.verified = false
      }
      this.emit({ type: 'breakpoint', breakpoint: record })
      registered.push(record)
    }

    this.setStatus('running', '程序启动中…')
    await this.sendCommand('-exec-run')
  }

  private createBreakpointRecord(
    relativePath: string,
    line: number,
    project: ProjectService,
  ): Breakpoint {
    const id = this.nextBkptId++
    const fullName = project.resolve(relativePath).replaceAll('\\', '/')
    return {
      id,
      file: fullName,
      relativePath: relativePath.replaceAll('\\', '/'),
      line,
      enabled: true,
      verified: false,
    }
  }

  private spawnGdb(gdbPath: string, cwd: string): void {
    this.gdb = spawn(
      gdbPath,
      ['--interpreter=mi2', '--quiet', '-nx'],
      {
        cwd,
        windowsHide: true,
        stdio: 'pipe',
        env: {
          ...process.env,
          LANG: 'zh_CN.UTF-8',
          LC_ALL: 'zh_CN.UTF-8',
        },
      },
    )
    this.buffer = ''
    this.gdb.stdout.on('data', (chunk: Buffer) => this.onStdout(chunk.toString('utf8')))
    this.gdb.stderr.on('data', (chunk: Buffer) =>
      this.emit({ type: 'console', data: chunk.toString('utf8') }),
    )
    this.gdb.once('close', (code) => {
      this.setStatus('exited', `调试会话结束（code=${code}）。`)
      this.rejectAllPending(new Error('调试会话已结束。'))
      this.gdb = null
    })
    this.gdb.once('error', (error) => {
      this.setStatus('error', error.message)
      this.emit({ type: 'error', message: error.message })
    })
  }

  private onStdout(text: string): void {
    this.buffer += text.replace(/\r/g, '')
    let idx: number
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx)
      this.buffer = this.buffer.slice(idx + 1)
      if (line.trim().length === 0) continue
      this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    const parsed = parseMiLine(line)
    if (!parsed) {
      // 未标记的控制输出；过滤 gdb 提示符噪声，其余转发到调试控制台。
      if (!/^\(gdb\)\s*$/.test(line.trim())) {
        this.emit({ type: 'console', data: `${line}\n` })
      }
      return
    }

    if (parsed.kind === 'result') {
      if (parsed.token !== null && this.pending.has(parsed.token)) {
        const waiter = this.pending.get(parsed.token)!
        this.pending.delete(parsed.token)
        if (parsed.cls === 'error') {
          waiter.reject(new Error(parsed.errorMessage ?? '命令失败'))
        } else {
          waiter.resolve(parsed)
        }
      }
      return
    }

    if (parsed.kind === 'stream') {
      this.emit({
        type: parsed.stream === 'log' ? 'error' : 'console',
        data: parsed.payload,
      })
      return
    }

    // 异步记录：stopped / running / breakpoint-modified 等。
    if (parsed.cls === 'stopped') {
      const reason = getStr(parsed.values, 'reason')
      const frameTuple = getRecordTuple(parsed.values, 'frame')
      const frame = frameTuple ? this.mapFrame(frameTuple) : null
      const exitCode = getNum(parsed.values, 'exit-code')
      if (reason === 'exited-normally' || reason === 'exited') {
        this.setStatus('exited', '程序已正常结束。')
        this.emit({ type: 'exited', exitCode, reason })
      } else if (reason === 'signal-received' && getStr(parsed.values, 'signal-name') === 'SIGSEGV') {
        this.setStatus('paused', '程序崩溃（SIGSEGV）。')
        this.emit({ type: 'error', message: '程序发生段错误（SIGSEGV）。', frame, reason })
      } else {
        this.setStatus('paused', describeStop(reason))
        this.emit({ type: 'stopped', reason, frame })
      }
      return
    }
    if (parsed.cls === 'running') {
      this.setStatus('running')
      this.emit({ type: 'running' })
      return
    }
    // 其它异步事件透传到控制台，便于观察。
    this.emit({ type: 'console', data: `${parsed.kind}:${parsed.cls}\n` })
  }

  private mapFrame(tuple: ReturnType<typeof getRecordTuple>): StackFrame | null {
    if (!tuple) return null
    const file = getStr(tuple, 'fullname') ?? getStr(tuple, 'file') ?? ''
    return {
      level: getNum(tuple, 'level') ?? 0,
      func: getStr(tuple, 'func') ?? '',
      file: file.replaceAll('\\', '/'),
      line: getNum(tuple, 'line') ?? 0,
    }
  }

  private sendCommand(command: string, timeoutMs = 20000): Promise<MiParsed> {
    return new Promise<MiParsed>((resolve, reject) => {
      if (!this.gdb || !this.gdb.stdin.writable) {
        reject(new Error('调试器未运行。'))
        return
      }
      const token = this.token++
      this.pending.set(token, {
        resolve,
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
      const timer = setTimeout(() => {
        if (this.pending.has(token)) {
          this.pending.delete(token)
          reject(new Error(`命令超时：${command}`))
        }
      }, timeoutMs)
      this.gdb.stdin.write(`${token}${command}\n`)
    })
  }

  private rejectAllPending(error: Error): void {
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
  }

  // ---- 对外控制 API ----

  async continue(): Promise<void> {
    if (this.status !== 'paused') throw new Error('当前未处于暂停状态。')
    await this.sendCommand('-exec-continue')
  }

  async next(): Promise<void> {
    if (this.status !== 'paused') throw new Error('当前未处于暂停状态。')
    await this.sendCommand('-exec-next')
  }

  async step(): Promise<void> {
    if (this.status !== 'paused') throw new Error('当前未处于暂停状态。')
    await this.sendCommand('-exec-step')
  }

  async finish(): Promise<void> {
    if (this.status !== 'paused') throw new Error('当前未处于暂停状态。')
    await this.sendCommand('-exec-finish')
  }

  async setBreakpoint(
    root: string,
    relativePath: string,
    line: number,
  ): Promise<Breakpoint> {
    const project = new ProjectService(root)
    const record = this.createBreakpointRecord(relativePath, line, project)
    if (this.gdb && this.status !== 'idle') {
      const result = await this.sendCommand(
        `-break-insert ${quoteMi(`${record.file}:${record.line}`)}`,
      )
      const bkpt =
        result.kind === 'result' ? getRecordTuple(result.values, 'bkpt') : null
      if (bkpt) {
        record.verified = true
        record.id = getNum(bkpt, 'number') ?? record.id
      }
    }
    this.breakpoints.set(record.id, record)
    this.emit({ type: 'breakpoint', breakpoint: record })
    return record
  }

  async removeBreakpoint(id: number): Promise<void> {
    const record = this.breakpoints.get(id)
    if (!record) return
    if (this.gdb && record.verified) {
      await this.sendCommand(`-break-delete ${record.id}`).catch(() => undefined)
    }
    this.breakpoints.delete(id)
  }

  async listThreads(): Promise<string> {
    const result = await this.sendCommand('-thread-info')
    return JSON.stringify(result)
  }

  async backtrace(): Promise<StackFrame[]> {
    const result = await this.sendCommand('-stack-list-frames')
    if (result.kind !== 'result') return []
    const frames = getArray(result.values, 'stack') ?? []
    const out: StackFrame[] = []
    for (const entry of frames) {
      // entry 形态为 tuple [{name:'frame', value: {...}}]
      const tuple = asTuple(entry)
      const frame = tuple ? getRecordTuple(tuple, 'frame') : null
      if (frame) out.push(this.mapFrame(frame) ?? { level: out.length, func: '', file: '', line: 0 })
    }
    return out
  }

  async listLocalVariables(): Promise<VariableObject[]> {
    const result = await this.sendCommand('-stack-list-variables --simple-values')
    if (result.kind !== 'result') return []
    const variables = getArray(result.values, 'variables') ?? []
    const out: VariableObject[] = []
    for (const entry of variables) {
      const tuple = asTuple(entry)
      if (!tuple) continue
      const name = getStr(tuple, 'name')
      const value = getStr(tuple, 'value')
      const type = getStr(tuple, 'type')
      if (name !== undefined) {
        out.push({ name, value: value ?? '', type: type ?? '', numChildren: 0 })
      }
    }
    return out
  }

  async evaluate(expression: string): Promise<string> {
    const result = await this.sendCommand(
      `-data-evaluate-expression ${quoteMi(expression)}`,
    )
    if (result.kind === 'result') return getStr(result.values, 'value') ?? ''
    return ''
  }

  async sendRaw(command: string): Promise<MiParsed> {
    return this.sendCommand(command, 8000)
  }

  stop(): void {
    this.stopGdb()
    this.setStatus('idle', '调试已停止。')
  }

  private stopGdb(): void {
    if (this.gdb) {
      this.rejectAllPending(new Error('调试已停止。'))
      try {
        this.gdb.stdin.end('-gdb-exit\n')
      } catch {
        // stdin 可能已关闭。
      }
      const child = this.gdb
      setTimeout(() => {
        if (child && !child.killed) child.kill('SIGKILL')
      }, 500).unref()
      this.gdb = null
    }
    this.currentExecutable = null
  }

  stopAll(): void {
    this.stopGdb()
    this.status = 'idle'
  }
}

function quoteMi(value: string): string {
  return `"${value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')}"`
}

function describeStop(reason?: string): string {
  switch (reason) {
    case 'breakpoint-hit':
      return '命中断点'
    case 'end-stepping-range':
      return '单步完成'
    case 'function-finished':
      return '函数返回'
    default:
      return `已暂停${reason ? `（${reason}）` : ''}`
  }
}
