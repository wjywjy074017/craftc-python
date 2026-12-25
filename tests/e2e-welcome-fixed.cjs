const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9356',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const state = await page.evaluate(() => window.craftc.workspace.getState())
  const storageKey = `craftc-open-tabs:${state.root}`
  const previousTabs = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    storageKey,
  )
  if ((await page.locator('.debug-dock').count()) > 0) {
    await page.getByRole('button', { name: '✕ 关闭' }).click()
  }

  try {
    if ((await page.locator('.editor-tab').count()) === 0) {
      const sourceRow = page
        .locator('.tree-row')
        .filter({ hasText: 'main.cpp' })
        .first()
      if ((await sourceRow.count()) === 0) {
        throw new Error('测试工程缺少 main.cpp。')
      }
      await sourceRow.click()
    }
    await page.getByRole('button', { name: '返回语言首页' }).click()
    await page.waitForSelector('.welcome')
    if ((await page.locator('.terminal-panel').count()) === 0) {
      await page.getByRole('button', { name: '展开终端' }).click()
    }
    const before = await page.locator('.welcome').boundingBox()
    const editor = await page.locator('.editor-region').boundingBox()
    assert(before && editor, '首页或编辑器区域不可见。')
    assert(
      Math.abs(
        before.x + before.width / 2 - (editor.x + editor.width / 2),
      ) <= 1 &&
        Math.abs(
          before.y + before.height / 2 - (editor.y + editor.height / 2),
        ) <= 1,
      '首页欢迎内容没有在编辑器可视区域内居中。',
    )
    const resizer = page.locator('.terminal-resizer')
    const box = await resizer.boundingBox()
    assert(box, '终端拖拽条不可见。')

    await page.mouse.move(box.x + box.width / 2, box.y + 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, 0, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(150)

    const after = await page.locator('.welcome').boundingBox()
    const terminal = await page.locator('.terminal-panel').boundingBox()
    assert(
      Math.abs((before?.top ?? 0) - (after?.top ?? 0)) <= 1,
      '拖动终端时首页内容发生了纵向移动。',
    )
    assert(
      (terminal?.height ?? 0) > 300,
      '终端仍被新增了不合理高度限制。',
    )
    await page.screenshot({
      path: path.resolve('artifacts/welcome-fixed-terminal.png'),
      fullPage: true,
    })
    console.log(JSON.stringify({ before, after, terminal }, null, 2))
  } finally {
    await page.evaluate(
      ({ key, value }) => {
        if (value === null) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, value)
      },
      { key: storageKey, value: previousTabs },
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell', { timeout: 20_000 })
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => process.exit())
