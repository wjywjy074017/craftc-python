import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baseConfig = JSON.parse(readFileSync(path.join(root, 'update-config.json'), 'utf8'))
const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const products = JSON.parse(readFileSync(path.join(root, 'products.json'), 'utf8'))
const args = parseArgs(process.argv.slice(2))
const productId = String(args.product || '').trim().toLowerCase()
const product = productId ? products[productId] : null
if (productId && !product) {
  console.error(`Unknown product: ${productId}`)
  process.exit(1)
}
// 专属版使用 products.json 中各自的身份与更新通道；完整版沿用 update-config.json。
const config = product
  ? {
      owner: product.owner,
      repo: product.repo,
      productName: product.productName,
      assetNamePattern: product.assetNamePattern,
      pagesBase: product.pagesBase,
      mirrorPrefixes: baseConfig.mirrorPrefixes,
    }
  : baseConfig
const outRoot = product
  ? path.join(root, 'release', 'products', product.id, 'docs')
  : path.join(root, 'docs')

function parseArgs(argv) {
  const result = {}
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index]
    if (!item.startsWith('--')) continue
    const key = item.slice(2)
    const next = argv[index + 1]
    if (next && !next.startsWith('--')) {
      result[key] = next
      index += 1
    } else {
      result[key] = 'true'
    }
  }
  return result
}

function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/iu, '')
}

function sha256File(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function extractChangelog(version) {
  const file = path.join(root, 'CHANGELOG.md')
  if (!existsSync(file)) return ''
  const lines = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n')
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = lines.findIndex((line) =>
    new RegExp(`^##\\s+v?${escaped}(?:\\s|$)`, 'u').test(line.trim()),
  )
  if (start < 0) return ''
  const body = []
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/u.test(lines[index])) break
    body.push(lines[index])
  }
  return body.join('\n').trim()
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function renderInline(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/gu, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/gu, '<strong>$1</strong>')
}

function renderMarkdown(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  let html = ''
  let inList = false
  let paragraph = []
  const flushParagraph = () => {
    if (paragraph.length === 0) return
    html += `<p>${paragraph.map(renderInline).join('<br>')}</p>`
    paragraph = []
  }
  const closeList = () => {
    if (!inList) return
    html += '</ul>'
    inList = false
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flushParagraph()
      closeList()
      continue
    }
    if (line.startsWith('- ')) {
      flushParagraph()
      if (!inList) {
        html += '<ul>'
        inList = true
      }
      html += `<li>${renderInline(line.slice(2))}</li>`
      continue
    }
    const heading = line.match(/^(#{2,4})\s+(.+)$/u)
    if (heading) {
      flushParagraph()
      closeList()
      const level = heading[1].length
      html += `<h${level}>${renderInline(heading[2])}</h${level}>`
      continue
    }
    closeList()
    paragraph.push(line)
  }
  flushParagraph()
  closeList()
  return html || '<p>本次更新包含稳定性与使用体验改进。</p>'
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '未知大小'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function hostOf(url) {
  try {
    return new URL(url).hostname
  } catch {
    return '未知线路'
  }
}

function buttonLabel(url, index) {
  if (/^https:\/\/github\.com\//iu.test(url)) return 'GitHub 原始下载（需代理）'
  return `${index === 0 ? '推荐镜像下载' : '备用镜像下载'} · ${hostOf(url)}`
}

function renderPage(manifest, cfg) {
  const buttons = manifest.installer.urls
    .map((url, index) => {
      const primary = index === 0 && !/^https:\/\/github\.com\//iu.test(url)
      return `<a class="button ${primary ? 'primary' : 'secondary'}" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(buttonLabel(url, index))}</a>`
    })
    .join('\n')
  const published = formatDate(manifest.publishedAt)
  const size = formatSize(manifest.installer.size)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(manifest.name)} · 下载</title>
<style>
:root { color-scheme: light; --bg:#f4f6fa; --surface:#ffffff; --surface-2:#f7f9fc; --border:#dbe3ee; --text:#172033; --muted:#5f6f86; --accent:#0f9f75; --accent-2:#0b7a5a; --shadow:0 24px 70px rgba(30,50,80,.14); }
* { box-sizing: border-box; }
body { margin:0; min-height:100vh; padding:32px 16px 48px; color:var(--text); background:radial-gradient(circle at 15% 0%, #dff7ee 0, transparent 36%), radial-gradient(circle at 90% 20%, #e3edff 0, transparent 32%), var(--bg); font-family: "Segoe UI Variable","Microsoft YaHei UI","Segoe UI",sans-serif; }
main { width:min(860px,100%); margin:0 auto; }
.hero { padding:28px 30px; border:1px solid var(--border); border-radius:22px; background:linear-gradient(160deg,#ffffff,#f8fbff); box-shadow:var(--shadow); }
.brand { display:flex; align-items:center; gap:10px; color:var(--muted); font-size:12px; font-weight:700; letter-spacing:.16em; text-transform:uppercase; }
.brand-dot { width:10px; height:10px; border-radius:50%; background:var(--accent); box-shadow:0 0 0 5px rgba(15,159,117,.13); }
h1 { margin:12px 0 8px; font-size:30px; letter-spacing:-.03em; }
.lede { margin:0; color:var(--muted); font-size:14px; line-height:1.7; }
.route { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:18px 0 6px; font-weight:700; }
.route .old { padding:4px 10px; border-radius:999px; color:var(--muted); background:var(--surface-2); border:1px solid var(--border); }
.route .arrow { color:var(--muted); }
.route .new { padding:4px 12px; border-radius:999px; color:#fff; background:linear-gradient(180deg,#34c294,#0f9f75); }
.meta { display:flex; flex-wrap:wrap; gap:8px; margin:14px 0 22px; color:var(--muted); font-size:12px; }
.meta span { padding:5px 10px; border:1px solid var(--border); border-radius:999px; background:var(--surface-2); }
.actions { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:10px; }
.button { display:flex; align-items:center; justify-content:center; min-height:44px; padding:0 16px; border-radius:12px; text-decoration:none; font-size:13px; font-weight:700; transition:transform .15s ease, box-shadow .15s ease, background .15s ease; }
.button:hover { transform:translateY(-1px); }
.button.primary { color:#fff; background:linear-gradient(180deg,#39c89b,#0f9f75); box-shadow:0 10px 24px rgba(15,159,117,.25); }
.button.secondary { color:var(--text); border:1px solid var(--border); background:var(--surface); }
.button.secondary:hover { border-color:#b9c8db; box-shadow:0 8px 20px rgba(30,50,80,.08); }
.hash-box { display:flex; align-items:center; gap:10px; margin-top:16px; padding:12px 14px; border:1px solid var(--border); border-radius:12px; background:var(--surface-2); }
.hash-box code { flex:1; min-width:0; overflow-wrap:anywhere; color:#334155; font-family: Consolas, "SFMono-Regular", monospace; font-size:11.5px; line-height:1.55; }
.copy { flex:0 0 auto; padding:7px 10px; border:1px solid var(--border); border-radius:8px; color:var(--muted); background:#fff; cursor:pointer; font-size:12px; }
.copy:hover { color:var(--text); border-color:#b9c8db; }
.section { margin-top:18px; padding:24px 28px; border:1px solid var(--border); border-radius:20px; background:rgba(255,255,255,.92); box-shadow:0 14px 40px rgba(30,50,80,.07); }
.section-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; margin-bottom:14px; }
.section-head h2 { margin:0; font-size:17px; }
.section-head span { color:var(--muted); font-size:11px; letter-spacing:.12em; }
.notes { color:#334155; font-size:13.5px; line-height:1.8; }
.notes h2,.notes h3,.notes h4 { margin:16px 0 8px; color:var(--text); font-size:14.5px; }
.notes ul { margin:8px 0; padding-left:20px; }
.notes li { margin:6px 0; }
.notes code { padding:2px 5px; border:1px solid var(--border); border-radius:5px; background:var(--surface-2); font-size:12px; }
.footer { margin-top:18px; color:var(--muted); font-size:12px; line-height:1.7; text-align:center; }
.footer a { color:var(--accent-2); }
@media (max-width:600px) { body { padding:18px 12px 32px; } .hero,.section { padding:20px; border-radius:18px; } h1 { font-size:24px; } .hash-box { align-items:flex-start; flex-direction:column; } }
</style>
</head>
<body>
<main>
  <section class="hero">
    <div class="brand"><span class="brand-dot"></span>${escapeHtml(cfg.productName)} · RELEASE</div>
    <h1>${escapeHtml(manifest.name)}</h1>
    <p class="lede">国内网络可直接通过镜像下载。更新程序会优先读取 GitHub Pages 更新清单，并在多条下载线路之间自动切换。</p>
    <div class="route"><span class="old">v${escapeHtml(manifest.version)}</span><span class="arrow">→</span><span class="new">最新正式版</span></div>
    <div class="meta">
      ${published ? `<span>发布于 ${escapeHtml(published)}</span>` : ''}
      <span>安装包 ${escapeHtml(size)}</span>
      <span>SHA-256 校验</span>
    </div>
    <div class="actions">
${buttons}
    </div>
    <div class="hash-box">
      <code id="sha256">${escapeHtml(manifest.installer.sha256)}  ${escapeHtml(manifest.installer.name)}</code>
      <button class="copy" id="copy-sha" type="button">复制校验值</button>
    </div>
  </section>
  <section class="section">
    <div class="section-head"><h2>更新内容</h2><span>WHAT&apos;S NEW</span></div>
    <div class="notes">${renderMarkdown(manifest.notes)}</div>
  </section>
  <p class="footer">此页面由 GitHub Pages 托管，无需代理即可访问。<br>GitHub 发布页：<a href="${escapeHtml(manifest.githubUrl)}" target="_blank" rel="noreferrer">${escapeHtml(manifest.githubUrl)}</a></p>
</main>
<script>
const button = document.getElementById('copy-sha')
button?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('${escapeHtml(manifest.installer.sha256)}')
    button.textContent = '已复制'
    setTimeout(() => { button.textContent = '复制校验值' }, 1600)
  } catch { button.textContent = '请手动复制' }
})
</script>
</body>
</html>
`
}

const version = normalizeVersion(args.version || packageJson.version)
const tagName = String(args.tag || `v${version}`)
const assetName = String(
  args['asset-name'] || config.assetNamePattern.replaceAll('{version}', version),
)
const installerPath = args.installer ? path.resolve(root, String(args.installer)) : ''
let sha256 = String(args.sha256 || '').trim().toLowerCase()
let size = Number(args.size || 0)
if (installerPath) {
  if (!existsSync(installerPath)) {
    console.error(`Installer not found: ${installerPath}`)
    process.exit(1)
  }
  sha256 = sha256File(installerPath)
  size = statSync(installerPath).size
}
if (!/^[a-f0-9]{64}$/u.test(sha256)) {
  console.error('A valid --sha256 or --installer is required.')
  process.exit(1)
}
if (!Number.isFinite(size) || size <= 0) {
  console.error('A positive --size or --installer is required.')
  process.exit(1)
}
const notes = args['notes-file']
  ? readFileSync(path.resolve(root, String(args['notes-file'])), 'utf8').trim()
  : extractChangelog(version)
const publishedAt = String(args['published-at'] || new Date().toISOString())
const releaseBase = `https://github.com/${config.owner}/${config.repo}/releases/download/${tagName}`
const installerUrl = `${releaseBase}/${encodeURIComponent(assetName)}`
const checksumUrl = `${releaseBase}/${encodeURIComponent('SHA256SUMS.txt')}`
const mirror = (url) =>
  (Array.isArray(config.mirrorPrefixes) ? config.mirrorPrefixes : []).map((prefix) => {
    const normalized = prefix.endsWith('/') ? prefix : `${prefix}/`
    return `${normalized}${url}`
  })
const installerUrls = [...mirror(installerUrl), installerUrl]
const pagesBase = String(config.pagesBase).replace(/\/+$/u, '')
const manifest = {
  schemaVersion: 1,
  version,
  tagName,
  name: `${config.productName} ${version}`,
  notes,
  publishedAt,
  htmlUrl: `${pagesBase}/`,
  githubUrl: `https://github.com/${config.owner}/${config.repo}/releases/tag/${tagName}`,
  installer: {
    name: assetName,
    size,
    sha256,
    urls: installerUrls,
  },
  checksums: {
    urls: [...mirror(checksumUrl), checksumUrl],
  },
}
const docsUpdates = path.join(outRoot, 'updates')
mkdirSync(docsUpdates, { recursive: true })
writeFileSync(
  path.join(docsUpdates, 'latest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
)
writeFileSync(
  path.join(docsUpdates, `${version}.json`),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
)
writeFileSync(path.join(outRoot, 'index.html'), renderPage(manifest, config), 'utf8')
console.log(`Manifest written for ${config.productName} ${version}`)
console.log(`  sha256: ${sha256}`)
console.log(`  size: ${size}`)
console.log(`  page: ${manifest.htmlUrl}`)
console.log(`  manifest: ${pagesBase}/updates/latest.json`)