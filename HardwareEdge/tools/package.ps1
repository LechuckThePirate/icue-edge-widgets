# Valida y empaqueta el widget en HardwareEdge.icuewidget con la CLI oficial de Corsair
# (paquete npm "icuewidget-cli"). Necesita Node.js.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$build = Join-Path $root 'build'
$stage = Join-Path $build 'HardwareEdge'

# iCUE usa el nombre de la carpeta como identificador interno del widget.
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $build | Out-Null
Copy-Item (Join-Path $root 'widget') $stage -Recurse

Push-Location $build
try {
    npx -y -p icuewidget-cli@0.5.2 icuewidget validate HardwareEdge
    if ($LASTEXITCODE -ne 0) { throw 'La validacion ha fallado.' }
    npx -y -p icuewidget-cli@0.5.2 icuewidget package HardwareEdge
    if ($LASTEXITCODE -ne 0) { throw 'El empaquetado ha fallado.' }
    Get-ChildItem -Filter *.icuewidget -Recurse | ForEach-Object { Write-Host "Listo: $($_.FullName)" }
} finally {
    Pop-Location
}
