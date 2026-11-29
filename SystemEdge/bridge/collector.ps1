# Collector for the SystemEdge bridge. Prints one JSON line every 2 seconds:
#   disks  : read/write bytes per second and % busy per drive letter (no admin needed)
#   map    : physical disk number, model and the drive letters on it (refreshed every 60 s)
#   temps  : disk temperatures per physical disk (needs administrator; "denied" otherwise)
#   procs  : the 6 programs using the most RAM (working set, grouped by name)
# Uses CIM classes instead of Get-Counter because counter names are localized.
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

function Get-DiskMap {
    $vols = @{}
    Get-Volume | Where-Object DriveLetter | ForEach-Object { $vols[[string]$_.DriveLetter] = $_.FileSystemLabel }
    Get-CimInstance Win32_DiskDrive | ForEach-Object {
        $drive = $_
        $letters = @($drive | Get-CimAssociatedInstance -ResultClassName Win32_DiskPartition |
            Get-CimAssociatedInstance -ResultClassName Win32_LogicalDisk |
            ForEach-Object { $_.DeviceID.Substring(0, 1) })
        [pscustomobject]@{
            disk    = [int]$drive.Index
            model   = [string]$drive.Model
            bus     = [string]$drive.InterfaceType
            letters = $letters
            labels  = @($letters | ForEach-Object { [string]$vols[$_] })
        }
    }
}

# SMART fallback for SATA drives that report no temperature through the storage
# reliability counters (e.g. Samsung 850 EVO). Reads attribute 194 (Temperature)
# or 190 (Airflow Temperature) from the raw ATA SMART data. Needs administrator.
function Get-SmartTemps {
    $result = @{}
    $smart = @(Get-CimInstance -Namespace root\wmi -ClassName MSStorageDriver_ATAPISmartData -ErrorAction SilentlyContinue)
    if (-not $smart.Count) { return $result }
    $drives = @(Get-CimInstance Win32_DiskDrive)
    foreach ($s in $smart) {
        $bytes = $s.VendorSpecific
        if (-not $bytes) { continue }
        $t194 = $null; $t190 = $null
        for ($i = 2; $i + 11 -lt $bytes.Length; $i += 12) {
            $id = $bytes[$i]
            if ($id -eq 194) { $t194 = [int]$bytes[$i + 5] }
            elseif ($id -eq 190) { $t190 = [int]$bytes[$i + 5] }
        }
        $t = if ($t194 -gt 0 -and $t194 -lt 120) { $t194 } elseif ($t190 -gt 0 -and $t190 -lt 120) { $t190 } else { $null }
        if ($null -eq $t) { continue }
        $inst = [string]$s.InstanceName
        $drive = $drives | Where-Object { $_.PNPDeviceID -and $inst.StartsWith($_.PNPDeviceID, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
        if ($drive) { $result[[int]$drive.Index] = $t }
    }
    $result
}

function Get-DiskTemps {
    try {
        $list = @(Get-PhysicalDisk | Get-StorageReliabilityCounter -ErrorAction Stop | ForEach-Object {
            [pscustomobject]@{ disk = [int]$_.DeviceId; temp = $_.Temperature }
        })
    } catch { return 'denied' }
    $smart = Get-SmartTemps
    foreach ($k in $smart.Keys) {
        $entry = $list | Where-Object { $_.disk -eq $k } | Select-Object -First 1
        if ($entry) { if (-not ($entry.temp -gt 0)) { $entry.temp = $smart[$k] } }
        else { $list += [pscustomobject]@{ disk = $k; temp = $smart[$k] } }
    }
    $list
}

$skip = @('Idle', 'System', 'Memory Compression', 'Registry', 'Secure System')

function Get-TopProcs {
    Get-Process | Where-Object { $skip -notcontains $_.ProcessName } | Group-Object ProcessName | ForEach-Object {
        [pscustomobject]@{ name = $_.Name; bytes = [double](($_.Group | Measure-Object WorkingSet64 -Sum).Sum); first = $_.Group[0] }
    } | Sort-Object bytes -Descending | Select-Object -First 6 | ForEach-Object {
        $desc = $_.first.Description
        [pscustomobject]@{ name = $_.name; desc = [string]$desc; bytes = $_.bytes }
    }
}

$i = 0
$map = @(Get-DiskMap)
$temps = Get-DiskTemps
$procs = @(Get-TopProcs)
while ($true) {
    $disks = @(Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk |
        Where-Object { $_.Name -match '^[A-Z]:$' } |
        ForEach-Object {
            [pscustomobject]@{
                letter = $_.Name.Substring(0, 1)
                read   = [double]$_.DiskReadBytesPersec
                write  = [double]$_.DiskWriteBytesPersec
                busy   = [math]::Max(0, 100 - [double]$_.PercentIdleTime)
            }
        })
    if ($i % 2 -eq 1) { $procs = @(Get-TopProcs) }
    if ($i % 15 -eq 14) { $temps = Get-DiskTemps }
    if ($i % 30 -eq 29) { $map = @(Get-DiskMap) }
    [pscustomobject]@{ disks = $disks; map = $map; temps = $temps; procs = $procs } | ConvertTo-Json -Compress -Depth 5
    [Console]::Out.Flush()
    $i++
    Start-Sleep -Seconds 2
}
