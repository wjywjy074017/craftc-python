const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9352',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  if ((await page.locator('.debug-dock').count()) > 0) {
    await page.getByRole('button', { name: '✕ 关闭' }).click()
    await page.waitForSelector('.debug-dock', { state: 'detached' })
  }
  await page
    .getByTitle('调试当前 C/C++ 文件（编译带符号信息并启动 gdb）')
    .click()
  await page.waitForSelector('.debug-dock')

  const compact = await page.locator('.debug-dock').boundingBox()
  const editorCompact = await page.locator('.editor-region').boundingBox()
  console.log(
    JSON.stringify({ compact, editorCompact, viewport: page.viewportSize() }),
  )
  assert(
    (await page.locator('.debug-dock').getAttribute('class'))?.includes(
      'compact',
    ),
    '调试面板没有默认进入紧凑模式。',
  )
  assert((compact?.height ?? 999) <= 105, '紧凑调试栏仍然过高。')
  assert(
    (editorCompact?.height ?? 0) >= 260,
    '紧凑模式下代码区仍然过小。',
  )
  await page.screenshot({
    path: path.resolve('artifacts/debug-compact.png'),
    fullPage: true,
  })

  await page.getByRole('button', { name: '展开详情' }).click()
  await page.waitForTimeout(300)
  console.log(
    'dockClassAfterExpand=' +
      (await page.locator('.debug-dock').getAttribute('class')),
  )
  await page.waitForFunction(
    () =>
      !document.querySelector('.debug-dock')?.classList.contains('compact'),
  )
  console.log(
    JSON.stringify(
      await page.evaluate(() => {
        const columns = document.querySelector('.debug-columns')
        const panel = document.querySelector('.debug-panel')
        return {
          columnsDisplay: columns
            ? getComputedStyle(columns).display
            : null,
          columnsRect: columns?.getBoundingClientRect().toJSON(),
          panelDisplay: panel ? getComputedStyle(panel).display : null,
          panelRect: panel?.getBoundingClientRect().toJSON(),
          dockRect: columns
            ?.closest('.debug-dock')
            ?.getBoundingClientRect()
            .toJSON(),
          mainRows: getComputedStyle(
            document.querySelector('.main-column'),
          ).gridTemplateRows,
        }
      }),
    ),
  )
  await page.locator('.debug-columns').waitFor({ state: 'visible' })
  const expanded = await page.locator('.debug-dock').boundingBox()
  const viewport = page.viewportSize()
  assert(
    (expanded?.height ?? 9999) <= (viewport?.height ?? 900) * 0.4,
    '展开后的调试详情超过页面高度限制。',
  )

  await page.getByRole('button', { name: '收起详情' }).click()
  await page.getByRole('button', { name: '✕ 关闭' }).click()
  await page.waitForSelector('.debug-dock', { state: 'detached' })
  console.log(
    JSON.stringify(
      {
        compactHeight: compact?.height,
        editorHeightInCompactMode: editorCompact?.height,
        expandedHeight: expanded?.height,
        viewportHeight: viewport?.height,
      },
      null,
      2,
    ),
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => process.exit())
