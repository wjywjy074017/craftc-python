import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NativeCEngine } from '../electron/core/engines/NativeCEngine'
import { resetBuildDirectory } from '../electron/core/BuildDirectory'

const roots: string[] = []
const gcc = path.resolve('runtime', 'mingw64', 'w64devkit', 'bin', 'gcc.exe')
const runtimeReady = existsSync(gcc)

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

describe.skipIf(!runtimeReady)('构建产物新鲜度', () => {
  it('编译失败时不会保留或返回旧的可执行文件', async () => {
    const base = path.resolve('.tmp')
    await fs.mkdir(base, { recursive: true })
    const root = await fs.mkdtemp(path.join(base, 'stale-build-'))
    roots.push(root)
    const sourcePath = path.join(root, 'main.c')
    const buildPath = path.join(root, '.craftc', 'build', 'c')
    await fs.mkdir(buildPath, { recursive: true })
    await fs.writeFile(path.join(buildPath, 'main.exe'), 'stale')
    await fs.writeFile(
      sourcePath,
      'int main(void) { this is invalid C }\n',
      'utf8',
    )
    await resetBuildDirectory(buildPath)

    const engine = new NativeCEngine(
      'c',
      {
        language: 'c',
        displayName: 'GCC',
        available: true,
        version: 'test',
        executable: gcc,
        detail: 'test',
      },
      'c17',
    )
    const result = await engine.compile(
      {
        root,
        relativePath: 'main.c',
        filePath: sourcePath,
        buildPath,
        mode: 'run',
      },
      () => undefined,
      new AbortController().signal,
    )
    expect(result.success).toBe(false)
    expect(result.executable).toBeNull()
    await expect(
      fs.stat(path.join(buildPath, 'main.exe')),
    ).rejects.toThrow()
  })
})
