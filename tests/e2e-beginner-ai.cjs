const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9247',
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

  const apiKeyState = await page.evaluate(() =>
    window.craftc.ai.getApiKeyState(),
  )
  await page.locator('.ai-button').click()
  await page.waitForSelector('.quick-action-grid')
  const quickActionCount = await page.locator('.quick-action-grid button').count()
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-beginner-shortcuts.png'),
    fullPage: true,
  })
  await page.locator('.ai-panel .panel-heading .icon-button').click()

  const errorFileName = '_craftc_beginner_error.c'
  await page.evaluate(async (target) => {
    try {
      await window.craftc.workspace.create({
        relativePath: target,
        isDirectory: false,
      })
    } catch {
      // 允许覆盖上次异常测试留下的文件。
    }
    await window.craftc.workspace.save({
      relativePath: target,
      content:
        '#include <stdio.h>\nint main(void) { printf("missing semicolon") return 0; }\n',
    })
  }, errorFileName)
  await page.reload()
  await page.waitForSelector('.app-shell')
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: errorFileName })
    .click()
  await page.locator('.run-button').click()
  await page.waitForSelector('.quick-fix-button', { timeout: 30_000 })
  await page.screenshot({
    path: path.resolve('artifacts/craftc-ai-quick-fix.png'),
    fullPage: true,
  })
  await page.locator('.quick-fix-button').click()
  await page.waitForSelector('.ai-panel')

  let settingsAutoOpened = false
  if (!apiKeyState.configured) {
    await page.waitForSelector('.settings-modal')
    settingsAutoOpened = true
    await page.locator('.settings-modal .modal-header .icon-button').click()
  }
  await page.locator('.ai-panel .panel-heading .icon-button').click()
  await page.evaluate(async (target) => {
    await window.craftc.workspace.remove({ relativePath: target })
  }, errorFileName)
  await page.reload()
  await page.waitForSelector('.app-shell')

  console.log(
    JSON.stringify(
      {
        quickActionCount,
        apiKeyConfigured: apiKeyState.configured,
        settingsAutoOpened,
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
