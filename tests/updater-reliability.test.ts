import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UpdateClient } from '../electron/core/UpdateClient'
import type { GitHubReleasePayload } from '../electron/core/updater'

const tempDirs: string[] = []
const manifestUrl = 'https://wjywjy074017.github.io/craftc-pro/updates/latest.json'

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'craftc-updater-reliability-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function releasePayload(): GitHubReleasePayload {
  return {
    tag_name: 'v0.5.6',
    name: 'CraftC Pro 0.5.6',
    body: '- reliability test',
    html_url: 'https://github.com/wjywjy074017/craftc-pro/releases/tag/v0.5.6',
    published_at: '2026-12-23T08:00:00Z',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'CraftC-Pro-0.5.6-Setup-x64.exe',
        browser_download_url: 'https://downloads.example/installer.exe',
        size: 12,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: 'https://downloads.example/SHA256SUMS.txt',
        size: 100,
      },
    ],
  }
}

function manifestPayload() {
  return {
    schemaVersion: 1,
    version: '0.5.6',
    tagName: 'v0.5.6',
    name: 'CraftC Pro 0.5.6',
    notes: '- reliability test',
    publishedAt: '2026-12-23T08:00:00Z',
    htmlUrl: 'https://wjywjy074017.github.io/craftc-pro/',
    installer: {
      name: 'CraftC-Pro-0.5.6-Setup-x64.exe',
      size: 12,
      sha256: 'a'.repeat(64),
      urls: ['https://downloads.example/installer.exe'],
    },
    checksums: { urls: ['https://downloads.example/SHA256SUMS.txt'] },
  }
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}
describe('UpdateClient reliability', () => {
  it('shares one in-flight check between manual and automatic calls', async () => {
    const dir = makeTempDir()
    let releaseResponse: (() => void) | null = null
    const gate = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    let requestCount = 0
    const fetchImpl = vi.fn(async () => {
      requestCount += 1
      await gate
      return jsonResponse(manifestPayload())
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.5',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      manifestUrls: [manifestUrl],
    })

    const manual = client.check(true)
    const automatic = client.check(false)
    expect(requestCount).toBe(1)
    expect(releaseResponse).not.toBeNull()
    releaseResponse!()
    const results = await Promise.all([manual, automatic])
    expect(results.map((result) => result.status)).toEqual([
      'available',
      'available',
    ])
    expect(requestCount).toBe(1)
  })

  it('reports a clear timeout when GitHub does not respond', async () => {
    const dir = makeTempDir()
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          const abort = () => reject(new Error('aborted'))
          if (signal?.aborted) abort()
          else signal?.addEventListener('abort', abort, { once: true })
        }),
    ) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.5',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      requestTimeoutMs: 1000,
      manifestUrls: [manifestUrl],
    })

    const startedAt = Date.now()
    const result = await client.check(true)
    expect(result.status).toBe('error')
    expect(result.error).toMatch(/\u8d85\u65f6/u)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(900)
  })

  it('cancels an in-flight download and removes partial files', async () => {
    const dir = makeTempDir()
    let streamController: ReadableStreamDefaultController<Uint8Array> | null =
      null
    const fetchImpl = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/updates/latest.json')) {
          return jsonResponse(manifestPayload())
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller
              controller.enqueue(new TextEncoder().encode('partial'))
              init?.signal?.addEventListener(
                'abort',
                () => {
                  try {
                    controller.error(new Error('aborted'))
                  } catch {
                    // Stream may already be closed.
                  }
                },
                { once: true },
              )
            },
          }),
          { status: 200 },
        )
      },
    ) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.5',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      manifestUrls: [manifestUrl],
    })

    await client.check()
    const downloading = client.download()
    await vi.waitFor(() => expect(streamController).not.toBeNull())
    const cancelled = await client.cancelDownload()
    await downloading
    expect(cancelled.status).toBe('available')
    expect(cancelled.error).toBe('')
    expect(readdirSync(dir).filter((name) => name.endsWith('.part'))).toEqual([])
  })

  it('spawns the PowerShell update launcher without DETACHED_PROCESS and waits for .ready', () => {
    const source = readFileSync(
      new URL('../electron/core/UpdateService.ts', import.meta.url),
      'utf8',
    )
    expect(source).toContain('UPDATE_HELPER_SPAWN_OPTIONS')
    expect(source).not.toMatch(/detached:\s*true/u)
    // 启动器 + .ready 握手：必须等独立助手 PID 落盘后才允许应用退出
    expect(source).toContain('waitForHelperReady')
    expect(source).toContain('readyPath')
    expect(source).toContain('return waitForHelperReady(readyPath)')
    expect(source).toContain('helper.on(\'error\'')
    const readyHelper = readFileSync(
      new URL('../electron/core/helperReady.ts', import.meta.url),
      'utf8',
    )
    expect(readyHelper).toMatch(/HELPER_READY_TIMEOUT_MS\s*=\s*15000/u)
    expect(readyHelper).toMatch(/HELPER_READY_POLL_MS\s*=\s*40/u)
    expect(readyHelper).toContain('启动更新安装脚本超时')
    // 安装脚本前的等待必须是 await，且 onQuit 只能出现在 launchScript 成功之后
    const client = readFileSync(
      new URL('../electron/core/UpdateClient.ts', import.meta.url),
      'utf8',
    )
    expect(client).toContain('await this.options.launchScript({')
    expect(client).toContain('readyPath,')
    const launchIndex = client.indexOf('await this.options.launchScript({')
    const quitIndex = client.indexOf('setTimeout(() => this.options.onQuit?.(), 700)')
    expect(launchIndex).toBeGreaterThan(0)
    expect(quitIndex).toBeGreaterThan(launchIndex)
    const updater = readFileSync(
      new URL('../electron/core/updater.ts', import.meta.url),
      'utf8',
    )
    expect(updater).toMatch(/UPDATE_HELPER_SPAWN_OPTIONS\s*=\s*\{\s*detached:\s*false,\s*stdio:\s*'ignore',\s*windowsHide:\s*true,?\s*\}/u)
  })
})