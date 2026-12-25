import { useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { UpdateState } from '../../shared/types'
import { Icon } from './Icon'

interface UpdateDialogProps {
  state: UpdateState
  onClose: () => void
  onSkip: () => void
  onDownload: () => void
  onInstall: () => void
  onCancelDownload: () => void
  onOpenRelease: (url: string) => void
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value: string): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

export function UpdateDialog({
  state,
  onClose,
  onSkip,
  onDownload,
  onInstall,
  onCancelDownload,
  onOpenRelease,
}: UpdateDialogProps) {
  const dialogRef = useRef<HTMLElement | null>(null)
  const release = state.release
  const installing = state.status === 'installing'
  useEffect(() => {
    dialogRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !installing) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [installing, onClose])

  if (!release) return null
  const downloading = state.status === 'downloading'
  const downloaded = state.status === 'downloaded'
  const percent = Math.round(Math.max(0, Math.min(1, state.progress)) * 100)
  const published = formatDate(release.publishedAt)

  return (
    <div className="modal-backdrop update-backdrop">
      <section
        ref={dialogRef}
        className="update-dialog"
        data-status={state.status}
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-dialog-title"
        tabIndex={-1}
      >
        <header className="modal-header update-header">
          <div className="update-heading">
            <span className="update-brand-mark" aria-hidden="true">C</span>
            <div>
              <span className="panel-kicker">SOFTWARE UPDATE</span>
              <h2 id="update-dialog-title">发现新版本 v{release.version}</h2>
              <p className="update-subtitle">
                当前版本 v{state.currentVersion} · 一键更新并自动重启
              </p>
            </div>
          </div>
          <button
            className="icon-button update-close"
            onClick={onClose}
            disabled={installing}
            aria-label="关闭"
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="update-body">
          <div className="update-hero">
            <div className="update-version-route">
              <span className="update-version-old">v{state.currentVersion}</span>
              <span className="update-version-arrow" aria-hidden="true">→</span>
              <span className="update-version-pill">v{release.version}</span>
            </div>
            <div className="update-meta">
              {published && (
                <span className="update-meta-chip">发布于 {published}</span>
              )}
              {release.installerSize > 0 && (
                <span className="update-meta-chip">
                  安装包 {formatSize(release.installerSize)}
                </span>
              )}
              <span className="update-meta-chip">自动选择可用线路</span>
            </div>
            <button
              className="update-link-button"
              onClick={() => onOpenRelease(release.htmlUrl)}
              disabled={installing}
            >
              打开发布页 ↗
            </button>
          </div>

          {installing ? (
            <div className="update-installing">
              <span className="update-spinner" aria-hidden="true" />
              <div>
                <strong>正在安装 {release.name}</strong>
                <p>
                  应用即将自动关闭并重新启动，请稍候片刻，不要手动结束安装进程。
                </p>
              </div>
            </div>
          ) : (
            <section className="update-notes-section">
              <div className="update-section-heading">
                <h3>更新内容</h3>
                <span>WHAT&apos;S NEW</span>
              </div>
              <div className="update-notes">
                {release.notes.trim() ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {release.notes}
                  </ReactMarkdown>
                ) : (
                  <p>本次更新包含稳定性与使用体验改进。</p>
                )}
              </div>
            </section>
          )}

          {downloading && (
            <div className="update-progress" role="status">
              <div className="update-progress-head">
                <span>正在下载更新包</span>
                <strong>{percent}%</strong>
              </div>
              <div
                className="update-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                <div
                  className="update-progress-bar"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="update-progress-meta">
                <span>
                  {formatSize(state.downloadedBytes)} /{' '}
                  {formatSize(state.totalBytes || release.installerSize)}
                </span>
                <span>支持国内镜像 · 完成后校验 SHA-256</span>
              </div>
            </div>
          )}

          {downloaded && (
            <div className="update-ready">
              <span className="update-ready-icon" aria-hidden="true">
                <Icon name="check" size={15} />
              </span>
              <div>
                <strong>更新包已就绪</strong>
                <span>
                  已通过 SHA-256 校验。安装前会自动保存未保存的文件，随后应用将关闭并重新启动。
                </span>
              </div>
            </div>
          )}

          {state.status === 'error' && (
            <div className="update-error" role="alert">
              <strong>更新未完成</strong>
              <span>{state.error || '更新失败，请稍后重试。'}</span>
              {state.failedStage === 'install' && (
                <span>
                  应用未退出，仍在当前版本运行；安装包已保留，可直接点击“重试安装”。
                </span>
              )}
            </div>
          )}
        </div>

        <footer className="update-footer">
          {installing ? (
            <span className="update-footer-hint">正在安装，应用即将自动重启…</span>
          ) : downloading ? (
            <>
              <span className="update-footer-hint">
                关闭窗口后会在后台继续下载，完成后会提示你安装。
              </span>
              <div className="update-footer-actions">
                <button className="secondary-button" onClick={onClose}>
                  后台下载
                </button>
                <button className="secondary-button" onClick={onCancelDownload}>
                  取消下载
                </button>
              </div>
            </>
          ) : downloaded ? (
            <>
              <span className="update-footer-hint">安装前会自动保存未保存的修改。</span>
              <div className="update-footer-actions">
                <button className="secondary-button update-later-button" onClick={onClose}>
                  稍后安装
                </button>
                <button className="primary-button update-primary-button" onClick={onInstall}>
                  立即安装并重启
                </button>
              </div>
            </>
          ) : state.status === 'error' ? (
            <>
              <button className="update-skip-button" onClick={onSkip}>
                跳过此版本
              </button>
              <div className="update-footer-actions">
                <button className="secondary-button" onClick={onClose}>
                  稍后提醒
                </button>
                <button className="primary-button update-primary-button" onClick={onDownload}>
                  {state.failedStage === 'install' ? '重试安装' : '重新下载'}
                </button>
              </div>
            </>
          ) : (
            <>
              <button className="update-skip-button" onClick={onSkip}>
                跳过此版本
              </button>
              <div className="update-footer-actions">
                <button className="secondary-button" onClick={onClose}>
                  稍后提醒
                </button>
                <button className="primary-button update-primary-button" onClick={onDownload}>
                  立即更新
                </button>
              </div>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
