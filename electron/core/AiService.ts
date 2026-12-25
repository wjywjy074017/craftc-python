import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  AiAction,
  AiApplyResult,
  AiCacheInfo,
  AiConnectionResult,
  AiConversationMessage,
  AiPatchFile,
  AiRequest,
  AiResponse,
  AiUsage,
  FileNode,
  LanguageId,
} from '../../shared/types'
import { parseAiPatches, type ParsedAiPatch } from './AiPatchParser'
import { createPatchPreviews } from './DiffService'
import { ProjectService } from './ProjectService'
import { SnapshotService } from './SnapshotService'
import { languageFromPath } from './language'
import { checkPatchStatics } from './PatchStaticChecker'
import {
  PRODUCT,
  PRODUCT_NAME,
  productAllowsFile,
  productAllowsLanguage,
} from '../../shared/product'

export const SYSTEM_PROMPT_PREFIX =
  '你是资深 Windows 桌面端多语言开发工程师，精通 C、C++、Java 与 Python。\n'

const LANGUAGE_RULES: Record<LanguageId, string> = {
  c: `
当前语言：C17。
- 使用标准 C 和可移植的常见头文件。
- 保持函数签名、宏名和文件职责，除非用户明确要求修改。
- 不得把 C++ STL、Java 或 Python 语法混入 C 代码。
- 修改后的每个文件必须使用 \`\`\`c 围栏输出完整内容。
`,
  cpp: `
当前语言：C++17。
- 优先使用标准 C++17 和标准库 STL。
- 保持公开接口、命名空间和现有构建约束。
- 不得把 C 风格实现冒充完整 C++ 答案，不得混入 Java 或 Python 语法。
- 修改后的每个文件必须使用 \`\`\`cpp 围栏输出完整内容。
`,
  java: `
当前语言：Java（JDK 17+）。
- 遵守 Java 包、类名、异常和泛型规则。
- 一个 public 类必须与文件名一致，保持 package 声明。
- 不得输出 C/C++ 指针、宏或 Python 缩进语法。
- 修改后的每个文件必须使用 \`\`\`java 围栏输出完整内容。
`,
  python: `
当前语言：Python 3.12（CPython 内置运行时）。
- 遵守 PEP 8、正确缩进和 Python 3 类型语义。
- 内置运行时已包含标准库 turtle 与 tkinter，可以直接 import turtle / import tkinter，无需安装第三方包。
- 编写 turtle 绘图程序时输出完整可运行脚本，使用 turtle 标准 API，不依赖外部图片或第三方库；脚本末尾可调用 turtle.done()，即使没有调用，CraftC Python 运行小海龟代码时也会自动打开并保持绘图窗口。
- 不得输出 C/C++ 花括号语法或 Java 类声明。
- 修改后的每个文件必须使用 \`\`\`python 围栏输出完整内容。
`,
}

const ACTION_RULES: Record<AiAction, string> = {
  generate:
    '从零完成用户需求。可以生成多个文件及不同语言文件，但每个文件前必须输出 `### FILE: 相对路径`，代码块必须有正确语言标记。未明确要求混合语言时，优先使用当前激活文件的语言。',
  explain:
    '用简体中文解释代码，按执行顺序说明关键逻辑。不要输出用于覆盖文件的代码块，除非用户明确要求修复。',
  comment:
    '只增加必要的中文注释，不改变原有逻辑。每个改动文件都必须输出完整代码和语言标记。',
  review:
    '审查语法、运行风险、内存安全、跨语言兼容性和可维护性。每个问题标注文件、行号、证据和修复建议。若提供修改代码，必须使用完整文件代码块。',
  fix:
    '结合用户提供的报错日志定位根因。只修改有证据的问题，输出修改后的完整文件，禁止输出 Git Diff 符号或省略号。',
  chat:
    '像耐心的编程导师一样回答用户问题。优先结合当前工程和代码证据，必要时给出简短示例；除非用户明确要求修改文件，否则不要输出用于覆盖文件的补丁。',
}

interface PendingPreview {
  root: string
  patches: ParsedAiPatch[]
  originalHashes: Map<string, string>
  createdAt: number
}

interface AiCacheEntry {
  kind: 'craftc-ai-cache'
  version: 1
  createdAt: string
  content: string
  usage: AiUsage | null
}

interface AiKeyProvider {
  getApiKey(): Promise<string | null>
  getAiProviderConfig?(): Promise<{
    endpoint: string
    model: string
  }>
}

const PREVIEW_TTL_MS = 15 * 60_000
const AI_MAX_TOKENS = 8192
const AI_CACHE_VERSION = 'craftc-pro-ai-v5'
const AI_IDLE_TIMEOUT_MS = 180_000
const MAX_CONTINUATION_ROUNDS = 2
const CONTINUATION_PROMPT =
  '你上一次的回答因长度限制被截断。请从断点处直接继续输出剩余内容，不要重复已经输出的部分，不要添加解释、前言或新标题。如果停在代码块中间，请直接续写代码，不要重新开始代码块。'
const TRUNCATION_WARNING =
  'AI 输出达到长度上限，自动续写后仍可能不完整，请重试、拆分任务或缩小修改范围。'

const MULTI_LANGUAGE_RULES = `
多语言工程要求：
- C 文件使用 C17；C++ 文件使用 C++17；Java 使用 JDK 17+；Python 使用 CPython 3。
- 文件路径、扩展名与代码围栏语言必须一致。
- 每个文件输出完整内容，禁止省略号和 Git Diff 符号。
- 当前工程需要多个入口时，必须说明每个入口的运行方式。
`

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * 主进程的 net.fetch 走 Chromium 网络栈，会自动继承系统代理与 PAC 脚本；
 * 纯 Node 环境（单元测试）拿不到 electron.net 时回退到全局 fetch。
 */
async function httpFetch(endpoint: string, init: RequestInit): Promise<Response> {
  try {
    const electron = (await import('electron')) as {
      net?: { fetch?: (url: string, options: RequestInit) => Promise<Response> }
    }
    if (typeof electron.net?.fetch === 'function') {
      return await electron.net.fetch(endpoint, init)
    }
  } catch {
    // 非 Electron 运行环境，直接回退。
  }
  return fetch(endpoint, init)
}

function sourceContextHash(sources: string[]): string {
  // 以内容哈希代替文件路径，确保同路径内容变化时不会误用旧缓存。
  return sources.map(sha256).sort().join(':')
}

function requiresPatch(action: AiAction): boolean {
  return action === 'generate' || action === 'comment' || action === 'fix'
}

function supportsPatch(action: AiAction): boolean {
  return requiresPatch(action) || action === 'review'
}

const MAX_HISTORY_MESSAGES = 8
const HISTORY_SUMMARY_CHARS = 160

function normalizeHistory(
  history: AiConversationMessage[] | undefined,
): AiConversationMessage[] {
  if (!history?.length) return []
  const validHistory = history
    .filter(
      (message) => message.role === 'user' || message.role === 'assistant',
    )
    .map((message) => ({
      role: message.role,
      content: message.content.trim().slice(0, 4_000),
    }))
    .filter((message) => message.content.length > 0)
  // 将更早消息合并为本地摘要，既保留根因，又不产生额外 API 调用。
  const summary =
    validHistory.length > MAX_HISTORY_MESSAGES
      ? {
          role: 'assistant' as const,
          content: [
            '[较早对话摘要]',
            ...validHistory
              .slice(0, -MAX_HISTORY_MESSAGES + 1)
              .map(
                (message) =>
                  `${message.role}: ${message.content.slice(0, HISTORY_SUMMARY_CHARS)}`,
              ),
          ]
            .join('\n')
            .slice(0, 4_000),
        }
      : null
  const recent =
    validHistory.length > MAX_HISTORY_MESSAGES
      ? validHistory.slice(-MAX_HISTORY_MESSAGES + 1)
      : validHistory
  let remaining = 12_000 - (summary?.content.length ?? 0)
  const normalized: AiConversationMessage[] = []
  for (const message of recent.slice().reverse()) {
    if (remaining <= 0) continue
    const limited = message.content.slice(0, remaining)
    normalized.unshift({ role: message.role, content: limited })
    remaining -= limited.length
  }
  if (summary) normalized.unshift(summary)
  return normalized
}

function normalizeUsage(value: unknown): AiUsage | null {
  if (!value || typeof value !== 'object') return null
  const usage = value as Record<string, unknown>
  const numberValue = (key: string, camelKey: string): number => {
    const item = usage[key] ?? usage[camelKey]
    return typeof item === 'number' && Number.isFinite(item) ? item : 0
  }
  return {
    promptTokens: numberValue('prompt_tokens', 'promptTokens'),
    completionTokens: numberValue('completion_tokens', 'completionTokens'),
    totalTokens: numberValue('total_tokens', 'totalTokens'),
    promptCacheHitTokens: numberValue(
      'prompt_cache_hit_tokens',
      'promptCacheHitTokens',
    ),
    promptCacheMissTokens: numberValue(
      'prompt_cache_miss_tokens',
      'promptCacheMissTokens',
    ),
  }
}

function addUsage(current: AiUsage | null, next: AiUsage | null): AiUsage | null {
  if (!next) return current
  if (!current) return next
  return {
    promptTokens: current.promptTokens + next.promptTokens,
    completionTokens: current.completionTokens + next.completionTokens,
    totalTokens: current.totalTokens + next.totalTokens,
    promptCacheHitTokens:
      current.promptCacheHitTokens + next.promptCacheHitTokens,
    promptCacheMissTokens:
      current.promptCacheMissTokens + next.promptCacheMissTokens,
  }
}

async function readAiResponse(
  response: Response,
  onDelta: (delta: string) => void,
  onActivity: () => void = () => undefined,
): Promise<{ content: string; usage: AiUsage | null; finishReason: string | null }> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/event-stream') || !response.body) {
    const raw = await response.text()
    const payload = JSON.parse(raw) as {
      choices?: Array<{
        message?: { content?: string }
        finish_reason?: string | null
      }>
      error?: { message?: string }
      usage?: unknown
    }
    if (payload.error?.message) throw new Error(payload.error.message)
    const content = payload.choices?.[0]?.message?.content
    if (!content || !content.trim()) throw new Error('AI 服务返回内容为空。')
    onActivity()
    onDelta(content)
    return {
      content,
      usage: normalizeUsage(payload.usage),
      finishReason: payload.choices?.[0]?.finish_reason ?? null,
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let content = ''
  let finished = false
  let latestUsage: AiUsage | null = null
  let finishReason: string | null = null

  const processEvent = (event: string) => {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
      .trim()
    if (!data || data === '[DONE]') {
      if (data === '[DONE]') finished = true
      return
    }
    try {
      const payload = JSON.parse(data) as {
        choices?: Array<{
          delta?: { content?: string }
          finish_reason?: string | null
        }>
        error?: { message?: string }
        usage?: unknown
      }
      if (payload.error?.message) throw new Error(payload.error.message)
      onActivity()
      const choice = payload.choices?.[0]
      if (choice?.finish_reason) finishReason = choice.finish_reason
      const delta = choice?.delta?.content
      if (delta) {
        content += delta
        onDelta(delta)
      }
      latestUsage = normalizeUsage(payload.usage) ?? latestUsage
    } catch (error) {
      if (error instanceof Error && error.message.includes('AI')) throw error
    }
  }

  while (!finished) {
    const { done, value } = await reader.read()
    if (done) break
    pending += decoder.decode(value, { stream: true })
    const events = pending.split(/\r?\n\r?\n/)
    pending = events.pop() ?? ''
    for (const event of events) processEvent(event)
  }
  pending += decoder.decode()
  if (pending.trim()) processEvent(pending)

  if (!content.trim()) throw new Error('AI 服务返回内容为空。')
  return { content, usage: latestUsage, finishReason }
}

export class AiService {
  private readonly pendingPreviews = new Map<string, PendingPreview>()
  private activeController: AbortController | null = null

  constructor(
    private readonly settings: AiKeyProvider,
    private readonly cacheDir: string,
  ) {}

  async request(
    request: AiRequest,
    onDelta: (delta: string) => void = () => undefined,
  ): Promise<AiResponse> {
    const language = languageFromPath(request.relativePath)
    if (!language) throw new Error('当前文件语言不受支持。')
    if (!productAllowsLanguage(language)) {
      throw new Error(
        `${PRODUCT_NAME} 的 AI 助手仅支持 ${PRODUCT?.mark ?? ''} 语言。`,
      )
    }
    const project = new ProjectService(request.root)
    const relativePath = request.relativePath.replaceAll('\\', '/')
    const source = await project.readFile(relativePath)
    const history = normalizeHistory(request.history)
    const state = await project.getState()
    const fileList = this.flattenFiles(state.tree)
      .filter(
        (file) =>
          languageFromPath(file) !== null &&
          (!PRODUCT || productAllowsFile(file)),
      )
      .sort((left, right) => left.localeCompare(right, 'en'))
      .join('\n')

    const productRules = PRODUCT
      ? `
专属版本要求：
- 本应用是 ${PRODUCT_NAME}，只面向 ${PRODUCT.mark} 语言。
- 只生成或修改 ${PRODUCT.mark} 源文件，不要引入其他编程语言（除非用户明确要求解释对比）。
- 修改后的每个文件必须使用完整代码块输出，禁止省略号和 Git Diff 符号。
`
      : ''
    const systemPrompt =
      (PRODUCT ? PRODUCT.aiRole : SYSTEM_PROMPT_PREFIX) +
      (request.action === 'generate'
        ? PRODUCT
          ? `${productRules}\n${LANGUAGE_RULES[PRODUCT.language]}`
          : `${MULTI_LANGUAGE_RULES}\n${Object.values(LANGUAGE_RULES).join('\n')}`
        : LANGUAGE_RULES[language]) +
      '\n' +
      ACTION_RULES[request.action]
    // 工程上下文放进 system 前缀：同一文件的多轮追问前缀逐字节相同，
    // 服务端前缀缓存（DeepSeek prompt-cache）可整段复用，只有指令部分变化。
    const contextBlock = [
      `[激活文件]\n${relativePath}`,
      `[工程源码文件]\n${fileList || '无'}`,
      `[当前文件完整内容]\n\`\`\`${language === 'python' ? 'python' : language}\n${source}\n\`\`\``,
    ].join('\n\n')
    const systemMessage = `${systemPrompt}\n\n${contextBlock}`
    const userPrompt =
      request.instruction.trim() || '请完成当前任务。'
    const provider = (await this.settings.getAiProviderConfig?.()) ?? {
      endpoint: 'https://api.deepseek.com/chat/completions',
      model: 'deepseek-chat',
    }
    const endpoint = process.env.CRAFTC_AI_ENDPOINT || provider.endpoint
    const model = process.env.CRAFTC_AI_MODEL || provider.model

    const cacheKey = sha256(
      [
        AI_CACHE_VERSION,
        language,
        request.action,
        String(AI_MAX_TOKENS),
        endpoint,
        model,
        sourceContextHash([source]),
        systemMessage,
        userPrompt,
        JSON.stringify(history),
      ].join('\n---\n'),
    )
    const cached = await this.readCache(cacheKey)
    if (cached) {
      onDelta(cached.content)
      return this.prepareResponse(
        project,
        relativePath,
        cached.content,
        request.action,
        true,
        cached.usage,
      )
    }

    const apiKey = await this.settings.getApiKey()
    if (!apiKey) throw new Error('请先在 AI 设置中配置 API Key。')

    this.activeController?.abort()
    const controller = new AbortController()
    this.activeController = controller
    let timedOut = false
    let timeout: ReturnType<typeof setTimeout> | null = null
    const armTimeout = () => {
      if (timeout) clearTimeout(timeout)
      timeout = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, AI_IDLE_TIMEOUT_MS)
    }
    const baseMessages = [
      { role: 'system', content: systemMessage },
      ...history,
      { role: 'user', content: userPrompt },
    ]
    let content = ''
    let usage: AiUsage | null = null
    let truncated = false
    try {
      for (let round = 0; round <= MAX_CONTINUATION_ROUNDS; round += 1) {
        if (controller.signal.aborted) {
          throw new Error('AI 请求已取消。')
        }
        timedOut = false
        armTimeout()
        try {
          const response = await httpFetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
            },
            body: JSON.stringify({
              model,
              messages:
                round === 0
                  ? baseMessages
                  : [
                      ...baseMessages,
                      { role: 'assistant', content },
                      { role: 'user', content: CONTINUATION_PROMPT },
                    ],
              temperature: 0,
              max_tokens: AI_MAX_TOKENS,
              stream: true,
              stream_options: { include_usage: true },
            }),
            signal: controller.signal,
          })
          if (!response.ok) {
            const raw = await response.text()
            throw new Error(
              `AI 服务返回 ${response.status}：${raw.slice(0, 500)}`,
            )
          }
          const result = await readAiResponse(response, onDelta, armTimeout)
          content += result.content
          usage = addUsage(usage, result.usage)
          truncated = result.finishReason === 'length'
          if (!truncated) break
        } catch (error) {
          if (controller.signal.aborted) throw error
          if (round > 0) {
            truncated = true
            break
          }
          throw error
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        if (timedOut) {
          throw new Error('AI 请求超时：长时间没有新输出，已中止，请重试。')
        }
        throw new Error('AI 请求已取消。')
      }
      throw error
    } finally {
      if (timeout) clearTimeout(timeout)
      if (this.activeController === controller) this.activeController = null
    }
    content = content.trim()
    if (!content) throw new Error('AI 服务返回内容为空。')
    if (!truncated) {
      await this.writeCache(cacheKey, content, usage)
    }
    return this.prepareResponse(
      project,
      relativePath,
      content,
      request.action,
      false,
      usage,
      truncated ? TRUNCATION_WARNING : null,
    )
  }

  cancel(): void {
    this.activeController?.abort()
    this.activeController = null
  }

  async getCacheInfo(): Promise<AiCacheInfo> {
    let entries = 0
    let bytes = 0
    try {
      const files = await fs.readdir(this.cacheDir, { withFileTypes: true })
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.json')) continue
        const stats = await fs.stat(path.join(this.cacheDir, file.name))
        entries += 1
        bytes += stats.size
      }
    } catch {
      // 缓存目录不存在时按空缓存处理。
    }
    return {
      entries,
      bytes,
      location: this.cacheDir,
    }
  }

  async clearCache(): Promise<AiCacheInfo> {
    await fs.rm(this.cacheDir, { recursive: true, force: true })
    return this.getCacheInfo()
  }

  async testConnection(): Promise<AiConnectionResult> {
    const apiKey = await this.settings.getApiKey()
    if (!apiKey) throw new Error('请先保存 API Key。')
    const provider = (await this.settings.getAiProviderConfig?.()) ?? {
      endpoint: 'https://api.deepseek.com/chat/completions',
      model: 'deepseek-chat',
    }
    const endpoint = process.env.CRAFTC_AI_ENDPOINT || provider.endpoint
    const model = process.env.CRAFTC_AI_MODEL || provider.model
    const startedAt = Date.now()
    const response = await httpFetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: '仅用于连接测试，请回复 OK。',
          },
        ],
        temperature: 0,
        max_tokens: 1,
        stream: false,
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const raw = await response.text()
    if (!response.ok) {
      throw new Error(
        `连接测试失败（${response.status}）：${raw.slice(0, 300)}`,
      )
    }
    let returnedModel = model
    let returnedUsage: AiUsage | null = null
    try {
      const payload = JSON.parse(raw) as {
        model?: string
        usage?: unknown
      }
      returnedModel = payload.model || model
      returnedUsage = normalizeUsage(payload.usage)
    } catch {
      // 某些兼容服务不返回 JSON，只要能成功响应就视为连接可用。
    }
    return {
      ok: true,
      message: '接口、模型和 API Key 验证成功。',
      latencyMs: Date.now() - startedAt,
      endpoint,
      model: returnedModel,
      usage: returnedUsage,
    }
  }

  async apply(previewToken: string): Promise<AiApplyResult> {
    this.prunePreviews()
    const pending = this.pendingPreviews.get(previewToken)
    if (!pending) throw new Error('AI 预览已失效，请重新生成。')
    const project = new ProjectService(pending.root)

    for (const patch of pending.patches) {
      const current = await project.exists(patch.relativePath)
        ? await project.readFile(patch.relativePath)
        : ''
      if (sha256(current) !== pending.originalHashes.get(patch.relativePath)) {
        throw new Error(
          `${patch.relativePath} 在预览后发生变化，已拒绝覆盖；请重新生成 Diff。`,
        )
      }
    }

    const snapshot = await new SnapshotService(project.root).create(
      'AiPatchApply',
    )
    try {
      const result = await project.save(
        pending.patches.map((patch) => ({
          relativePath: patch.relativePath,
          content: patch.code,
        })),
      )
      this.pendingPreviews.delete(previewToken)
      return {
        success: true,
        message: `已应用 ${result.changed.length} 个文件。`,
        appliedFiles: result.changed,
        snapshotPath: snapshot.path,
      }
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : String(error),
        appliedFiles: [],
        snapshotPath: snapshot.path,
      }
    }
  }

  discard(previewToken: string): void {
    this.pendingPreviews.delete(previewToken)
  }

  private async prepareResponse(
    project: ProjectService,
    activeRelativePath: string,
    content: string,
    action: AiAction,
    cached: boolean,
    usage: AiUsage | null,
    extraWarning: string | null = null,
  ): Promise<AiResponse> {
    const combineWarning = (warning: string | null): string | null =>
      [warning, extraWarning].filter(Boolean).join(' ') || null
    const parsed = supportsPatch(action)
      ? parseAiPatches(
          content,
          activeRelativePath,
          action === 'generate',
        )
      : { patches: [], warning: null }
    if (requiresPatch(action) && parsed.patches.length === 0) {
      return {
        response: content,
        patches: [],
        previewToken: null,
        warning: combineWarning(
          parsed.warning ?? '未提取到可应用代码块，结果已丢弃。',
        ),
        cached,
        usage,
      }
    }
    const staticCheck = checkPatchStatics(parsed.patches)
    if (!staticCheck.valid) {
      return {
        response: content,
        patches: [],
        previewToken: null,
        warning: combineWarning(
          `${staticCheck.error ?? '本地静态检查失败，已丢弃'} AI 结果未写入磁盘。`,
        ),
        cached,
        usage,
      }
    }

    const originalFiles = new Map<string, string>()
    const originalHashes = new Map<string, string>()
    for (const patch of parsed.patches) {
      const original = await project.exists(patch.relativePath)
        ? await project.readFile(patch.relativePath)
        : ''
      originalFiles.set(patch.relativePath, original)
      originalHashes.set(patch.relativePath, sha256(original))
    }
    const patches: AiPatchFile[] = createPatchPreviews(parsed.patches, originalFiles)
    let previewToken: string | null = null
    if (patches.length > 0) {
      previewToken = randomUUID()
      this.pendingPreviews.set(previewToken, {
        root: project.root,
        patches: parsed.patches,
        originalHashes,
        createdAt: Date.now(),
      })
    }
    return {
      response: content,
      patches,
      previewToken,
      warning: combineWarning(parsed.warning),
      cached,
      usage,
    }
  }

  private flattenFiles(nodes: FileNode[]): string[] {
    const output: string[] = []
    for (const node of nodes) {
      if (node.isDirectory) {
        output.push(...this.flattenFiles(node.children))
      } else {
        output.push(node.relativePath)
      }
    }
    return output
  }

  private async readCache(key: string): Promise<AiCacheEntry | null> {
    try {
      const raw = await fs.readFile(
        path.join(this.cacheDir, `${key}.json`),
        'utf8',
      )
      try {
        const parsed = JSON.parse(raw) as Partial<AiCacheEntry>
        if (
          parsed.kind === 'craftc-ai-cache' &&
          parsed.version === 1 &&
          typeof parsed.content === 'string'
        ) {
          return {
            kind: 'craftc-ai-cache',
            version: 1,
            createdAt:
              typeof parsed.createdAt === 'string'
                ? parsed.createdAt
                : new Date(0).toISOString(),
            content: parsed.content,
            usage: normalizeUsage(parsed.usage),
          }
        }
      } catch {
        // 兼容旧版纯文本缓存。
      }
      return {
        kind: 'craftc-ai-cache',
        version: 1,
        createdAt: new Date(0).toISOString(),
        content: raw,
        usage: null,
      }
    } catch {
      return null
    }
  }

  private async writeCache(
    key: string,
    content: string,
    usage: AiUsage | null,
  ): Promise<void> {
    try {
      await fs.mkdir(this.cacheDir, { recursive: true })
      const entry: AiCacheEntry = {
        kind: 'craftc-ai-cache',
        version: 1,
        createdAt: new Date().toISOString(),
        content,
        usage,
      }
      await fs.writeFile(
        path.join(this.cacheDir, `${key}.json`),
        `${JSON.stringify(entry, null, 2)}\n`,
        'utf8',
      )
    } catch {
      // 缓存失败不能阻断 AI 主流程。
    }
  }

  private prunePreviews(): void {
    const cutoff = Date.now() - PREVIEW_TTL_MS
    for (const [token, preview] of this.pendingPreviews) {
      if (preview.createdAt < cutoff) this.pendingPreviews.delete(token)
    }
  }
}
