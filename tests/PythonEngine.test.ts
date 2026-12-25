import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PythonEngine, inspectTurtleScript } from '../electron/core/engines/PythonEngine'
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

describe('inspectTurtleScript', () => {
  it('识别未自行保持窗口的小海龟代码', () => {
    expect(inspectTurtleScript('import turtle\nturtle.forward(80)\n')).toEqual({
      isTurtle: true,
      autoOpensWindow: false,
    })
    expect(inspectTurtleScript('from turtle import *\nforward(80)\n').isTurtle).toBe(true)
  })

  it('已调用 done / mainloop / exitonclick / bye 时不再自动追加', () => {
    expect(inspectTurtleScript('import turtle\nturtle.done()\n').autoOpensWindow).toBe(true)
    expect(inspectTurtleScript('from turtle import *\ndone()\n').autoOpensWindow).toBe(true)
    expect(
      inspectTurtleScript('import turtle\nscreen = turtle.Screen()\nscreen.mainloop()\n')
        .autoOpensWindow,
    ).toBe(true)
    expect(
      inspectTurtleScript('import turtle\nturtle.exitonclick()\n').autoOpensWindow,
    ).toBe(true)
  })

  it('注释里的 done() 不视为已保持窗口，普通脚本不是小海龟代码', () => {
    expect(
      inspectTurtleScript('import turtle\n# turtle.done()\nturtle.forward(10)\n')
        .autoOpensWindow,
    ).toBe(false)
    expect(inspectTurtleScript('print("hello")\n').isTurtle).toBe(false)
  })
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
      "import turtle\nimport tkinter\nprint('TURTLE_OK', tkinter.TkVersion, turtle.__name__)\nturtle.Screen().bye()\n",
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

  it('小海龟代码未调用 done() 时自动打开绘图窗口并保持运行', async () => {
    const testRoot = path.resolve('.tmp')
    await fs.mkdir(testRoot, { recursive: true })
    const root = await fs.mkdtemp(path.join(testRoot, 'Python 自动海龟-'))
    roots.push(root)
    const filePath = path.join(root, 'main.py')
    await fs.writeFile(
      filePath,
      'import turtle\nturtle.forward(40)\nprint("TURTLE_AUTO_OPEN")\n',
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
    // 窗口打开后进程会继续等待（turtle.done()），不会立刻退出。
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    const output = stripTerminalControl(logs.join(''))
    expect(output).toContain('自动打开绘图窗口')
    expect(output).toContain('TURTLE_AUTO_OPEN')
    expect(output).not.toContain('Traceback')
    running.stop()
    await Promise.race([
      running.exit,
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ])
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }, 30_000)
})
