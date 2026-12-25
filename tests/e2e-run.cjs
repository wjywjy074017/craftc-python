const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function waitTerminal(page, text, timeout = 30_000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelector('.xterm-rows')?.textContent?.includes(expected),
    text,
    { timeout },
  )
}

async function openTreeFile(page, name) {
  const narrow = await page.evaluate(() => window.innerWidth <= 820)
  if (narrow) {
    await page.locator('.explorer-toggle').click()
    await page.waitForSelector('.file-tree.mobile-open')
  }
  await page
    .locator('.file-tree .tree-row')
    .filter({ hasText: name })
    .first()
    .click()
  await page.waitForTimeout(300)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9222',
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

  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))

  await page.evaluate(async () => {
    await window.craftc.runtime.saveOverrides({})
  })
  await page.reload()
  await page.waitForSelector('.app-shell')

  const fixtures = [
    {
      relativePath: '_craftc_e2e_main.c',
      content:
        '#include <stdio.h>\nint e2e_helper(void);\nint main(void) { printf("你好，CraftC Pro！%d", e2e_helper()); return 0; }\n',
    },
    {
      relativePath: '_craftc_e2e_helper.c',
      content: 'int e2e_helper(void) { return 7; }\n',
    },
    {
      relativePath: '_craftc_e2e_main.cpp',
      content:
        '#include <iostream>\n#include "e2e_calc.hpp"\nint main() { std::cout << "你好，C++17！" << e2e_add(1, 2) << std::endl; }\n',
    },
    {
      relativePath: '_craftc_e2e_calc.cpp',
      content:
        '#include "e2e_calc.hpp"\nint e2e_add(int a, int b) { return a + b; }\n',
    },
    {
      relativePath: 'include/e2e_calc.hpp',
      content: '#pragma once\nint e2e_add(int a, int b);\n',
    },
    {
      relativePath: '_craftc_e2e_main.py',
      content: 'print("你好，Python！")\n',
    },
    {
      relativePath: '_craftc_e2e_Main.java',
      content:
        'public class _craftc_e2e_Main { public static void main(String[] args) { System.out.println("你好，Java！" + _craftc_e2e_Util.value()); } }\n',
    },
    {
      relativePath: '_craftc_e2e_Util.java',
      content:
        'final class _craftc_e2e_Util { static int value() { return 9; } }\n',
    },
  ]
  await page.evaluate(async (files) => {
    for (const file of files) {
      try {
        await window.craftc.workspace.create({
          relativePath: file.relativePath,
          isDirectory: false,
        })
      } catch {
        // 上次异常退出的测试文件可能仍然存在。
      }
      await window.craftc.workspace.save(file)
    }
  }, fixtures)
  await page.reload()
  await page.waitForSelector('.app-shell')
  await page.reload()
  await page.waitForSelector('.app-shell')

  await openTreeFile(page, '_craftc_e2e_main.c')
  await page.locator('.run-button').click()
  await waitTerminal(page, '你好，CraftC Pro！', 45_000)
  await page.waitForSelector('.run-button', { timeout: 45_000 })

  await page.getByRole('button', { name: '清屏' }).click()
  await openTreeFile(page, '_craftc_e2e_main.cpp')
  await page.locator('.run-button').click()
  await waitTerminal(page, '你好，C++17！', 45_000)
  await page.waitForSelector('.run-button', { timeout: 45_000 })

  await page.getByRole('button', { name: '清屏' }).click()
  await openTreeFile(page, '_craftc_e2e_main.py')
  await page.waitForFunction(
    () => document.querySelector('.statusbar')?.textContent?.includes('Python'),
  )
  await page.locator('.run-button').click()
  await waitTerminal(page, '你好，Python！')
  await page.waitForSelector('.run-button', { timeout: 30_000 })

  await page.getByRole('button', { name: '清屏' }).click()
  await openTreeFile(page, '_craftc_e2e_Main.java')
  await page.waitForFunction(
    () => document.querySelector('.statusbar')?.textContent?.includes('Java'),
  )
  await page.locator('.run-button').click()
  await waitTerminal(page, '你好，Java！', 45_000)
  await page.waitForSelector('.run-button', { timeout: 45_000 })

  const artifacts = path.resolve('artifacts')
  fs.mkdirSync(artifacts, { recursive: true })
  await page.screenshot({
    path: path.join(
      artifacts,
      process.env.CRAFT_C_SCREENSHOT || 'craftc-pro-four-languages-run.png',
    ),
    fullPage: true,
  })
  const terminalText = await page.locator('.xterm-rows').innerText()
  await page.evaluate(async (files) => {
    for (const file of files) {
      await window.craftc.workspace.remove({
        relativePath: file.relativePath,
      })
    }
  }, fixtures)
  console.log(
    JSON.stringify(
      {
        allFourLanguagesPassed: true,
        terminalTail: terminalText.slice(-1200),
        consoleErrors,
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
