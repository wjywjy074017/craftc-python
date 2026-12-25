import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RuntimeInfo } from '../shared/types'
import { JavaEngine } from '../electron/core/engines/JavaEngine'
import { stripTerminalControl } from './terminalText'

const roots: string[] = []
const javaCommand = process.env.CRAFTC_TEST_JAVA
const javacCommand = process.env.CRAFTC_TEST_JAVAC

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

describe.skipIf(!javaCommand || !javacCommand)('JavaEngine', () => {
  it('编译并运行 UTF-8 Java 主类', async () => {
    const testRoot = path.resolve('.tmp')
    await fs.mkdir(testRoot, { recursive: true })
    const root = await fs.mkdtemp(path.join(testRoot, 'Java 中文 路径-'))
    roots.push(root)
    const filePath = path.join(root, 'Main.java')
    await fs.writeFile(
      filePath,
      'public class Main { public static void main(String[] args) { System.out.print("中文输出" + Util.value()); } }\n',
      'utf8',
    )
    await fs.writeFile(
      path.join(root, 'Util.java'),
      'final class Util { static int value() { return 42; } }\n',
      'utf8',
    )
    const runtime: RuntimeInfo = {
      language: 'java',
      displayName: 'Test JDK',
      available: true,
      version: '17',
      executable: javaCommand!,
      compilerExecutable: javacCommand!,
      detail: 'test',
    }
    const engine = new JavaEngine(runtime)
    const logs: string[] = []
    const compiled = await engine.compile(
      {
        root,
        relativePath: 'Main.java',
        filePath,
        buildPath: path.join(root, '.craftc', 'build', 'java'),
        mode: 'run',
      },
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    expect(compiled.success, logs.join('')).toBe(true)
    const running = await engine.run(
      {
        root,
        relativePath: 'Main.java',
        filePath,
        buildPath: path.join(root, '.craftc', 'build', 'java'),
        mode: 'run',
      },
      compiled,
      (_stream, text) => logs.push(text),
      new AbortController().signal,
    )
    await running.exit
    expect(stripTerminalControl(logs.join(''))).toContain('中文输出42')
  }, 30_000)
})
