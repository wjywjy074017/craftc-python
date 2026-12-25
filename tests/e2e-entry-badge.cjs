const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function markerTabName(page) {
  return page
    .locator('.editor-tab')
    .filter({ has: page.locator('.compile-entry-marker') })
    .first()
    .textContent()
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9342',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('app.asar/dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 安装版页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const testFile = '__craftc_entry_badge_test.cpp'
  const state = await page.evaluate(() => window.craftc.workspace.getState())
  const exists = (nodes) =>
    nodes.some(
      (node) =>
        node.relativePath === testFile ||
        (node.isDirectory && exists(node.children)),
    )
  if (exists(state.tree)) {
    await page.evaluate(
      (relativePath) => window.craftc.workspace.remove({ relativePath }),
      testFile,
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell', { timeout: 20_000 })
  }

  let created = false
  try {
    await page.getByTitle('新建文件', { exact: true }).click()
    await page.locator('.name-dialog input').fill(testFile)
    await page.locator('.name-dialog').press('Enter')
    await page.waitForSelector(`.editor-tab:has-text("${testFile}")`, {
      timeout: 10_000,
    })
    created = true

    assert(
      (await page.locator('.compile-entry-marker').count()) === 1,
      '新 C++ 文件应有且仅有一个入口标识。',
    )
    assert(
      (await markerTabName(page))?.includes(testFile),
      '入口标识未出现在新建的当前 C++ Tab。',
    )

    await page.locator('.tree-row').filter({ hasText: 'main.cpp' }).click()
    await page.waitForFunction(() => {
      const activeTab = document.querySelector('.editor-tab.active')
      return (
        activeTab?.textContent?.includes('main.cpp') &&
        document.querySelectorAll('.compile-entry-marker').length === 1 &&
        activeTab.querySelector('.compile-entry-marker') !== null
      )
    })
    assert(
      (await page.locator('.compile-entry-marker').count()) === 1,
      '切换 Tab 后入口标识数量不正确。',
    )
    assert(
      (await markerTabName(page))?.includes('main.cpp'),
      '入口标识未随 Tab 切换到 main.cpp。',
    )

    await page.locator('.editor-tab').filter({ hasText: testFile }).click()
    assert(
      (await markerTabName(page))?.includes(testFile),
      '入口标识未随 Tab 切回测试文件。',
    )

    console.log(
      JSON.stringify(
        {
          createdFile: testFile,
          markerCount: await page.locator('.compile-entry-marker').count(),
          activeMarkerTab: (await markerTabName(page))?.trim(),
        },
        null,
        2,
      ),
    )
  } finally {
    const testTab = page.locator('.editor-tab').filter({ hasText: testFile })
    if (await testTab.count()) {
      await testTab.locator('.tab-close').evaluate((node) => node.click())
    }
    if (created) {
      await page.evaluate(
        (relativePath) => window.craftc.workspace.remove({ relativePath }),
        testFile,
      )
    }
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
