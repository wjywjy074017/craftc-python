import { DiffEditor } from '@monaco-editor/react'
import { useEffect, useState } from 'react'
import type { AiPatchFile, LanguageId } from '../../shared/types'
import { monaco } from '../monaco'
import type { ResolvedTheme } from '../theme'
import { Icon } from './Icon'

interface DiffModalProps {
  patches: AiPatchFile[]
  language: LanguageId | null
  theme: ResolvedTheme
  busy: boolean
  onApply: () => void
  onClose: () => void
}

export function DiffModal({
  patches,
  language,
  theme,
  busy,
  onApply,
  onClose,
}: DiffModalProps) {
  const [activePath, setActivePath] = useState(patches[0]?.relativePath ?? '')
  const active = patches.find((patch) => patch.relativePath === activePath)
  const modelKey = encodeURIComponent(activePath || 'empty')
  const originalModelPath = `craftc-diff://original/${modelKey}`
  const modifiedModelPath = `craftc-diff://modified/${modelKey}`

  useEffect(() => {
    if (!active && patches[0]) setActivePath(patches[0].relativePath)
  }, [active, patches])

  useEffect(() => {
    return () => {
      const originalUri = monaco.Uri.parse(originalModelPath)
      const modifiedUri = monaco.Uri.parse(modifiedModelPath)
      setTimeout(() => {
        monaco.editor.getModel(originalUri)?.dispose()
        monaco.editor.getModel(modifiedUri)?.dispose()
      }, 0)
    }
  }, [modifiedModelPath, originalModelPath])

  return (
    <div className="modal-backdrop">
      <section
        className={`diff-modal ${language ? `language-tone-${language}` : ''}`}
      >
        <header className="modal-header">
          <div>
            <span className="panel-kicker">SAFE APPLY</span>
            <h2>AI 修改预览</h2>
          </div>
          <button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭预览">
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="diff-note">
          仅展示本地 Diff。点击“快照并应用”后才会创建快照并原子写入。
        </div>
        <div className="diff-tabs">
          {patches.map((patch) => (
            <button
              key={patch.relativePath}
              className={activePath === patch.relativePath ? 'active' : ''}
              onClick={() => setActivePath(patch.relativePath)}
              title={patch.relativePath}
            >
              {patch.relativePath}
            </button>
          ))}
        </div>
        <div className="diff-editor">
          {active && (
            <DiffEditor
              original={active.original}
              modified={active.proposed}
              originalModelPath={originalModelPath}
              modifiedModelPath={modifiedModelPath}
              keepCurrentOriginalModel
              keepCurrentModifiedModel
              language={active.language}
              theme={theme === 'dark' ? 'craftc-dark' : 'craftc-light'}
              options={{
                automaticLayout: true,
                readOnly: true,
                renderSideBySide: true,
                minimap: { enabled: false },
                fontFamily:
                  "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
                fontSize: 13,
                scrollBeyondLastLine: false,
              }}
            />
          )}
        </div>
        <footer className="modal-footer">
          <button className="secondary-button" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="primary-button" onClick={onApply} disabled={busy}>
            {busy ? '正在应用…' : '快照并应用'}
          </button>
        </footer>
      </section>
    </div>
  )
}
