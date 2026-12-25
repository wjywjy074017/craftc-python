const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9234',
  )
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find(
      (candidate) =>
        candidate.url().includes('CraftC') ||
        candidate.url().includes('app.asar/dist/index.html'),
    )
  if (!page) throw new Error('未找到 CraftC Pro 页面')

  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  })
  await page.waitForTimeout(400)

  const initial = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    horizontalOverflow:
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
    explorerHidden:
      getComputedStyle(document.querySelector('.file-tree')).transform !==
      'none',
  }))

  await page.locator('.explorer-toggle').click()
  await page.waitForSelector('.file-tree.mobile-open')
  await page.screenshot({
    path: path.resolve('artifacts/craftc-mobile-explorer.png'),
    fullPage: true,
  })
  await page.locator('.mobile-drawer-backdrop').click({ position: { x: 380, y: 400 } })

  await page.locator('.ai-button').click()
  await page.waitForSelector('.ai-panel')
  const aiRect = await page
    .locator('.ai-panel')
    .evaluate((node) => node.getBoundingClientRect().toJSON())
  await page.screenshot({
    path: path.resolve('artifacts/craftc-mobile-ai.png'),
    fullPage: true,
  })

  console.log(
    JSON.stringify(
      {
        mobile: initial,
        aiRect,
        errors,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
