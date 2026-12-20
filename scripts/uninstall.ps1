<#
.SYNOPSIS
Uninstalls Focusrite Control Service and the Windows System Tray Companion.
- Removes scheduled tasks and per-user startup entries.
- Removes installed binaries under %LOCALAPPDATA%\Programs\FocusriteControlService if present.
- NEVER modifies or deletes Focusrite Control 2 or official Focusrite audio drivers.
- Preserves configuration and pairing keys unless -PurgeData is explicitly specified.
#>
[CmdletBinding()]
param(
    [switch]$PurgeData
)

$ErrorActionPreference = 'Stop'

Write-Host "=== Focusrite Control Service Uninstaller ===" -ForegroundColor Cyan

# Stop running processes & tasks
& (Join-Path $PSScriptRoot 'service-ctl.ps1') -Action stop

foreach ($taskName in @('FocusriteControlTray', 'FocusriteControlService')) {
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
        Write-Host "Removed scheduled task: $taskName" -ForegroundColor Green
    }
}

# Remove per-user Run key if enabled in Tray Settings
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'FocusriteControlTray' -ErrorAction SilentlyContinue

# Remove standalone installed application directory if present (never touches Focusrite Control 2!)
$InstallBase = Join-Path $env:LOCALAPPDATA 'Programs\FocusriteControlService'
if (Test-Path $InstallBase) {
    Remove-Item -Path $InstallBase -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Removed installed binaries: $InstallBase" -ForegroundColor Green
}

if ($PurgeData) {
    foreach ($dir in @(
        (Join-Path $env:APPDATA 'FocusriteControlService'),
        (Join-Path $env:ProgramData 'FocusriteControlService')
    )) {
        if (Test-Path $dir) {
            Remove-Item -Path $dir -Recurse -Force -ErrorAction SilentlyContinue
            Write-Host "Removed data directory: $dir" -ForegroundColor Yellow
        }
    }
} else {
    Write-Host "Configuration and pairing keys preserved. Use -PurgeData to remove them." -ForegroundColor Gray
}

Write-Host "Focusrite Control 2 and official Focusrite audio drivers were NOT modified." -ForegroundColor Gray
Write-Host "Uninstall complete." -ForegroundColor Green
