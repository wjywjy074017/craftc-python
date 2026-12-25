const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9348',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const state = await page.evaluate(() => window.craftc.workspace.getState())
  const storageKey = `craftc-open-tabs:${state.root}`
  const previous = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    storageKey,
  )

  try {
    await page.locator('.tree-row').filter({ hasText: 'main.py' }).click()
    await page.locator('.tree-row').filter({ hasText: 'Main.java' }).click()
    await page.waitForFunction(() => {
      const active = document.querySelector('.editor-tab.active')
      return active?.getAttribute('title') === 'Main.java'
    })

    const beforeReload = await page.evaluate(() =>
      [...document.querySelectorAll('.editor-tab')].map((node) =>
        node.getAttribute('title'),
      ),
    )
    assert(beforeReload.includes('main.py'), '未打开 main.py。')
    assert(beforeReload.includes('Main.java'), '未打开 Main.java。')

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell', { timeout: 20_000 })
    await page.waitForFunction(() => {
      const active = document.querySelector('.editor-tab.active')
      return active?.getAttribute('title') === 'Main.java'
    })
    const afterReload = await page.evaluate(() =>
      [...document.querySelectorAll('.editor-tab')].map((node) =>
        node.getAttribute('title'),
      ),
    )

    assert(afterReload.includes('main.py'), '刷新后丢失 main.py Tab。')
    assert(afterReload.includes('Main.java'), '刷新后丢失 Main.java Tab。')
    console.log(
      JSON.stringify(
        {
          projectRoot: state.root,
          tabsBeforeReload: beforeReload,
          tabsAfterReload: afterReload,
          activeAfterReload: 'Main.java',
        },
        null,
        2,
      ),
    )
  } finally {
    await page.evaluate(
      ({ key, value }) => {
        if (value === null) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, value)
      },
      { key: storageKey, value: previous },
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
