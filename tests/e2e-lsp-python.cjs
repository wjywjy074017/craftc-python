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
    const uri = `file:///${encodeURI(normalizedRoot)}/_craftc_lsp_fixture.py`
    const diagnostics = []
    const removeListener = window.craftc.lsp.onDiagnostics((payload) => {
      const normalize = (value) =>
        decodeURIComponent(value).replaceAll('\\', '/').toLowerCase()
      if (normalize(payload.uri) === normalize(uri)) {
        diagnostics.push(...payload.diagnostics)
      }
    })
    const content = [
      'import os',
      '',
      'def greet(name: str) -> str:',
      '    return name.upper()',
      '',
      'value = greet("A")',
      'candidate = gre',
      '',
    ].join('\n')

    await window.craftc.workspace.create({
      relativePath: '_craftc_lsp_fixture.py',
      isDirectory: false,
    })
    await window.craftc.workspace.save({
      relativePath: '_craftc_lsp_fixture.py',
      content,
    })
    await window.craftc.lsp.syncDocument({
      uri,
      root: state.root,
      relativePath: '_craftc_lsp_fixture.py',
      language: 'python',
      content,
      version: 1,
      saved: true,
    })

    const startedAt = Date.now()
    let status
    while (Date.now() - startedAt < 45_000) {
      const statuses = await window.craftc.lsp.getStatuses()
      status = statuses.find((item) => item.language === 'python')
      if (status?.state === 'ready' || status?.state === 'error') break
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    const completion = await window.craftc.lsp.request({
      uri,
      language: 'python',
      method: 'completion',
      position: { line: 6, character: 15 },
    })
    const definition = await window.craftc.lsp.request({
      uri,
      language: 'python',
      method: 'definition',
      position: { line: 5, character: 12 },
    })

    const diagnosticStartedAt = Date.now()
    while (
      diagnostics.length === 0 &&
      Date.now() - diagnosticStartedAt < 8_000
    ) {
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    await window.craftc.lsp.closeDocument({ uri, language: 'python' })
    await window.craftc.workspace.remove({
      relativePath: '_craftc_lsp_fixture.py',
    })
    removeListener()
    return {
      status,
      diagnostics,
      completionLabels:
        completion?.completions
          .map((item) => item.label)
          .filter((label) => label.includes('greet'))
          .slice(0, 5) ?? [],
      definitionCount: definition?.locations.length ?? 0,
    }
  })

  console.log(JSON.stringify(result, null, 2))
  if (result.status?.state !== 'ready') {
    throw new Error(`Python LSP status: ${result.status?.message}`)
  }
  if (result.completionLabels.length === 0) {
    throw new Error('Python LSP completion did not include greet')
  }
  if (result.diagnostics.length === 0) {
    throw new Error('Python LSP returned no semantic diagnostics')
  }
  if (result.definitionCount === 0) {
    throw new Error('Python LSP definition returned no location')
  }
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
