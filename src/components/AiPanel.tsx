import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useEffect, useState } from 'react'
import type {
  AiAction,
  AiResponse,
  LanguageId,
} from '../../shared/types'
import { LANGUAGE_PROFILES } from '../languageProfiles'
import { languageLabel } from '../utils'
import { Icon } from './Icon'

interface AiPanelProps {
  response: AiResponse | null
  error: string | null
  busy: boolean
  streamingText: string
  conversationCount: number
  historyCount: number
  language: LanguageId | null
  requestDraft: {
    key: number
    action: AiAction
    instruction: string
  } | null
  onRequest: (action: AiAction, instruction: string) => void
  onCancel: () => void
  onShowDiff: () => void
  onNewConversation: () => void
  onOpenHistory: () => void
  onClose: () => void
}

const ACTIONS: Array<{ id: AiAction; label: string; hint: string }> = [
  { id: 'chat', label: '问答', hint: '像和老师聊天一样提问，可连续追问' },
  { id: 'generate', label: '生成', hint: '描述需要的完整功能' },
  { id: 'explain', label: '解释', hint: '要求重点解释哪些部分' },
  { id: 'comment', label: '注释', hint: '需要补充哪类中文注释' },
  { id: 'review', label: '审查', hint: '关注安全、性能或兼容性' },
  { id: 'fix', label: '修复', hint: '粘贴报错日志或直接留空使用终端错误' },
]

export function AiPanel({
  response,
  error,
  busy,
  streamingText,
  conversationCount,
  historyCount,
  language,
  requestDraft,
  onRequest,
  onCancel,
  onShowDiff,
  onNewConversation,
  onOpenHistory,
  onClose,
}: AiPanelProps) {
  const [action, setAction] = useState<AiAction>('explain')
  const [instruction, setInstruction] = useState('')
  const selected = ACTIONS.find((item) => item.id === action)!
  const profile = language ? LANGUAGE_PROFILES[language] : null

  useEffect(() => {
    if (!requestDraft) return
    setAction(requestDraft.action)
    setInstruction(requestDraft.instruction)
  }, [requestDraft])

  return (
    <aside
      className={`ai-panel ${language ? `language-tone-${language}` : ''}`}
    >
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">LOCAL-SAFE AI</span>
          <div className="project-title">
            AI 助手{language ? ` · ${languageLabel(language)}` : ''}
          </div>
        </div>
        <div className="ai-heading-actions">
          <button className="new-chat-button" onClick={onOpenHistory}>
            历史{historyCount > 0 ? ` ${historyCount}` : ''}
          </button>
          {conversationCount > 0 && (
            <button
              className="new-chat-button"
              onClick={onNewConversation}
              disabled={busy}
            >
              新对话
            </button>
          )}
          <button className="icon-button" onClick={onClose} aria-label="关闭 AI 助手">
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <div className="ai-actions">
        {ACTIONS.map((item) => (
          <button
            key={item.id}
            className={action === item.id ? 'active' : ''}
            onClick={() => setAction(item.id)}
            disabled={busy}
            aria-pressed={action === item.id}
            title={item.hint}
          >
            {item.label}
          </button>
        ))}
      </div>
      <textarea
        className="ai-instruction"
        value={instruction}
        onChange={(event) => setInstruction(event.target.value)}
        onKeyDown={(event) => {
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key === 'Enter' &&
            !busy
          ) {
            event.preventDefault()
            onRequest(action, instruction)
          }
        }}
        placeholder={
          language
            ? `[${languageLabel(language)}] ${selected.hint}`
            : selected.hint
        }
        disabled={busy}
      />
      <button
        className={`primary-button ai-submit ${busy ? 'is-busy' : ''}`}
        title={busy ? '停止当前生成' : '执行当前任务（Ctrl+Enter）'}
        onClick={() => {
          if (busy) onCancel()
          else onRequest(action, instruction)
        }}
      >
        {busy ? '停止生成' : `执行${selected.label}`}
      </button>

      <div className="ai-result">
        {error && <div className="inline-error">{error}</div>}
        {busy && streamingText && (
          <div className="ai-stream">
            <div className="ai-result-meta">
              <span>AI 正在流式生成</span>
              <span>尚未写入磁盘</span>
            </div>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {streamingText}
            </ReactMarkdown>
          </div>
        )}
        {response?.warning && (
          <div className="inline-warning">{response.warning}</div>
        )}
        {response && (
          <>
            <div className="ai-result-meta">
              <span>{response.cached ? '本地缓存' : 'AI 实时结果'}</span>
              {response.usage && (
                <span>
                  {response.cached
                    ? `原请求 ${response.usage.totalTokens} Token · 本次 0`
                    : `Token ${response.usage.totalTokens} · 前缀命中 ${response.usage.promptCacheHitTokens}`}
                </span>
              )}
              <span>{response.patches.length} 个待确认文件</span>
            </div>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {response.response}
            </ReactMarkdown>
            {response.previewToken && response.patches.length > 0 && (
              <button className="primary-button diff-trigger" onClick={onShowDiff}>
                查看 Diff（{response.patches.length}）
              </button>
            )}
          </>
        )}
        {!response && !error && !busy && (
          <div className="ai-onboarding">
            <span className="onboarding-spark">✦</span>
            <h3>第一次用 AI？直接选一个</h3>
            <p>
              不需要写 Prompt。AI 会按当前语言规则读取工程，并在修改前展示 Diff。
            </p>
            <div className="quick-action-grid">
              <button
                onClick={() => {
                  setAction('explain')
                  onRequest(
                    'explain',
                    profile?.ai.explain ||
                      '请用适合初学者理解的中文逐行解释当前文件。',
                  )
                }}
              >
                <strong>💬 解释代码</strong>
                <span>看懂当前文件在做什么</span>
              </button>
              <button
                onClick={() => {
                  setAction('fix')
                  onRequest(
                    'fix',
                    `${profile ? `请遵循 ${profile.label} 语言规范，` : ''}根据最近的编译错误修复当前工程，提供可直接编译的完整文件。`,
                  )
                }}
              >
                <strong>🪄 一键纠错</strong>
                <span>结合终端错误自动修复</span>
              </button>
              <button
                onClick={() => {
                  setAction('comment')
                  onRequest(
                    'comment',
                    profile?.ai.comment ||
                      '为当前工程添加清晰、适量、适合初学者的中文注释，不改变代码逻辑。',
                  )
                }}
              >
                <strong>📝 添加注释</strong>
                <span>让工程更容易阅读</span>
              </button>
              <button
                onClick={() => {
                  setAction('generate')
                  onRequest(
                    'generate',
                    profile?.ai.generate ||
                      '生成一个结构清晰、适合初学者学习和运行的多文件示例工程。',
                  )
                }}
              >
                <strong>✨ 生成示例</strong>
                <span>从零创建一个可运行项目</span>
              </button>
            </div>
            <p className="ai-chat-hint">
              也可以选择“问答”，直接在输入框连续提问。
            </p>
            <p className="ai-safety-note">
              安全规则：未找到语言标记的代码会丢弃；应用前必须创建快照并确认 Diff。
            </p>
          </div>
        )}
      </div>
    </aside>
  )
}
