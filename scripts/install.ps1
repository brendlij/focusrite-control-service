<#
.SYNOPSIS
Installs Focusrite Control Service and the Windows System Tray Companion.

.DESCRIPTION
- Works both from a self-contained release package (bundled Node.js + self-contained .NET tray app;
  zero manually installed developer tools required) and from a source checkout.
- Performs a one-time non-destructive migration of an existing pairing identity from
  %APPDATA%\focusrite-control-2-api\client-key.json into FocusriteControlService's own data directory.
  Never deletes the original file and never regenerates an existing key.
- Registers Windows Task Scheduler tasks (background process + user-session tray app).
- Does NOT modify Windows Firewall rules, Focusrite Control 2, or Focusrite audio drivers.
#>
[CmdletBinding()]
param(
    [switch]$AtSystemStartup,
    [switch]$SkipTrayBuild,
    [switch]$StartNow
)

$ErrorActionPreference = 'Stop'
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

# Detect self-contained release layout vs. source checkout layout
$BundledNode = Join-Path $RootDir 'runtime\node.exe'
$BundledServiceDir = Join-Path $RootDir 'service'
$BundledTrayExe = Join-Path $RootDir 'tray\FocusriteTray.exe'
$IsReleaseBundle = (Test-Path $BundledNode) -and (Test-Path (Join-Path $BundledServiceDir 'src\index.js'))

if ($IsReleaseBundle) {
    $InstallBase = Join-Path $env:LOCALAPPDATA 'Programs\FocusriteControlService'
    Write-Host "Installing self-contained release package to: $InstallBase" -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $InstallBase | Out-Null

    # Stop any existing running instance before updating binaries
    if (Test-Path (Join-Path $PSScriptRoot 'service-ctl.ps1')) {
        & (Join-Path $PSScriptRoot 'service-ctl.ps1') -Action stop | Out-Null
    }

    foreach ($sub in @('runtime', 'service', 'tray', 'scripts', 'docs')) {
        $src = Join-Path $RootDir $sub
        if (Test-Path $src) {
            Copy-Item -Path $src -Destination $InstallBase -Recurse -Force
        }
    }
    if (Test-Path (Join-Path $RootDir 'README.md')) {
        Copy-Item -Path (Join-Path $RootDir 'README.md') -Destination $InstallBase -Force
    }

    $NodeExe = Join-Path $InstallBase 'runtime\node.exe'
    $ServiceWorkDir = Join-Path $InstallBase 'service'
    $ServiceEntry = Join-Path $ServiceWorkDir 'src\index.js'
    $TrayExe = Join-Path $InstallBase 'tray\FocusriteTray.exe'
} else {
    $NodeCmd = Get-Command node -ErrorAction Stop
    $NodeExe = $NodeCmd.Source
    $ServiceWorkDir = $RootDir
    $ServiceEntry = Join-Path $RootDir 'src\index.js'
    $TrayExe = Join-Path $RootDir 'agent\tray-app\bin\Release\net8.0-windows\FocusriteTray.exe'
    $SelfContainedTray = Join-Path $RootDir 'agent\tray-app\bin\Release\net8.0-windows\win-x64\publish\FocusriteTray.exe'
    if (Test-Path $SelfContainedTray) { $TrayExe = $SelfContainedTray }
}

$DataDir = if ($AtSystemStartup) {
    Join-Path $env:ProgramData 'FocusriteControlService'
} else {
    Join-Path $env:APPDATA 'FocusriteControlService'
}

Write-Host "=== Focusrite Control Service Installer ===" -ForegroundColor Cyan
Write-Host "Mode:        $(if ($IsReleaseBundle) { 'Self-Contained Release' } else { 'Source Workspace' })"
Write-Host "Node.js:     $NodeExe"
Write-Host "Service Dir: $ServiceWorkDir"
Write-Host "Tray App:    $TrayExe"
Write-Host "Data Dir:    $DataDir"

# 1. Ensure Node.js dependencies (source checkout only)
if (-not $IsReleaseBundle -and -not (Test-Path (Join-Path $ServiceWorkDir 'node_modules'))) {
    Write-Host "Installing Node.js dependencies..." -ForegroundColor Yellow
    Push-Location $ServiceWorkDir
    try { & npm install --no-audit --no-fund } finally { Pop-Location }
}

# 2. Build WPF Tray Companion if needed (source checkout only)
if (-not $IsReleaseBundle -and -not $SkipTrayBuild -and -not (Test-Path $TrayExe)) {
    & (Join-Path $PSScriptRoot 'build-tray.ps1') -Configuration Release
}

# 3. Prepare data directory and one-time non-destructive identity migration
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $DataDir 'logs') | Out-Null

$TargetKey = Join-Path $DataDir 'client-key.json'
$LegacyKey = Join-Path $env:APPDATA 'focusrite-control-2-api\client-key.json'

if (-not (Test-Path $TargetKey) -and (Test-Path $LegacyKey)) {
    Write-Host "One-time migration of existing pairing identity -> $TargetKey (original preserved)" -ForegroundColor Green
    Copy-Item -Path $LegacyKey -Destination $TargetKey -Force
} elseif (Test-Path $TargetKey) {
    Write-Host "Keeping existing pairing identity at $TargetKey" -ForegroundColor Green
} else {
    Write-Host "No existing client-key.json found. On a new computer, run pairing via: `"$NodeExe`" `"$ServiceEntry`" pair" -ForegroundColor Yellow
}

if (Test-Path $TargetKey) {
    # Use universal Windows SIDs so ACLs work on any Windows language (English, German, etc.)
    $currentUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls $TargetKey /inheritance:r /grant:r "*${currentUserSid}:(R,W)" "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null
}

# 4. Create hidden launcher so background Node service has zero visible console window
#    and returns Node's exit code to Task Scheduler for reliable crash-restart tracking.
$ServiceLauncher = Join-Path $DataDir 'run-service-hidden.vbs'
$vbsContent = @"
Set shell = CreateObject("WScript.Shell")
shell.Environment("PROCESS")("FOCUSRITE_SERVICE_DATA_DIR") = "$DataDir"
shell.CurrentDirectory = "$ServiceWorkDir"
exitCode = shell.Run("""$NodeExe"" ""$ServiceEntry"" run", 0, True)
WScript.Quit exitCode
"@
Set-Content -Path $ServiceLauncher -Value $vbsContent -Encoding ASCII

# 5. Register Core Background Scheduled Task (runs independently of the Tray UI)
$ServiceTaskName = 'FocusriteControlService'
$ServiceAction = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$ServiceLauncher`"" -WorkingDirectory $ServiceWorkDir
$ServiceSettings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew

if ($AtSystemStartup) {
    $ServiceTrigger = New-ScheduledTaskTrigger -AtStartup
    $ServicePrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
} else {
    $ServiceTrigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $ServicePrincipal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
}

Register-ScheduledTask -TaskName $ServiceTaskName -Action $ServiceAction -Trigger $ServiceTrigger -Settings $ServiceSettings -Principal $ServicePrincipal -Force | Out-Null
Write-Host "Registered scheduled background task: $ServiceTaskName" -ForegroundColor Green

# 6. Register Native Windows Tray Companion Task (interactive user session)
if (Test-Path $TrayExe) {
    $TrayTaskName = 'FocusriteControlTray'
    $TrayAction = New-ScheduledTaskAction -Execute $TrayExe -WorkingDirectory (Split-Path $TrayExe -Parent)
    $TrayTrigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $TrayPrincipal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
    $TraySettings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -MultipleInstances IgnoreNew

    Register-ScheduledTask -TaskName $TrayTaskName -Action $TrayAction -Trigger $TrayTrigger -Settings $TraySettings -Principal $TrayPrincipal -Force | Out-Null
    Write-Host "Registered user-session tray task: $TrayTaskName" -ForegroundColor Green
}

Write-Host "`nNote: Windows Firewall rules, Focusrite Control 2, and official audio drivers were NOT modified." -ForegroundColor Gray

if ($StartNow) {
    & (Join-Path $PSScriptRoot 'service-ctl.ps1') -Action start
} else {
    Write-Host "Installation complete. Start now with: .\scripts\service-ctl.ps1 start" -ForegroundColor Cyan
}
