# Instala (o quita con -Remove) el arranque automatico del puente SystemEdge.
#
#   Sin -Admin : acceso directo en la carpeta Inicio. Sin temperaturas de disco.
#   Con -Admin : tarea programada "SystemEdge Bridge" que arranca al iniciar sesion
#                con privilegios elevados (Windows solo da las temperaturas de disco
#                a administradores). Pide confirmacion de UAC una vez.
param([switch]$Admin, [switch]$Remove)

$taskName = 'SystemEdge Bridge'
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'SystemEdge Bridge.lnk'
$vbs = Join-Path $PSScriptRoot 'start-hidden.vbs'

function Test-Admin {
    $id = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    $id.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if ($Remove) {
    if (Test-Path $lnk) { Remove-Item $lnk; Write-Host 'Acceso directo quitado.' }
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        if (-not (Test-Admin)) {
            Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Remove"
            return
        }
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
        Write-Host 'Tarea programada quitada.'
    }
    return
}

if ($Admin) {
    if (-not (Test-Admin)) {
        # Relaunch elevated (UAC prompt).
        Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Admin"
        return
    }
    if (Test-Path $lnk) { Remove-Item $lnk }
    $user = "$env:USERDOMAIN\$env:USERNAME"
    $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`"" -WorkingDirectory $PSScriptRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    Write-Host "Tarea '$taskName' instalada y arrancada (con permisos de administrador)."
    Start-Sleep -Seconds 3
    return
}

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = 'wscript.exe'
$sc.Arguments = '"' + $vbs + '"'
$sc.WorkingDirectory = $PSScriptRoot
$sc.Description = 'Puente SystemEdge para iCUE'
$sc.Save()
Write-Host "Arranque automatico instalado: $lnk"
