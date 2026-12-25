import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resetBuildDirectory } from '../electron/core/BuildDirectory'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

describe('resetBuildDirectory', () => {
  it('删除旧 class 和可执行文件后重建空目录', async () => {
    const base = path.resolve('.tmp')
    await fs.mkdir(base, { recursive: true })
    const root = await fs.mkdtemp(path.join(base, 'build-reset-'))
    roots.push(root)
    const buildPath = path.join(root, 'build')
    await fs.mkdir(path.join(buildPath, 'nested'), { recursive: true })
    await fs.writeFile(path.join(buildPath, 'stale.exe'), 'old')
    await fs.writeFile(path.join(buildPath, 'nested', 'Old.class'), 'old')

    await resetBuildDirectory(buildPath)

    expect(await fs.readdir(buildPath)).toEqual([])
  })
})
