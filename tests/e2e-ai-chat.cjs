const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9249',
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
      model: 'mock-chat-model',
    }),
  )
  await page.evaluate(() => window.craftc.ai.saveApiKey('mock-test-key'))
  await page.reload()
  await page.waitForSelector('.app-shell')

  await page.locator('.ai-button').click()
  await page.waitForSelector('.ai-panel')
  await page.locator('.ai-actions button').filter({ hasText: '问答' }).click()

  const ask = async (question) => {
    await page.locator('.ai-instruction').fill(question)
    await page.locator('.ai-submit').click()
    await page.waitForFunction(
      () =>
        !document
          .querySelector('.ai-submit')
          ?.classList.contains('is-busy'),
      20_000,
    )
    await page.waitForSelector('.new-chat-button', { timeout: 20_000 })
  }
  const suffix = Date.now()
  await ask(`第一个问题 ${suffix}：printf 是什么？`)
  await ask(`第二个问题 ${suffix}：它需要哪个头文件？`)

  const mockRequests = await page.evaluate(async () => {
    const response = await fetch('http://127.0.0.1:9340/requests')
    return response.json()
  })
  const secondMessages = mockRequests.at(-1)?.messages ?? []
  const diffButtonCount = await page.locator('.diff-trigger').count()
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-chat-history.png'),
    fullPage: true,
  })
  await page.locator('.new-chat-button').click()
  await page.waitForSelector('.quick-action-grid')

  await page.evaluate(async (provider) => {
    await window.craftc.ai.clearApiKey()
    await window.craftc.ai.saveProviderConfig(provider)
  }, previousProvider)
  await page.reload()
  await page.waitForSelector('.app-shell')

  console.log(
    JSON.stringify(
      {
        secondRequestMessageCount: secondMessages.length,
        includesFirstQuestion: secondMessages.some((message) =>
          message.content?.includes('第一个问题'),
        ),
        diffButtonCount,
        newConversationReset: true,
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
