const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9230',
  )
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find(
      (candidate) =>
        candidate.url().includes('CraftC') ||
        candidate.url().includes('app.asar/dist/index.html'),
    )
  if (!page) throw new Error('未找到发布版页面')

  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))

  await page.locator('.run-button').click()
  await page.waitForTimeout(6_000)
  const result = await page.evaluate(() => {
    const terminal = document.querySelector('.terminal-panel')
    const rows = document.querySelector('.xterm-rows')
    const screen = document.querySelector('.xterm-screen')
    return {
      terminalText: rows?.textContent ?? '',
      bodyText: document.body.innerText.slice(-1600),
      terminalRect: terminal?.getBoundingClientRect().toJSON() ?? null,
      screenRect: screen?.getBoundingClientRect().toJSON() ?? null,
      rowCount: rows?.querySelectorAll(':scope > div').length ?? 0,
      scrollWidth: rows?.scrollWidth ?? 0,
      clientWidth: rows?.clientWidth ?? 0,
      diagnosticMarkerCount:
        document.querySelectorAll('.squiggly-error').length,
    }
  })
  await page.screenshot({
    path: path.resolve('artifacts/craftc-terminal-diagnose.png'),
    fullPage: true,
  })
  console.log(JSON.stringify({ ...result, errors }, null, 2))
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
