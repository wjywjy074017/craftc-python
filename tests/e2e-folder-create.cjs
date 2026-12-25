const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9241',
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
  await page.reload()
  await page.waitForSelector('.app-shell')

  const folderName = `E2E 新建目录 ${Date.now()}`
  const childName = 'nested'
  const createButton = page.locator(
    '.tree-heading-actions button[title="新建文件夹"]',
  )

  await createButton.click()
  await page.waitForSelector('.name-dialog')
  await page.locator('.name-dialog input').fill(folderName)
  await page.locator('.name-dialog .primary-button').click()
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: folderName })
    .waitFor()

  await createButton.click()
  await page.waitForSelector('.name-dialog')
  await page.locator('.name-dialog input').fill(folderName)
  await page.locator('.name-dialog .primary-button').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.field-error')?.textContent?.includes(
        '已存在',
      ),
  )
  const duplicateError = await page.locator('.field-error').innerText()
  await page.locator('.name-dialog .secondary-button').click()

  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: folderName })
    .click()
  await createButton.click()
  await page.waitForSelector('.name-dialog')
  const parentDescription = await page.locator('.modal-copy').innerText()
  await page.locator('.name-dialog input').fill(childName)
  await page.locator('.name-dialog .primary-button').click()
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: childName })
    .waitFor()

  const contextChild = 'from-context-menu'
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: folderName })
    .click({ button: 'right' })
  await page.waitForSelector('.context-menu')
  await page
    .locator('.context-menu button')
    .filter({ hasText: '新建文件夹' })
    .click()
  await page.waitForSelector('.name-dialog')
  const contextParentDescription = await page.locator('.modal-copy').innerText()
  await page.locator('.name-dialog input').fill(contextChild)
  await page.locator('.name-dialog .primary-button').click()
  await page.waitForTimeout(300)

  const treeState = await page.evaluate(async (folder) => {
    const state = await window.craftc.workspace.refresh()
    const visit = (nodes) => {
      for (const node of nodes) {
        if (node.relativePath === folder) {
          return {
            nested: node.children.some(
              (child) => child.relativePath === `${folder}/nested`,
            ),
            fromContextMenu: node.children.some(
              (child) =>
                child.relativePath === `${folder}/from-context-menu`,
            ),
          }
        }
        const nestedResult = visit(node.children)
        if (nestedResult) return nestedResult
      }
      return null
    }
    return {
      rootExists: state.tree.some(
        (node) => node.relativePath === folder && node.isDirectory,
      ),
      children: visit(state.tree),
    }
  }, folderName)

  await page.screenshot({
    path: path.resolve('artifacts/craftc-folder-create.png'),
    fullPage: true,
  })

  await page.evaluate(async (folder) => {
    await window.craftc.workspace.remove({ relativePath: folder })
  }, folderName)
  await page.reload()
  await page.waitForSelector('.app-shell')

  console.log(
    JSON.stringify(
      {
        modalOpened: true,
        duplicateError,
        parentDescription,
        contextParentDescription,
        treeState,
        errors,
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
