// Generates the electron-builder config for one dedicated product
// (C / C++ / Java / Python) from products.json.
// Usage: node scripts/prepare-product-build.mjs --product c
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const productIndex = args.indexOf('--product')
const productId = productIndex >= 0 ? String(args[productIndex + 1] || '').trim().toLowerCase() : ''

const products = JSON.parse(readFileSync(path.join(root, 'products.json'), 'utf8'))
const product = products[productId]
if (!product) {
  console.error('Usage: node scripts/prepare-product-build.mjs --product <c|cpp|java|python>')
  process.exit(1)
}

const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const baseBuild = packageJson.build
const productVersion = String(product.version || packageJson.version)

const extraResources = product.runtimeResources.map((relative) => ({
  from: path.posix.join('runtime', relative),
  to: path.posix.join('runtime', relative),
}))
extraResources.push(
  { from: 'runtime/SOURCES.md', to: 'runtime/SOURCES.md' },
  { from: 'build/THIRD-PARTY-NOTICES.txt', to: 'THIRD-PARTY-NOTICES.txt' },
)

for (const resource of product.runtimeResources) {
  const source = path.join(root, 'runtime', resource)
  if (!existsSync(source)) {
    console.warn(`warning: runtime resource missing (packaging will fail): ${source}`)
  }
}

const outputDir = path.posix.join('release', 'products', product.id)
const artifactName = product.assetNamePattern
  .replaceAll('{version}', '${version}')
  .replaceAll('Setup-x64', 'Setup-${arch}')

const config = {
  appId: product.appId,
  productName: product.productName,
  executableName: product.appExeName.replace(/\.exe$/iu, ''),
  extraMetadata: {
    name: `craftc-${product.id}`,
    version: productVersion,
    productName: product.productName,
    description: product.description,
  },
  npmRebuild: baseBuild.npmRebuild,
  electronLanguages: baseBuild.electronLanguages,
  directories: {
    output: outputDir,
  },
  files: baseBuild.files,
  extraResources,
  asarUnpack: baseBuild.asarUnpack,
  win: {
    icon: product.icon,
    target: baseBuild.win.target,
    artifactName: baseBuild.win.artifactName,
  },
  nsis: {
    artifactName,
    oneClick: baseBuild.nsis.oneClick,
    allowToChangeInstallationDirectory: baseBuild.nsis.allowToChangeInstallationDirectory,
    allowElevation: baseBuild.nsis.allowElevation,
    createDesktopShortcut: baseBuild.nsis.createDesktopShortcut,
    createStartMenuShortcut: baseBuild.nsis.createStartMenuShortcut,
    shortcutName: product.productName,
    uninstallDisplayName: product.productName,
    deleteAppDataOnUninstall: baseBuild.nsis.deleteAppDataOnUninstall,
  },
}

const tmpDir = path.join(root, '.tmp')
mkdirSync(tmpDir, { recursive: true })
const configPath = path.join(tmpDir, `electron-builder.${product.id}.json`)
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
console.log(`builder config: ${configPath}`)
console.log(`output dir: ${outputDir}`)
console.log(`installer: ${product.assetNamePattern.replaceAll('{version}', productVersion)}`)
