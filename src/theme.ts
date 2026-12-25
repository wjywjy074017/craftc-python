import { useEffect, useState } from 'react'
import type { ThemeMode } from '../shared/types'

export type { ThemeMode }
export type ResolvedTheme = 'light' | 'dark'

const THEME_STORAGE_KEY = 'craftc-theme-mode'

function storedThemeMode(): ThemeMode {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (value === 'light' || value === 'dark' || value === 'system') {
      return value
    }
  } catch {
    // 存储不可用时使用系统主题。
  }
  return 'system'
}

export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(storedThemeMode)
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  )
  const resolved: ResolvedTheme =
    mode === 'system' ? (systemDark ? 'dark' : 'light') : mode

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = resolved
    document.documentElement.dataset.themeMode = mode
    document.documentElement.style.colorScheme = resolved
    void window.craftc.appearance.setThemeMode(mode).catch(() => undefined)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode)
    } catch {
      // 主题保存失败不影响本次切换。
    }
  }, [mode, resolved])

  return {
    mode,
    resolved,
    setMode,
  }
}
