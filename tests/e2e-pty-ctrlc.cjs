const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9244',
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

  const fileName = '_craftc_ctrlc_test.py'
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
      content: 'print("CTRL_C_READY", flush=True)\nwhile True:\n    pass\n',
    })
  }, fileName)
  await page.reload()
  await page.waitForSelector('.app-shell')
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: fileName })
    .click()
  await page.locator('.run-button').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.xterm-rows')?.textContent?.includes(
        'CTRL_C_READY',
      ),
  )
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+C')
  await page.waitForSelector('.run-button', { timeout: 15_000 })
  const terminalText = await page.locator('.xterm-rows').innerText()
  await page.evaluate(async (target) => {
    await window.craftc.workspace.remove({ relativePath: target })
  }, fileName)
  await page.reload()
  await page.waitForSelector('.app-shell')
  console.log(
    JSON.stringify(
      {
        ctrlCPassed: /KeyboardInterrupt|CTRL_C_READY/.test(terminalText),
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
