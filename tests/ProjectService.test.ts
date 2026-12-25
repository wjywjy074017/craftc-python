import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ProjectService } from '../electron/core/ProjectService'
import { SnapshotService } from '../electron/core/SnapshotService'

const temporaryRoots: string[] = []

async function createProject(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'craftc-pro-test-'))
  temporaryRoots.push(root)
  await fs.writeFile(path.join(root, 'main.c'), 'int main(void) { return 0; }\n')
  return root
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

describe('ProjectService', () => {
  it('仅写入内容发生变化的文件', async () => {
    const root = await createProject()
    const service = new ProjectService(root)
    const original = await service.readFile('main.c')
    const skipped = await service.save([
      { relativePath: 'main.c', content: original },
    ])
    expect(skipped.changed).toEqual([])
    expect(skipped.skipped).toEqual(['main.c'])

    const changed = await service.save([
      { relativePath: 'src/lib.c', content: 'int answer(void) { return 42; }\n' },
    ])
    expect(changed.changed).toEqual(['src/lib.c'])
    expect(await service.readFile('src/lib.c')).toContain('42')
  })

  it('允许 .craftc 内部文件超过源码大小限制', async () => {
    const root = await createProject()
    const service = new ProjectService(root)
    const content = JSON.stringify({
      sessions: 'x'.repeat(5 * 1024 * 1024 + 1),
    })

    const result = await service.save([
      { relativePath: '.craftc/large-history.json', content },
    ])

    expect(result.changed).toEqual(['.craftc/large-history.json'])
    expect(
      await fs.readFile(
        path.join(root, '.craftc', 'large-history.json'),
        'utf8',
      ),
    ).toBe(content)
  })

  it('拒绝目录穿越', async () => {
    const root = await createProject()
    const service = new ProjectService(root)
    await expect(service.readFile('../outside.c')).rejects.toThrow('非法工程路径')
  })

  it('删除文件后清理空父目录', async () => {
    const root = await createProject()
    const service = new ProjectService(root)
    await service.save([
      {
        relativePath: 'nested/empty/target.c',
        content: 'int value(void) { return 1; }\n',
      },
    ])
    await service.remove('nested/empty/target.c')
    await expect(fs.stat(path.join(root, 'nested'))).rejects.toThrow()
  })
})

describe('SnapshotService', () => {
  it('应用前快照工程且排除内部目录', async () => {
    const root = await createProject()
    await fs.mkdir(path.join(root, '.craftc', 'build'), { recursive: true })
    await fs.writeFile(path.join(root, '.craftc', 'build', 'ignored.exe'), 'x')
    const snapshot = await new SnapshotService(root).create('test')
    expect(snapshot.fileCount).toBe(1)
    expect(
      await fs.readFile(path.join(snapshot.path, 'files', 'main.c'), 'utf8'),
    ).toContain('int main')
    await expect(
      fs.stat(path.join(snapshot.path, 'files', '.craftc')),
    ).rejects.toThrow()
  })
})
