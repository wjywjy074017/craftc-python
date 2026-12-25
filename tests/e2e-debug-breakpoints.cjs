const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function waitForBreakpointCount(page, count) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('.debug-bp-line').length === expected,
    count,
  )
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9350',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const state = await page.evaluate(() => window.craftc.workspace.getState())
  const storageKey = `craftc-debug-breakpoints:${state.root}`
  const previousStored = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    storageKey,
  )
  const parsedPrevious = (() => {
    try {
      return previousStored ? JSON.parse(previousStored) : []
    } catch {
      return []
    }
  })()
  const previousWasTestData =
    parsedPrevious.length === 2 &&
    parsedPrevious.every(
      (item) =>
        (item.relativePath === 'main.c' ||
          item.relativePath === 'main.cpp') &&
        item.line === 3,
    )
  await page.locator('.tree-row[title="main.c"]').click()
  const cBreakpoint = await page.evaluate(() =>
    window.craftc.debug.setBreakpoint({
      relativePath: 'main.c',
      line: 3,
    }),
  )

  await page.locator('.tree-row[title="main.cpp"]').click()
  const cppBreakpoint = await page.evaluate(() =>
    window.craftc.debug.setBreakpoint({
      relativePath: 'main.cpp',
      line: 3,
    }),
  )

  try {
    await waitForBreakpointCount(page, 1)
    assert(
      (await page.locator('.editor-tab.active').getAttribute('title')) ===
        'main.cpp',
      '当前文件不是 main.cpp。',
    )

    await page.locator('.tree-row[title="main.c"]').click()
    await waitForBreakpointCount(page, 1)
    assert(
      (await page.locator('.editor-tab.active').getAttribute('title')) ===
        'main.c',
      '当前文件不是 main.c。',
    )

    await page.waitForTimeout(200)
    const storedBeforeReload = await page.evaluate(
      (key) => JSON.parse(window.localStorage.getItem(key) || '[]'),
      storageKey,
    )
    assert(
      storedBeforeReload.length === 2,
      '断点未写入工程本地存储。',
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell', { timeout: 20_000 })
    await page.locator('.tree-row[title="main.c"]').click()
    await page.waitForTimeout(800)
    console.log(
      JSON.stringify(
        await page.evaluate((key) => ({
          stored: JSON.parse(window.localStorage.getItem(key) || '[]'),
          active: document.querySelector('.editor-tab.active')?.getAttribute('title'),
          markers: document.querySelectorAll('.debug-bp-line').length,
          body: document.body.innerText.slice(0, 500),
        }), storageKey),
      ),
    )
    if ((await page.locator('.debug-bp-line').count()) === 0) {
      await page
        .getByTitle('调试当前 C/C++ 文件（编译带符号信息并启动 gdb）')
        .click()
      await page.waitForSelector('.debug-dock')
      console.log(
        'restoreMessage=' +
          (await page.locator('.debug-message').textContent().catch(() => '')),
      )
    }
    await waitForBreakpointCount(page, 1)
    const restored = await page.evaluate(
      (key) => JSON.parse(window.localStorage.getItem(key) || '[]'),
      storageKey,
    )
    assert(
      restored.some(
        (item) => item.relativePath === 'main.c' && item.line === 3,
      ) &&
        restored.some(
          (item) =>
            item.relativePath === 'main.cpp' && item.line === 3,
        ),
      '刷新后断点未完整恢复。',
    )

    console.log(
      JSON.stringify(
        {
          mainC: cBreakpoint,
          mainCpp: cppBreakpoint,
          visibleBreakpointsPerFile: 1,
          storedBeforeReload,
          restoredAcrossReload: restored,
        },
        null,
        2,
      ),
    )
  } finally {
    await page.evaluate(
      async (ids) => {
        await Promise.all(
          ids.map((id) => window.craftc.debug.removeBreakpoint(id)),
        )
      },
      [cBreakpoint.id, cppBreakpoint.id],
    )
    await page.evaluate(
      ({ key, value }) => {
        if (value === null) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, value)
      },
      {
        key: storageKey,
        value: previousWasTestData ? null : previousStored,
      },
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
