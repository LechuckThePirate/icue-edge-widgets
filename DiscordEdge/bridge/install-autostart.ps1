# Crea (o quita con -Remove) un acceso directo en la carpeta Inicio de Windows
# para que el puente DiscordEdge arranque solo y sin ventana al iniciar sesion.
param([switch]$Remove)

$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'DiscordEdge Bridge.lnk'

if ($Remove) {
    if (Test-Path $lnk) { Remove-Item $lnk; Write-Host 'Arranque automatico quitado.' }
    else { Write-Host 'No estaba instalado.' }
    return
}

$vbs = Join-Path $PSScriptRoot 'start-hidden.vbs'
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = 'wscript.exe'
$sc.Arguments = '"' + $vbs + '"'
$sc.WorkingDirectory = $PSScriptRoot
$sc.Description = 'Puente DiscordEdge para iCUE'
$sc.Save()
Write-Host "Arranque automatico instalado: $lnk"
