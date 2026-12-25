param(
    [string]$InstallDirectory = '',
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $projectRoot 'release'
if ([string]::IsNullOrWhiteSpace($InstallDirectory)) {
    # Reuse the installed directory when available.
    $entry = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    ) |
        ForEach-Object { Get-ItemProperty -Path $_ -ErrorAction SilentlyContinue } |
        Where-Object { $_.DisplayName -eq 'CraftC Pro' -and $_.UninstallString } |
        Select-Object -First 1
    if ($entry) {
        $uninstaller = $entry.UninstallString
        if ($uninstaller.StartsWith('"')) {
            $uninstaller = ($uninstaller -split '"')[1]
        } else {
            $uninstaller = ($uninstaller -split ' ')[0]
        }
        $InstallDirectory = Split-Path -Parent $uninstaller
    } else {
        $InstallDirectory = Join-Path $env:LOCALAPPDATA 'Programs\CraftC Pro'
    }
}

$installer = Get-ChildItem -LiteralPath $releaseRoot -Filter 'CraftC Pro-*-Setup-x64.exe' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $installer) {
    throw 'Installer not found. Build the NSIS package first.'
}

Get-Process -Name 'CraftC Pro' -ErrorAction SilentlyContinue |
    Stop-Process -Force -ErrorAction SilentlyContinue

$process = Start-Process `
    -FilePath $installer.FullName `
    -ArgumentList @('/S', ('/D={0}' -f $InstallDirectory)) `
    -WindowStyle Hidden `
    -PassThru `
    -Wait

if ($process.ExitCode -ne 0) {
    throw "Installer failed with exit code $($process.ExitCode)."
}

$application = Join-Path $InstallDirectory 'CraftC Pro.exe'
if (-not (Test-Path -LiteralPath $application)) {
    throw "Installed application not found: $application"
}

$certificate = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { $_.Subject -eq 'CN=CraftC Local Development' -and $_.HasPrivateKey } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1
if ($certificate) {
    $signTool = (
        Get-ChildItem -LiteralPath (Join-Path $projectRoot 'node_modules') `
            -Filter signtool.exe -Recurse -ErrorAction SilentlyContinue |
            Select-Object -First 1
    ).FullName
    if (-not $signTool) {
        throw 'signtool.exe not found; installed application cannot be signed.'
    }
    & $signTool sign `
        /sha1 $certificate.Thumbprint `
        /s My `
        /fd SHA256 `
        /tr 'http://timestamp.digicert.com' `
        /td SHA256 `
        $application
    if ($LASTEXITCODE -ne 0) {
        throw "Installed application signing failed: $application"
    }
    & $signTool verify /pa $application
    if ($LASTEXITCODE -ne 0) {
        throw "Installed application signature verification failed: $application"
    }
}

$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktop 'CraftC Pro.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $application
$shortcut.WorkingDirectory = $InstallDirectory
$shortcut.IconLocation = ('{0},0' -f $application)
$shortcut.Description = 'CraftC Pro multilingual local IDE'
$shortcut.Save()

[PSCustomObject]@{
    Installer = $installer.FullName
    InstalledApplication = $application
    DesktopShortcut = $shortcutPath
} | Format-List

if (-not $NoLaunch) {
    Start-Process -FilePath $application -WorkingDirectory $InstallDirectory
}
