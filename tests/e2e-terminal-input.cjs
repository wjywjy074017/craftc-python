const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9231',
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

  const fileName = '_terminal_input_test.py'
  await page.evaluate(
    async ({ fileName, source }) => {
      try {
        await window.craftc.workspace.create({
          relativePath: fileName,
          isDirectory: false,
        })
      } catch {
        // 允许覆盖上次异常测试留下的文件。
      }
      await window.craftc.workspace.save({
        relativePath: fileName,
        content: source,
      })
    },
    {
      fileName,
      source:
        'print("INPUT_READY", flush=True)\n' +
        'value = input("VALUE: ")\n' +
        'print("GOT=" + value)\n',
    },
  )
  await page.reload()
  await page.waitForSelector('.app-shell')
  if (await page.evaluate(() => window.innerWidth <= 820)) {
    await page.locator('.explorer-toggle').click()
    await page.waitForSelector('.file-tree.mobile-open')
  }
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: fileName })
    .click()
  await page.waitForFunction(
    () => document.querySelector('.statusbar')?.textContent?.includes('Python'),
  )
  await page.locator('.run-button').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.xterm-rows')?.textContent?.includes('INPUT_READY'),
  )
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('中文输入')
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () =>
      document.querySelector('.xterm-rows')?.textContent?.includes(
        'GOT=中文输入',
      ),
  )
  await page.screenshot({
    path: path.resolve('artifacts/craftc-terminal-input.png'),
    fullPage: true,
  })
  const terminalText = await page.locator('.xterm-rows').innerText()
  await page.evaluate(async (target) => {
    await window.craftc.workspace.remove({ relativePath: target })
  }, fileName)
  console.log(
    JSON.stringify(
      {
        stdinPassed: true,
        terminalTail: terminalText.slice(-1000),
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
