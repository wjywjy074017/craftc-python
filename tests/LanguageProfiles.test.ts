import { describe, expect, it } from 'vitest'
import {
  LANGUAGE_ORDER,
  LANGUAGE_PROFILES,
} from '../src/languageProfiles'

describe('语言首页配置', () => {
  it('为四种语言提供唯一入口文件和专属 AI 规则', () => {
    const labels = new Set<string>()
    const files = new Set<string>()
    const prompts = new Set<string>()

    for (const language of LANGUAGE_ORDER) {
      const profile = LANGUAGE_PROFILES[language]
      expect(profile.id).toBe(language)
      expect(profile.features.length).toBeGreaterThanOrEqual(3)
      expect(profile.starter.trim().length).toBeGreaterThan(20)
      expect(profile.ai.generate).toContain(profile.label)
      labels.add(profile.label)
      files.add(profile.fileName)
      prompts.add(profile.ai.generate)
    }

    expect(labels.size).toBe(4)
    expect(files.size).toBe(4)
    expect(prompts.size).toBe(4)
  })

  it('Java 与 Python 入门文件保持可直接运行的结构', () => {
    expect(LANGUAGE_PROFILES.java.fileName).toBe('Main.java')
    expect(LANGUAGE_PROFILES.java.starter).toContain(
      'public class Main',
    )
    expect(LANGUAGE_PROFILES.java.starter).toContain(
      'public static void main',
    )
    expect(LANGUAGE_PROFILES.python.starter).toContain(
      'if __name__ == "__main__":',
    )
  })
})
