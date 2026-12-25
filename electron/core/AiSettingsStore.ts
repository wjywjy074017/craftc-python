import { promises as fs } from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'
import type {
  AiProviderConfig,
  ApiKeyState,
} from '../../shared/types'
import type { RuntimeOverrides } from '../../shared/types'

interface SettingsFile {
  encryptedApiKey?: string
  runtimeOverrides?: RuntimeOverrides
  aiProvider?: AiProviderConfig
}

export const DEFAULT_AI_PROVIDER: AiProviderConfig = {
  endpoint: 'https://api.deepseek.com/chat/completions',
  model: 'deepseek-chat',
}

export class AiSettingsStore {
  private readonly settingsPath: string

  constructor(userDataPath: string) {
    this.settingsPath = path.join(userDataPath, 'craftc-settings.json')
  }

  async getApiKeyState(): Promise<ApiKeyState> {
    const secureStorageAvailable = safeStorage.isEncryptionAvailable()
    const settings = await this.read()
    return {
      configured:
        secureStorageAvailable &&
        typeof settings.encryptedApiKey === 'string' &&
        settings.encryptedApiKey.length > 0,
      secureStorageAvailable,
    }
  }

  async getApiKey(): Promise<string | null> {
    if (!safeStorage.isEncryptionAvailable()) return null
    const settings = await this.read()
    if (!settings.encryptedApiKey) return null
    try {
      return safeStorage.decryptString(
        Buffer.from(settings.encryptedApiKey, 'base64'),
      )
    } catch {
      return null
    }
  }

  async saveApiKey(apiKey: string): Promise<ApiKeyState> {
    const normalized = apiKey.trim()
    if (!normalized) throw new Error('API Key 不能为空。')
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统安全存储不可用，无法安全保存 API Key。')
    }
    const settings = await this.read()
    settings.encryptedApiKey = safeStorage
      .encryptString(normalized)
      .toString('base64')
    await this.write(settings)
    return this.getApiKeyState()
  }

  async clearApiKey(): Promise<ApiKeyState> {
    const settings = await this.read()
    delete settings.encryptedApiKey
    await this.write(settings)
    return this.getApiKeyState()
  }

  async getAiProviderConfig(): Promise<AiProviderConfig> {
    const configured = (await this.read()).aiProvider
    return {
      endpoint: configured?.endpoint || DEFAULT_AI_PROVIDER.endpoint,
      model: configured?.model || DEFAULT_AI_PROVIDER.model,
    }
  }

  async saveAiProviderConfig(
    config: AiProviderConfig,
  ): Promise<AiProviderConfig> {
    const endpoint = config.endpoint.trim()
    const model = config.model.trim()
    if (!endpoint || !model) {
      throw new Error('AI 服务地址和模型不能为空。')
    }
    let url: URL
    try {
      url = new URL(endpoint)
    } catch {
      throw new Error('AI 服务地址不是有效 URL。')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('AI 服务地址只支持 HTTP 或 HTTPS。')
    }
    const normalized = { endpoint: url.toString(), model }
    const settings = await this.read()
    settings.aiProvider = normalized
    await this.write(settings)
    return normalized
  }

  async getRuntimeOverrides(): Promise<RuntimeOverrides> {
    return (await this.read()).runtimeOverrides ?? {}
  }

  async saveRuntimeOverrides(
    overrides: RuntimeOverrides,
  ): Promise<RuntimeOverrides> {
    const settings = await this.read()
    settings.runtimeOverrides = Object.fromEntries(
      Object.entries(overrides)
        .map(([key, value]) => [key, value?.trim()])
        .filter((entry): entry is [string, string] => Boolean(entry[1])),
    )
    await this.write(settings)
    return settings.runtimeOverrides
  }

  private async read(): Promise<SettingsFile> {
    try {
      return JSON.parse(await fs.readFile(this.settingsPath, 'utf8')) as SettingsFile
    } catch {
      return {}
    }
  }

  private async write(settings: SettingsFile): Promise<void> {
    await fs.mkdir(path.dirname(this.settingsPath), { recursive: true })
    await fs.writeFile(
      this.settingsPath,
      `${JSON.stringify(settings, null, 2)}\n`,
      'utf8',
    )
  }
}
