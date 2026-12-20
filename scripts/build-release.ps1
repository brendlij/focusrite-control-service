<#
.SYNOPSIS
Builds a fully self-contained Windows x64 release package (dist\FocusriteControlService-win-x64.zip)
including bundled Node.js runtime and self-contained .NET 8 WPF FocusriteTray.exe.
Requires ZERO manually installed Node.js or .NET runtimes on target Windows 11 machines.
#>
[CmdletBinding()]
param(
    [string]$Version = '1.0.0'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$DistDir = Join-Path $RepoRoot 'dist'
$StageDir = Join-Path $DistDir "FocusriteControlService-win-x64"
$ZipPath = Join-Path $DistDir "FocusriteControlService-v$Version-win-x64.zip"

# Check available disk space before building (~500 MB safety floor)
$drive = Get-PSDrive C
$freeGb = [math]::Round($drive.Free / 1GB, 2)
Write-Host "Available disk space on C:: $freeGb GB" -ForegroundColor Cyan
if ($drive.Free -lt 500MB) {
    throw "Insufficient free disk space on C: ($freeGb GB). At least 0.5 GB required."
}

$NodeExe = (Get-Command node -ErrorAction Stop).Source
$TrayProj = Join-Path $RepoRoot 'agent\tray-app\FocusriteTray.csproj'

Write-Host "1. Publishing self-contained single-file FocusriteTray.exe (win-x64)..." -ForegroundColor Cyan
& dotnet publish $TrayProj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true --nologo
if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish failed with exit code $LASTEXITCODE"
}

$PublishedTrayExe = Join-Path $RepoRoot 'agent\tray-app\bin\Release\net8.0-windows\win-x64\publish\FocusriteTray.exe'
if (-not (Test-Path $PublishedTrayExe)) {
    throw "Self-contained FocusriteTray.exe not found at $PublishedTrayExe"
}

Write-Host "2. Assembling self-contained release layout in $StageDir..." -ForegroundColor Cyan
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir 'runtime') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir 'service') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir 'tray') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir 'scripts') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir 'docs') | Out-Null

# Bundle Node.js runtime binary
Copy-Item -Path $NodeExe -Destination (Join-Path $StageDir 'runtime\node.exe') -Force

# Bundle service code + production dependencies
Copy-Item -Path (Join-Path $RepoRoot 'src') -Destination (Join-Path $StageDir 'service\src') -Recurse -Force
Copy-Item -Path (Join-Path $RepoRoot 'package.json') -Destination (Join-Path $StageDir 'service\package.json') -Force
Copy-Item -Path (Join-Path $RepoRoot 'package-lock.json') -Destination (Join-Path $StageDir 'service\package-lock.json') -Force
Copy-Item -Path (Join-Path $RepoRoot 'node_modules') -Destination (Join-Path $StageDir 'service\node_modules') -Recurse -Force

# Bundle self-contained Tray executable
Copy-Item -Path $PublishedTrayExe -Destination (Join-Path $StageDir 'tray\FocusriteTray.exe') -Force

# Bundle install/uninstall/control scripts & docs
foreach ($s in @('install.ps1', 'uninstall.ps1', 'service-ctl.ps1')) {
    Copy-Item -Path (Join-Path $RepoRoot "scripts\$s") -Destination (Join-Path $StageDir "scripts\$s") -Force
}
Copy-Item -Path (Join-Path $RepoRoot 'docs\*') -Destination (Join-Path $StageDir 'docs') -Recurse -Force
Copy-Item -Path (Join-Path $RepoRoot 'README.md') -Destination (Join-Path $StageDir 'README.md') -Force

# Convenience double-click wrappers for clean Windows machines
Set-Content -Path (Join-Path $StageDir 'Install.cmd') -Encoding ASCII -Value @"
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" -StartNow
pause
"@

Set-Content -Path (Join-Path $StageDir 'Uninstall.cmd') -Encoding ASCII -Value @"
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall.ps1"
pause
"@

Write-Host "3. Creating distributable ZIP archive: $ZipPath..." -ForegroundColor Cyan
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -CompressionLevel Optimal

$zipSizeMb = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
$traySizeMb = [math]::Round((Get-Item (Join-Path $StageDir 'tray\FocusriteTray.exe')).Length / 1MB, 2)
$nodeSizeMb = [math]::Round((Get-Item (Join-Path $StageDir 'runtime\node.exe')).Length / 1MB, 2)

Write-Host "`nRelease build complete!" -ForegroundColor Green
Write-Host "  Bundled node.exe:          $nodeSizeMb MB"
Write-Host "  Self-contained Tray.exe:   $traySizeMb MB"
Write-Host "  Distributable ZIP archive: $ZipPath ($zipSizeMb MB)"
