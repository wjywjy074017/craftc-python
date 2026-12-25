import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

interface JsonRpcMessage {
  jsonrpc?: '2.0'
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: {
    code: number
    message: string
  }
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: NodeJS.Timeout
}

export interface LspTransportOptions {
  command: string
  args: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  onRequest?: (method: string, params: unknown) => unknown
}

export class LspTransport {
  private process: ChildProcessWithoutNullStreams | null = null
  private buffer = Buffer.alloc(0)
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private readonly notificationListeners = new Set<
    (method: string, params: unknown) => void
  >()
  private stderr = ''
  private closed = false

  constructor(private readonly options: LspTransportOptions) {}

  start(): void {
    if (this.process) return
    this.closed = false
    const child = spawn(this.options.command, this.options.args, {
      cwd: this.options.cwd,
      env: this.options.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.process = child
    child.stdout.on('data', (chunk: Buffer) => this.consume(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString('utf8')}`.slice(-8_000)
    })
    child.on('error', (error) => {
      this.rejectAll(
        new Error(`语言服务器启动失败：${error.message}${this.stderrTail()}`),
      )
    })
    child.on('exit', (code, signal) => {
      this.closed = true
      this.process = null
      const detail =
        code === null ? `信号 ${signal ?? '未知'}` : `退出码 ${code}`
      this.rejectAll(
        new Error(`语言服务器已退出（${detail}）${this.stderrTail()}`),
      )
    })
  }

  onNotification(
    listener: (method: string, params: unknown) => void,
  ): () => void {
    this.notificationListeners.add(listener)
    return () => this.notificationListeners.delete(listener)
  }

  async request(
    method: string,
    params: unknown,
    timeoutMs = 15_000,
  ): Promise<unknown> {
    if (this.closed || !this.process) {
      throw new Error('语言服务器尚未启动。')
    }
    const id = this.nextId++
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          new Error(
            `语言服务器请求超时：${method}${this.stderrTail()}`,
          ),
        )
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    if (this.closed || !this.process) return
    this.send({ jsonrpc: '2.0', method, params })
  }

  async stop(): Promise<void> {
    const child = this.process
    if (!child) return
    try {
      await this.request('shutdown', null, 3_000)
      this.notify('exit', null)
    } catch {
      child.kill()
    }
    if (!child.killed) child.kill()
    this.closed = true
    this.process = null
    this.rejectAll(new Error('语言服务器已停止。'))
  }

  private send(message: JsonRpcMessage): void {
    const body = Buffer.from(JSON.stringify(message), 'utf8')
    const header = Buffer.from(
      `Content-Length: ${body.length}\r\n\r\n`,
      'ascii',
    )
    this.process?.stdin.write(Buffer.concat([header, body]))
  }

  private consume(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return
      const header = this.buffer.subarray(0, headerEnd).toString('ascii')
      const match = /(?:^|\r\n)Content-Length:\s*(\d+)/i.exec(header)
      if (!match) {
        this.buffer = this.buffer.subarray(headerEnd + 4)
        continue
      }
      const contentLength = Number(match[1])
      const bodyStart = headerEnd + 4
      if (this.buffer.length < bodyStart + contentLength) return
      const body = this.buffer
        .subarray(bodyStart, bodyStart + contentLength)
        .toString('utf8')
      this.buffer = this.buffer.subarray(bodyStart + contentLength)
      try {
        this.handleMessage(JSON.parse(body) as JsonRpcMessage)
      } catch {
        // 单个损坏消息不能阻断后续 Content-Length 帧。
      }
    }
  }

  private handleMessage(message: JsonRpcMessage): void {
    if (
      message.id !== undefined &&
      message.method === undefined &&
      ('result' in message || 'error' in message)
    ) {
      const id = Number(message.id)
      const pending = this.pending.get(id)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pending.delete(id)
      if (message.error) {
        pending.reject(
          new Error(
            `语言服务器错误 ${message.error.code}：${message.error.message}`,
          ),
        )
      } else {
        pending.resolve(message.result)
      }
      return
    }

    if (message.id !== undefined && message.method) {
      let result: unknown = this.options.onRequest?.(
        message.method,
        message.params,
      ) ?? null
      if (message.method === 'workspace/configuration') {
        const params = message.params as { items?: unknown[] } | undefined
        if (!this.options.onRequest) {
          result = (params?.items ?? []).map(() => null)
        }
      }
      this.send({ jsonrpc: '2.0', id: message.id, result })
      return
    }

    if (message.method) {
      for (const listener of this.notificationListeners) {
        listener(message.method, message.params)
      }
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private stderrTail(): string {
    const text = this.stderr.trim()
    return text ? `\n${text.slice(-1_200)}` : ''
  }
}
