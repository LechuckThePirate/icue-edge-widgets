# Extracts the icon associated with an .exe (the same one Windows Explorer shows)
# and saves it as a PNG. Used by the SystemEdge bridge to show each game's icon
# in FpsEdge. One-shot: run once per new exe path, the bridge caches the result.
param(
    [Parameter(Mandatory = $true)][string]$ExePath,
    [Parameter(Mandatory = $true)][string]$OutFile
)
$ErrorActionPreference = 'SilentlyContinue'

if (-not (Test-Path -LiteralPath $ExePath)) { exit 1 }

Add-Type -AssemblyName System.Drawing

$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($ExePath)
if (-not $icon) { exit 1 }

try {
    $bmp = $icon.ToBitmap()
    $bmp.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
} finally {
    $icon.Dispose()
}

if (-not (Test-Path -LiteralPath $OutFile)) { exit 1 }
exit 0
