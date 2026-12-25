import type {
  LanguageId,
  LspServerStatus,
  RuntimeInfo,
} from '../../shared/types'
import {
  LANGUAGE_ORDER,
  LANGUAGE_PROFILES,
} from '../languageProfiles'
import { productAllowsFile } from '../../shared/product'
import { basename, languageFromPath } from '../utils'

interface LanguageHomeProps {
  selectedLanguage: LanguageId | null
  /** 专属版锁定语言：锁定后不显示语言选择页，只展示该语言工作台。 */
  lockedLanguage?: LanguageId | null
  productName?: string | null
  projectRoot: string
  sourceFiles: string[]
  runtimes: RuntimeInfo[]
  lspStatuses: LspServerStatus[]
  onSelectLanguage: (language: LanguageId) => void
  onResetLanguage: () => void
  onOpenProject: () => void
  onOpenFile: (relativePath: string) => void
  onCreateStarter: (
    language: LanguageId,
    fileName?: string,
    content?: string,
  ) => void
  onAskAi: (language: LanguageId) => void
}

function lspStateLabel(status: LspServerStatus | undefined): string {
  if (!status) return '待启动'
  if (status.state === 'ready') return '已连接'
  if (status.state === 'starting') return '启动中'
  if (status.state === 'error') return '异常'
  if (status.state === 'unavailable') return '缺失'
  return '未启动'
}

export function LanguageHome({
  selectedLanguage,
  lockedLanguage = null,
  productName = null,
  projectRoot,
  sourceFiles,
  runtimes,
  lspStatuses,
  onSelectLanguage,
  onResetLanguage,
  onOpenProject,
  onOpenFile,
  onCreateStarter,
  onAskAi,
}: LanguageHomeProps) {
  const activeLanguage = lockedLanguage ?? selectedLanguage
  if (!activeLanguage) {
    return (
      <section className="language-home" aria-label="选择编程语言">
        <header className="language-home-header">
          <span className="language-home-kicker">START WITH A LANGUAGE</span>
          <h1>这次想专攻哪种语言？</h1>
          <p>
            选择后进入该语言专属工作台。编译器、调试、终端和 AI 会自动围绕所选语言工作。
          </p>
        </header>
        <div className="language-choice-grid">
          {LANGUAGE_ORDER.map((language) => {
            const profile = LANGUAGE_PROFILES[language]
            const runtime = runtimes.find(
              (item) => item.language === language,
            )
            return (
              <button
                key={language}
                className={`language-choice-card language-tone-${language}`}
                onClick={() => onSelectLanguage(language)}
              >
                <span className="language-choice-mark">{profile.mark}</span>
                <span className="language-choice-copy">
                  <strong>{profile.label}</strong>
                  <small>{profile.badge}</small>
                </span>
                <span className="language-choice-description">
                  {profile.description}
                </span>
                <span
                  className={`language-choice-runtime ${runtime?.available ? 'ready' : 'missing'}`}
                >
                  {runtime?.available
                    ? `${runtime.version || profile.runtimeLabel} 已就绪`
                    : '尚未检测到运行时'}
                </span>
              </button>
            )
          })}
        </div>
        <div className="language-home-footer">
          <span>
            {projectRoot ? `当前工程：${basename(projectRoot)}` : '尚未打开工程'}
          </span>
          <button className="secondary-button" onClick={onOpenProject}>
            {projectRoot ? '切换工程目录' : '先选择一个工程目录'}
          </button>
        </div>
      </section>
    )
  }

  const profile = LANGUAGE_PROFILES[activeLanguage]
  const runtime = runtimes.find((item) => item.language === activeLanguage)
  const lspStatus =
    lspStatuses.find((item) => item.language === activeLanguage) ??
    (activeLanguage === 'cpp'
      ? lspStatuses.find((item) => item.language === 'c')
      : undefined)
  const languageFiles = sourceFiles
    .filter(
      (relativePath) =>
        languageFromPath(relativePath) === activeLanguage &&
        (!lockedLanguage || productAllowsFile(relativePath)),
    )
    .slice(0, 12)

  return (
    <section
      className={`language-workbench language-tone-${activeLanguage}`}
      aria-label={`${productName ?? profile.label} 专属工作台`}
    >
      <header className="language-workbench-header">
        <span className="language-workbench-mark">{profile.mark}</span>
        <div>
          <span className="language-home-kicker">
            {productName ? `${productName} · ${profile.badge}` : profile.badge}
          </span>
          <h1>{productName ? `${productName} 专属工作台` : `${profile.label} 专属工作台`}</h1>
          <p>{profile.description}</p>
        </div>
        {lockedLanguage ? null : (
          <button className="secondary-button" onClick={onResetLanguage}>
            更换语言
          </button>
        )}
      </header>

      <div className="language-workbench-grid">
        <section className="language-runtime-card">
          <span className="language-card-label">运行环境</span>
          <strong>{runtime?.displayName || profile.runtimeLabel}</strong>
          <div className="language-runtime-status">
            <span className={runtime?.available ? 'ready' : 'missing'}>
              {runtime?.available ? '● 已就绪' : '○ 未检测到'}
            </span>
            <span>{runtime?.version || runtime?.detail || '等待检测'}</span>
          </div>
          <div className="language-runtime-status">
            <span className={`lsp-status lsp-${lspStatus?.state || 'stopped'}`}>
              LSP
            </span>
            <span>{lspStateLabel(lspStatus)}</span>
          </div>
          <div className="language-feature-list">
            {profile.features.map((feature) => (
              <span key={feature}>{feature}</span>
            ))}
          </div>
        </section>

        <section className="language-action-card">
          <span className="language-card-label">开始使用</span>
          <button className="primary-button" onClick={onOpenProject}>
            {projectRoot ? '切换工程目录' : '打开工程目录'}
          </button>
          <button
            className="secondary-button language-create-button"
            onClick={() => onCreateStarter(activeLanguage)}
          >
            新建并打开 {profile.fileName}
          </button>
          {profile.extras?.map((extra) => (
            <button
              key={extra.fileName}
              className="secondary-button language-create-button"
              onClick={() =>
                onCreateStarter(activeLanguage, extra.fileName, extra.content)
              }
            >
              {extra.label} · {extra.fileName}
            </button>
          ))}
          <button
            className="language-ai-button"
            onClick={() => onAskAi(activeLanguage)}
          >
            <span>✦</span>
            让 AI 生成 {profile.label} 示例
          </button>
        </section>

        <section className="language-files-card">
          <div>
            <span className="language-card-label">当前工程中的文件</span>
            <strong>
              {languageFiles.length > 0
                ? `${languageFiles.length} 个 ${profile.label} 文件`
                : `还没有 ${profile.label} 文件`}
            </strong>
          </div>
          <div className="language-file-list">
            {languageFiles.map((relativePath) => (
              <button
                key={relativePath}
                onClick={() => onOpenFile(relativePath)}
                title={relativePath}
              >
                {basename(relativePath)}
              </button>
            ))}
          </div>
        </section>
      </div>
    </section>
  )
}
