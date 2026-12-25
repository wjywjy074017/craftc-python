import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ChatHistoryService } from '../electron/core/ChatHistoryService'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

async function project(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'craftc-chat-'))
  roots.push(root)
  return root
}

function messages(content: string) {
  return [
    { role: 'user' as const, content },
    { role: 'assistant' as const, content: `${content}的回复` },
  ]
}

describe('ChatHistoryService', () => {
  it('按工程隔离并在新实例中恢复历史', async () => {
    const rootA = await project()
    const rootB = await project()
    const serviceA = new ChatHistoryService(rootA)
    const saved = await serviceA.save({ messages: messages('工程 A') })

    expect(saved.wrote).toBe(true)
    expect(await serviceA.list()).toHaveLength(1)
    expect(await new ChatHistoryService(rootA).list()).toHaveLength(1)
    expect(await new ChatHistoryService(rootB).list()).toHaveLength(0)
    expect(
      await fs.readFile(
        path.join(rootA, '.craftc', 'chat-history.json'),
        'utf8',
      ),
    ).toContain('工程 A')
  })

  it('批量删除只减少目标会话并保留 .craftc 中其他文件', async () => {
    const root = await project()
    const service = new ChatHistoryService(root)
    const first = await service.save({ messages: messages('第一条') })
    const second = await service.save({ messages: messages('第二条') })
    await service.save({ messages: messages('第三条') })
    await fs.mkdir(path.join(root, '.craftc', 'lsp'), { recursive: true })
    await fs.writeFile(
      path.join(root, '.craftc', 'lsp', 'compile_commands.json'),
      '[]',
    )
    await fs.mkdir(
      path.join(root, '.craftc', 'snapshots', 'keep-snapshot'),
      { recursive: true },
    )
    await fs.writeFile(
      path.join(
        root,
        '.craftc',
        'snapshots',
        'keep-snapshot',
        'manifest.json',
      ),
      '{"reason":"keep"}',
    )

    const result = await service.delete([
      first.session.id,
      second.session.id,
    ])
    expect(result.sessions).toHaveLength(1)
    expect(result.wrote).toBe(true)
    expect(await service.list()).toHaveLength(1)
    expect(
      await fs.stat(
        path.join(root, '.craftc', 'lsp', 'compile_commands.json'),
      ),
    ).toBeTruthy()
    expect(
      await fs.stat(
        path.join(
          root,
          '.craftc',
          'snapshots',
          'keep-snapshot',
          'manifest.json',
        ),
      ),
    ).toBeTruthy()

    await service.delete(result.sessions.map((session) => session.id))
    await expect(
      fs.stat(path.join(root, '.craftc', 'chat-history.json')),
    ).resolves.toBeTruthy()
    await expect(fs.stat(path.join(root, '.craftc'))).resolves.toBeTruthy()
  })

  it('内容未变化时不重复写盘', async () => {
    const root = await project()
    const service = new ChatHistoryService(root)
    const first = await service.save({ messages: messages('不重复写入') })
    const second = await service.save({
      sessionId: first.session.id,
      messages: first.session.messages,
    })

    expect(first.wrote).toBe(true)
    expect(second.wrote).toBe(false)
    expect(second.session.updatedAt).toBe(first.session.updatedAt)
  })
})
