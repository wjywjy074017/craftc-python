param(
    [string]$CertificateThumbprint = '',
    [string]$CertificateSubject = 'CN=CraftC Local Development',
    [string]$Version = '',
    [ValidateSet('full', 'c', 'cpp', 'java', 'python')]
    [string]$Product = 'full',
    [switch]$RequireTrustedPublisher,
    [switch]$IncludePortable
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $projectRoot 'release'
$productName = 'CraftC Pro'
$exeName = 'CraftC Pro.exe'
$assetNamePattern = 'CraftC Pro-{version}-Setup-x64.exe'
if ($Product -ne 'full') {
    $products = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $projectRoot 'products.json') | ConvertFrom-Json
    $productConfig = $products.$Product
    if (-not $productConfig) { throw "Unknown product: $Product" }
    $productName = $productConfig.productName
    $exeName = $productConfig.appExeName
    $assetNamePattern = $productConfig.assetNamePattern
    $releaseRoot = Join-Path $releaseRoot ("products\" + $Product)
}
$installerPattern = if ($Version) {
    $assetNamePattern.Replace('{version}', $Version).Replace('Setup-x64', 'Setup-*')
} else {
    $assetNamePattern.Replace('{version}', '*').Replace('Setup-x64', 'Setup-*')
}

$certificate = if ($CertificateThumbprint) {
    Get-Item -LiteralPath "Cert:\CurrentUser\My\$CertificateThumbprint"
} else {
    Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
        Where-Object { $_.Subject -eq $CertificateSubject -and $_.HasPrivateKey } |
        Sort-Object NotAfter -Descending |
        Select-Object -First 1
}
if (-not $certificate) {
    throw 'Code signing certificate not found. Run create-dev-cert.ps1 or import a CA certificate.'
}
if ($RequireTrustedPublisher) {
    $trusted = Get-ChildItem Cert:\CurrentUser\TrustedPublisher |
        Where-Object Thumbprint -eq $certificate.Thumbprint
    if (-not $trusted) {
        throw 'The signing certificate is not in CurrentUser TrustedPublisher.'
    }
}

$signTool = Join-Path $projectRoot 'node_modules\.pnpm\node_modules\@electron\windows-sign\vendor\signtool.exe'
if (-not (Test-Path -LiteralPath $signTool)) {
    $signTool = (
        Get-ChildItem -LiteralPath (Join-Path $projectRoot 'node_modules') `
            -Filter signtool.exe -Recurse -ErrorAction SilentlyContinue |
            Select-Object -First 1
    ).FullName
}
if (-not $signTool) {
    throw 'signtool.exe not found in project dependencies.'
}

$targets = @(
    Get-ChildItem -LiteralPath $releaseRoot `
        -Filter $installerPattern `
        -ErrorAction SilentlyContinue
    Get-Item -LiteralPath (Join-Path $releaseRoot "win-unpacked\$exeName") `
        -ErrorAction SilentlyContinue
    Get-Item -LiteralPath (Join-Path $releaseRoot "win-arm64-unpacked\$exeName") `
        -ErrorAction SilentlyContinue
) | Where-Object { $_ }

if ($IncludePortable) {
    $targets = @($targets) + @(
        Get-ChildItem -LiteralPath $releaseRoot -Filter "$productName-*-Portable-*.exe" `
            -ErrorAction SilentlyContinue
    )
}

if (-not $targets) {
    throw 'No release executable found to sign.'
}

foreach ($target in $targets) {
    & $signTool sign `
        /sha1 $certificate.Thumbprint `
        /s My `
        /fd SHA256 `
        /tr 'http://timestamp.digicert.com' `
        /td SHA256 `
        $target.FullName
    if ($LASTEXITCODE -ne 0) {
        & $signTool sign `
            /sha1 $certificate.Thumbprint `
            /s My `
            /fd SHA256 `
            $target.FullName
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Signing failed: $($target.FullName)"
    }
    & $signTool verify /pa /v $target.FullName
    if ($LASTEXITCODE -ne 0) {
        throw "Signature verification failed: $($target.FullName)"
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $target.FullName
    if ($target.Name -match '-Setup-') {
        $sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $target.FullName).Hash
        $checksumPath = "$($target.FullName).sha256"
        [System.IO.File]::WriteAllText(
            $checksumPath,
            "$sha256  $($target.Name)$([Environment]::NewLine)",
            [System.Text.Encoding]::ASCII
        )
        $blockMap = "$($target.FullName).blockmap"
        if (Test-Path -LiteralPath $blockMap) {
            Remove-Item -LiteralPath $blockMap -Force
        }
    }
    [PSCustomObject]@{
        File = $target.FullName
        Status = $signature.Status
        Signer = $signature.SignerCertificate.Subject
        Thumbprint = $certificate.Thumbprint
    }
}
