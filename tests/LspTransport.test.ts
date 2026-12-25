import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LspTransport } from '../electron/core/LspTransport'

const transports: LspTransport[] = []

afterEach(async () => {
  await Promise.all(transports.splice(0).map((transport) => transport.stop()))
})

describe('LspTransport', () => {
  it('通过 Content-Length 帧完成请求和通知', async () => {
    const transport = new LspTransport({
      command: process.execPath,
      args: [path.resolve('tests/fake-lsp-server.cjs')],
      cwd: process.cwd(),
      env: process.env,
    })
    transports.push(transport)
    const notifications: Array<{ method: string; params: unknown }> = []
    transport.onNotification((method, params) => {
      notifications.push({ method, params })
    })

    transport.start()
    const initialized = await transport.request(
      'initialize',
      { rootUri: 'file:///fixture' },
      5_000,
    )
    expect(initialized).toMatchObject({
      capabilities: { completionProvider: expect.any(Object) },
    })

    transport.notify('initialized', {})
    await expect
      .poll(
        () => notifications.some((item) => item.method === 'test/ready'),
        { timeout: 2_000 },
      )
      .toBe(true)

    const completion = await transport.request(
      'textDocument/completion',
      {
        textDocument: { uri: 'file:///fixture/main.py' },
        position: { line: 0, character: 0 },
      },
      5_000,
    )
    expect(completion).toMatchObject({
      items: [{ label: 'print', insertTextFormat: 2 }],
    })
  })
})
