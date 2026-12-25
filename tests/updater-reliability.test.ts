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

  it('spawns the PowerShell update helper without DETACHED_PROCESS', () => {
    const source = readFileSync(
      new URL('../electron/core/UpdateService.ts', import.meta.url),
      'utf8',
    )
    expect(source).toContain('UPDATE_HELPER_SPAWN_OPTIONS')
    expect(source).not.toMatch(/detached:\s*true/u)
  })
})