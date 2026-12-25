import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  unlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import path from 'node:path'
import * as nodePty from 'node-pty'
import os from 'node:os'
import type { RunEvent } from '../../shared/types'
import { EncodingDecoder, decodeCompleteBuffer } from './EncodingDecoder'
import { currentArchitecture } from './RuntimeLayout'

export interface CommandResult {
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  durationMs: number
}

export interface RunningProcess {
  sessionId: string
  exit: Promise<{ exitCode: number | null; signal: string | null }>
  stop: () => void
  write: (input: string) => boolean
  resize: (cols: number, rows: number) => void
}

export type OutputListener = (event: RunEvent) => void

const DEFAULT_COMPILE_TIMEOUT_MS = 120_000
const DEFAULT_RUN_TIMEOUT_MS = 10 * 60_000

function quoteForCmd(value: string): string {
  const escaped = value
    .replaceAll('%', '^%')
    .replaceAll('!', '^!')
    .replaceAll('^', '^^')
  return `"${escaped}"`
}

export function buildWindowsCommandLine(
  command: string,
  args: readonly string[],
): string {
  return [
    'chcp 65001>nul',
    [quoteForCmd(command), ...args.map(quoteForCmd)].join(' '),
  ].join(' && ')
}

function quoteForBatch(value: string): string {
  return `"${value.replaceAll('%', '%%')}"`
}

function quoteWindowsArgument(value: string): string {
  if (!/[\s"]/u.test(value)) return value
  let quoted = '"'
  let backslashes = 0
  for (const character of value) {
    if (character === '\\') {
      backslashes += 1
      continue
    }
    if (character === '"') {
      quoted += '\\'.repeat(backslashes * 2 + 1)
      quoted += '"'
      backslashes = 0
      continue
    }
    quoted += '\\'.repeat(backslashes)
    backslashes = 0
    quoted += character
  }
  quoted += '\\'.repeat(backslashes * 2)
  return `${quoted}"`
}

export function buildWindowsProcessCommandLine(
  command: string,
  args: readonly string[],
): string {
  return [command, ...args].map(quoteWindowsArgument).join(' ')
}

function createPtyLauncher(
  command: string,
  args: readonly string[],
): { path: string; cleanup: () => void } {
  const launcherDirectory = path.join(os.tmpdir(), 'craftc-pro-pty')
  mkdirSync(launcherDirectory, { recursive: true })
  const launcherPath = path.join(
    launcherDirectory,
    `launch-${randomUUID()}.cmd`,
  )
  const commandLine = [command, ...args]
    .map(quoteForBatch)
    .join(' ')
  writeFileSync(
    launcherPath,
    `@echo off\r\nchcp 65001>nul\r\ncall ${commandLine}\r\n`,
    'utf8',
  )
  return {
    path: launcherPath,
    cleanup: () => {
      try {
        unlinkSync(launcherPath)
      } catch {
        // 启动器可能已经被清理。
      }
    },
  }
}

function findNativePtyLauncher(): string | null {
  const architecture = currentArchitecture()
  const candidates = [
    process.resourcesPath
      ? path.join(
          process.resourcesPath,
          'runtime',
          architecture,
          'launcher',
          'craftc_pty_launcher.exe',
        )
      : null,
    process.resourcesPath
      ? path.join(
          process.resourcesPath,
          'runtime',
          'launcher',
          'craftc_pty_launcher.exe',
        )
      : null,
    path.resolve(
      process.cwd(),
      'runtime',
      architecture,
      'launcher',
      'craftc_pty_launcher.exe',
    ),
    path.resolve(
      process.cwd(),
      'runtime',
      'launcher',
      'craftc_pty_launcher.exe',
    ),
  ]
  return candidates.find(
    (candidate): candidate is string =>
      Boolean(candidate && existsSync(candidate)),
  ) ?? null
}

function spawnForPlatform(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  direct = false,
): ChildProcessWithoutNullStreams {
  if (process.platform === 'win32' && !direct) {
    return spawn(
      'cmd.exe',
      ['/d', '/s', '/v:off', '/c', buildWindowsCommandLine(command, args)],
      {
        cwd,
        env,
        windowsHide: true,
        // 命令串已经完成逐参数转义，避免 Node 再插入 cmd.exe 不认识的
        // 反斜杠转义（例如把真实双引号变成 \"）。
        windowsVerbatimArguments: true,
        stdio: 'pipe',
      },
    )
  }
  return spawn(command, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: 'pipe',
  })
}

export function terminateProcessTree(child: ChildProcessWithoutNullStreams): void {
  if (!child.pid || child.killed) return
  if (process.platform === 'win32') {
    execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
    }, () => undefined)
    return
  }
  child.kill('SIGTERM')
  setTimeout(() => {
    if (!child.killed) child.kill('SIGKILL')
  }, 800).unref()
}

function terminatePidTree(pid: number): void {
  if (!pid) return
  if (process.platform === 'win32') {
    execFile(
      'taskkill.exe',
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true },
      () => undefined,
    )
    return
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    // 进程可能已经退出。
  }
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: {
    cwd: string
    env?: NodeJS.ProcessEnv
    timeoutMs?: number
    direct?: boolean
    onOutput?: (stream: 'stdout' | 'stderr', text: string) => void
    signal?: AbortSignal
    onSpawn?: (child: ChildProcessWithoutNullStreams) => void
  },
): Promise<CommandResult> {
  const startedAt = Date.now()
  const stdoutDecoder = new EncodingDecoder()
  const stderrDecoder = new EncodingDecoder()
  let stdout = ''
  let stderr = ''
  let timedOut = false

  const child = spawnForPlatform(
    command,
    args,
    options.cwd,
    {
      ...process.env,
      ...options.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    },
    options.direct === true,
  )
  options.onSpawn?.(child)
  if (options.signal?.aborted) {
    terminateProcessTree(child)
  }
  const abortHandler = () => terminateProcessTree(child)
  options.signal?.addEventListener('abort', abortHandler, { once: true })

  const append = (stream: 'stdout' | 'stderr', text: string) => {
    if (!text) return
    if (stream === 'stdout') stdout += text
    else stderr += text
    options.onOutput?.(stream, text)
  }

  child.stdout.on('data', (chunk: Buffer) => {
    append('stdout', stdoutDecoder.push(chunk))
  })
  child.stderr.on('data', (chunk: Buffer) => {
    append('stderr', stderrDecoder.push(chunk))
  })

  const timeout = setTimeout(() => {
    timedOut = true
    terminateProcessTree(child)
  }, options.timeoutMs ?? DEFAULT_COMPILE_TIMEOUT_MS)

  const result = await new Promise<CommandResult>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (exitCode, signal) => {
      options.signal?.removeEventListener('abort', abortHandler)
      clearTimeout(timeout)
      append('stdout', stdoutDecoder.flush())
      append('stderr', stderrDecoder.flush())
      resolve({
        exitCode: timedOut ? 124 : options.signal?.aborted ? 130 : exitCode,
        signal,
        stdout,
        stderr:
          stderr +
          (timedOut
            ? `\n命令执行超时（${options.timeoutMs ?? DEFAULT_COMPILE_TIMEOUT_MS} ms）。`
            : ''),
        durationMs: Date.now() - startedAt,
      })
    })
  })
  return result
}

export function startProcess(
  command: string,
  args: readonly string[],
  options: {
    cwd: string
    env?: NodeJS.ProcessEnv
    onOutput?: (stream: 'stdout' | 'stderr', text: string) => void
    onExit: (exitCode: number | null, signal: string | null) => void
    onError: (error: Error) => void
    timeoutMs?: number
  },
): RunningProcess {
  const sessionId = randomUUID()
  const environment = Object.fromEntries(
    Object.entries({
      ...process.env,
      ...options.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )

  if (process.platform === 'win32') {
    const nativeLauncher = findNativePtyLauncher()
    const batchLauncher = nativeLauncher
      ? null
      : createPtyLauncher(command, args)
    const terminal = nodePty.spawn(
      nativeLauncher ?? 'cmd.exe',
      nativeLauncher
        ? []
        : ['/d', '/s', '/v:off', '/c', batchLauncher!.path],
      {
        name: 'xterm-256color',
        cols: 120,
        rows: 30,
        cwd: options.cwd,
        env: nativeLauncher
          ? {
              ...environment,
              CRAFTC_PTY_COMMAND_LINE:
                buildWindowsProcessCommandLine(command, args),
            }
          : environment,
        useConpty: true,
      },
    )
    const exit = new Promise<{
      exitCode: number | null
      signal: string | null
    }>((resolve) => {
      terminal.onExit(({ exitCode, signal }) => {
        batchLauncher?.cleanup()
        resolve({
          exitCode,
          signal: signal ? String(signal) : null,
        })
      })
    })
    terminal.onData((data) => options.onOutput?.('stdout', data))
    let stopped = false
    const timeout = setTimeout(() => {
      stopped = true
      terminatePidTree(terminal.pid)
    }, options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS)
    timeout.unref()
    void exit.finally(() => clearTimeout(timeout))
    return {
      sessionId,
      exit,
      stop: () => {
        if (stopped) return
        stopped = true
        clearTimeout(timeout)
        terminatePidTree(terminal.pid)
      },
      write: (input: string) => {
        if (stopped) return false
        terminal.write(input)
        return true
      },
      resize: (cols: number, rows: number) => {
        if (stopped) return
        terminal.resize(
          Math.max(20, Math.min(400, Math.floor(cols))),
          Math.max(5, Math.min(200, Math.floor(rows))),
        )
      },
    }
  }

  const stdoutDecoder = new EncodingDecoder()
  const stderrDecoder = new EncodingDecoder()
  const child = spawnForPlatform(
    command,
    args,
    options.cwd,
    {
      ...process.env,
      ...options.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    },
  )

  const emit = (stream: 'stdout' | 'stderr', text: string) => {
    if (text) options.onOutput?.(stream, text)
  }
  child.stdout.on('data', (chunk: Buffer) => {
    emit('stdout', stdoutDecoder.push(chunk))
  })
  child.stderr.on('data', (chunk: Buffer) => {
    emit('stderr', stderrDecoder.push(chunk))
  })
  child.once('error', options.onError)
  const exit = new Promise<{
    exitCode: number | null
    signal: string | null
  }>((resolve) => {
    child.once('close', (exitCode, signal) => {
      emit('stdout', stdoutDecoder.flush())
      emit('stderr', stderrDecoder.flush())
      options.onExit(exitCode, signal)
      resolve({ exitCode, signal })
    })
  })

  const timeout = setTimeout(
    () => terminateProcessTree(child),
    options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS,
  )
  timeout.unref()

  return {
    sessionId,
    exit,
    stop: () => {
      clearTimeout(timeout)
      terminateProcessTree(child)
    },
    write: (input: string) => {
      if (!child.stdin.writable) return false
      child.stdin.write(Buffer.from(input, 'utf8'))
      return true
    },
    resize: () => undefined,
  }
}

export function findExecutable(
  candidates: readonly string[],
): string | null {
  for (const candidate of candidates) {
    if (!candidate?.trim()) continue
    if (path.isAbsolute(candidate)) return candidate
  }
  return null
}

export async function commandVersion(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await runCommand(command, args, {
        cwd,
        timeoutMs: 12_000,
        direct: true,
      })
      if (result.exitCode === 124) continue
      if (result.exitCode !== 0) return null
      const text = `${result.stdout}\n${result.stderr}`.trim()
      return text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? null
    } catch {
      if (attempt === 0) continue
    }
  }
  return null
}

export async function resolveOnPath(
  name: string,
  cwd: string,
): Promise<string | null> {
  const result = await runCommand('where.exe', [name], {
    cwd,
    timeoutMs: 8_000,
    direct: true,
  }).catch(() => null)
  if (!result || result.exitCode !== 0) return null
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) ?? null
}

export function decodeToolOutput(buffer: Buffer): string {
  return decodeCompleteBuffer(buffer)
}
