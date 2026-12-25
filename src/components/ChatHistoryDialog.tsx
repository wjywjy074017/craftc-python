import { useEffect, useMemo, useState } from 'react'
import type { ChatHistorySession } from '../../shared/types'
import { Icon } from './Icon'

interface ChatHistoryDialogProps {
  sessions: ChatHistorySession[]
  activeSessionId: string | null
  busy: boolean
  onDelete: (sessionIds: string[]) => void
  onClose: () => void
}

function previewContent(session: ChatHistorySession): string {
  const firstUserMessage = session.messages.find(
    (message) => message.role === 'user',
  )
  const normalized = (firstUserMessage?.content ?? '无用户消息')
    .replace(/\s+/g, ' ')
    .trim()
  const characters = Array.from(normalized)
  return characters.length > 40
    ? `${characters.slice(0, 40).join('')}…`
    : normalized
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function ChatHistoryDialog({
  sessions,
  activeSessionId,
  busy,
  onDelete,
  onClose,
}: ChatHistoryDialogProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [viewingId, setViewingId] = useState<string | null>(null)

  const availableIds = useMemo(
    () => new Set(sessions.map((session) => session.id)),
    [sessions],
  )
  useEffect(() => {
    setSelectedIds(
      (current) =>
        new Set([...current].filter((sessionId) => availableIds.has(sessionId))),
    )
    setViewingId((current) =>
      current && availableIds.has(current) ? current : null,
    )
  }, [availableIds])

  const viewing =
    sessions.find((session) => session.id === viewingId) ?? sessions[0] ?? null
  const allSelected =
    sessions.length > 0 && selectedIds.size === sessions.length

  const toggleSession = (sessionId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(sessionId)) next.delete(sessionId)
      else next.add(sessionId)
      return next
    })
  }

  return (
    <div className="modal-backdrop">
      <section className="chat-history-dialog">
        <header className="modal-header">
          <div>
            <span className="panel-kicker">PROJECT CONVERSATIONS</span>
            <h2>历史对话</h2>
          </div>
          <button
            className="icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label="关闭历史对话"
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="chat-history-toolbar">
          <button
            className="secondary-button"
            onClick={() =>
              setSelectedIds(
                allSelected
                  ? new Set()
                  : new Set(sessions.map((session) => session.id)),
              )
            }
            disabled={sessions.length === 0 || busy}
          >
            {allSelected ? '取消全选' : '全选'}
          </button>
          <span>{selectedIds.size} 条已选</span>
          <button
            className="danger-button"
            onClick={() => onDelete([...selectedIds])}
            disabled={selectedIds.size === 0 || busy}
          >
            {busy ? '删除中…' : `删除所选（${selectedIds.size}）`}
          </button>
        </div>

        {sessions.length === 0 ? (
          <div className="chat-history-empty">
            <strong>当前工程还没有历史对话</strong>
            <span>完成一次 AI 问答后，会话会自动保存到当前工程。</span>
          </div>
        ) : (
          <div className="chat-history-layout">
            <div className="chat-history-list">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className={`chat-history-row ${
                    viewing?.id === session.id ? 'active' : ''
                  }`}
                  role="button"
                  tabIndex={0}
                  onClick={() => setViewingId(session.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setViewingId(session.id)
                    }
                  }}
                >
                  <label
                    className="chat-history-check"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.has(session.id)}
                      onChange={() => toggleSession(session.id)}
                      aria-label={`选择会话：${previewContent(session)}`}
                    />
                  </label>
                  <div className="chat-history-row-copy">
                    <div>
                      <strong>{previewContent(session)}</strong>
                      {session.id === activeSessionId && <em>当前活动</em>}
                    </div>
                    <span>
                      {formatTime(session.updatedAt)} ·{' '}
                      {session.messages.length} 条消息
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {viewing && (
              <article className="chat-history-detail">
                <header>
                  <div>
                    <span className="panel-kicker">READ ONLY</span>
                    <h3>{previewContent(viewing)}</h3>
                  </div>
                  <span>{viewing.messages.length} 条消息</span>
                </header>
                <div className="chat-history-messages">
                  {viewing.messages.map((message, index) => (
                    <div
                      key={`${message.createdAt}-${index}`}
                      className={`chat-history-message ${message.role}`}
                    >
                      <div>
                        <strong>
                          {message.role === 'user' ? '你' : 'AI 助手'}
                        </strong>
                        <time>{formatTime(message.createdAt)}</time>
                      </div>
                      <p>{message.content}</p>
                    </div>
                  ))}
                </div>
              </article>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
