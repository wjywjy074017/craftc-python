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
    const relativePath = '_craftc_clangd_fixture.c'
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
      '#include <stdio.h>',
      '',
      'struct Point { int x; };',
      '',
      'int add(int a, int b) {',
      '    return a + b;',
      '}',
      '',
      'int main(void) {',
      '    struct Point point;',
      '    int value = add(1, 2);',
      '    ad = 1;',
      '    return value;',
      '}',
      '',
    ].join('\n')

    try {
      await window.craftc.workspace.create({
        relativePath,
        isDirectory: false,
      })
    } catch {
      // 复用上次中断留下的测试夹具。
    }
    await window.craftc.workspace.save({ relativePath, content })
    await window.craftc.lsp.syncDocument({
      uri,
      root: state.root,
      relativePath,
      language: 'c',
      content,
      version: 1,
      saved: true,
    })

    const startedAt = Date.now()
    let status
    while (Date.now() - startedAt < 60_000) {
      const statuses = await window.craftc.lsp.getStatuses()
      status = statuses.find((item) => item.language === 'c')
      if (status?.state === 'ready' || status?.state === 'error') break
      await new Promise((resolve) => setTimeout(resolve, 500))
    }

    const completion = await window.craftc.lsp.request({
      uri,
      language: 'c',
      method: 'completion',
      position: { line: 11, character: 6 },
    })
    const definition = await window.craftc.lsp.request({
      uri,
      language: 'c',
      method: 'definition',
      position: { line: 10, character: 17 },
    })

    const diagnosticStartedAt = Date.now()
    while (
      diagnostics.length === 0 &&
      Date.now() - diagnosticStartedAt < 15_000
    ) {
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    await window.craftc.lsp.closeDocument({ uri, language: 'c' })
    await window.craftc.workspace.remove({ relativePath })
    removeListener()
    return {
      status,
      diagnostics,
      completionLabels:
        completion?.completions
          .filter((item) => item.filterText === 'add')
          .map((item) => item.label)
          .slice(0, 5) ?? [],
      definitionCount: definition?.locations.length ?? 0,
    }
  })

  console.log(JSON.stringify(result, null, 2))
  if (result.status?.state !== 'ready') {
    throw new Error(`clangd status: ${result.status?.message}`)
  }
  if (result.completionLabels.length === 0) {
    throw new Error('clangd completion returned no Point.x member')
  }
  if (result.diagnostics.length === 0) {
    throw new Error('clangd returned no diagnostic')
  }
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
