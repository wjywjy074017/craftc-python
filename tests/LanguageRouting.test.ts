import { describe, expect, it } from 'vitest'
import {
  isRunnableSource,
  languageFromPath,
} from '../electron/core/language'

describe('语言自动识别', () => {
  it('根据扩展名识别四种运行语言', () => {
    expect(languageFromPath('src/main.c')).toBe('c')
    expect(languageFromPath('src/main.cpp')).toBe('cpp')
    expect(languageFromPath('src/App.java')).toBe('java')
    expect(languageFromPath('src/app.py')).toBe('python')
  })

  it('头文件可高亮但不可直接运行', () => {
    expect(languageFromPath('include/list.h')).toBe('c')
    expect(isRunnableSource('include/list.h')).toBe(false)
    expect(isRunnableSource('src/main.c')).toBe(true)
  })
})
