import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { UpdateReleaseInfo, UpdateState } from '../../shared/types'
import {
  DEFAULT_MANIFEST_URLS,
  UPDATE_APP_EXE_NAME,
  UPDATE_MIRROR_PREFIXES,
  UPDATE_PRODUCT_NAME,
  UPDATE_RELEASES_API,
  buildGitHubMirrorUrls,
  isNewerVersion,
  normalizeSha256,
  parseChecksum,
  parseManifestPayload,
  parseReleasePayload,
  type GitHubReleasePayload,
} from './updater'

export interface LaunchScriptOptions {
  scriptPath: string
  installerPath: string
  installDir: string
  appExe: string
  version: string
  /** 启动器写入助手 PID（或 `error:...`）的就绪握手文件。 */
  readyPath: string
}

export interface UpdateClientOptions {
  currentVersion: string
  updatesDir: string
  fetchImpl: typeof fetch
  platform?: NodeJS.Platform
  arch?: string
  appExe?: string
  installDir?: string
  ownerPid?: number
  emit?: (state: UpdateState) => void
  onQuit?: () => void
  /** 启动更新启动器并等待其拉起独立助手（`.ready` 握手）；失败应抛出可读错误。 */
  launchScript?: (options: LaunchScriptOptions) => void | Promise<void>
  requestTimeoutMs?: number
  manifestUrls?: string[]
  apiUrl?: string
  mirrorPrefixes?: string[]
  userAgentProduct?: string
  defaultAppExeName?: string
  now?: () => Date
}

type CheckFailureKind =
  | 'timeout'
  | 'network'
  | 'http'
  | 'ratelimit'
  | 'missing'
  | 'invalid'

interface CheckFailureInfo {
  kind: CheckFailureKind
  message: string
  status?: number
}

class CheckFailure extends Error {
  readonly info: CheckFailureInfo

  constructor(info: CheckFailureInfo) {
    super(info.message)
    this.name = 'UpdateCheckFailure'
    this.info = info
  }
}

export class UpdateClient {
  private state: UpdateState
  private checkingTask: Promise<UpdateState> | null = null
  private downloadAbort: AbortController | null = null
  private downloadTask: Promise<UpdateState> | null = null
  private readonly arch: string
  private readonly appExe: string
  private readonly installDir: string
  private readonly ownerPid: number
  private readonly requestTimeoutMs: number
  private readonly manifestUrls: string[]
  private readonly apiUrl: string
  private readonly mirrorPrefixes: string[]
  private readonly userAgentProduct: string
  private readonly defaultAppExeName: string
  private readonly now: () => Date

  constructor(private readonly options: UpdateClientOptions) {
    this.arch = options.arch ?? process.arch
    this.appExe = options.appExe ?? ''
    this.installDir =
      options.installDir ?? (this.appExe ? path.dirname(this.appExe) : '')
    this.ownerPid = options.ownerPid ?? process.pid
    this.requestTimeoutMs = options.requestTimeoutMs ?? 12000
    this.manifestUrls = (options.manifestUrls ?? DEFAULT_MANIFEST_URLS).filter(Boolean)
    this.apiUrl = options.apiUrl ?? UPDATE_RELEASES_API
    this.mirrorPrefixes = options.mirrorPrefixes ?? UPDATE_MIRROR_PREFIXES
    this.userAgentProduct = options.userAgentProduct ?? 'CraftC-Pro'
    this.defaultAppExeName = options.defaultAppExeName ?? UPDATE_APP_EXE_NAME
    this.now = options.now ?? (() => new Date())
    this.state = {
      status: 'idle',
      currentVersion: options.currentVersion,
      release: null,
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      error: '',
      checkedAt: '',
    }
  }

  getState(): UpdateState {
    return {
      ...this.state,
      release: this.state.release ? { ...this.state.release } : null,
    }
  }

  async check(manual = false): Promise<UpdateState> {
    if (this.downloadTask) return this.getState()
    if (this.checkingTask) return this.checkingTask
    this.checkingTask = this.performCheck(manual).finally(() => {
      this.checkingTask = null
    })
    return this.checkingTask
  }

  private async performCheck(manual: boolean): Promise<UpdateState> {
    this.setState({ status: 'checking', error: '', failedStage: undefined })
    const timeoutMs = manual
      ? this.requestTimeoutMs
      : Math.min(this.requestTimeoutMs, 8000)
    const failures: CheckFailureInfo[] = []
    try {
      let release: UpdateReleaseInfo | null = null
      const manifestAttempts = this.manifestUrls.map((url) =>
        this.fetchManifestRelease(url, manual, timeoutMs),
      )
      if (manifestAttempts.length > 0) {
        try {
          release = await Promise.any(manifestAttempts)
        } catch (error) {
          const errors =
            error instanceof AggregateError ? error.errors : [error]
          for (const item of errors) {
            failures.push(this.asCheckFailure(item).info)
          }
        }
      }
      if (!release) {
        try {
          release = await this.fetchApiRelease(timeoutMs)
        } catch (error) {
          failures.push(this.asCheckFailure(error).info)
        }
      }
      if (!release) throw this.combineCheckFailures(failures)
      const checkedAt = this.now().toISOString()
      if (!isNewerVersion(this.options.currentVersion, release.version)) {
        this.setState({
          status: 'up-to-date',
          release: null,
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          error: '',
          checkedAt,
        })
        return this.getState()
      }
      const cached = this.isCachedInstallerReady(release)
      const total = release.installerSize
      this.setState({
        status: cached ? 'downloaded' : 'available',
        release,
        progress: cached ? 1 : 0,
        downloadedBytes: cached ? total : 0,
        totalBytes: total,
        error: '',
        checkedAt,
      })
      return this.getState()
    } catch (error) {
      const failure = this.asCheckFailure(error)
      this.setState({
        status: 'error',
        error: failure.message,
        failedStage: undefined,
        checkedAt: this.now().toISOString(),
      })
      return this.getState()
    }
  }

  private async fetchManifestRelease(
    url: string,
    manual: boolean,
    timeoutMs: number,
  ): Promise<UpdateReleaseInfo> {
    const target = this.withCacheBuster(url, manual)
    let response: Response
    try {
      response = await this.fetchWithTimeout(
        target,
        {
          headers: {
            'User-Agent': this.userAgent(),
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
          },
        },
        timeoutMs,
      )
    } catch (error) {
      throw this.asCheckFailure(error)
    }
    if (!response.ok) {
      if (response.status === 404) {
        throw new CheckFailure({
          kind: 'missing',
          status: 404,
          message: '更新清单不存在（HTTP 404）。',
        })
      }
      if (response.status === 403 || response.status === 429) {
        throw new CheckFailure({
          kind: 'ratelimit',
          status: response.status,
          message: '更新服务请求过于频繁，请稍后再试。',
        })
      }
      throw new CheckFailure({
        kind: 'http',
        status: response.status,
        message: `检查更新失败（HTTP ${response.status}）。`,
      })
    }
    let text: string
    try {
      text = await this.readTextWithTimeout(response, timeoutMs)
    } catch (error) {
      throw this.asCheckFailure(error)
    }
    let payload: unknown
    try {
      payload = JSON.parse(text)
    } catch {
      throw new CheckFailure({
        kind: 'invalid',
        message: '更新清单格式无效，请稍后重试。',
      })
    }
    const release = parseManifestPayload(payload, this.arch)
    if (!release) {
      throw new CheckFailure({
        kind: 'invalid',
        message: '无法解析更新清单，请稍后重试。',
      })
    }
    return release
  }

  private async fetchApiRelease(timeoutMs: number): Promise<UpdateReleaseInfo> {
    let response: Response
    try {
      response = await this.fetchWithTimeout(
        this.apiUrl,
        {
          headers: {
            'User-Agent': this.userAgent(),
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Cache-Control': 'no-cache',
          },
        },
        timeoutMs,
      )
    } catch (error) {
      throw this.asCheckFailure(error)
    }
    if (!response.ok) {
      if (response.status === 404) {
        throw new CheckFailure({
          kind: 'missing',
          status: 404,
          message: 'GitHub 上还没有正式发布记录。',
        })
      }
      if (response.status === 403 || response.status === 429) {
        throw new CheckFailure({
          kind: 'ratelimit',
          status: response.status,
          message: 'GitHub API 请求过于频繁，请稍后再试。',
        })
      }
      throw new CheckFailure({
        kind: 'http',
        status: response.status,
        message: `检查更新失败（HTTP ${response.status}）。`,
      })
    }
    let text: string
    try {
      text = await this.readTextWithTimeout(response, timeoutMs)
    } catch (error) {
      throw this.asCheckFailure(error)
    }
    let payload: GitHubReleasePayload
    try {
      payload = JSON.parse(text) as GitHubReleasePayload
    } catch {
      throw new CheckFailure({
        kind: 'invalid',
        message: '无法解析 GitHub 发布信息，请稍后重试。',
      })
    }
    const release = parseReleasePayload(payload, this.arch, this.mirrorPrefixes)
    if (!release) {
      throw new CheckFailure({
        kind: 'invalid',
        message: '无法解析 GitHub 发布信息，请稍后重试。',
      })
    }
    return release
  }

  async download(): Promise<UpdateState> {
    const release = this.state.release
    if (!release) return this.getState()
    if (this.state.status === 'downloaded') return this.getState()
    if (this.downloadTask) return this.downloadTask
    if (this.state.status !== 'available' && this.state.status !== 'error') {
      return this.getState()
    }
    // 安装失败后重试：安装包仍通过 SHA-256 sidecar 校验时直接复用，不再重新下载。
    if (
      this.state.status === 'error' &&
      this.isCachedInstallerReady(release)
    ) {
      const total = release.installerSize || this.state.totalBytes
      this.setState({
        status: 'downloaded',
        progress: 1,
        downloadedBytes: total,
        totalBytes: total,
        error: '',
        failedStage: undefined,
      })
      return this.getState()
    }
    this.downloadTask = this.performDownload(release).finally(() => {
      this.downloadTask = null
      this.downloadAbort = null
    })
    return this.downloadTask
  }

  async cancelDownload(): Promise<UpdateState> {
    if (!this.downloadAbort || !this.downloadTask) return this.getState()
    this.downloadAbort.abort()
    await this.downloadTask.catch(() => undefined)
    return this.getState()
  }

  async install(): Promise<UpdateState> {
    const release = this.state.release
    if (!release || this.state.status !== 'downloaded') return this.getState()
    const installerPath = this.installerPath(release)
    const sidecarPath = this.checksumSidecarPath(release)
    const scriptPath = path.join(
      this.options.updatesDir,
      `install-update-${release.version}.ps1`,
    )
    const readyPath = `${scriptPath}.ready`
    this.setState({ status: 'installing', error: '', failedStage: undefined })
    try {
      if (!existsSync(installerPath)) {
        throw new Error('更新安装包不存在，请重新下载。')
      }
      const sidecar = await fs.readFile(sidecarPath, 'utf8').catch(() => '')
      const expected = sidecar.trim().split(/\s+/u)[0]?.toLowerCase() ?? ''
      if (!/^[a-f0-9]{64}$/u.test(expected)) {
        throw new Error('缺少安装包校验信息，请重新下载。')
      }
      const actual = await this.sha256File(installerPath)
      if (actual !== expected) {
        throw new Error('安装包校验失败，请重新下载。')
      }
      const installDir = this.installDir
      const appExe = this.appExe || path.join(installDir, this.defaultAppExeName)
      if (!installDir) throw new Error('无法确定应用安装目录。')
      const script = this.buildInstallScript(
        installerPath,
        installDir,
        appExe,
        release.version,
      )
      // 清理上次残留的 .ready，避免旧的 PID 被误判为本次就绪。
      await fs.rm(readyPath, { force: true }).catch(() => undefined)
      writeFileSync(scriptPath, `\ufeff${script}`, 'utf8')
      if (!this.options.launchScript) {
        throw new Error('当前环境不支持自动安装更新。')
      }
      // 必须等启动器确认独立助手已拉起（.ready 写入 PID）后才允许应用退出；
      // 失败/超时时保持应用运行，把错误交给 UI 展示。
      await this.options.launchScript({
        scriptPath,
        installerPath,
        installDir,
        appExe,
        version: release.version,
        readyPath,
      })
      setTimeout(() => this.options.onQuit?.(), 700)
      return this.getState()
    } catch (error) {
      await fs.rm(readyPath, { force: true }).catch(() => undefined)
      await fs.rm(scriptPath, { force: true }).catch(() => undefined)
      const message = this.describeError(error)
      // 主进程侧诊断日志：启动器/握手失败（含 15s 超时）时保留原因，便于排查。
      await fs
        .appendFile(
          path.join(
            this.options.updatesDir,
            `update-launcher-${release.version}.log`,
          ),
          `[${this.now().toISOString()}] ${message}\r\n`,
          'utf8',
        )
        .catch(() => undefined)
      this.setState({
        status: 'error',
        error: message,
        failedStage: 'install',
      })
      return this.getState()
    }
  }

  dispose(): void {
    this.downloadAbort?.abort()
  }

  private async resolveExpectedChecksum(
    release: UpdateReleaseInfo,
    signal: AbortSignal,
  ): Promise<string> {
    const inline = normalizeSha256(release.sha256)
    if (inline) return inline
    const candidates =
      release.checksumUrls.length > 0
        ? release.checksumUrls
        : release.checksumsUrl
          ? buildGitHubMirrorUrls(release.checksumsUrl, this.mirrorPrefixes)
          : []
    if (candidates.length === 0) {
      throw new Error('发布页缺少 SHA256SUMS.txt，无法校验安装包。')
    }
    const failures: string[] = []
    for (const url of candidates) {
      if (signal.aborted) throw new Error('下载已取消。')
      try {
        const response = await this.fetchWithTimeout(
          url,
          { headers: { 'User-Agent': this.userAgent() } },
          20000,
          signal,
        )
        if (!response.ok) {
          throw new Error(`获取校验文件失败（HTTP ${response.status}）。`)
        }
        const text = await this.readTextWithTimeout(response, 20000)
        const checksum = parseChecksum(text, release.installerName)
        if (checksum) return checksum
        throw new Error('校验文件中没有当前安装包的 SHA-256。')
      } catch (error) {
        if (signal.aborted) throw error
        failures.push(this.describeError(error))
      }
    }
    throw new Error(
      `获取校验文件失败：${failures[failures.length - 1] ?? '请稍后重试。'}`,
    )
  }

  private async downloadCandidate(
    url: string,
    tempPath: string,
    release: UpdateReleaseInfo,
    signal: AbortSignal,
    setActiveReader: (
      reader: ReadableStreamDefaultReader<Uint8Array> | null,
    ) => void,
  ): Promise<{ checksum: string; bytes: number }> {
    const response = await this.fetchWithTimeout(
      url,
      {
        headers: {
          'User-Agent': this.userAgent(),
          Accept: 'application/octet-stream',
        },
      },
      30000,
      signal,
    )
    if (!response.ok || !response.body) {
      throw new Error(`下载安装包失败（HTTP ${response.status}）。`)
    }
    const headerTotal = Number(response.headers.get('content-length') ?? 0)
    const totalBytes =
      release.installerSize > 0 ? release.installerSize : headerTotal
    this.setState({ totalBytes, progress: 0, downloadedBytes: 0 })

    const hash = createHash('sha256')
    let downloadedBytes = 0
    let lastEmit = 0
    let streamError: Error | null = null
    const stream = createWriteStream(tempPath)
    stream.on('error', (error) => {
      streamError = error
    })
    const writeChunk = (chunk: Uint8Array): Promise<void> =>
      new Promise((resolve, reject) => {
        const onError = (error: Error) => {
          cleanup()
          reject(error)
        }
        const onDrain = () => {
          cleanup()
          resolve()
        }
        const cleanup = () => {
          stream.off('error', onError)
          stream.off('drain', onDrain)
        }
        stream.once('error', onError)
        if (stream.write(chunk)) {
          cleanup()
          resolve()
        } else {
          stream.once('drain', onDrain)
        }
      })
    try {
      const reader = response.body.getReader()
      setActiveReader(reader)
      while (true) {
        const { done, value } = await this.readChunk(reader, 60000)
        if (signal.aborted) {
          await reader.cancel().catch(() => undefined)
          throw new Error('下载已取消。')
        }
        if (streamError) throw streamError
        if (done) break
        if (!value || value.length === 0) continue
        hash.update(value)
        downloadedBytes += value.length
        await writeChunk(value)
        if (streamError) throw streamError
        const timestamp = Date.now()
        const progress =
          totalBytes > 0 ? Math.min(1, downloadedBytes / totalBytes) : 0
        if (timestamp - lastEmit >= 120 || progress >= 1) {
          lastEmit = timestamp
          this.setState({ progress, downloadedBytes, totalBytes })
        }
      }
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          stream.off('error', onError)
          stream.off('close', onClose)
        }
        const onError = (error: Error) => {
          cleanup()
          reject(error)
        }
        const onClose = () => {
          cleanup()
          resolve()
        }
        stream.once('error', onError)
        stream.once('close', onClose)
        stream.end()
      })
    } catch (error) {
      if (!stream.closed) {
        await new Promise<void>((resolve) => {
          stream.once('close', () => resolve())
          stream.destroy()
        })
      }
      throw error
    } finally {
      setActiveReader(null)
    }
    if (signal.aborted) throw new Error('下载已取消。')
    return { checksum: hash.digest('hex'), bytes: downloadedBytes }
  }

  private async performDownload(
    release: UpdateReleaseInfo,
  ): Promise<UpdateState> {
    const controller = new AbortController()
    this.downloadAbort = controller
    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null
    const cancelActiveReader = () => {
      void activeReader?.cancel().catch(() => undefined)
    }
    controller.signal.addEventListener('abort', cancelActiveReader, {
      once: true,
    })
    const installerPath = this.installerPath(release)
    const tempPath = `${installerPath}.part`
    const sidecarPath = this.checksumSidecarPath(release)
    this.setState({
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: release.installerSize,
      error: '',
    })
    try {
      await fs.mkdir(this.options.updatesDir, { recursive: true })
      await fs.rm(sidecarPath, { force: true }).catch(() => undefined)
      const expectedChecksum = await this.resolveExpectedChecksum(
        release,
        controller.signal,
      )
      const candidates =
        release.downloadUrls.length > 0
          ? release.downloadUrls
          : buildGitHubMirrorUrls(release.downloadUrl, this.mirrorPrefixes)
      if (candidates.length === 0) {
        throw new Error('发布页缺少安装包下载地址。')
      }
      const failures: string[] = []
      for (const candidate of candidates) {
        if (controller.signal.aborted) throw new Error('下载已取消。')
        await fs.rm(tempPath, { force: true }).catch(() => undefined)
        this.setState({
          status: 'downloading',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: release.installerSize,
          error: '',
        })
        try {
          const result = await this.downloadCandidate(
            candidate,
            tempPath,
            release,
            controller.signal,
            (reader) => {
              activeReader = reader
            },
          )
          if (controller.signal.aborted) throw new Error('下载已取消。')
          if (result.checksum !== expectedChecksum) {
            throw new Error('安装包 SHA-256 校验失败。')
          }
          await fs.rm(installerPath, { force: true }).catch(() => undefined)
          await fs.rename(tempPath, installerPath)
          await fs.writeFile(
            sidecarPath,
            `${result.checksum}  ${release.installerName}\r\n`,
            'utf8',
          )
          const total = result.bytes || release.installerSize
          this.setState({
            status: 'downloaded',
            progress: 1,
            downloadedBytes: total,
            totalBytes: total,
            error: '',
            failedStage: undefined,
          })
          return this.getState()
        } catch (error) {
          await fs.rm(tempPath, { force: true }).catch(() => undefined)
          if (controller.signal.aborted) throw error
          failures.push(this.describeError(error))
        }
      }
      const last = failures[failures.length - 1] ?? '请稍后重试。'
      if (candidates.length > 1) {
        throw new Error(
          `已尝试 ${candidates.length} 条下载线路均失败：${last}`,
        )
      }
      throw new Error(last)
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined)
      if (controller.signal.aborted) {
        this.setState({
          status: 'available',
          progress: 0,
          downloadedBytes: 0,
          error: '',
        })
        return this.getState()
      }
      this.setState({
        status: 'error',
        error: this.describeError(error),
        failedStage: 'download',
      })
      return this.getState()
    } finally {
      controller.signal.removeEventListener('abort', cancelActiveReader)
    }
  }

  private buildInstallScript(
    installerPath: string,
    installDir: string,
    appExe: string,
    version: string,
  ): string {
    const single = (value: string): string => value.replaceAll("'", "''")
    const product = single(UPDATE_PRODUCT_NAME)
    const installMessage =
      `Set-UpdateMessage (("正在安装 ${product} {0}，请稍候…" -f $version) + [Environment]::NewLine + "安装过程可能需要数分钟，期间请勿关闭此窗口，也不要重新打开程序。")`
    return [
      'param([switch]$Launched)',
      "$ErrorActionPreference = 'SilentlyContinue'",
      `$version = '${single(version)}'`,
      `$installer = '${single(installerPath)}'`,
      `$installDir = '${single(installDir)}'`,
      `$appExe = '${single(appExe)}'`,
      `$productName = '${product}'`,
      "$logPath = Join-Path (Split-Path -Parent $installer) ('install-update-' + $version + '.log')",
      // ── 启动器段（不带 -Launched）：只负责用 Start-Process 拉起独立助手并写 .ready，本身无 UI ──
      'if (-not $Launched) {',
      '  $launcherPath = if ($PSCommandPath) { $PSCommandPath } else { $MyInvocation.MyCommand.Path }',
      '  $readyPath = $launcherPath + \'.ready\'',
      '  try {',
      "    $psExe = Join-Path $PSHOME 'powershell.exe'",
      '    $launchArgs = \'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "\' + $launcherPath + \'" -Launched\'',
      '    $relaunched = Start-Process -FilePath $psExe -ArgumentList $launchArgs -WindowStyle Hidden -PassThru -ErrorAction Stop',
      '    [System.IO.File]::WriteAllText($readyPath, [string]$relaunched.Id)',
      '  } catch {',
      "    try { [System.IO.File]::WriteAllText($readyPath, 'error:' + $_.Exception.Message) } catch {}",
      '  }',
      '  exit 0',
      '}',
      // ── 独立助手段（-Launched）：WinForms 进度窗 + 安装 + 版本校验 + 失败弹窗/重启 + 清理 ──
      'function Write-UpdateLog([string]$message) {',
      '  try { ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $message) | Out-File -LiteralPath $logPath -Append -Encoding utf8 } catch {}',
      '}',
      'Write-UpdateLog "helper started pid=$PID installer=$installer"',
      '$scriptPath = if ($PSCommandPath) { $PSCommandPath } else { $MyInvocation.MyCommand.Path }',
      '$form = $null',
      '$label = $null',
      'try {',
      "  $ErrorActionPreference = 'Stop'",
      '  Add-Type -AssemblyName System.Windows.Forms',
      '  Add-Type -AssemblyName System.Drawing',
      '  $form = New-Object System.Windows.Forms.Form',
      `  $form.Text = '${product} 更新'`,
      '  $form.ClientSize = New-Object System.Drawing.Size(480, 200)',
      "  $form.StartPosition = 'CenterScreen'",
      '  $form.TopMost = $true',
      "  $form.FormBorderStyle = 'FixedDialog'",
      '  $form.MaximizeBox = $false',
      '  $form.MinimizeBox = $false',
      '  $form.ControlBox = $false',
      '  $label = New-Object System.Windows.Forms.Label',
      '  $label.Location = New-Object System.Drawing.Point(24, 20)',
      '  $label.Size = New-Object System.Drawing.Size(432, 96)',
      "  $label.Font = New-Object -TypeName System.Drawing.Font -ArgumentList 'Microsoft YaHei UI', 10",
      `  $label.Text = ("正在准备安装 ${product} {0}，请稍候…" -f $version) + [Environment]::NewLine + "安装过程可能需要数分钟，期间请勿关闭此窗口，也不要重新打开程序。"`,
      '  $form.Controls.Add($label)',
      '  $bar = New-Object System.Windows.Forms.ProgressBar',
      '  $bar.Location = New-Object System.Drawing.Point(24, 132)',
      '  $bar.Size = New-Object System.Drawing.Size(432, 22)',
      '  $bar.Style = [System.Windows.Forms.ProgressBarStyle]::Marquee',
      '  $bar.MarqueeAnimationSpeed = 30',
      '  $form.Controls.Add($bar)',
      '  $form.Show()',
      '  $form.Refresh()',
      '  [System.Windows.Forms.Application]::DoEvents()',
      '} catch {',
      '  $form = $null',
      '  Write-UpdateLog "progress window unavailable: $($_.Exception.Message)"',
      '} finally {',
      "  $ErrorActionPreference = 'SilentlyContinue'",
      '}',
      'function Set-UpdateMessage([string]$message) {',
      '  if ($form -and -not $form.IsDisposed) {',
      '    try { $label.Text = $message; $form.Refresh(); [System.Windows.Forms.Application]::DoEvents() } catch {}',
      '  }',
      '}',
      // 等待原应用退出：用 Process.WaitForExit(ms) 的返回值（false=超时仍存活）判断，不用
      // “Wait-Process 之后再 Get-Process”判断是否存活——进程退出瞬间 Wait-Process 已返回，但
      // Get-Process 仍可能枚举到正在销毁的进程对象（E2E 实测会误判为仍存活而中止安装）。
      // 原应用仍存活（握手超时后应用保持运行，或慢机退出很慢）时不得覆盖正在使用的 exe：
      // 先等 45s，仍存活再等 45s；90s 后仍存活则记日志、关进度窗、清理 .ready/.ps1 并中止安装。
      '$ownerStillRunning = $false',
      `try { $ownerProc = [System.Diagnostics.Process]::GetProcessById(${this.ownerPid}) } catch { $ownerProc = $null }`,
      '  if ($ownerProc) {',
      '    try { $ownerStillRunning = -not $ownerProc.WaitForExit(45000) } catch { $ownerStillRunning = $false }',
      '    if ($ownerStillRunning) {',
      '      try { $ownerStillRunning = -not $ownerProc.WaitForExit(45000) } catch { $ownerStillRunning = $false }',
      '    }',
      '    try { $ownerProc.Dispose() } catch {}',
      '  }',
      '  Write-UpdateLog "previous instance wait finished"',
      '  if ($ownerStillRunning) {',
      `    Write-UpdateLog "owner process ${this.ownerPid} still running after 90s wait; aborting install (app still alive)"`,
      '    if ($form -and -not $form.IsDisposed) { try { $form.Close(); $form.Dispose() } catch {} }',
      '    Remove-Item -LiteralPath ($scriptPath + \'.ready\') -Force',
      '    Remove-Item -LiteralPath $scriptPath -Force',
      '    exit 0',
      '  }',
      installMessage,
      "$argLine = '/S /D=' + $installDir",
      '$needsAdmin = $installDir.StartsWith($env:ProgramFiles, [System.StringComparison]::OrdinalIgnoreCase)',
      "$pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')",
      'if ($pf86 -and $installDir.StartsWith($pf86, [System.StringComparison]::OrdinalIgnoreCase)) { $needsAdmin = $true }',
      '$proc = if ($needsAdmin) { Start-Process -FilePath $installer -ArgumentList $argLine -Verb RunAs -PassThru } else { Start-Process -FilePath $installer -ArgumentList $argLine -WindowStyle Hidden -PassThru }',
      '$waited = 0',
      'while ($proc -and -not $proc.HasExited -and $waited -lt 72000) {',
      '  if ($form -and -not $form.IsDisposed) { [System.Windows.Forms.Application]::DoEvents() }',
      '  Start-Sleep -Milliseconds 200',
      '  $waited += 1',
      '}',
      '$code = if ($proc -and $proc.HasExited) { $proc.ExitCode } else { -2 }',
      'Write-UpdateLog "installer exit code: $code"',
      'Set-UpdateMessage "正在完成安装并启动新版本…"',
      '$installed = Test-Path -LiteralPath $appExe',
      // ── 版本校验：只看 exe 存在会把“安装器没升级但退出码为 0”误判为成功 ──
      "$installedVersion = ''",
      '$versionMatched = $false',
      '$vi = $null',
      'try { $vi = (Get-Item -LiteralPath $appExe).VersionInfo } catch {}',
      'if ($vi) {',
      '  foreach ($raw in @($vi.FileVersion, $vi.ProductVersion)) {',
      '    $candidate = ([string]$raw).Trim()',
      '    if (-not $candidate) { continue }',
      '    if (-not $installedVersion) { $installedVersion = "exe=$candidate" }',
      '    if ($candidate -eq $version -or $candidate.StartsWith($version + \'.\')) { $installedVersion = "exe=$candidate"; $versionMatched = $true; break }',
      '  }',
      '}',
      'if (-not $versionMatched) {',
      "  $uninstallRoots = @('HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall')",
      '  foreach ($root in $uninstallRoots) {',
      '    if ($versionMatched) { break }',
      '    foreach ($entry in @(Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue)) {',
      '      $props = Get-ItemProperty -LiteralPath $entry.PSPath -ErrorAction SilentlyContinue',
      '      if (-not $props) { continue }',
      '      $displayName = ([string]$props.DisplayName).Trim()',
      '      $uninstallCmd = [string]$props.UninstallString',
      '      $isTarget = ($displayName -and $displayName -eq $productName) -or ($uninstallCmd -and $installDir -and $uninstallCmd.IndexOf($installDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)',
      '      if (-not $isTarget) { continue }',
      '      $registryVersion = ([string]$props.DisplayVersion).Trim()',
      '      if (-not $registryVersion) { continue }',
      '      if (-not $installedVersion) { $installedVersion = "registry=$registryVersion" }',
      '      if ($registryVersion -eq $version) { $installedVersion = "registry=$registryVersion"; $versionMatched = $true; break }',
      '    }',
      '  }',
      '}',
      '$versionCheckReliable = [bool]$installedVersion',
      'if (-not $versionCheckReliable) {',
      "  $installedVersion = 'unknown'",
      '  $versionMatched = $installed',
      '  Write-UpdateLog "version check unavailable (exe VersionInfo and registry DisplayVersion missing); falling back to appExeExists=$installed"',
      '}',
      'Write-UpdateLog "version check: target=$version installedVersion=$installedVersion matched=$versionMatched reliable=$versionCheckReliable"',
      'if ($code -eq 0 -and $installed -and $versionMatched) {',
      '  Write-UpdateLog "install completed: exitCode=$code installedVersion=$installedVersion"',
      '  if ($form -and -not $form.IsDisposed) { try { $form.Close(); $form.Dispose() } catch {} }',
      '  Start-Process -FilePath $appExe -WorkingDirectory $installDir',
      '} else {',
      '  $reason = if ($code -ne 0) { "安装程序退出码：$code" } elseif (-not $installed) { "未找到应用可执行文件" } else { "安装后版本仍为 $installedVersion，未升级到 $version" }',
      '  Write-UpdateLog "install failed: exitCode=$code appExeExists=$installed installedVersion=$installedVersion targetVersion=$version reason=$reason"',
      '  if ($form -and -not $form.IsDisposed) { try { $form.Close(); $form.Dispose() } catch {} }',
      `  try { [System.Windows.Forms.MessageBox]::Show(("更新安装没有成功（{0}）。" -f $reason) + [Environment]::NewLine + ("目标版本：{0}，当前版本：{1}" -f $version, $installedVersion) + [Environment]::NewLine + "日志：" + $logPath, "${product} 更新", "OK", "Warning") | Out-Null } catch {}`,
      '  if ($installed) { Start-Process -FilePath $appExe -WorkingDirectory $installDir }',
      '}',
      'Remove-Item -LiteralPath ($scriptPath + \'.ready\') -Force',
      'Remove-Item -LiteralPath $scriptPath -Force',
    ].join('\r\n') + '\r\n'
  }

  private installerPath(release: UpdateReleaseInfo): string {
    return path.join(this.options.updatesDir, release.installerName)
  }

  private checksumSidecarPath(release: UpdateReleaseInfo): string {
    return `${this.installerPath(release)}.sha256`
  }

  private isCachedInstallerReady(release: UpdateReleaseInfo): boolean {
    const installerPath = this.installerPath(release)
    if (!existsSync(installerPath)) return false
    try {
      const content = readFileSync(
        this.checksumSidecarPath(release),
        'utf8',
      ).trim()
      const [checksum = '', listedName = ''] = content.split(/\s+/u)
      if (!/^[a-f0-9]{64}$/iu.test(checksum)) return false
      const expected = normalizeSha256(release.sha256)
      if (expected && checksum.toLowerCase() !== expected) return false
      return (
        !listedName ||
        listedName.toLowerCase() === release.installerName.toLowerCase()
      )
    } catch {
      return false
    }
  }

  private async sha256File(filePath: string): Promise<string> {
    const hash = createHash('sha256')
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(filePath)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.once('end', () => resolve())
      stream.once('error', reject)
    })
    return hash.digest('hex')
  }

  private userAgent(): string {
    return `${this.userAgentProduct}/${this.options.currentVersion}`
  }

  private withCacheBuster(url: string, manual: boolean): string {
    if (!manual) return url
    const separator = url.includes('?') ? '&' : '?'
    return `${url}${separator}t=${Date.now()}`
  }

  private asCheckFailure(error: unknown): CheckFailure {
    if (error instanceof CheckFailure) return error
    const message = error instanceof Error ? error.message : String(error)
    if (/超时|timeout|ETIMEDOUT/iu.test(message)) {
      return new CheckFailure({
        kind: 'timeout',
        message: '连接更新服务器超时，请检查网络后重试。',
      })
    }
    if (
      /Failed to fetch|fetch failed|net::|ERR_|ECONN|ENOTFOUND|EAI_AGAIN|socket|aborted/iu.test(
        message,
      )
    ) {
      return new CheckFailure({
        kind: 'network',
        message: '无法连接 GitHub 或更新服务，请检查网络后重试。',
      })
    }
    return new CheckFailure({
      kind: 'network',
      message: message || '检查更新失败，请稍后重试。',
    })
  }

  private combineCheckFailures(failures: CheckFailureInfo[]): CheckFailure {
    if (failures.length === 0) {
      return new CheckFailure({
        kind: 'network',
        message: '检查更新失败，请稍后重试。',
      })
    }
    if (failures.some((item) => item.kind === 'network')) {
      return new CheckFailure({
        kind: 'network',
        message: '无法连接 GitHub 或更新服务，请检查网络后重试。',
      })
    }
    if (failures.some((item) => item.kind === 'timeout')) {
      return new CheckFailure({
        kind: 'timeout',
        message: '连接更新服务器超时，请检查网络后重试。',
      })
    }
    const rateLimited = failures.find((item) => item.kind === 'ratelimit')
    if (rateLimited) return new CheckFailure(rateLimited)
    if (failures.every((item) => item.kind === 'missing')) {
      return new CheckFailure({
        kind: 'missing',
        message: 'GitHub 上还没有正式发布记录。',
      })
    }
    const last = failures[failures.length - 1]!
    if (last.kind === 'missing') {
      return new CheckFailure({
        kind: 'missing',
        message: 'GitHub 上还没有正式发布记录。',
      })
    }
    return new CheckFailure(last)
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    externalSignal?: AbortSignal,
  ): Promise<Response> {
    const controller = new AbortController()
    let timedOut = false
    const signal = externalSignal
      ? AbortSignal.any([controller.signal, externalSignal])
      : controller.signal
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, Math.max(1000, timeoutMs))
    try {
      return await this.options.fetchImpl(url, {
        ...init,
        signal,
      })
    } catch (error) {
      if (timedOut) {
        throw new Error('连接更新服务器超时，请检查网络后重试。')
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  private async readTextWithTimeout(
    response: Response,
    timeoutMs: number,
  ): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        response.text(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('读取更新信息超时，请稍后重试。')),
            Math.max(1000, timeoutMs),
          )
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async readChunk(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    timeoutMs: number,
  ): Promise<ReadableStreamReadResult<Uint8Array>> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void reader.cancel().catch(() => undefined)
            reject(new Error('下载超时，请检查网络后重试。'))
          }, timeoutMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private describeError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error)
    if (/aborted|AbortError/iu.test(message)) return '下载已取消。'
    if (
      /Failed to fetch|fetch failed|net::|ERR_|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/iu.test(
        message,
      )
    ) {
      return '无法连接更新服务器，请检查网络后重试。'
    }
    return message || '更新失败，请稍后重试。'
  }

  private setState(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch }
    this.options.emit?.(this.getState())
  }
}
