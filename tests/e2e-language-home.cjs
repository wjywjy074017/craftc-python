const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9366',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 页面。')

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const closes = page.locator('.editor-tab .tab-close')
  while ((await closes.count()) > 0) {
    await closes.first().evaluate((node) => node.click())
    await page.waitForTimeout(50)
  }
  await page.waitForSelector('.language-home')

  const cards = page.locator('.language-choice-card')
  const headerTop = await page
    .locator('.language-home-header')
    .evaluate((node) => node.getBoundingClientRect().top)
  const welcomeTop = await page
    .locator('.language-welcome')
    .evaluate((node) => node.getBoundingClientRect().top)
  assert(headerTop >= welcomeTop, '语言首页标题被顶部滚动区域裁切。')
  assert((await cards.count()) === 4, '语言首页没有显示四种语言。')
  const cardText = await cards.allTextContents()
  for (const label of ['C', 'C++', 'Java', 'Python']) {
    assert(
      cardText.some((text) => text.includes(label)),
      `语言首页缺少 ${label}。`,
    )
  }

  await page.screenshot({
    path: path.resolve('artifacts/language-home.png'),
    fullPage: true,
  })

  const expected = [
    ['c', 'C 专属工作台', 'GDB 断点调试'],
    ['cpp', 'C++ 专属工作台', '现代 C++ / STL'],
    ['java', 'Java 专属工作台', 'Java 类与包'],
    ['python', 'Python 专属工作台', '交互式 REPL'],
  ]

  for (const [language, heading, feature] of expected) {
    await page.locator(`.language-tone-${language}.language-choice-card`).click()
    await page.waitForSelector(`.language-workbench.language-tone-${language}`)
    assert(
      (await page.locator('.language-workbench h1').textContent()) === heading,
      `${language} 工作台标题不正确。`,
    )
    assert(
      await page
        .locator('.language-workbench')
        .getByText(feature, { exact: true })
        .isVisible(),
      `${language} 缺少专属能力：${feature}`,
    )
    assert(
      await page.getByRole('button', { name: /让 AI 生成/ }).isVisible(),
      `${language} 工作台缺少 AI 入口。`,
    )
    if (language === 'java' || language === 'python') {
      const expectedColor =
        language === 'java'
          ? {
              accent: '#a8613f',
              rgb: ['168, 97, 63', '135, 74, 45'],
              label: 'Java',
              screenshot: 'artifacts/language-ai-color-java.png',
            }
          : {
              accent: '#c58a5f',
              rgb: ['197, 138, 95', '159, 106, 68'],
              label: 'Python',
              screenshot: 'artifacts/language-ai-color.png',
            }
      const aiButton = page.getByRole('button', { name: '打开 AI 助手' })
      assert(
        (await aiButton.getAttribute('class')).includes(
          `language-tone-${language}`,
        ),
        `顶栏 AI 助手按钮没有跟随 ${expectedColor.label} 语言色。`,
      )
      await aiButton.click()
      await page.waitForSelector(`.ai-panel.language-tone-${language}`)
      const aiColors = await page.evaluate(() => {
        const panel = document.querySelector('.ai-panel')
        const activeAction = document.querySelector('.ai-actions button.active')
        const submit = document.querySelector('.ai-submit')
        const button = document.querySelector('.ai-button')
        return {
          accent: panel
            ? getComputedStyle(panel).getPropertyValue('--ai-accent').trim()
            : '',
          action: activeAction ? getComputedStyle(activeAction).color : '',
          submit: submit ? getComputedStyle(submit).backgroundColor : '',
          button: button ? getComputedStyle(button).color : '',
        }
      })
      assert(
        aiColors.accent === expectedColor.accent,
        `AI 助手未读取 ${expectedColor.label} 主题色。`,
      )
      assert(
        expectedColor.rgb.some((rgb) => aiColors.action.includes(rgb)),
        `AI 激活操作没有使用 ${expectedColor.label} 语言色。`,
      )
      assert(
        expectedColor.rgb.some((rgb) => aiColors.submit.includes(rgb)),
        `AI 执行按钮没有使用 ${expectedColor.label} 语言色。`,
      )
      assert(
        expectedColor.rgb.some((rgb) => aiColors.button.includes(rgb)),
        `顶栏 AI 按钮没有使用 ${expectedColor.label} 语言色。`,
      )
      await page.screenshot({
        path: path.resolve(expectedColor.screenshot),
        fullPage: true,
      })
      await page.getByRole('button', { name: '关闭 AI 助手' }).click()
    }
    await page.getByRole('button', { name: '更换语言' }).click()
    await page.waitForSelector('.language-home')
  }

  await page.locator('.language-tone-cpp.language-choice-card').click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.language-home')
  assert(
    (await page.locator('.language-choice-card').count()) === 4,
    '重新进入首页时没有先展示语言选择。',
  )
  await page.locator('.language-tone-cpp.language-choice-card').click()

  await page.getByRole('button', { name: '让 AI 生成 C++ 示例' }).click()
  await page.waitForSelector('.ai-panel')
  assert(
    (await page.locator('.ai-panel .project-title').textContent()) ===
      'AI 助手 · C++',
    'AI 面板没有跟随当前语言。',
  )
  const draft = await page.locator('.ai-instruction').inputValue()
  assert(
    draft.includes('C++17') && draft.includes('标准库'),
    'C++ 专属 AI 提示词未预填。',
  )
  await page.locator('.ai-panel .icon-button').click()

  console.log(
    JSON.stringify(
      {
        cards: cardText.map((text) => text.replace(/\s+/g, ' ').trim()),
        returnsToChooser: true,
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
