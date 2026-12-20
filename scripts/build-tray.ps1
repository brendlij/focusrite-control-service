<#
.SYNOPSIS
Builds the native lightweight Windows WPF Tray Companion (FocusriteTray.exe).
#>
[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$ProjectPath = Join-Path $RepoRoot 'agent\tray-app\FocusriteTray.csproj'

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw '.NET SDK (dotnet) is required to build FocusriteTray. Install .NET 8+ SDK from https://dotnet.microsoft.com/.'
}

Write-Host "Building FocusriteTray ($Configuration)..." -ForegroundColor Cyan
& dotnet build $ProjectPath -c $Configuration --nologo
if ($LASTEXITCODE -ne 0) {
    throw "dotnet build failed with exit code $LASTEXITCODE."
}

$OutputExe = Join-Path $RepoRoot "agent\tray-app\bin\$Configuration\net8.0-windows\FocusriteTray.exe"
if (-not (Test-Path $OutputExe)) {
    throw "Expected output binary not found: $OutputExe"
}

Write-Host "Build succeeded: $OutputExe" -ForegroundColor Green
