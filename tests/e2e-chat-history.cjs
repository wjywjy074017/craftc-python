const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9344',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 安装版页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const state = await page.evaluate(() => window.craftc.workspace.getState())
  const initialSessions = await page.evaluate(() =>
    window.craftc.chatHistory.list(),
  )
  const createdIds = []
  const titles = [
    '历史验收会话 A',
    '历史验收会话 B',
    '历史验收会话 C',
  ]

  try {
    for (const [index, title] of titles.entries()) {
      const saved = await page.evaluate(
        async ({ root, title, index }) =>
          window.craftc.chatHistory.save({
            projectRoot: root,
            messages: [
              {
                role: 'user',
                content: `${title}：请保留这条完整问题`,
              },
              {
                role: 'assistant',
                content: `完整回复 ${index + 1}：删除历史不会影响代码、缓存或快照。`,
              },
            ],
          }),
        { root: state.root, title, index },
      )
      createdIds.push(saved.session.id)
    }

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell', { timeout: 20_000 })
    await page.getByRole('button', { name: '打开 AI 助手' }).click()
    await page.waitForSelector('.ai-panel')
    await page.getByRole('button', { name: /^历史/ }).click()
    await page.waitForSelector('.chat-history-dialog')

    for (const title of titles) {
      await page
        .locator('.chat-history-row')
        .filter({ hasText: title })
        .waitFor()
    }

    await page.screenshot({
      path: path.resolve('artifacts/chat-history-desktop.png'),
      fullPage: true,
    })
    await page.setViewportSize({ width: 390, height: 844 })
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      '历史对话弹窗在 390px 宽度下出现横向溢出。',
    )
    await page.screenshot({
      path: path.resolve('artifacts/chat-history-mobile.png'),
      fullPage: true,
    })
    await page.setViewportSize({ width: 1440, height: 900 })

    const firstRow = page
      .locator('.chat-history-row')
      .filter({ hasText: titles[0] })
    await firstRow.click()
    assert(
      (await page.locator('.chat-history-message').count()) === 2,
      '只读详情未显示完整的两条消息。',
    )
    assert(
      (await page.locator('.chat-history-message').last().textContent())?.includes(
        '完整回复 1',
      ),
      '只读详情缺少完整助手消息。',
    )

    await page
      .getByRole('checkbox', { name: /选择会话：历史验收会话 A/ })
      .check()
    await page
      .getByRole('checkbox', { name: /选择会话：历史验收会话 B/ })
      .check()
    await page.getByRole('button', { name: '删除所选（2）' }).click()
    await page.waitForSelector('.confirm-dialog')
    assert(
      (await page.locator('.confirm-dialog').textContent())?.includes(
        '将删除 2 条对话历史',
      ),
      '批量删除确认弹窗没有显示正确条数。',
    )
    await page.getByRole('button', { name: '删除 2 条' }).click()

    await page
      .locator('.chat-history-row')
      .filter({ hasText: titles[0] })
      .waitFor({ state: 'detached' })
    await page
      .locator('.chat-history-row')
      .filter({ hasText: titles[1] })
      .waitFor({ state: 'detached' })
    assert(
      (await page
        .locator('.chat-history-row')
        .filter({ hasText: titles[2] })
        .count()) === 1,
      '批量删除不应删除未选中的第三条会话。',
    )

    console.log(
      JSON.stringify(
        {
          projectRoot: state.root,
          existingSessionCount: initialSessions.length,
          createdSessionCount: createdIds.length,
          remainingTestSession: titles[2],
          readOnlyMessageCount: 2,
          confirmedDeleteCount: 2,
        },
        null,
        2,
      ),
    )
  } finally {
    if (createdIds.length > 0) {
      await page.evaluate(
        async ({ root, ids }) =>
          window.craftc.chatHistory.delete(
            ids.map((sessionId) => sessionId),
          ),
        { root: state.root, ids: createdIds },
      )
    }
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.app-shell', { timeout: 20_000 })
    const remaining = await page.evaluate(() =>
      window.craftc.chatHistory.list(),
    )
    const testIds = new Set(createdIds)
    assert(
      remaining.every((session) => !testIds.has(session.id)),
      '端到端测试会话未完全清理。',
    )
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => process.exit())
