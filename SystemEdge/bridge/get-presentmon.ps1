# Descarga Intel PresentMon (open source, licencia MIT) en bridge\tools\PresentMon.exe.
# El puente SystemEdge lo usa para medir los FPS reales de cada juego.
# Origen: https://github.com/GameTechDev/PresentMon
param([string]$Version = '2.6.0')
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot 'tools'
$out = Join-Path $dir 'PresentMon.exe'
$url = "https://github.com/GameTechDev/PresentMon/releases/download/v$Version/PresentMon-$Version-x64.exe"

New-Item -ItemType Directory -Force $dir | Out-Null
Write-Host "Descargando $url"
Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing

$sig = Get-AuthenticodeSignature $out
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Intel') {
    Remove-Item $out -Force
    throw "La firma de PresentMon no es valida ($($sig.Status)). Archivo borrado."
}
Write-Host "Listo: $out (firmado por Intel)"
