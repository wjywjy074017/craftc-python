import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  AiConversationMessage,
  ChatHistoryMessage,
  ChatHistorySession,
  DeleteChatHistoryResult,
  SaveChatHistoryRequest,
  SaveChatHistoryResult,
} from '../../shared/types'
import { ProjectService } from './ProjectService'

const HISTORY_RELATIVE_PATH = '.craftc/chat-history.json'

interface ChatHistoryFile {
  version: 1
  sessions: ChatHistorySession[]
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function sortSessions(sessions: ChatHistorySession[]): ChatHistorySession[] {
  return [...sessions].sort((left, right) => {
    const updated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
    return updated || Date.parse(right.createdAt) - Date.parse(left.createdAt)
  })
}

export class ChatHistoryService {
  private readonly project: ProjectService
  private readonly historyPath: string

  constructor(projectRoot: string) {
    this.project = new ProjectService(projectRoot)
    this.historyPath = path.join(
      this.project.root,
      ...HISTORY_RELATIVE_PATH.split('/'),
    )
  }

  async list(): Promise<ChatHistorySession[]> {
    return sortSessions((await this.read()).sessions)
  }

  async save(request: SaveChatHistoryRequest): Promise<SaveChatHistoryResult> {
    const data = await this.read()
    const now = new Date().toISOString()
    const sessionId = request.sessionId?.trim() || randomUUID()
    const existingIndex = data.sessions.findIndex(
      (session) => session.id === sessionId,
    )
    const existing =
      existingIndex >= 0 ? data.sessions[existingIndex] : undefined
    const messages = this.normalizeMessages(request.messages, existing, now)
    if (messages.length === 0) throw new Error('对话历史中没有可保存的消息。')

    const unchanged =
      existing &&
      existing.messages.length === messages.length &&
      existing.messages.every(
        (message, index) =>
          message.role === messages[index]?.role &&
          message.content === messages[index]?.content &&
          message.createdAt === messages[index]?.createdAt,
      )
    const session: ChatHistorySession =
      unchanged && existing
        ? existing
        : {
            id: sessionId,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            messages,
          }

    if (unchanged) {
      return {
        session,
        sessions: sortSessions(data.sessions),
        wrote: false,
      }
    }

    const sessions = [...data.sessions]
    if (existingIndex >= 0) sessions[existingIndex] = session
    else sessions.push(session)
    const wrote = await this.write(sessions)
    return {
      session,
      sessions: sortSessions(sessions),
      wrote,
    }
  }

  async delete(sessionIds: string[]): Promise<DeleteChatHistoryResult> {
    const ids = new Set(sessionIds.filter(Boolean))
    if (ids.size === 0) {
      return { sessions: await this.list(), wrote: false }
    }
    const data = await this.read()
    const sessions = data.sessions.filter((session) => !ids.has(session.id))
    if (sessions.length === data.sessions.length) {
      return { sessions: sortSessions(sessions), wrote: false }
    }
    const wrote = await this.write(sessions)
    return { sessions: sortSessions(sessions), wrote }
  }

  private async read(): Promise<ChatHistoryFile> {
    let raw: string
    try {
      raw = await fs.readFile(this.historyPath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 1, sessions: [] }
      }
      throw error
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error(`对话历史文件不是有效 JSON：${this.historyPath}`)
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error(`对话历史文件格式无效：${this.historyPath}`)
    }
    const candidate = parsed as Partial<ChatHistoryFile>
    if (candidate.version !== 1 || !Array.isArray(candidate.sessions)) {
      throw new Error(`对话历史文件版本不受支持：${this.historyPath}`)
    }

    const sessions = candidate.sessions.flatMap((value) => {
      if (!value || typeof value !== 'object') return []
      const session = value as Partial<ChatHistorySession>
      if (
        typeof session.id !== 'string' ||
        !session.id ||
        !validTimestamp(session.createdAt) ||
        !validTimestamp(session.updatedAt) ||
        !Array.isArray(session.messages)
      ) {
        return []
      }
      const normalized = this.normalizeMessages(
        session.messages,
        undefined,
        session.updatedAt,
      )
      if (normalized.length === 0) return []
      return [
        {
          id: session.id,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          messages: normalized,
        },
      ]
    })
    return { version: 1, sessions }
  }

  private async write(sessions: ChatHistorySession[]): Promise<boolean> {
    const content = `${JSON.stringify({ version: 1, sessions }, null, 2)}\n`
    // 复用工程原子保存器，由内容哈希决定是否真正写盘。
    const result = await this.project.save([
      { relativePath: HISTORY_RELATIVE_PATH, content },
    ])
    return result.changed.includes(HISTORY_RELATIVE_PATH)
  }

  private normalizeMessages(
    messages: AiConversationMessage[] | ChatHistoryMessage[],
    existing: ChatHistorySession | undefined,
    fallbackTimestamp: string,
  ): ChatHistoryMessage[] {
    return messages.flatMap((message, index) => {
      if (
        !message ||
        (message.role !== 'user' && message.role !== 'assistant') ||
        typeof message.content !== 'string' ||
        !message.content.trim()
      ) {
        return []
      }
      const previous = existing?.messages[index]
      const createdAt =
        validTimestamp(message.createdAt)
          ? message.createdAt
          : previous?.role === message.role &&
              previous.content === message.content
            ? previous.createdAt
            : fallbackTimestamp
      return [
        {
          role: message.role,
          content: message.content,
          createdAt,
        },
      ]
    })
  }
}
