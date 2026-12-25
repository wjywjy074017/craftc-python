import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PythonEngine } from '../electron/core/engines/PythonEngine'
import { stripTerminalControl } from './terminalText'

const roots: string[] = []
const pythonCommand =
  process.env.CRAFTC_TEST_PYTHON ??
  path.resolve('runtime', 'python', 'python.exe')
const runtimeReady = existsSync(pythonCommand)

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      }).catch(() => undefined),
    ),
  )
})

describe.skipIf(!runtimeReady)('PythonEngine', () => {
  it('使用内置 CPython 运行 UTF-8 脚本', async () => {
    const testRoot = path.resolve('.tmp')
    await fs.mkdir(testRoot, { recursive: true })
    const root = await fs.mkdtemp(path.join(testRoot, 'Python 中文 路径-'))
    roots.push(root)
    const filePath = path.join(root, 'main.py')
    await fs.writeFile(filePath, 'print("中文 Python")\n', 'utf8')
    const engine = new PythonEngine({
      language: 'python',
      displayName: 'CPython',
      available: true,
      version: '3.12.10',
      executable: pythonCommand,
      detail: 'test',
    })
    const logs: string[] = []
    const context = {
      root,
      relativePath: 'main.py',
      filePath,
      buildPath: path.join(root, '.craftc', 'build', 'python'),
      mode: 'run',
    }
    const compiled = await engine.compile(
      context,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    expect(compiled.success, logs.join('')).toBe(true)
    const running = await engine.run(
      context,
      compiled,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    await running.exit
    expect(stripTerminalControl(logs.join(''))).toContain('中文 Python')
  }, 30_000)

  it('启动 Python 交互式 REPL 并执行表达式', async () => {
    const testRoot = path.resolve('.tmp')
    await fs.mkdir(testRoot, { recursive: true })
    const root = await fs.mkdtemp(path.join(testRoot, 'Python REPL 中文-'))
    roots.push(root)
    const filePath = path.join(root, 'main.py')
    await fs.writeFile(filePath, 'print("REPL_READY")\n', 'utf8')
    const engine = new PythonEngine({
      language: 'python',
      displayName: 'CPython',
      available: true,
      version: '3.12.10',
      executable: pythonCommand,
      detail: 'test',
    })
    const logs: string[] = []
    const context = {
      root,
      relativePath: 'main.py',
      filePath,
      buildPath: path.join(root, '.craftc', 'build', 'python'),
      mode: 'repl' as const,
    }
    const compiled = await engine.compile(
      context,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    expect(compiled.success).toBe(true)
    const running = await engine.run(
      context,
      compiled,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(running.write('print(6 * 7)\r')).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(stripTerminalControl(logs.join(''))).toContain('REPL_READY')
    expect(stripTerminalControl(logs.join(''))).toContain('42')
    running.stop()
    await Promise.race([
      running.exit,
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ])
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }, 30_000)

  it('内置运行时可以导入 turtle 与 tkinter', async () => {
    const testRoot = path.resolve('.tmp')
    await fs.mkdir(testRoot, { recursive: true })
    const root = await fs.mkdtemp(path.join(testRoot, 'Python 海龟-'))
    roots.push(root)
    const filePath = path.join(root, 'main.py')
    await fs.writeFile(
      filePath,
      "import turtle\nimport tkinter\nprint('TURTLE_OK', tkinter.TkVersion, turtle.__name__)\n",
      'utf8',
    )
    const engine = new PythonEngine({
      language: 'python',
      displayName: 'CPython',
      available: true,
      version: '3.12.10',
      executable: pythonCommand,
      detail: 'test',
    })
    const logs: string[] = []
    const context = {
      root,
      relativePath: 'main.py',
      filePath,
      buildPath: path.join(root, '.craftc', 'build', 'python'),
      mode: 'run' as const,
    }
    const compiled = await engine.compile(
      context,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    expect(compiled.success, logs.join('')).toBe(true)
    const running = await engine.run(
      context,
      compiled,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    await running.exit
    const output = stripTerminalControl(logs.join(''))
    expect(output).toContain('TURTLE_OK')
    expect(output).toContain('turtle')
  }, 30_000)
})
