import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NativeCEngine } from '../electron/core/engines/NativeCEngine'
import { stripTerminalControl } from './terminalText'

const roots: string[] = []
const mingwBin = path.resolve('runtime', 'mingw64', 'w64devkit', 'bin')
const gcc = process.env.CRAFTC_TEST_GCC ?? path.join(mingwBin, 'gcc.exe')
const gpp = process.env.CRAFTC_TEST_GPP ?? path.join(mingwBin, 'g++.exe')
const runtimeReady = existsSync(gcc) && existsSync(gpp)

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

async function compileAndRun(
  language: 'c' | 'cpp',
  command: string,
  fileName: string,
  source: string,
  extraFiles: Record<string, string> = {},
): Promise<string> {
  const testRoot = path.resolve('.tmp')
  await fs.mkdir(testRoot, { recursive: true })
  const root = await fs.mkdtemp(path.join(testRoot, `中文 ${language} 路径-`))
  roots.push(root)
  const filePath = path.join(root, fileName)
  await fs.writeFile(filePath, source, 'utf8')
  for (const [extraName, content] of Object.entries(extraFiles)) {
    const extraPath = path.join(root, extraName)
    await fs.mkdir(path.dirname(extraPath), { recursive: true })
    await fs.writeFile(extraPath, content, 'utf8')
  }
  const engine = new NativeCEngine(
    language,
    {
      language,
      displayName: language === 'c' ? 'GCC' : 'G++',
      available: true,
      version: '16.2.0',
      executable: command,
      detail: 'test',
    },
    language === 'c' ? 'c17' : 'c++17',
  )
  const logs: string[] = []
  const context = {
    root,
    relativePath: fileName,
    filePath,
    buildPath: path.join(root, '.craftc', 'build', language),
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
  return stripTerminalControl(logs.join(''))
}

describe.skipIf(!runtimeReady)('Native C/C++ engines', () => {
  it('编译运行中文 C 程序', async () => {
    const output = await compileAndRun(
      'c',
      gcc,
      'main.c',
      '#include <stdio.h>\nint main(void) { puts("中文 C"); return 0; }\n',
    )
    expect(output).toContain('中文 C')
  }, 30_000)

  it('编译运行使用 STL 的 C++ 程序', async () => {
    const output = await compileAndRun(
      'cpp',
      gpp,
      'main.cpp',
      '#include <iostream>\n#include <vector>\nint main() { std::vector<int> v{1, 2}; std::cout << v[0] + v[1]; }\n',
    )
    expect(output).toContain('3')
  }, 30_000)

  it('自动链接同工程 C 源文件并排除其他 main', async () => {
    const output = await compileAndRun(
      'c',
      gcc,
      'main.c',
      '#include <stdio.h>\nint helper(void);\nint main(void) { printf("%d", helper()); return 0; }\n',
      {
        'helper.c': 'int helper(void) { return 42; }\n',
        'another_main.c':
          '#include <stdio.h>\nint main(void) { puts("wrong"); return 0; }\n',
        'include/helper.h': 'int helper(void);\n',
      },
    )
    expect(output).toContain('42')
    expect(output).not.toContain('wrong')
  }, 30_000)

  it('自动链接同工程 C++ 源文件', async () => {
    const output = await compileAndRun(
      'cpp',
      gpp,
      'main.cpp',
      '#include <iostream>\n#include "calc.hpp"\nint main() { std::cout << add(20, 22); }\n',
      {
        'calc.cpp': '#include "calc.hpp"\nint add(int a, int b) { return a + b; }\n',
        'include/calc.hpp': '#pragma once\nint add(int a, int b);\n',
      },
    )
    expect(output).toContain('42')
  }, 30_000)
})
