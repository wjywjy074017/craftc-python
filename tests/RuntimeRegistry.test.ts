import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { RuntimeRegistry } from '../electron/core/RuntimeRegistry'

const projectRoot = path.resolve('.')
const requiredRuntimes = [
  ['runtime', 'mingw64', 'w64devkit', 'bin', 'gcc.exe'],
  ['runtime', 'mingw64', 'w64devkit', 'bin', 'g++.exe'],
  ['runtime', 'jdk', 'bin', 'java.exe'],
  ['runtime', 'jdk', 'bin', 'javac.exe'],
  ['runtime', 'python', 'python.exe'],
]
const runtimeReady = requiredRuntimes.every((segments) =>
  existsSync(path.join(projectRoot, ...segments)),
)

describe.skipIf(!runtimeReady)('RuntimeRegistry', () => {
  it('即使 appPath 是 app.asar 文件也能探测内置运行时', async () => {
    const registry = new RuntimeRegistry(
      path.join(projectRoot, 'resources', 'app.asar'),
      projectRoot,
    )
    const runtimes = await registry.list(true)
    expect(runtimes.every((runtime) => runtime.available)).toBe(true)
  }, 30_000)
})
