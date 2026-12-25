import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UpdateClient, type LaunchScriptOptions } from '../electron/core/UpdateClient'
import {
  HELPER_READY_POLL_MS,
  HELPER_READY_TIMEOUT_MS,
  waitForHelperReady,
} from '../electron/core/helperReady'
import { UPDATE_PRODUCT_NAME } from '../electron/core/updater'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'craftc-updater-launcher-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const installerBytes = new TextEncoder().encode('fake-installer-binary')
const installerSha = createHash('sha256').update(installerBytes).digest('hex')
const manifestUrl = 'https://wjywjy074017.github.io/craftc-pro/updates/latest.json'

function manifestPayload() {
  return {
    schemaVersion: 1,
    version: '0.5.9',
    tagName: 'v0.5.9',
    name: 'CraftC Pro 0.5.9',
    notes: '- launcher handshake test',
    publishedAt: '2026-12-25T12:00:00Z',
    htmlUrl: 'https://wjywjy074017.github.io/craftc-pro/',
    installer: {
      name: 'CraftC-Pro-0.5.9-Setup-x64.exe',
      size: installerBytes.length,
      sha256: installerSha,
      urls: ['https://downloads.example/CraftC-Pro-0.5.9-Setup-x64.exe'],
    },
  }
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function makeFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/updates/latest.json')) {
      return jsonResponse(manifestPayload())
    }
    if (url.includes('CraftC-Pro-0.5.9-Setup-x64.exe')) {
      return new Response(installerBytes, {
        status: 200,
        headers: { 'content-length': String(installerBytes.length) },
      })
    }
    return new Response('not found', { status: 404 })
  }) as unknown as typeof fetch
}

function makeClient(
  dir: string,
  launchScript: (options: LaunchScriptOptions) => void | Promise<void>,
  onQuit = vi.fn(),
) {
  const fetchImpl = makeFetch()
  return {
    client: new UpdateClient({
      currentVersion: '0.5.8',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      appExe: 'D:\\Apps\\CraftC Python\\CraftC Python.exe',
      installDir: 'D:\\Apps\\CraftC Python',
      ownerPid: 9876,
      launchScript,
      onQuit,
    }),
    onQuit,
    fetchImpl,
  }
}

describe('waitForHelperReady (.ready handshake)', () => {
  it('uses the documented 15s timeout / 40ms poll', () => {
    expect(HELPER_READY_TIMEOUT_MS).toBe(15000)
    expect(HELPER_READY_POLL_MS).toBe(40)
  })

  it('resolves once the launcher writes a numeric helper PID', async () => {
    const dir = makeTempDir()
    const readyPath = path.join(dir, 'install-update-0.5.9.ps1.ready')
    setTimeout(() => writeFileSync(readyPath, '4242', 'utf8'), 60)
    const startedAt = Date.now()
    await expect(waitForHelperReady(readyPath, 2000, 20)).resolves.toBeUndefined()
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(40)
  })

  it('rejects with the launcher error detail instead of quitting', async () => {
    const dir = makeTempDir()
    const readyPath = path.join(dir, 'install-update-0.5.9.ps1.ready')
    writeFileSync(readyPath, 'error:拒绝访问', 'utf8')
    await expect(waitForHelperReady(readyPath, 1000, 20)).rejects.toThrow(
      /无法启动更新安装脚本：拒绝访问/u,
    )
  })

  it('times out with a readable Chinese error when .ready never appears', async () => {
    const dir = makeTempDir()
    const readyPath = path.join(dir, 'missing.ready')
    await expect(waitForHelperReady(readyPath, 120, 20)).rejects.toThrow(
      /启动更新安装脚本超时/u,
    )
  })
})

describe('UpdateClient launcher install flow', () => {
  it('passes readyPath, quits only after the handshake resolves, and writes a launcher script', async () => {
    const dir = makeTempDir()
    let launched: LaunchScriptOptions | null = null
    const onQuit = vi.fn()
    let readySeenBeforeQuit = false
    const { client } = makeClient(
      dir,
      async (options) => {
        launched = options
        writeFileSync(options.readyPath, '5150', 'utf8')
        // 模拟真实握手：拿到 PID 后启动器退出
        await new Promise((resolve) => setTimeout(resolve, 30))
      },
      onQuit,
    )

    await client.check(true)
    await client.download()
    const installing = await client.install()
    expect(installing.status).toBe('installing')
    expect(launched).not.toBeNull()
    expect(launched!.readyPath).toBe(`${launched!.scriptPath}.ready`)
    expect(launched!.readyPath).toBe(
      path.join(dir, 'install-update-0.5.9.ps1.ready'),
    )
    readySeenBeforeQuit = existsSync(launched!.readyPath)
    expect(readySeenBeforeQuit).toBe(true)
    expect(onQuit).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 760))
    expect(onQuit).toHaveBeenCalledTimes(1)

    const script = readFileSync(launched!.scriptPath, 'utf8')
    expect([...readFileSync(launched!.scriptPath).subarray(0, 3)]).toEqual([
      0xef, 0xbb, 0xbf,
    ])
    // 双阶段脚本
    expect(script).toContain('param([switch]$Launched)')
    expect(script).toContain('if (-not $Launched) {')
    expect(script).toContain('[System.IO.File]::WriteAllText($readyPath, [string]$relaunched.Id)')
    expect(script).toContain('exit 0')
    // 日志尽早写
    expect(script).toContain('Write-UpdateLog "helper started pid=$PID installer=$installer"')
    // 版本校验：FileVersion/ProductVersion 或注册表 DisplayVersion，不再只看 exe 存在
    expect(script).toContain('VersionInfo')
    expect(script).toContain('DisplayVersion')
    expect(script).toContain('$versionMatched')
    expect(script).toContain('version check: target=$version installedVersion=$installedVersion')
    expect(script).not.toMatch(/if \(\$code -eq 0 -and \$installed\) \{/u)
    // 失败弹窗包含退出码、目标/实际版本、日志路径，且先关窗再弹窗
    expect(script).toContain('MessageBox]::Show')
    expect(script).toContain('目标版本：{0}，当前版本：{1}')
    expect(script).toContain('日志：')
    // 失败重启当前可用 exe
    expect(script).toContain('if ($installed) { Start-Process -FilePath $appExe -WorkingDirectory $installDir }')
    // owner 仍存活时中止安装（不在应用运行中覆盖 exe）；以 WaitForExit(ms) 返回值为准，
    // 不用“Wait-Process 之后再 Get-Process”判断（进程退出瞬间会误判仍存活）
    expect(script).toContain('[System.Diagnostics.Process]::GetProcessById(9876)')
    expect(script).toContain('$ownerStillRunning = -not $ownerProc.WaitForExit(45000)')
    expect(script).toContain('owner process 9876 still running after 90s wait; aborting install (app still alive)')
    // 清理 .ready 与脚本自身
    expect(script).toContain("Remove-Item -LiteralPath ($scriptPath + '.ready') -Force")
    expect(script).toContain('Remove-Item -LiteralPath $scriptPath -Force')
    // 进度窗标题含产品名
    expect(script).toContain(`$form.Text = '${UPDATE_PRODUCT_NAME} 更新'`)
  })

  it('keeps the app running and reports an error when the launcher handshake fails', async () => {
    const dir = makeTempDir()
    const onQuit = vi.fn()
    const { client } = makeClient(
      dir,
      async (options) => {
        writeFileSync(options.readyPath, 'error:Start-Process 被拒绝', 'utf8')
        await waitForHelperReady(options.readyPath, 500, 20)
      },
      onQuit,
    )

    await client.check(true)
    await client.download()
    const result = await client.install()
    expect(result.status).toBe('error')
    expect(result.failedStage).toBe('install')
    expect(result.error).toContain('无法启动更新安装脚本：Start-Process 被拒绝')
    await new Promise((resolve) => setTimeout(resolve, 760))
    expect(onQuit).not.toHaveBeenCalled()
    // 启动失败后不残留 .ps1 / .ready
    expect(readdirSync(dir).filter((name) => name.endsWith('.ps1') || name.endsWith('.ready'))).toEqual([])
    expect(existsSync(path.join(dir, 'install-update-0.5.9.ps1'))).toBe(false)
    // 主进程侧保留可诊断的启动器日志
    const launcherLog = readFileSync(
      path.join(dir, 'update-launcher-0.5.9.log'),
      'utf8',
    )
    expect(launcherLog).toContain('无法启动更新安装脚本：Start-Process 被拒绝')
  })

  it('retries install from the cached installer after an install failure without re-downloading', async () => {
    const dir = makeTempDir()
    let attempts = 0
    const onQuit = vi.fn()
    const { client, fetchImpl } = makeClient(
      dir,
      async (options) => {
        attempts += 1
        if (attempts === 1) {
          writeFileSync(options.readyPath, 'error:模拟启动器失败', 'utf8')
          await waitForHelperReady(options.readyPath, 500, 20)
        }
        writeFileSync(options.readyPath, '6001', 'utf8')
      },
      onQuit,
    )
    await client.check(true)
    await client.download()
    const installerRequests = () =>
      fetchImpl.mock.calls.filter(([input]) =>
        String(input).includes('CraftC-Pro-0.5.9-Setup-x64.exe'),
      ).length
    expect(installerRequests()).toBe(1)
    const failed = await client.install()
    expect(failed.status).toBe('error')
    expect(failed.release?.version).toBe('0.5.9')

    // “重试安装”：download() 检测到本地安装包校验仍有效，直接回到 downloaded，不重新下载
    const reused = await client.download()
    expect(reused.status).toBe('downloaded')
    expect(reused.error).toBe('')
    expect(reused.failedStage).toBeUndefined()
    expect(installerRequests()).toBe(1)
    const retried = await client.install()
    expect(retried.status).toBe('installing')
    expect(attempts).toBe(2)
  })

  it('generated PowerShell scripts parse without syntax errors', () => {
    if (process.platform !== 'win32') return
    const dir = makeTempDir()
    let launched: LaunchScriptOptions | null = null
    const { client } = makeClient(dir, (options) => {
      launched = options
      writeFileSync(options.readyPath, '7001', 'utf8')
    })
    return (async () => {
      await client.check(true)
      await client.download()
      await client.install()
      expect(launched).not.toBeNull()
      const parse = `
$tokens = $null
$errors = $null
[System.Management.Automation.Language.Parser]::ParseFile('${launched!.scriptPath.replaceAll("'", "''")}', [ref]$tokens, [ref]$errors) | Out-Null
if ($errors -and $errors.Count -gt 0) { $errors | ForEach-Object { Write-Output $_.Message }; exit 1 }
Write-Output "PARSE_OK"
`
      const output = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', parse],
        { encoding: 'utf8', timeout: 30000 },
      )
      expect(output).toContain('PARSE_OK')
    })()
  })
})

describe('product identity and first-frame title (BUG-06)', () => {
  it('keeps all six product names mapped and derives update product name from config', () => {
    const products = JSON.parse(
      readFileSync(new URL('../products.json', import.meta.url), 'utf8'),
    ) as Record<string, { productName: string }>
    expect(products.c?.productName).toBe('CraftC C')
    expect(products.cpp?.productName).toBe('CraftC C++')
    expect(products.java?.productName).toBe('CraftC Java')
    expect(products.python?.productName).toBe('CraftC Python')
    const updater = readFileSync(
      new URL('../electron/core/updater.ts', import.meta.url),
      'utf8',
    )
    expect(updater).toContain('productName: PRODUCT.productName')
    expect(updater).toContain('export const UPDATE_PRODUCT_NAME = activeUpdateConfig.productName')
    expect(updater).not.toMatch(/UPDATE_PRODUCT_NAME\s*=\s*'CraftC/u)
  })

  it('injects the product name into index.html at build time and in main.tsx before render', () => {
    const viteConfig = readFileSync(
      new URL('../vite.config.ts', import.meta.url),
      'utf8',
    )
    expect(viteConfig).toContain('transformIndexHtml')
    expect(viteConfig).toContain("readFileSync(new URL('./products.json', import.meta.url)")
    expect(viteConfig).toContain('productsMeta[id]?.productName')
    expect(viteConfig).toContain('CRAFTC_PRODUCT')
    const mainTsx = readFileSync(
      new URL('../src/main.tsx', import.meta.url),
      'utf8',
    )
    expect(mainTsx).toContain('document.title = PRODUCT_NAME')
    const titleIndex = mainTsx.indexOf('document.title = PRODUCT_NAME')
    const renderIndex = mainTsx.indexOf('ReactDOM.createRoot')
    expect(titleIndex).toBeGreaterThan(0)
    expect(renderIndex).toBeGreaterThan(titleIndex)
    const dialog = readFileSync(
      new URL('../src/components/UpdateDialog.tsx', import.meta.url),
      'utf8',
    )
    expect(dialog).toContain("state.failedStage === 'install' ? '重试安装' : '重新下载'")
    expect(dialog).toContain('应用未退出，仍在当前版本运行')
  })
})
