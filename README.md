# Focusrite Control Service (Windows)

A standalone, lightweight Windows 11 background service and native `.NET 8` WPF system tray companion for controlling a **Focusrite Scarlett 18i20 4th Gen** through Focusrite Control 2's authenticated AES70/OCA protocol—with automatic recovery, dynamic mDNS discovery, a local REST API, optional MQTT + Home Assistant Discovery, global keyboard shortcuts, and taskbar-free background operation of Focusrite Control 2.

## Features

- **Independent Background Service (`src/`)**: Starts automatically with Windows, stays operational even when the Scarlett is unplugged or Focusrite Control 2 is closed, and recovers automatically from USB disconnects, FC2 restarts, dynamic port changes, and Windows sleep/wake.
- **Taskbar-Free Focusrite Control 2 Background Mode**: Verified on Windows 11 (`FC2 v1.1250.0.0`). Because FC2 closes its AES70 server if you close its window and has no native Windows tray setting, the user-session companion launches FC2 without duplicates and hides its window off the taskbar via `ShowWindow(SW_HIDE)` while keeping AES70 & mDNS 100% operational. Re-open or hide FC2 anytime from our tray icon.
- **Dynamic Discovery**: Pure Node.js mDNS/DNS-SD discovery (`_ocaws._tcp.local.`) with local Windows port fallback, server public key pinning, and dynamic AES70 `GetMembers()` object traversal with per-device/firmware capability caching.
- **Comprehensive Scarlett 18i20 4th Gen Controls**:
  - **Monitor**: Master gain (dB), Mute, Dim, generic MAIN/ALT switching with custom profile labels, live L/R output meters.
  - **All 8 Analogue Preamps**: Gain, level, peak, clipping, 48V phantom power (with mandatory confirmation guard), Air, Air mode, Clip Safe, Instrument (inputs 1–2), Auto Gain status, channel names.
  - **Outputs & Mixers**: Headphones 1 & 2, individual line outputs, output routing status, and internal Mix A–F volume/mute/destination status.
  - **Honest Capability Reporting**: Fields not exposed by FC2 AES70 (`sampleRate`, `clockSource`, `clockSync`, output clipping) are explicitly marked unavailable.
- **Native Lightweight Windows 11 Tray App (`agent/tray-app/`)**: Built in C# / WPF (.NET 8, no Electron). Features 5 visual tray states (`Connected`, `Disconnected`, `Connecting`, `Warning`, `Error`), live tooltips, compact quick-control popup, full tabbed Settings window, Device Status & Hardware Controls window, Light/Dark/System theme, and configurable global keyboard shortcuts (`RegisterHotKey`).
- **REST API v1 & MQTT / Home Assistant**: Localhost-first REST API (Bearer token required for LAN access) and optional MQTT bridge with Home Assistant Discovery (HomeKit Bridge / Siri ready).
- **Standalone & Identity-Preserving**: Runs independently without requiring the original `focusrite-control-2-api` repository, while automatically preserving any existing paired key from `%APPDATA%\focusrite-control-2-api\client-key.json`.

### Quick Start — Self-Contained Release Package (Clean Windows 11 PC)

A distributable, self-contained archive (`dist/FocusriteControlService-v1.0.0-win-x64.zip`) bundles **both** the Node.js runtime (`runtime/node.exe`) and a self-contained single-file `.NET 8` WPF binary (`tray/FocusriteTray.exe`). **No manually installed Node.js or .NET SDK/Runtime is required on target machines.**

```powershell
# Build the self-contained Windows x64 release package from source
.\scripts\build-release.ps1 -Version 1.0.0

# On any Windows 11 x64 PC: extract the ZIP and run Install.cmd (or):
.\scripts\install.ps1 -StartNow
```

### Quick Start — From Source Workspace

### Prerequisites (Source Development Only)
- Windows 11
- Node.js 20+ (verified on Node.js 24)
- .NET 8+ SDK (for building `FocusriteTray.exe`)
- Focusrite Control 2 installed and paired

### Install & Run

```powershell
# 1. Install Node.js dependencies
npm install

# 2. Build the native Windows WPF Tray Companion
.\scripts\build-tray.ps1

# 3. Install automatic startup tasks (preserves existing client-key.json, does not modify firewall)
.\scripts\install.ps1 -StartNow
```

### Service Control Commands

```powershell
.\scripts\service-ctl.ps1 start
.\scripts\service-ctl.ps1 stop
.\scripts\service-ctl.ps1 restart
.\scripts\service-ctl.ps1 status
.\scripts\service-ctl.ps1 diagnostics
.\scripts\service-ctl.ps1 logs
```

### Uninstall

```powershell
# Removes tasks while keeping your config and pairing identity
.\scripts\uninstall.ps1

# Or also remove config/data
.\scripts\uninstall.ps1 -PurgeData
```

### Pairing on a New Computer

```powershell
npm run pair
```

## Testing

```powershell
# Hardware-free automated unit & integration tests
npm test

# Live read-only verification on connected Scarlett 18i20 4th Gen
npm run test:live

# Live verification including safe MAIN/ALT round-trip switch (guards gain <= -10 dB)
node test/live-hardware.mjs --test-alt-switch
```

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Focusrite Control 2 Windows Behavior Findings](docs/FC2-BEHAVIOR.md)
- [REST API v1 Reference](docs/API.md)
- [MQTT & Home Assistant / Siri Guide](docs/MQTT.md)
- [Progress Checklist](PROGRESS.md)

## Known Limitations

- **FC2 User-Session Dependency**: Focusrite Control 2 embeds its AES70 server inside the interactive GUI process (`Focusrite Control 2.exe`), so hardware control becomes available after user login once FC2 is running (launched automatically and hidden off the taskbar by `FocusriteTray.exe`).
- **AES70 Protocol Scope**: Sample rate, clock source, clock sync, and main output clipping flags are not exposed in Focusrite Control 2 v1.1250.0.0's AES70 object tree and are therefore reported as unavailable.
- **Direct USB Transport**: Intentionally omitted from automatic activation to avoid competing with Focusrite Control 2 or interfering with Windows Focusrite ASIO/WDM audio playback.
