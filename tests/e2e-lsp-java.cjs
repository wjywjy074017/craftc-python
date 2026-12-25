const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9333',
  )
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find(
      (candidate) =>
        candidate.url().includes('CraftC') ||
        candidate.url().includes('app.asar/dist/index.html'),
    )
  if (!page) throw new Error('CraftC Pro page not found')

  await page.waitForSelector('.app-shell')
  const result = await page.evaluate(async () => {
    const state = await window.craftc.workspace.getState()
    const normalizedRoot = state.root.replaceAll('\\', '/')
    const relativePath = '_CraftcFixture.java'
    const uri = `file:///${encodeURI(normalizedRoot)}/${relativePath}`
    const diagnostics = []
    const normalize = (value) =>
      decodeURIComponent(value).replaceAll('\\', '/').toLowerCase()
    const removeListener = window.craftc.lsp.onDiagnostics((payload) => {
      if (normalize(payload.uri) === normalize(uri)) {
        diagnostics.push(...payload.diagnostics)
      }
    })
    const content = [
      'public class _CraftcFixture {',
      '    public static void main(String[] args) {',
      '        String value = "hello";',
      '        value.',
      '        int broken = missingName;',
      '    }',
      '}',
      '',
    ].join('\n')

    try {
      await window.craftc.workspace.create({
        relativePath,
        isDirectory: false,
      })
    } catch {
      // 测试可能从上次失败中恢复，复用同名夹具。
    }
    await window.craftc.workspace.save({ relativePath, content })
    await window.craftc.lsp.syncDocument({
      uri,
      root: state.root,
      relativePath,
      language: 'java',
      content,
      version: 1,
      saved: true,
    })

    const startedAt = Date.now()
    let status
    while (Date.now() - startedAt < 70_000) {
      const statuses = await window.craftc.lsp.getStatuses()
      status = statuses.find((item) => item.language === 'java')
      if (status?.state === 'ready' || status?.state === 'error') break
      await new Promise((resolve) => setTimeout(resolve, 500))
    }

    const completion = await window.craftc.lsp.request({
      uri,
      language: 'java',
      method: 'completion',
      position: { line: 3, character: 14 },
    })
    const definition = await window.craftc.lsp.request({
      uri,
      language: 'java',
      method: 'definition',
      position: { line: 2, character: 17 },
    })

    const diagnosticStartedAt = Date.now()
    while (
      diagnostics.length === 0 &&
      Date.now() - diagnosticStartedAt < 15_000
    ) {
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    await window.craftc.lsp.closeDocument({ uri, language: 'java' })
    await window.craftc.workspace.remove({ relativePath })
    removeListener()
    return {
      status,
      diagnostics,
      completionLabels:
        completion?.completions
          .map((item) => item.label)
          .filter((label) => /length|equals|toString/.test(label))
          .slice(0, 8) ?? [],
      definitionCount: definition?.locations.length ?? 0,
    }
  })

  console.log(JSON.stringify(result, null, 2))
  if (result.status?.state !== 'ready') {
    throw new Error(`Java LSP status: ${result.status?.message}`)
  }
  if (result.completionLabels.length === 0) {
    throw new Error('Java LSP completion returned no String members')
  }
  if (result.diagnostics.length === 0) {
    throw new Error('Java LSP returned no diagnostics')
  }
  if (result.definitionCount === 0) {
    throw new Error('Java LSP definition returned no location')
  }
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
