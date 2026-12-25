const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9222',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find(
    (candidate) =>
      candidate.url().includes('CraftC') ||
      candidate.url().includes('app.asar/dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 渲染页面')

  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const state = await page.evaluate(() => ({
    title: document.title,
    apiAvailable: typeof window.craftc === 'object',
    bodyText: document.body.innerText.slice(0, 1200),
    tabs: [...document.querySelectorAll('.editor-tab')].map((node) =>
      node.textContent?.trim(),
    ),
    runtimes: [...document.querySelectorAll('.statusbar span')].map((node) =>
      node.textContent?.trim(),
    ),
  }))
  const runtimeList = await page.evaluate(() =>
    window.craftc.runtime.refresh(),
  )

  const artifacts = path.resolve('artifacts')
  fs.mkdirSync(artifacts, { recursive: true })
  await page.screenshot({
    path: path.join(artifacts, 'craftc-pro-smoke.png'),
    fullPage: true,
  })
  console.log(
    JSON.stringify(
      {
        ...state,
        runtimeList,
        consoleErrors,
      },
      null,
      2,
    ),
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
