# Prints the process in the foreground window (pid, exe, description) as one JSON
# line every time it changes. Used by the SystemEdge bridge to know which app's
# FPS to report.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -Namespace SystemEdge -Name Fg -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
'@

$last = 0
while ($true) {
    $fgPid = [uint32]0
    $h = [SystemEdge.Fg]::GetForegroundWindow()
    if ($h -ne [IntPtr]::Zero) { [void][SystemEdge.Fg]::GetWindowThreadProcessId($h, [ref]$fgPid) }
    if ($fgPid -ne $last) {
        $last = $fgPid
        $p = Get-Process -Id $fgPid
        $exe = if ($p) { $p.ProcessName + '.exe' } else { '' }
        $desc = if ($p -and $p.Description) { $p.Description } elseif ($p) { $p.ProcessName } else { '' }
        $exePath = ''
        try { if ($p) { $exePath = $p.Path } } catch { $exePath = '' }
        [pscustomobject]@{ pid = [int]$fgPid; exe = $exe; name = [string]$desc; path = [string]$exePath } | ConvertTo-Json -Compress
        [Console]::Out.Flush()
    }
    Start-Sleep -Milliseconds 400
}
