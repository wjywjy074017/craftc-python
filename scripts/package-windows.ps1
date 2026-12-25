param(
    [ValidateSet('x64', 'arm64', 'all')]
    [string]$Architecture = 'x64',
    [ValidateRange(0, 9)]
    [int]$CompressionLevel = 3,
    [ValidateSet('full', 'c', 'cpp', 'java', 'python')]
    [string]$Product = 'full',
    [switch]$SkipBuild,
    [switch]$SkipTypecheck,
    [switch]$Sign
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

# Vite define: 构建期注入产品变体（full = 完整多语言版）。
$env:CRAFTC_PRODUCT = $Product
$isDedicated = $Product -ne 'full'

$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
# 7za 默认 -mx=9 对 1.1GB 运行时单线程压缩非常慢；默认 3（速度约为 9 的 3 倍，体积约 +8%）。
# 需要最小发布包时传 -CompressionLevel 9；只重新打包、不改代码时可加 -SkipBuild。
$useStore = $CompressionLevel -eq 0
if ($useStore) {
    Remove-Item Env:ELECTRON_BUILDER_COMPRESSION_LEVEL -ErrorAction SilentlyContinue
    Write-Host 'Compression: store (fastest build, installer about the same size as win-unpacked)'
}
else {
    $env:ELECTRON_BUILDER_COMPRESSION_LEVEL = "$CompressionLevel"
    Write-Host "Compression level: $CompressionLevel (3 = default balance, 9 = smallest)"
}

$buildTools = Join-Path $projectRoot '.tmp\build-tools'
$pnpmExe = Join-Path $buildTools 'pnpm.exe'
if (Test-Path -LiteralPath $pnpmExe) {
    $env:PATH = "$buildTools;$env:PATH"
    $localPnpm = Join-Path $projectRoot 'node_modules\.bin\pnpm.exe'
    if (-not (Test-Path -LiteralPath $localPnpm)) {
        Copy-Item -LiteralPath $pnpmExe -Destination $localPnpm -Force
    }
}
$rcedit = Join-Path $buildTools 'rcedit-x64.exe'
if (Test-Path -LiteralPath $rcedit) {
    $env:ELECTRON_BUILDER_RCEDIT_PATH = $buildTools
}
$signTool = (
    Get-ChildItem -LiteralPath (Join-Path $projectRoot 'node_modules') `
        -Filter signtool.exe -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1
).FullName
if ($signTool) {
    $env:SIGNTOOL_PATH = $signTool
}

$node = if ($env:CODEX_MCP_NODE_PATH -and (Test-Path -LiteralPath $env:CODEX_MCP_NODE_PATH)) {
    $env:CODEX_MCP_NODE_PATH
} else {
    (Get-Command node -ErrorAction Stop).Source
}

# 专属产品：按 products.json 生成独立的 electron-builder 配置（裁剪运行时、独立 appId/名称/图标/输出目录）。
$builderConfigArgs = @()
if ($isDedicated) {
    & $node 'scripts\prepare-product-build.mjs' --product $Product
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to prepare builder config for product $Product."
    }
    $builderConfigArgs = @('--config', (Join-Path $projectRoot ".tmp\electron-builder.$Product.json"))
}

if (-not $SkipBuild) {
    if (-not $SkipTypecheck) {
        & $node 'node_modules\typescript\bin\tsc' --noEmit
        if ($LASTEXITCODE -ne 0) {
            throw 'TypeScript validation failed.'
        }
    }
    & $node 'node_modules\vite\bin\vite.js' build
    if ($LASTEXITCODE -ne 0) {
        throw 'Application build failed.'
    }
}
else {
    Write-Host 'Skipping tsc/vite build (-SkipBuild).'
}

$architectures = if ($Architecture -eq 'all') {
    @('x64', 'arm64')
} else {
    @($Architecture)
}

foreach ($arch in $architectures) {
    $arguments = @(
        'node_modules\electron-builder\cli.js',
        '--win',
        "--$arch"
    ) + $builderConfigArgs
    if ($useStore) {
        $arguments += '--config.compression=store'
        $arguments += '--config.nsis.differentialPackage=false'
    }
    $electronDist = Join-Path $projectRoot 'node_modules\electron\dist'
    if ($arch -eq 'x64' -and (Test-Path -LiteralPath (Join-Path $electronDist 'electron.exe'))) {
        $arguments += "--config.electronDist=$electronDist"
    }
    & $node @arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Packaging failed for $arch."
    }
}

if ($Sign) {
    $package = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $projectRoot 'package.json') |
        ConvertFrom-Json
    & powershell `
        -NoProfile `
        -ExecutionPolicy Bypass `
        -File (Join-Path $PSScriptRoot 'sign-release.ps1') `
        -Version $package.version `
        -Product $Product `
        -RequireTrustedPublisher
    if ($LASTEXITCODE -ne 0) {
        throw 'Release signing failed.'
    }
}
