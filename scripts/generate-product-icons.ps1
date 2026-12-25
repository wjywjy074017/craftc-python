# Generates low-saturation Claude-style icons for the four dedicated products.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/generate-product-icons.ps1
param(
    [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$products = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $ProjectRoot 'products.json') | ConvertFrom-Json
$outDir = Join-Path $ProjectRoot 'build\products'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Convert-Hex([string]$hex) {
    $h = $hex.TrimStart('#')
    return [System.Drawing.Color]::FromArgb(
        [Convert]::ToInt32($h.Substring(0, 2), 16),
        [Convert]::ToInt32($h.Substring(2, 2), 16),
        [Convert]::ToInt32($h.Substring(4, 2), 16)
    )
}

function Blend([System.Drawing.Color]$a, [System.Drawing.Color]$b, [double]$t) {
    return [System.Drawing.Color]::FromArgb(
        [int]($a.A + ($b.A - $a.A) * $t),
        [int]($a.R + ($b.R - $a.R) * $t),
        [int]($a.G + ($b.G - $a.G) * $t),
        [int]($a.B + ($b.B - $a.B) * $t)
    )
}

$size = 512
foreach ($prop in $products.PSObject.Properties) {
    $id = $prop.Name
    $product = $prop.Value
    $accent = Convert-Hex $product.accent
    $strong = Convert-Hex $product.accentStrong
    $cream = Convert-Hex '#faf9f5'
    $ink = Convert-Hex '#29261f'

    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = 28
    $rect = New-Object System.Drawing.RectangleF $pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad)
    $path = New-RoundedRectPath $pad $pad ($size - 2 * $pad) ($size - 2 * $pad) 112

    # Warm paper-to-accent gradient: low saturation, soft contrast.
    $top = Blend $cream $accent 0.18
    $bottom = Blend $accent $strong 0.35
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $top, $bottom, 55.0
    $g.FillPath($brush, $path)

    # Inner hairline border
    $pen = New-Object System.Drawing.Pen (Blend $strong $ink 0.12), 5
    $g.DrawPath($pen, $path)

    # Soft inner card highlight
    $innerPad = 78
    $innerPath = New-RoundedRectPath $innerPad $innerPad ($size - 2 * $innerPad) ($size - 2 * $innerPad) 78
    $innerBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(28, 255, 255, 255))
    $g.FillPath($innerBrush, $innerPath)

    # Letter mark: serif, ink color
    $mark = [string]$product.mark
    $fontSize = if ($mark.Length -ge 2) { 156 } else { 236 }
    $font = New-Object System.Drawing.Font 'Georgia', $fontSize, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = [System.Drawing.StringAlignment]::Center
    $format.LineAlignment = [System.Drawing.StringAlignment]::Center
    $textRect = New-Object System.Drawing.RectangleF 0, -8, $size, $size
    $textBrush = New-Object System.Drawing.SolidBrush (Blend $ink $strong 0.25)
    $g.DrawString($mark, $font, $textBrush, $textRect, $format)

    # Small baseline accent dot
    $dotBrush = New-Object System.Drawing.SolidBrush $strong
    $g.FillEllipse($dotBrush, ($size / 2 - 9), 384, 18, 18)

    $outFile = Join-Path $outDir ($id + '.png')
    $bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose(); $brush.Dispose(); $pen.Dispose(); $innerBrush.Dispose(); $textBrush.Dispose(); $dotBrush.Dispose(); $font.Dispose()
    Write-Host "generated $outFile"
}
