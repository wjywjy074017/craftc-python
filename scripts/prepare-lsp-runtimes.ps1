param(
    [string]$RuntimeRoot = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $RuntimeRoot) {
    $RuntimeRoot = Join-Path $projectRoot 'runtime\lsp'
}
$RuntimeRoot = [System.IO.Path]::GetFullPath($RuntimeRoot)
New-Item -ItemType Directory -Path $RuntimeRoot -Force | Out-Null

$githubMirrors = @(
    'https://ghproxy.net/',
    'https://mirror.ghproxy.com/',
    'https://ghfast.top/',
    'https://gh-proxy.com/'
)

$downloads = @(
    @{
        Name = 'clangd-windows-23.1.0.zip'
        Url = 'https://github.com/clangd/clangd/releases/download/23.1.0/clangd-windows-23.1.0.zip'
        Sha256 = '23412a240756a162e7b98a282f36aa2a23a88db5ce16a0cbc4fef7253768c810'
    },
    @{
        Name = 'redhat-java-1.59.2026103008.vsix'
        Url = 'https://open-vsx.org/api/redhat/java/1.59.2026103008/file/redhat.java-1.59.2026103008.vsix'
        Sha256 = 'cfb021028d7e1a33cbe2946eccbdf216e5d4391a90c7a8a3c517381c4f981442'
    },
    @{
        Name = 'OpenJDK25U-jre_x64_windows_hotspot_25.0.5_8.zip'
        Url = 'https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5%2B8/OpenJDK25U-jre_x64_windows_hotspot_25.0.5_8.zip'
        Sha256 = 'da78d54a2fcdbba1e92d5e3f07dd30236f96297891c4a21a781c3f38f5c0beae'
    }
)

function Get-DownloadUrls {
    param([string]$Url)

    $uri = [Uri]$Url
    if ($uri.Host -ne 'github.com') {
        return @($Url)
    }
    $urls = @(
        $githubMirrors | ForEach-Object { "$_$Url" }
    )
    $urls += $Url
    return $urls
}

foreach ($download in $downloads) {
    $target = Join-Path $RuntimeRoot $download.Name
    $valid = $false
    if (Test-Path -LiteralPath $target) {
        $valid = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash.ToLowerInvariant() -eq $download.Sha256
    }
    if (-not $valid) {
        $downloaded = $false
        foreach ($url in (Get-DownloadUrls -Url $download.Url)) {
            Write-Host "Downloading $($download.Name) from $url"
            & curl.exe `
                -k `
                -L `
                --fail `
                --retry 3 `
                --retry-delay 2 `
                --connect-timeout 20 `
                -o $target `
                $url
            if ($LASTEXITCODE -ne 0) {
                continue
            }
            $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash.ToLowerInvariant()
            if ($actual -eq $download.Sha256) {
                $downloaded = $true
                break
            }
            Write-Warning "SHA-256 mismatch from $url; trying next source."
        }
        if (-not $downloaded) {
            throw "All download sources failed or produced an invalid file: $($download.Name)"
        }
    }
}

$staging = Join-Path $RuntimeRoot '.staging'
$resolvedStaging = [System.IO.Path]::GetFullPath($staging)
if (-not $resolvedStaging.StartsWith($RuntimeRoot)) {
    throw 'Unsafe staging path.'
}
if (Test-Path -LiteralPath $resolvedStaging) {
    Remove-Item -LiteralPath $resolvedStaging -Recurse -Force
}
New-Item -ItemType Directory -Path $resolvedStaging -Force | Out-Null

$clangdOutput = Join-Path $resolvedStaging 'clangd'
Expand-Archive `
    -LiteralPath (Join-Path $RuntimeRoot 'clangd-windows-23.1.0.zip') `
    -DestinationPath $clangdOutput `
    -Force

$vsixOutput = Join-Path $resolvedStaging 'redhat-java'
New-Item -ItemType Directory -Path $vsixOutput -Force | Out-Null
tar.exe `
    -xf (Join-Path $RuntimeRoot 'redhat-java-1.59.2026103008.vsix') `
    -C $vsixOutput

$jreOutput = Join-Path $resolvedStaging 'jre25'
Expand-Archive `
    -LiteralPath (Join-Path $RuntimeRoot 'OpenJDK25U-jre_x64_windows_hotspot_25.0.5_8.zip') `
    -DestinationPath $jreOutput `
    -Force

function Replace-Directory {
    param(
        [string]$Source,
        [string]$Destination
    )
    $resolvedDestination = [System.IO.Path]::GetFullPath($Destination)
    if (-not $resolvedDestination.StartsWith($RuntimeRoot)) {
        throw 'Unsafe destination path.'
    }
    if (Test-Path -LiteralPath $resolvedDestination) {
        Remove-Item -LiteralPath $resolvedDestination -Recurse -Force
    }
    Copy-Item `
        -LiteralPath ([System.IO.Path]::GetFullPath($Source)) `
        -Destination $resolvedDestination `
        -Recurse
}

$clangdSource = Join-Path $clangdOutput 'clangd_23.1.0'
$jdtSource = Join-Path $vsixOutput 'extension\server'
$java = Get-ChildItem -LiteralPath $jreOutput -Filter 'java.exe' -Recurse |
    Select-Object -First 1
if (-not $java) {
    throw 'java.exe was not found in the JRE package.'
}
$jreSource = $java.Directory.Parent.FullName

Replace-Directory -Source $clangdSource -Destination (Join-Path $RuntimeRoot 'clangd')
Replace-Directory -Source $jdtSource -Destination (Join-Path $RuntimeRoot 'jdtls')
Replace-Directory -Source $jreSource -Destination (Join-Path $RuntimeRoot 'jre25')
Remove-Item -LiteralPath $resolvedStaging -Recurse -Force
foreach ($download in $downloads) {
    $archive = Join-Path $RuntimeRoot $download.Name
    if (Test-Path -LiteralPath $archive) {
        Remove-Item -LiteralPath $archive -Force
    }
}

[PSCustomObject]@{
    Clangd = Join-Path $RuntimeRoot 'clangd\bin\clangd.exe'
    JdtLanguageServer = Join-Path $RuntimeRoot 'jdtls'
    JavaRuntime = Join-Path $RuntimeRoot 'jre25\bin\java.exe'
} | Format-List
