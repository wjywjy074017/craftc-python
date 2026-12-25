const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9237',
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

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.evaluate(() => window.craftc.ai.saveApiKey('test-key'))
  await page.locator('.ai-button').click()
  await page.locator('.ai-actions button').filter({ hasText: '生成' }).click()
  await page
    .locator('.ai-instruction')
    .fill('生成一个可运行的 Python 示例，并保留跨语言文件结构。')
  await page.locator('.ai-submit').click()
  await page.waitForSelector('.ai-stream', { timeout: 10_000 })
  await page.waitForSelector('.diff-trigger', { timeout: 20_000 })
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-stream.png'),
    fullPage: true,
  })
  await page.locator('.diff-trigger').click()
  await page.waitForSelector('.diff-modal')
  const diffText = await page.locator('.diff-tabs').innerText()
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-stream-diff.png'),
    fullPage: true,
  })
  console.log(
    JSON.stringify(
      {
        streamingPassed: true,
        diffContainsGeneratedFile: diffText.includes('generated.py'),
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
