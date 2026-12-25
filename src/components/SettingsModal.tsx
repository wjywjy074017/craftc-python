import { useEffect, useRef, useState } from 'react'
import type {
  AiCacheInfo,
  AiProviderConfig,
  ApiKeyState,
  RuntimeInfo,
  RuntimeOverrides,
  UpdateState,
} from '../../shared/types'
import type { ResolvedTheme, ThemeMode } from '../theme'
import { Icon } from './Icon'

const SETTINGS_SECTIONS = [
  { id: 'appearance', label: '\u5916\u89c2' },
  { id: 'ai', label: 'AI \u670d\u52a1' },
  { id: 'runtime', label: '\u8fd0\u884c\u65f6' },
  { id: 'update', label: '\u8f6f\u4ef6\u66f4\u65b0' },
] as const

type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

interface SettingsModalProps {
  apiKeyState: ApiKeyState | null
  runtimes: RuntimeInfo[]
  themeMode: ThemeMode
  resolvedTheme: ResolvedTheme
  updateState: UpdateState | null
  onClose: () => void
  onThemeModeChange: (mode: ThemeMode) => void
  onApiKeySaved: (state: ApiKeyState) => void
  onRuntimesSaved: (runtimes: RuntimeInfo[]) => void
  onCheckUpdate: () => void
  onShowUpdate: () => void
}

function describeUpdate(state: UpdateState | null): string {
  if (!state) return '正在读取版本信息…'
  switch (state.status) {
    case 'idle':
      return '点击“检查更新”从 GitHub 获取最新正式版本。'
    case 'checking':
      return '正在连接 GitHub 检查最新版本…'
    case 'up-to-date':
      return `当前已是最新版本 v${state.currentVersion}。`
    case 'available':
      return `发现新版本 v${state.release?.version ?? ''}，可查看更新内容并一键更新。`
    case 'downloading':
      return `正在下载 v${state.release?.version ?? ''}（${Math.round(state.progress * 100)}%）…`
    case 'downloaded':
      return `v${state.release?.version ?? ''} 更新包已下载并通过校验，可立即安装。`
    case 'installing':
      return '正在安装更新，应用即将自动重启。'
    case 'error':
      return state.error || '检查更新失败，请稍后重试。'
    default:
      return ''
  }
}

function updateStatusLabel(state: UpdateState | null): string {
  switch (state?.status) {
    case 'checking':
      return '检查中'
    case 'up-to-date':
      return '已是最新'
    case 'available':
      return '发现新版本'
    case 'downloading':
      return '下载中'
    case 'downloaded':
      return '等待安装'
    case 'installing':
      return '安装中'
    case 'error':
      return '更新失败'
    default:
      return '待检查'
  }
}

export function SettingsModal({
  apiKeyState,
  runtimes,
  themeMode,
  resolvedTheme,
  updateState,
  onClose,
  onThemeModeChange,
  onApiKeySaved,
  onRuntimesSaved,
  onCheckUpdate,
  onShowUpdate,
}: SettingsModalProps) {
  const [apiKey, setApiKey] = useState('')
  const [provider, setProvider] = useState<AiProviderConfig>({
    endpoint: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
  })
  const [cacheInfo, setCacheInfo] = useState<AiCacheInfo>({
    entries: 0,
    bytes: 0,
    location: '',
  })
  const [overrides, setOverrides] = useState<RuntimeOverrides>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>('appearance')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useRef<
    Partial<Record<SettingsSectionId, HTMLElement | null>>
  >({})

  const jumpToSection = (id: SettingsSectionId) => {
    const container = scrollRef.current
    const section = sectionRefs.current[id]
    if (!container || !section) return
    const top =
      section.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop -
      12
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    setActiveSection(id)
  }

  const handleScroll = () => {
    const container = scrollRef.current
    if (!container) return
    const containerTop = container.getBoundingClientRect().top
    let current: SettingsSectionId = 'appearance'
    for (const item of SETTINGS_SECTIONS) {
      const section = sectionRefs.current[item.id]
      if (section && section.getBoundingClientRect().top - containerTop <= 24) {
        current = item.id
      }
    }
    setActiveSection(current)
  }

  useEffect(() => {
    void Promise.all([
      window.craftc.runtime.getOverrides(),
      window.craftc.ai.getProviderConfig(),
      window.craftc.ai.getCacheInfo(),
    ]).then(([runtimeOverrides, providerConfig, aiCacheInfo]) => {
      setOverrides(runtimeOverrides)
      setProvider(providerConfig)
      setCacheInfo(aiCacheInfo)
    })
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const saveKey = async () => {
    setBusy(true)
    setMessage('')
    try {
      const state = await window.craftc.ai.saveApiKey(apiKey)
      onApiKeySaved(state)
      setApiKey('')
      setMessage('API Key 已通过系统安全存储加密保存。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const clearKey = async () => {
    setBusy(true)
    try {
      const state = await window.craftc.ai.clearApiKey()
      onApiKeySaved(state)
      setMessage('API Key 已清除。')
    } finally {
      setBusy(false)
    }
  }

  const saveProvider = async () => {
    setBusy(true)
    setMessage('')
    try {
      const saved = await window.craftc.ai.saveProviderConfig(provider)
      setProvider(saved)
      setMessage('AI 服务地址和模型已保存。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const testConnection = async () => {
    setBusy(true)
    setMessage('正在测试 AI 连接…')
    try {
      const result = await window.craftc.ai.testConnection()
      const usage = result.usage
        ? `，Token：${result.usage.totalTokens}（缓存命中 ${result.usage.promptCacheHitTokens}）`
        : ''
      setMessage(
        `${result.message} 模型：${result.model}，耗时：${result.latencyMs} ms${usage}`,
      )
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const clearAiCache = async () => {
    setBusy(true)
    setMessage('')
    try {
      const info = await window.craftc.ai.clearCache()
      setCacheInfo(info)
      setMessage('本地 AI 响应缓存已清理。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const saveRuntimes = async () => {
    setBusy(true)
    setMessage('')
    try {
      const refreshed = await window.craftc.runtime.saveOverrides(overrides)
      onRuntimesSaved(refreshed)
      setMessage('运行时配置已刷新。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const field = (
    key: keyof RuntimeOverrides,
    label: string,
    placeholder: string,
  ) => (
    <label className="settings-field">
      <span>{label}</span>
      <input
        value={overrides[key] ?? ''}
        onChange={(event) =>
          setOverrides((current) => ({
            ...current,
            [key]: event.target.value,
          }))
        }
        placeholder={placeholder}
      />
    </label>
  )

  return (
    <div className="modal-backdrop">
      <section className="settings-modal">
        <header className="modal-header">
          <div>
            <span className="panel-kicker">CONFIGURATION</span>
            <h2>设置</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="关闭设置">
            <Icon name="close" size={18} />
          </button>
        </header>

        <nav className="settings-nav" aria-label={'\u8bbe\u7f6e\u5206\u533a'}>
          {SETTINGS_SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={activeSection === item.id ? 'active' : ''}
              onClick={() => jumpToSection(item.id)}
              aria-current={activeSection === item.id ? 'true' : undefined}
            >
              {item.label}
              {item.id === 'update' &&
              ['available', 'downloaded', 'error'].includes(
                updateState?.status ?? '',
              ) ? (
                <span
                  className={`settings-nav-dot status-${updateState?.status ?? 'idle'}`}
                  aria-hidden="true"
                />
              ) : null}
            </button>
          ))}
        </nav>

        <div
          className="settings-scroll"
          ref={scrollRef}
          onScroll={handleScroll}
        >
          <section
            className="settings-section"
            id="settings-appearance"
            ref={(el) => {
              sectionRefs.current.appearance = el
            }}
          >
            <h3>外观</h3>
            <p>
              主题会同步应用到编辑器、终端、Diff 和整个应用。
              当前实际显示：<strong>{resolvedTheme === 'dark' ? '黑夜' : '白天'}</strong>
            </p>
            <div className="theme-mode-options" role="group" aria-label="主题模式">
              {[
                { id: 'system' as const, label: '跟随系统' },
                { id: 'light' as const, label: '白天' },
                { id: 'dark' as const, label: '黑夜' },
              ].map((item) => (
                <button
                  key={item.id}
                  className={themeMode === item.id ? 'active' : ''}
                  onClick={() => onThemeModeChange(item.id)}
                  aria-pressed={themeMode === item.id}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          <section
            className="settings-section"
            id="settings-ai"
            ref={(el) => {
              sectionRefs.current.ai = el
            }}
          >
            <h3>AI 服务</h3>
            <p>
              Key 使用 Electron safeStorage 加密，仅在主进程读取。
              当前状态：
              <strong>
                {apiKeyState?.configured ? ' 已配置' : ' 未配置'}
              </strong>
            </p>
            <p>
              本地响应缓存：<strong>{cacheInfo.entries}</strong> 条，
              {formatBytes(cacheInfo.bytes)}。命中缓存不会产生新的 API 调用。
            </p>
            <label className="settings-field">
              <span>兼容接口地址</span>
              <input
                value={provider.endpoint}
                onChange={(event) =>
                  setProvider((current) => ({
                    ...current,
                    endpoint: event.target.value,
                  }))
                }
                placeholder="https://api.deepseek.com/chat/completions"
                disabled={busy}
              />
            </label>
            <label className="settings-field">
              <span>模型</span>
              <input
                value={provider.model}
                onChange={(event) =>
                  setProvider((current) => ({
                    ...current,
                    model: event.target.value,
                  }))
                }
                placeholder="deepseek-chat"
                disabled={busy}
              />
            </label>
            <label className="settings-field">
              <span>API Key</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-..."
                disabled={busy}
              />
            </label>
            <div className="settings-actions">
              <button
                className="secondary-button"
                onClick={saveProvider}
                disabled={busy}
              >
                保存服务配置
              </button>
              <button
                className="secondary-button"
                onClick={testConnection}
                disabled={busy || !apiKeyState?.configured}
              >
                测试连接
              </button>
              <button
                className="primary-button"
                onClick={saveKey}
                disabled={busy || !apiKey.trim()}
              >
                安全保存
              </button>
              <button
                className="secondary-button"
                onClick={clearKey}
                disabled={busy || !apiKeyState?.configured}
              >
                清除
              </button>
              <button
                className="secondary-button"
                onClick={() => void clearAiCache()}
                disabled={busy || cacheInfo.entries === 0}
              >
                清理 AI 缓存
              </button>
            </div>
          </section>

          <section
            className="settings-section"
            id="settings-runtime"
            ref={(el) => {
              sectionRefs.current.runtime = el
            }}
          >
            <h3>运行时路径</h3>
            <p>留空时自动从 PATH 和环境变量探测。</p>
            <div className="runtime-status-list">
              {runtimes.map((runtime) => (
                <div key={runtime.language}>
                  <span className={runtime.available ? 'ok' : 'missing'}>
                    {runtime.available ? '●' : '○'}
                  </span>
                  <strong>{runtime.displayName}</strong>
                  <span>{runtime.version || runtime.detail}</span>
                </div>
              ))}
            </div>
            {field('gcc', 'gcc.exe', 'C:\\mingw64\\bin\\gcc.exe')}
            {field('gpp', 'g++.exe', 'C:\\mingw64\\bin\\g++.exe')}
            {field('javac', 'javac.exe', 'C:\\jdk\\bin\\javac.exe')}
            {field('java', 'java.exe', 'C:\\jdk\\bin\\java.exe')}
            {field('python', 'python.exe', 'C:\\python\\python.exe')}
            <button
              className="primary-button"
              onClick={saveRuntimes}
              disabled={busy}
            >
              保存并重新检测
            </button>
          </section>

          <section
            className="settings-section update-settings-section"
            id="settings-update"
            ref={(el) => {
              sectionRefs.current.update = el
            }}
          >
            <div className="settings-section-head">
              <div>
                <span className="panel-kicker">UPDATES</span>
                <h3>软件更新</h3>
              </div>
              <span
                className={`settings-status-pill status-${updateState?.status ?? 'idle'}`}
              >
                {updateStatusLabel(updateState)}
              </span>
            </div>
            <div className="update-settings-copy">
              <span className="settings-version-chip">
                当前版本 v{updateState?.currentVersion ?? '—'}
              </span>
              <span>{describeUpdate(updateState)}</span>
            </div>
            <div className="settings-actions">
              <button
                className="primary-button"
                onClick={onCheckUpdate}
                disabled={
                  updateState?.status === 'checking' ||
                  updateState?.status === 'downloading' ||
                  updateState?.status === 'installing'
                }
              >
                {updateState?.status === 'checking' ? '正在检查…' : '检查更新'}
              </button>
              {updateState?.release &&
              updateState.status !== 'up-to-date' ? (
                <button className="secondary-button" onClick={onShowUpdate}>
                  查看更新详情
                </button>
              ) : null}
            </div>
            <p className="update-settings-note">
              启动后会自动检查最新正式版本。更新清单优先从 GitHub Pages 获取，下载自动选择可用的国内镜像线路；安装包通过 SHA-256 校验后即可一键安装并重启。
            </p>
          </section>
          {message && <div className="settings-message">{message}</div>}
        </div>
      </section>
    </div>
  )
}
