import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiService } from '../electron/core/AiService'

const roots: string[] = []

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(
    roots.splice(0).map((root) =>
      fs.rm(root, { recursive: true, force: true }),
    ),
  )
})

async function project(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'craftc-ai-test-'))
  roots.push(root)
  await fs.writeFile(path.join(root, 'main.c'), 'int main(void) { return 0; }\n')
  return root
}

describe('AiService 防呆闭环', () => {
  it('生成预览时不写盘，确认后才快照并应用', async () => {
    const root = await project()
    const code = '#include <stdio.h>\nint main(void) { puts("ok"); return 0; }\n'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: `已完成\n\n\`\`\`c\n${code}\`\`\``,
                },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    )
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const response = await service.request({
      root,
      relativePath: 'main.c',
      action: 'fix',
      instruction: '修复程序',
    })

    expect(response.patches).toHaveLength(1)
    expect(response.previewToken).toBeTruthy()
    expect(await fs.readFile(path.join(root, 'main.c'), 'utf8')).toContain(
      'return 0;',
    )

    const applied = await service.apply(response.previewToken!)
    expect(applied.success).toBe(true)
    expect(await fs.readFile(path.join(root, 'main.c'), 'utf8')).toBe(code)
    expect(applied.snapshotPath).toBeTruthy()
    expect(
      await fs.stat(path.join(applied.snapshotPath!, 'manifest.json')),
    ).toBeTruthy()
  })

  it('缺失语言标记时不创建预览令牌', async () => {
    const root = await project()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '```\nint main(void) { return 0; }\n```',
                },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    )
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const response = await service.request({
      root,
      relativePath: 'main.c',
      action: 'generate',
      instruction: '重写',
    })
    expect(response.patches).toEqual([])
    expect(response.previewToken).toBeNull()
    expect(response.warning).toContain('语言标记')
  })

  it('流式接收 AI 内容并在完成后生成预览', async () => {
    const root = await project()
    const events = [
      'data: {"choices":[{"delta":{"content":"### FILE: main.c\\n```c\\n"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"int main(void) { return 0; }\\n```"}}]}\n\n',
      'data: [DONE]\n\n',
    ]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        for (const event of events) controller.enqueue(encoder.encode(event))
        controller.close()
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
    )
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const deltas: string[] = []
    const response = await service.request(
      {
        root,
        relativePath: 'main.c',
        action: 'generate',
        instruction: '生成主程序',
      },
      (delta) => deltas.push(delta),
    )
    expect(deltas.join('')).toContain('### FILE: main.c')
    expect(response.patches).toHaveLength(1)
  })

  it('使用设置中的兼容接口和模型', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '解释内容' } }],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('CRAFTC_AI_ENDPOINT', '')
    vi.stubEnv('CRAFTC_AI_MODEL', '')
    const service = new AiService(
      {
        getApiKey: async () => 'test-key',
        getAiProviderConfig: async () => ({
          endpoint: 'https://example.test/v1/chat/completions',
          model: 'custom-code-model',
        }),
      },
      path.join(root, '.cache'),
    )
    await service.request({
      root,
      relativePath: 'main.c',
      action: 'explain',
      instruction: '解释',
    })
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://example.test/v1/chat/completions')
    expect(JSON.parse(String(init?.body)).model).toBe('custom-code-model')
  })

  it('切换模型后不会误用其他模型的本地缓存', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '模型响应' } }],
        }),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('CRAFTC_AI_ENDPOINT', '')
    vi.stubEnv('CRAFTC_AI_MODEL', '')
    let model = 'model-a'
    const service = new AiService(
      {
        getApiKey: async () => 'test-key',
        getAiProviderConfig: async () => ({
          endpoint: 'https://example.test/v1/chat/completions',
          model,
        }),
      },
      path.join(root, '.cache'),
    )
    const request = {
      root,
      relativePath: 'main.c',
      action: 'explain' as const,
      instruction: '解释当前程序',
    }
    const first = await service.request(request)
    model = 'model-b'
    const second = await service.request(request)

    expect(first.cached).toBe(false)
    expect(second.cached).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).model).toBe(
      'model-a',
    )
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).model).toBe(
      'model-b',
    )
  })

  it('缓存命中后保留原 Token 用量并可清理缓存', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '缓存内容' } }],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 5,
            total_tokens: 25,
            prompt_cache_hit_tokens: 12,
            prompt_cache_miss_tokens: 8,
          },
        }),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('CRAFTC_AI_ENDPOINT', '')
    vi.stubEnv('CRAFTC_AI_MODEL', '')
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const request = {
      root,
      relativePath: 'main.c',
      action: 'explain' as const,
      instruction: '解释缓存',
    }
    const first = await service.request(request)
    const second = await service.request(request)
    expect(first.cached).toBe(false)
    expect(second.cached).toBe(true)
    expect(second.usage).toMatchObject({
      totalTokens: 25,
      promptCacheHitTokens: 12,
    })
    expect(fetchMock).toHaveBeenCalledOnce()

    const info = await service.getCacheInfo()
    expect(info.entries).toBe(1)
    expect(info.bytes).toBeGreaterThan(0)
    const cleared = await service.clearCache()
    expect(cleared.entries).toBe(0)
  })

  it('文件内容变化后不使用同路径的旧缓存', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '缓存响应' } }],
        }),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('CRAFTC_AI_ENDPOINT', '')
    vi.stubEnv('CRAFTC_AI_MODEL', '')
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const request = {
      root,
      relativePath: 'main.c',
      action: 'explain' as const,
      instruction: '解释当前程序',
    }

    const first = await service.request(request)
    await fs.writeFile(
      path.join(root, 'main.c'),
      'int main(void) { return 1; }\n',
      'utf8',
    )
    const changed = await service.request(request)
    const repeated = await service.request(request)
    await fs.writeFile(
      path.join(root, 'main.c'),
      'int main(void) { return 0; }\n',
      'utf8',
    )
    const restored = await service.request(request)

    expect(first.cached).toBe(false)
    expect(changed.cached).toBe(false)
    expect(repeated.cached).toBe(true)
    expect(restored.cached).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('连接测试使用最小非流式请求', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          model: 'custom-code-model-v2',
          choices: [{ message: { content: 'OK' } }],
          usage: {
            prompt_tokens: 8,
            completion_tokens: 1,
            total_tokens: 9,
            prompt_cache_hit_tokens: 6,
            prompt_cache_miss_tokens: 2,
          },
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('CRAFTC_AI_ENDPOINT', '')
    vi.stubEnv('CRAFTC_AI_MODEL', '')
    const service = new AiService(
      {
        getApiKey: async () => 'test-key',
        getAiProviderConfig: async () => ({
          endpoint: 'https://example.test/v1/chat/completions',
          model: 'custom-code-model',
        }),
      },
      path.join(root, '.cache'),
    )
    const result = await service.testConnection()
    expect(result.ok).toBe(true)
    expect(result.model).toBe('custom-code-model-v2')
    expect(result.usage).toMatchObject({
      totalTokens: 9,
      promptCacheHitTokens: 6,
    })
    const [, init] = fetchMock.mock.calls[0]!
    const body = JSON.parse(String(init?.body))
    expect(body.stream).toBe(false)
    expect(body.max_tokens).toBe(1)
  })

  it('问答保留最近对话且不把示例代码当成覆盖补丁', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '这是示例：\n```c\nprintf("example");\n```',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const response = await service.request({
      root,
      relativePath: 'main.c',
      action: 'chat',
      instruction: 'printf 为什么需要头文件？',
      history: [
        { role: 'user', content: '我正在学习 C 语言。' },
        { role: 'assistant', content: '可以从基础语法开始。' },
      ],
    })
    expect(response.patches).toEqual([])
    expect(response.previewToken).toBeNull()
    const [, init] = fetchMock.mock.calls[0]!
    const body = JSON.parse(String(init?.body))
    expect(body.messages).toHaveLength(4)
    expect(body.messages[1]).toEqual({
      role: 'user',
      content: '我正在学习 C 语言。',
    })
    expect(body.messages[2].role).toBe('assistant')
  })

  it('超过八条历史时将更早根因合并为首条摘要', async () => {
    const root = await project()
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '摘要测试响应' } }],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const history = Array.from({ length: 12 }, (_, index) => ({
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content:
        index === 0
          ? '问题 0：根因是数组越界'
          : `第 ${index} 条历史消息${'x'.repeat(4_000)}`,
    }))

    await service.request({
      root,
      relativePath: 'main.c',
      action: 'chat',
      instruction: '继续排查',
      history,
    })

    const [, init] = fetchMock.mock.calls[0]!
    const body = JSON.parse(String(init?.body))
    const requestHistory = body.messages.slice(1, -1)
    expect(requestHistory.length).toBeLessThanOrEqual(8)
    expect(requestHistory[0]).toEqual({
      role: 'assistant',
      content: expect.stringContaining('user: 问题 0：根因是数组越界'),
    })
    expect(requestHistory.length).toBeGreaterThan(1)
  })

  it('输出因长度被截断时自动续写并合并完整结果', async () => {
    const root = await project()
    let call = 0
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      call += 1
      if (call === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: '第一段\n' },
                finish_reason: 'length',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: '第二段\n' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
        }),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const request = {
      root,
      relativePath: 'main.c',
      action: 'explain' as const,
      instruction: '解释当前程序',
    }
    const response = await service.request(request)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(response.response).toBe('第一段\n第二段')
    expect(response.warning).toBeNull()
    expect(response.usage?.totalTokens).toBe(29)
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    expect(firstBody.max_tokens).toBe(8192)
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))
    expect(secondBody.messages.at(-2)).toEqual({
      role: 'assistant',
      content: '第一段\n',
    })
    expect(secondBody.messages.at(-1)).toEqual({
      role: 'user',
      content: expect.stringContaining('断点'),
    })
    const cached = await service.request(request)
    expect(cached.cached).toBe(true)
    expect(cached.response).toBe('第一段\n第二段')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('续写达到上限后仍被截断时不写缓存并给出提示', async () => {
    const root = await project()
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          choices: [
            { message: { content: '片段' }, finish_reason: 'length' },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const response = await service.request({
      root,
      relativePath: 'main.c',
      action: 'explain',
      instruction: '解释当前程序',
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(response.response).toBe('片段片段片段')
    expect(response.warning).toContain('长度上限')
    expect((await service.getCacheInfo()).entries).toBe(0)
  })

  it('流式响应遇到 finish_reason=length 时自动续写', async () => {
    const root = await project()
    const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`
    const makeStream = (chunks: string[]) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder()
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      })
    let call = 0
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      call += 1
      const chunks =
        call === 1
          ? [
              sse({
                choices: [{ delta: { content: '### FILE: main.c\n```c\n' } }],
              }),
              sse({
                choices: [
                  {
                    delta: { content: 'int main(void) {' },
                    finish_reason: 'length',
                  },
                ],
              }),
              'data: [DONE]\n\n',
            ]
          : [
              sse({
                choices: [
                  {
                    delta: { content: ' return 0; }\n```' },
                    finish_reason: 'stop',
                  },
                ],
              }),
              'data: [DONE]\n\n',
            ]
      return new Response(makeStream(chunks), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const service = new AiService(
      { getApiKey: async () => 'test-key' },
      path.join(root, '.cache'),
    )
    const deltas: string[] = []
    const response = await service.request(
      {
        root,
        relativePath: 'main.c',
        action: 'generate',
        instruction: '生成主程序',
      },
      (delta) => deltas.push(delta),
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(deltas.join('')).toBe(
      '### FILE: main.c\n```c\nint main(void) { return 0; }\n```',
    )
    expect(response.response).toBe(
      '### FILE: main.c\n```c\nint main(void) { return 0; }\n```',
    )
    expect(response.patches).toHaveLength(1)
    expect(response.warning).toBeNull()
  })
})
