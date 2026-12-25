import type { UpdateReleaseInfo } from '../../shared/types'
import updateConfig from '../../update-config.json'
import { PRODUCT } from '../../shared/product'

// 专属版（C / C++ / Java / Python）使用 products.json 里的独立身份与更新通道；
// 完整多语言版继续使用 update-config.json。
const activeUpdateConfig = PRODUCT
  ? {
      owner: PRODUCT.owner,
      repo: PRODUCT.repo,
      productName: PRODUCT.productName,
      appExeName: PRODUCT.appExeName,
      assetNamePattern: PRODUCT.assetNamePattern,
      pagesBase: PRODUCT.pagesBase,
      mirrorPrefixes: updateConfig.mirrorPrefixes,
    }
  : updateConfig

export const UPDATE_OWNER = activeUpdateConfig.owner
export const UPDATE_REPO_NAME = activeUpdateConfig.repo
export const UPDATE_REPO = `${UPDATE_OWNER}/${UPDATE_REPO_NAME}`
export const UPDATE_PRODUCT_NAME = activeUpdateConfig.productName
export const UPDATE_APP_EXE_NAME = activeUpdateConfig.appExeName
export const UPDATE_ASSET_NAME_PATTERN = activeUpdateConfig.assetNamePattern
export const UPDATE_PAGES_BASE = activeUpdateConfig.pagesBase.replace(/\/+$/u, '')
export const UPDATE_MANIFEST_URL = `${UPDATE_PAGES_BASE}/updates/latest.json`
export const UPDATE_RELEASES_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`
export const UPDATE_RELEASES_PAGE = `https://github.com/${UPDATE_REPO}/releases`
export const UPDATE_RAW_MANIFEST_URL = `https://raw.githubusercontent.com/${UPDATE_REPO}/main/docs/updates/latest.json`
export const UPDATE_MIRROR_PREFIXES: string[] = Array.isArray(activeUpdateConfig.mirrorPrefixes)
  ? activeUpdateConfig.mirrorPrefixes.filter(
      (item): item is string => typeof item === 'string' && item.length > 0,
    )
  : []

/**
 * 启动更新安装脚本（PowerShell 启动器）时传给 child_process.spawn 的选项。
 *
 * 历史结论（已被真实 0.5.9 → 0.5.10 升级失败证伪）：此前认为 `detached:false` 的直接子进程
 * 会在主进程 `app.quit()` 后继续存活。实际上 Node/Electron 在 Windows 上会为子进程建立
 * Job 对象（KILL_ON_JOB_CLOSE），主进程退出时未脱离 Job 的直接子进程会被一并终止，
 * 安装脚本中途消失，用户看到的是应用直接消失、没有进度窗/错误提示、版本未升级。
 *
 * 现方案（启动器 + 独立助手 + `.ready` 握手）：
 * 1. Electron 用 `{ detached:false, stdio:'ignore', windowsHide:true }` + `-WindowStyle Hidden`
 *    只启动“启动器”（此时没有 UI）。windowsHide:true 仅用于启动器：它会设置 STARTUPINFO 的
 *    SW_HIDE，直接启动带 WinForms 窗口的进程会吞掉第一次 ShowWindow；启动器本身不需要窗口。
 * 2. 启动器立即用 `Start-Process powershell.exe ... -WindowStyle Hidden -File <自身> -Launched`
 *    拉起独立助手（ShellExecute，不受主进程 Job 约束），把助手 PID 或 `error:...` 写入
 *    `<脚本>.ready`，随后启动器退出；真正的助手只隐藏控制台，WinForms 进度窗/提示框正常可见。
 * 3. 主进程等待 `.ready`（见 UpdateService.waitForHelperReady，15 s 超时），拿到数字 PID 才
 *    `app.quit()`；收到 `error:` 或超时则不退出并在 UI 报错。
 *
 * 不能用 detached: true：Windows 11 + PowerShell 5.1 实测（Electron 37）DETACHED_PROCESS 会让
 * powershell.exe 约 0.5 秒内以退出码 0 静默退出，`-File` 指定的脚本完全不执行。
 */
export const UPDATE_HELPER_SPAWN_OPTIONS = {
  detached: false,
  stdio: 'ignore',
  windowsHide: true,
} as const

function isGitHubUrl(url: string): boolean {
  return /^https:\/\/(?:github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com)\//iu.test(
    url,
  )
}

export function buildGitHubMirrorUrls(
  url: string,
  prefixes: string[] = UPDATE_MIRROR_PREFIXES,
): string[] {
  const trimmed = url.trim()
  if (!trimmed) return []
  const result: string[] = []
  const seen = new Set<string>()
  const add = (candidate: string) => {
    if (!candidate || seen.has(candidate)) return
    seen.add(candidate)
    result.push(candidate)
  }
  if (isGitHubUrl(trimmed)) {
    for (const prefix of prefixes) {
      if (!prefix) continue
      const normalized = prefix.endsWith('/') ? prefix : `${prefix}/`
      add(`${normalized}${trimmed}`)
    }
  }
  add(trimmed)
  return result
}

export const DEFAULT_MANIFEST_URLS = [
  UPDATE_MANIFEST_URL,
  ...buildGitHubMirrorUrls(UPDATE_RAW_MANIFEST_URL, UPDATE_MIRROR_PREFIXES.slice(0, 2)),
]

export interface GitHubReleaseAsset {
  name?: string
  browser_download_url?: string
  size?: number
}

export interface GitHubReleasePayload {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  published_at?: string
  draft?: boolean
  prerelease?: boolean
  assets?: GitHubReleaseAsset[]
}

interface ParsedVersion {
  core: number[]
  prerelease: string
}

function parseVersionParts(version: string): ParsedVersion {
  const normalized = version.trim().replace(/^v/iu, '')
  const [corePart = '', ...rest] = normalized.split('-')
  const core = corePart.split('.').map((part) => {
    const match = part.match(/^\d+/u)
    return match ? Number(match[0]) : 0
  })
  while (core.length < 3) core.push(0)
  return { core, prerelease: rest.join('-') }
}

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/iu, '')
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersionParts(left)
  const b = parseVersionParts(right)
  const length = Math.max(a.core.length, b.core.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (a.core[index] ?? 0) - (b.core[index] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  if (a.prerelease === b.prerelease) return 0
  if (!a.prerelease) return 1
  if (!b.prerelease) return -1
  return a.prerelease.localeCompare(b.prerelease)
}

export function isNewerVersion(current: string, latest: string): boolean {
  return compareVersions(latest, current) > 0
}

export function normalizeSha256(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.trim().toLowerCase()
  return /^[a-f0-9]{64}$/u.test(text) ? text : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isSafeHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === 'https:' &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

function sanitizeInstallerName(value: unknown): string {
  const name = stringValue(value)
  if (!name || name.length > 200) return ''
  if (name === '.' || name === '..' || name.includes('..')) return ''
  if (/[\\/]/u.test(name)) return ''
  if (!name.toLowerCase().endsWith('.exe')) return ''
  return name
}

function uniqueHttpsUrls(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const url = stringValue(value)
    if (!url || !isSafeHttpsUrl(url) || seen.has(url)) continue
    seen.add(url)
    result.push(url)
  }
  return result
}

export function parseManifestPayload(
  payload: unknown,
  architecture = 'x64',
): UpdateReleaseInfo | null {
  if (!isRecord(payload)) return null
  if (payload.schemaVersion !== 1) return null
  const tagName = stringValue(payload.tagName)
  const version = normalizeVersion(stringValue(payload.version) || tagName)
  if (!version || !/^\d+(?:\.\d+)+/u.test(version)) return null
  const installer = payload.installer
  if (!isRecord(installer)) return null
  const installerName = sanitizeInstallerName(installer.name)
  if (!installerName) return null
  const arch = architecture === 'arm64' ? 'arm64' : 'x64'
  const lowerName = installerName.toLowerCase()
  const matchesArch =
    lowerName.endsWith(`setup-${arch}.exe`) ||
    (arch === 'x64' && lowerName.endsWith('setup-x64.exe'))
  if (!matchesArch) return null
  const downloadUrls = uniqueHttpsUrls(
    Array.isArray(installer.urls) ? installer.urls : [installer.url],
  )
  if (downloadUrls.length === 0) return null
  const sha256 = normalizeSha256(installer.sha256)
  const sizeValue = Number(installer.size ?? 0)
  const installerSize =
    Number.isFinite(sizeValue) && sizeValue > 0 ? Math.floor(sizeValue) : 0
  const rawChecksumUrls: unknown[] = []
  if (Array.isArray(payload.checksumUrls)) {
    rawChecksumUrls.push(...payload.checksumUrls)
  }
  if (typeof payload.checksumsUrl === 'string') {
    rawChecksumUrls.push(payload.checksumsUrl)
  }
  if (isRecord(payload.checksums)) {
    if (Array.isArray(payload.checksums.urls)) {
      rawChecksumUrls.push(...payload.checksums.urls)
    }
    if (typeof payload.checksums.url === 'string') {
      rawChecksumUrls.push(payload.checksums.url)
    }
  }
  const checksumUrls: string[] = []
  const seenChecksums = new Set<string>()
  for (const raw of rawChecksumUrls) {
    const url = stringValue(raw)
    if (!url || !isSafeHttpsUrl(url)) continue
    for (const candidate of buildGitHubMirrorUrls(url)) {
      if (seenChecksums.has(candidate)) continue
      seenChecksums.add(candidate)
      checksumUrls.push(candidate)
    }
  }
  if (!sha256 && checksumUrls.length === 0) return null
  const downloadUrl =
    downloadUrls.find((url) => /^https:\/\/github\.com\//iu.test(url)) ??
    downloadUrls[0]!
  const checksumsUrl = checksumUrls[0] ?? ''
  const htmlUrl = stringValue(payload.htmlUrl)
  const githubUrl = stringValue(payload.githubUrl)
  const notes =
    typeof payload.notes === 'string'
      ? payload.notes
      : typeof payload.body === 'string'
        ? payload.body
        : ''
  return {
    version,
    tagName: tagName || `v${version}`,
    name: stringValue(payload.name) || `${UPDATE_PRODUCT_NAME} ${version}`,
    notes,
    publishedAt: stringValue(payload.publishedAt),
    htmlUrl: isSafeHttpsUrl(htmlUrl)
      ? htmlUrl
      : isSafeHttpsUrl(githubUrl)
        ? githubUrl
        : UPDATE_RELEASES_PAGE,
    installerName,
    installerSize,
    downloadUrl,
    downloadUrls,
    checksumsUrl,
    checksumUrls,
    sha256,
  }
}

export function parseReleasePayload(
  payload: GitHubReleasePayload,
  architecture = 'x64',
  mirrorPrefixes: string[] = UPDATE_MIRROR_PREFIXES,
): UpdateReleaseInfo | null {
  if (payload.draft || payload.prerelease) return null
  const tagName = (payload.tag_name ?? '').trim()
  const version = normalizeVersion(tagName || payload.name || '')
  if (!version || !/^\d+(?:\.\d+)+/u.test(version)) return null
  const arch = architecture === 'arm64' ? 'arm64' : 'x64'
  const assets = Array.isArray(payload.assets) ? payload.assets : []
  const installer =
    assets.find((asset) =>
      (asset.name ?? '').toLowerCase().endsWith(`setup-${arch}.exe`),
    ) ??
    assets.find((asset) =>
      (asset.name ?? '').toLowerCase().endsWith('setup-x64.exe'),
    )
  if (!installer?.name || !installer.browser_download_url) return null
  const checksums = assets.find((asset) => {
    const name = (asset.name ?? '').toLowerCase()
    return (
      (name === 'sha256sums.txt' || name.endsWith('.sha256')) &&
      Boolean(asset.browser_download_url)
    )
  })
  const downloadUrl = installer.browser_download_url
  const checksumsUrl = checksums?.browser_download_url ?? ''
  return {
    version,
    tagName: tagName || `v${version}`,
    name: (payload.name ?? `${UPDATE_PRODUCT_NAME} ${version}`).trim(),
    notes: payload.body ?? '',
    publishedAt: payload.published_at ?? '',
    htmlUrl: payload.html_url || UPDATE_RELEASES_PAGE,
    installerName: installer.name,
    installerSize: Number(installer.size ?? 0),
    downloadUrl,
    downloadUrls: buildGitHubMirrorUrls(downloadUrl, mirrorPrefixes),
    checksumsUrl,
    checksumUrls: checksumsUrl
      ? buildGitHubMirrorUrls(checksumsUrl, mirrorPrefixes)
      : [],
    sha256: '',
  }
}

export function parseChecksum(content: string, fileName: string): string | null {
  const target = fileName.trim().toLowerCase()
  for (const line of content.split(/\r?\n/u)) {
    const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/u)
    if (!match) continue
    const listed = match[2]?.trim().split(/[\\/]/u).pop()?.toLowerCase()
    if (listed === target) return match[1]!.toLowerCase()
  }
  return null
}
