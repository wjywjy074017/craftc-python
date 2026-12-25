param(
    [string]$ReleaseRoot = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $ReleaseRoot) {
    $ReleaseRoot = Join-Path $projectRoot 'release'
}
$ReleaseRoot = [System.IO.Path]::GetFullPath($ReleaseRoot)

function Get-PeMachine {
    param([string]$Path)

    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $reader = New-Object System.IO.BinaryReader($stream)
        $stream.Position = 0x3c
        $peOffset = $reader.ReadInt32()
        $stream.Position = $peOffset
        if ($reader.ReadUInt32() -ne 0x00004550) {
            throw "Invalid PE header: $Path"
        }
        $machine = $reader.ReadUInt16()
    } finally {
        $stream.Dispose()
    }
    switch ($machine) {
        0x8664 { return 'x64' }
        0xAA64 { return 'arm64' }
        0x014c { return 'x86' }
        default { return ('0x{0:X4}' -f $machine) }
    }
}

$checks = @(
    @{
        Name = 'Electron x64'
        Path = Join-Path $ReleaseRoot 'win-unpacked\CraftC Pro.exe'
        Expected = 'x64'
    },
    @{
        Name = 'Electron ARM64'
        Path = Join-Path $ReleaseRoot 'win-arm64-unpacked\CraftC Pro.exe'
        Expected = 'arm64'
    },
    @{
        Name = 'node-pty ARM64'
        Path = Join-Path $ReleaseRoot 'win-arm64-unpacked\resources\app.asar.unpacked\node_modules\node-pty\prebuilds\win32-arm64\pty.node'
        Expected = 'arm64'
    },
    @{
        Name = 'ConPTY ARM64'
        Path = Join-Path $ReleaseRoot 'win-arm64-unpacked\resources\app.asar.unpacked\node_modules\node-pty\prebuilds\win32-arm64\conpty\OpenConsole.exe'
        Expected = 'arm64'
    }
)

$failed = $false
foreach ($check in $checks) {
    if (-not (Test-Path -LiteralPath $check.Path)) {
        [PSCustomObject]@{
            Name = $check.Name
            Architecture = 'missing'
            Expected = $check.Expected
            Passed = $false
            Path = $check.Path
        }
        $failed = $true
        continue
    }
    $actual = Get-PeMachine -Path $check.Path
    $passed = $actual -eq $check.Expected
    if (-not $passed) {
        $failed = $true
    }
    [PSCustomObject]@{
        Name = $check.Name
        Architecture = $actual
        Expected = $check.Expected
        Passed = $passed
        Path = $check.Path
    }
}

if ($failed) {
    throw 'PE architecture verification failed.'
}
