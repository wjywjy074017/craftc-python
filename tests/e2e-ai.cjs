const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9236',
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

  await page.reload()
  await page.waitForSelector('.app-shell')
  const previousProvider = await page.evaluate(() =>
    window.craftc.ai.getProviderConfig(),
  )
  await page.evaluate(() =>
    window.craftc.ai.saveProviderConfig({
      endpoint: 'http://127.0.0.1:9340/chat/completions',
      model: 'mock-model',
    }),
  )
  await page.evaluate(() => window.craftc.ai.saveApiKey('mock-test-key'))
  await page.reload()
  await page.waitForSelector('.app-shell')
  await page.locator('.toolbar-button[title="设置"]').click()
  await page.waitForSelector('.settings-modal')
  await page.getByRole('button', { name: '测试连接' }).click()
  await page.waitForFunction(
    () =>
      document.querySelector('.settings-message')?.textContent?.includes(
        '验证成功',
      ),
    20_000,
  )
  const connectionStatus = await page
    .locator('.settings-message')
    .innerText()
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-connection-test.png'),
    fullPage: true,
  })
  await page.locator('.settings-modal .modal-header .icon-button').click()
  await page.locator('.ai-button').click()
  await page.waitForSelector('.ai-panel')
  await page.locator('.ai-actions button').filter({ hasText: '生成' }).click()
  await page
    .locator('.ai-instruction')
    .fill(`生成跨语言示例 ${Date.now()}`)
  await page.locator('.ai-submit').click()
  await page.waitForSelector('.ai-stream')
  await page.waitForFunction(
    () =>
      document.querySelector('.ai-stream')?.textContent?.includes(
        'generated/App.java',
      ),
    15_000,
  )
  const streamText = await page.locator('.ai-stream').innerText()
  await page.waitForSelector('.diff-trigger', { timeout: 30_000 })

  const patchSummary = await page.locator('.ai-result-meta').last().innerText()
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-stream.png'),
    fullPage: true,
  })
  await page.locator('.diff-trigger').click()
  await page.waitForSelector('.diff-modal')
  const diffTabs = await page.locator('.diff-tabs button').allInnerTexts()
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-cross-language-diff.png'),
    fullPage: true,
  })
  await page.locator('.diff-modal .modal-header .icon-button').click()
  await page.locator('.ai-panel .panel-heading .icon-button').click()
  await page.evaluate(async (provider) => {
    await window.craftc.ai.clearApiKey()
    await window.craftc.ai.saveProviderConfig(provider)
  }, previousProvider)
  await page.reload()
  await page.waitForSelector('.app-shell')

  console.log(
    JSON.stringify(
      {
        streamingCaptured: streamText.includes('generated/App.java'),
        connectionStatus,
        patchSummary,
        diffTabs,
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
