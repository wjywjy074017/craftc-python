const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9251',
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

  const fileName = '_craftc_stale_test.c'
  const validSource =
    '#include <stdio.h>\nint main(void) { puts("STALE_RUN_SHOULD_NOT_APPEAR"); return 0; }\n'
  const invalidSource =
    '#include <stdio.h>\nint main(void) { puts("compile error") return 0; }\n'
  await page.evaluate(async ({ fileName }) => {
    try {
      await window.craftc.workspace.create({
        relativePath: fileName,
        isDirectory: false,
      })
    } catch {
      // 允许复用上次异常测试文件。
    }
  }, { fileName })
  await page.evaluate(
    async ({ fileName, content }) => {
      await window.craftc.workspace.save({
        relativePath: fileName,
        content,
      })
    },
    { fileName, content: validSource },
  )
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
        'STALE_RUN_SHOULD_NOT_APPEAR',
      ),
    30_000,
  )
  await page.waitForSelector('.run-button', { timeout: 30_000 })

  const projectRoot = await page.evaluate(async () => {
    const state = await window.craftc.workspace.refresh()
    return state.root
  })
  const executablePath = path.join(
    projectRoot,
    '.craftc',
    'build',
    'c',
    '_craftc_stale_test.exe',
  )
  const existedAfterSuccess = await fs
    .stat(executablePath)
    .then(() => true)
    .catch(() => false)
  if (!existedAfterSuccess) {
    throw new Error('首次成功编译后未找到预期可执行文件')
  }

  await page.evaluate(
    async ({ fileName, content }) => {
      await window.craftc.workspace.save({
        relativePath: fileName,
        content,
      })
    },
    { fileName, content: invalidSource },
  )
  await page.reload()
  await page.waitForSelector('.app-shell')
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: fileName })
    .click()
  await page.locator('.run-button').click()
  await page.waitForSelector('.quick-fix-button', { timeout: 30_000 })
  await page.waitForSelector('.run-button', { timeout: 30_000 })
  const terminalText = await page.locator('.xterm-rows').innerText()
  const executableStillExists = await fs
    .stat(executablePath)
    .then(() => true)
    .catch(() => false)
  const staleProgramExecuted = terminalText.includes(
    'STALE_RUN_SHOULD_NOT_APPEAR',
  )
  await page.screenshot({
    path: path.resolve('artifacts/craftc-no-stale-build.png'),
    fullPage: true,
  })
  await page.evaluate(async (target) => {
    await window.craftc.workspace.remove({ relativePath: target })
  }, fileName)
  await page.reload()
  await page.waitForSelector('.app-shell')

  console.log(
    JSON.stringify(
      {
        existedAfterSuccess,
        executableStillExists,
        staleProgramExecuted,
        errors,
      },
      null,
      2,
    ),
  )
  if (staleProgramExecuted || executableStillExists) process.exitCode = 1
  else process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
