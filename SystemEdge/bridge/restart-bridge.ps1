# Reinicia el puente SystemEdge (por ejemplo despues de actualizarlo).
# Como el puente corre con permisos de administrador, este script se eleva (UAC).
$taskName = 'SystemEdge Bridge'

$id = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    return
}

$bridge = Join-Path $PSScriptRoot 'bridge.mjs'
$collector = Join-Path $PSScriptRoot 'collector.ps1'
$fgScript = Join-Path $PSScriptRoot 'foreground.ps1'
$presentMon = Join-Path $PSScriptRoot 'tools\PresentMon.exe'
Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -eq 'node.exe' -and $_.CommandLine -like "*$bridge*") -or
    ($_.Name -eq 'powershell.exe' -and ($_.CommandLine -like "*$collector*" -or $_.CommandLine -like "*$fgScript*")) -or
    ($_.ExecutablePath -eq $presentMon)
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Start-Sleep -Seconds 1
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Start-ScheduledTask -TaskName $taskName
    Write-Host 'Puente SystemEdge reiniciado.'
} else {
    Start-Process wscript.exe -ArgumentList "`"$(Join-Path $PSScriptRoot 'start-hidden.vbs')`""
    Write-Host 'Puente SystemEdge arrancado (sin tarea programada).'
}
Start-Sleep -Seconds 2
