const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function readTheme(page) {
  return page.evaluate(() => {
    const root = document.documentElement
    const monaco = document.querySelector('.monaco-editor')
    const xterm = document.querySelector('.xterm')
    const terminalViewport = document.querySelector('.xterm-viewport')
    const terminalScreen = document.querySelector('.xterm-screen')
    const terminalCanvas = document.querySelector('.xterm canvas')
    return {
      theme: root.dataset.theme,
      mode: root.dataset.themeMode,
      storedMode: window.localStorage.getItem('craftc-theme-mode'),
      appBackground: getComputedStyle(document.querySelector('.app-shell')).backgroundColor,
      monacoBackground: monaco ? getComputedStyle(monaco).backgroundColor : null,
      terminalBackground: xterm ? getComputedStyle(xterm).backgroundColor : null,
      terminalViewportBackground: terminalViewport
        ? getComputedStyle(terminalViewport).backgroundColor
        : null,
      terminalScreenBackground: terminalScreen
        ? getComputedStyle(terminalScreen).backgroundColor
        : null,
      terminalCanvasStyle: terminalCanvas?.getAttribute('style') || null,
      toolbarThemeLabel: document.querySelector('.theme-toggle')?.getAttribute('aria-label'),
    }
  })
}

async function waitForTheme(page, theme, mode) {
  await page.waitForFunction(
    ([expectedTheme, expectedMode]) => {
      const root = document.documentElement
      return (
        root.dataset.theme === expectedTheme &&
        root.dataset.themeMode === expectedMode
      )
    },
    [theme, mode],
  )
}

async function openSettings(page) {
  await page.getByRole('button', { name: '打开设置' }).click()
  await page.waitForSelector('.settings-modal')
}

async function selectMode(page, label) {
  await openSettings(page)
  await page
    .locator('.settings-modal .theme-mode-options')
    .getByRole('button', { name: label, exact: true })
    .click()
  await page.locator('.settings-modal .icon-button').click()
  await page.waitForSelector('.settings-modal', { state: 'detached' })
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9340',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('app.asar/dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 安装版渲染页面。')

  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const nativeLight = await page.evaluate(() =>
    window.craftc.appearance.setThemeMode('light'),
  )
  assert(nativeLight.resolved === 'light', 'Electron 原生主题未切换到白天。')
  await selectMode(page, '白天')
  await waitForTheme(page, 'light', 'light')
  const light = await readTheme(page)
  await page.screenshot({
    path: path.resolve('artifacts/theme-installed-light.png'),
    fullPage: true,
  })

  await page.getByRole('button', { name: '切换到黑夜模式' }).click()
  await waitForTheme(page, 'dark', 'dark')
  const dark = await readTheme(page)
  await page.screenshot({
    path: path.resolve('artifacts/theme-installed-dark.png'),
    fullPage: true,
  })

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  await waitForTheme(page, 'dark', 'dark')
  const afterReload = await readTheme(page)

  await selectMode(page, '跟随系统')
  await page.emulateMedia({ colorScheme: 'light' })
  await waitForTheme(page, 'light', 'system')
  await page.emulateMedia({ colorScheme: 'dark' })
  await waitForTheme(page, 'dark', 'system')
  const system = await readTheme(page)

  await selectMode(page, '黑夜')
  await waitForTheme(page, 'dark', 'dark')

  console.log(
    JSON.stringify(
      {
        light,
        dark,
        afterReload,
        system,
        consoleErrors,
      },
      null,
      2,
    ),
  )

  assert(light.storedMode === 'light', '白天模式未写入本地存储。')
  assert(light.monacoBackground !== dark.monacoBackground, 'Monaco 未跟随主题切换。')
  assert(
    light.terminalViewportBackground !== dark.terminalViewportBackground ||
      light.terminalCanvasStyle !== dark.terminalCanvasStyle,
    'Xterm 未跟随主题切换。',
  )
  assert(afterReload.theme === 'dark', '刷新后主题未保持。')
  assert(system.mode === 'system', '跟随系统模式未生效。')
  assert(consoleErrors.length === 0, `页面出现错误：${consoleErrors.join(' | ')}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    process.exit()
  })
