<#
.SYNOPSIS
Manages Focusrite Control Service and Tray Companion lifecycle and diagnostics.
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'stop', 'restart', 'status', 'diagnostics', 'logs')]
    [string]$Action = 'status'
)

$ErrorActionPreference = 'Continue'
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$ServiceTask = 'FocusriteControlService'
$TrayTask = 'FocusriteControlTray'

$BundledNode = Join-Path $RootDir 'runtime\node.exe'
$NodeExe = if (Test-Path $BundledNode) { $BundledNode } else { 'node.exe' }
$ServiceWorkDir = if (Test-Path (Join-Path $RootDir 'service\src\index.js')) { Join-Path $RootDir 'service' } else { $RootDir }
$ServiceEntry = Join-Path $ServiceWorkDir 'src\index.js'

function Get-ServiceNodeProcesses {
    Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq 'node.exe' -and $_.CommandLine -match 'FocusriteControlService|focusrite-control-service' -and $_.CommandLine -match 'index\.js'
    }
}

function Start-All {
    if (Get-ScheduledTask -TaskName $ServiceTask -ErrorAction SilentlyContinue) {
        Start-ScheduledTask -TaskName $ServiceTask
        Write-Host "Started scheduled task: $ServiceTask" -ForegroundColor Green
    } else {
        Write-Host "Scheduled task '$ServiceTask' not installed; starting directly in background..." -ForegroundColor Yellow
        Start-Process -FilePath $NodeExe -ArgumentList "`"$ServiceEntry`" run" -WorkingDirectory $ServiceWorkDir -WindowStyle Hidden
    }

    Start-Sleep -Seconds 1

    if (Get-ScheduledTask -TaskName $TrayTask -ErrorAction SilentlyContinue) {
        Start-ScheduledTask -TaskName $TrayTask
        Write-Host "Started scheduled task: $TrayTask" -ForegroundColor Green
    } else {
        $trayCandidates = @(
            (Join-Path $RootDir 'tray\FocusriteTray.exe'),
            (Join-Path $RootDir 'agent\tray-app\bin\Release\net8.0-windows\win-x64\publish\FocusriteTray.exe'),
            (Join-Path $RootDir 'agent\tray-app\bin\Release\net8.0-windows\FocusriteTray.exe')
        )
        $trayExe = $trayCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($trayExe) {
            Start-Process -FilePath $trayExe
            Write-Host "Started FocusriteTray.exe" -ForegroundColor Green
        }
    }
}

function Stop-All {
    Get-Process -Name 'FocusriteTray' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    if (Get-ScheduledTask -TaskName $ServiceTask -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $ServiceTask -ErrorAction SilentlyContinue
    }
    foreach ($p in (Get-ServiceNodeProcesses)) {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Stopped Focusrite Control Service and Tray Companion." -ForegroundColor Yellow
}

switch ($Action) {
    'start' { Start-All }
    'stop'  { Stop-All }
    'restart' {
        Stop-All
        Start-Sleep -Seconds 1
        Start-All
    }
    'status' {
        $procs = @(Get-ServiceNodeProcesses)
        $tray = @(Get-Process -Name 'FocusriteTray' -ErrorAction SilentlyContinue)
        $fc2 = @(Get-Process -Name 'Focusrite Control 2' -ErrorAction SilentlyContinue)
        Write-Host "Background Service PIDs: $(if ($procs.Count) { ($procs.ProcessId -join ', ') } else { 'Not running' })"
        Write-Host "Tray Companion PIDs:     $(if ($tray.Count) { ($tray.Id -join ', ') } else { 'Not running' })"
        Write-Host "Focusrite Control 2:     $(if ($fc2.Count) { ($fc2.Id -join ', ') } else { 'Not running' })"
        Push-Location $ServiceWorkDir
        try { & $NodeExe $ServiceEntry status } finally { Pop-Location }
    }
    'diagnostics' {
        try {
            $resp = Invoke-RestMethod -Uri 'http://127.0.0.1:41780/api/v1/diagnostics' -TimeoutSec 5
            $resp | ConvertTo-Json -Depth 8
        } catch {
            Write-Host "Service REST API not reachable: $($_.Exception.Message)" -ForegroundColor Red
        }
    }
    'logs' {
        $candidates = @(
            (Join-Path $env:APPDATA 'FocusriteControlService\logs\service.log'),
            (Join-Path $env:ProgramData 'FocusriteControlService\logs\service.log')
        )
        $logFile = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
        if ($logFile) {
            Write-Host "=== Tail of $logFile ===" -ForegroundColor Cyan
            Get-Content $logFile -Tail 60
        } else {
            Write-Host "No service.log found yet." -ForegroundColor Yellow
        }
    }
}
