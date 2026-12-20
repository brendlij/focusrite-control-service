# Focusrite Control Service (Windows)

[![Platform: Windows 11](https://img.shields.io/badge/platform-Windows%2011-0078D4?logo=windows11&logoColor=white)](docs/FC2-BEHAVIOR.md)
[![Node.js: >=20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)
[![Tray UI: .NET 8 WPF](https://img.shields.io/badge/tray%20UI-.NET%208%20WPF-512BD4?logo=dotnet&logoColor=white)](agent/tray-app/FocusriteTray.csproj)
[![License: MIT](https://img.shields.io/badge/license-MIT-E11D48)](LICENSE)

A lightweight, standalone Windows 11 background service and native `.NET 8` WPF system tray companion for controlling a **Focusrite Scarlett 18i20 4th Gen** (and compatible Focusrite Control 2 interfaces) via Focusrite Control 2's authenticated AES70/OCA protocol.

Built for always-on everyday desktop & smart-home control: automatic reconnection, dynamic mDNS discovery, taskbar-free Focusrite Control 2 background operation, configurable volume safety limits, global keyboard shortcuts, a localhost-first REST API, and optional MQTT + Home Assistant / Apple HomeKit (Siri) integration.

> **Disclaimer:** This is an unofficial community project and is not affiliated with, endorsed by, or supported by Focusrite Audio Engineering Ltd.

---

## Highlights

- **Independent Background Process:** Starts automatically at Windows login (or optionally at system startup), stays operational even when the Scarlett is disconnected or Focusrite Control 2 is closed, and recovers automatically from FC2 restarts, port changes, USB disconnects, and Windows sleep/wake.
- **Taskbar-Free Focusrite Control 2 Mode:** On Windows 11, closing Focusrite Control 2 shuts down its embedded AES70 server and FC2 has no native Windows tray setting. Our user-session companion launches FC2 without duplicates and hides its window completely off the taskbar (`ShowWindow(SW_HIDE)`) while keeping AES70 & mDNS 100% active. Re-open or hide FC2 anytime from the tray icon.
- **Native Modern Windows 11 Tray App (No Electron):** Lightweight `.NET 8` WPF companion with Light/Dark/System theme, 5 Gain-Halo tray states (`Connected`, `Disconnected`, `Connecting`, `Warning`, `Error`), compact quick-control flyout, full sidebar Settings window, and Device Status & Hardware Controls window.
- **Volume Safety Limits:** Configurable maximum gain caps (default `-10 dB`) for Master Monitor, Headphones, and Line Outputs—separately toggleable for **REST API**, **MQTT / Home Assistant**, and **Tray / Hotkeys**, with **Reject** or **Clamp** modes. Also caps the Home Assistant volume slider automatically.
- **Interactive Global Shortcut Recorder:** Click-to-record global keyboard shortcuts (`RegisterHotKey`), Space/Backspace to clear, conflict-free defaults (`Ctrl+Alt+Shift+Up/Down/M/D/A`), and built-in protection against common Windows/app shortcut collisions.
- **Comprehensive Scarlett 18i20 4th Gen Controls:**
  - **Monitor:** Master volume (dB), Mute, Dim, generic MAIN/ALT switching with custom profile names (e.g. *Desktop 2.1* / *Desktop 2.0*), live L/R output meters.
  - **All 8 Analogue Preamps:** Gain, signal level, peak, clipping, 48V phantom power (requires explicit user confirmation!), Air, Air mode, Clip Safe, Instrument mode (inputs 1–2), Auto Gain status, channel names.
  - **Outputs & Mixes:** Headphones 1 & 2, individual line outputs, routing status, internal Mix A–F volume/mute/destination status.
  - **Honest Capabilities:** Fields not exposed by FC2's AES70 server (`sampleRate`, `clockSource`, `clockSync`, main output clipping) are explicitly reported as unavailable rather than fabricated.
- **REST API v1 & Optional MQTT / Home Assistant:** Localhost-first HTTP API (mandatory >= 32-char Bearer token for LAN access) and optional MQTT bridge with Home Assistant MQTT Discovery (exposes ALT as a `switch` ready for Apple HomeKit Bridge / Siri, plus active profile `sensor`, volume `number`, mute & dim switches) with live **Test MQTT Connection** diagnostics.

---

## Installation

### Option A: Self-Contained Release (Recommended — No Node.js or .NET Required)

1. Download **`FocusriteControlService-v1.0.0-win-x64.zip`** from the [GitHub Releases](https://github.com/brendlij/focusrite-control-service/releases) page.
2. Extract the archive.
3. Double-click **`Install.cmd`** (or run `.\scripts\install.ps1 -StartNow` in PowerShell).

The release bundles both the Node.js runtime (`runtime\node.exe`) and a self-contained single-file `FocusriteTray.exe`. It installs cleanly under `%LOCALAPPDATA%\Programs\FocusriteControlService`, registers least-privilege Windows Task Scheduler startup tasks, preserves any existing `focusrite-control-2-api` pairing key via one-time non-destructive migration, and **never** modifies Windows Firewall rules, Focusrite Control 2, or Focusrite audio drivers.

### Option B: Install from Source

**Prerequisites:** Windows 11, Node.js 20+, .NET 8+ SDK, Focusrite Control 2.

```powershell
git clone https://github.com/brendlij/focusrite-control-service.git
cd focusrite-control-service
npm install
.\scripts\build-tray.ps1
.\scripts\install.ps1 -StartNow
```

To build your own self-contained distributable ZIP:

```powershell
.\scripts\build-release.ps1 -Version 1.0.0
```

---

## First-Time Pairing (New Computer)

If you have not paired this machine with Focusrite Control 2 yet:

1. Open **Focusrite Control 2** (with your Scarlett connected).
2. Run:
   ```powershell
   npm run pair
   # Or from a self-contained install:
   & "$env:LOCALAPPDATA\Programs\FocusriteControlService\runtime\node.exe" "$env:LOCALAPPDATA\Programs\FocusriteControlService\service\src\index.js" pair
   ```
3. Approve the connection prompt in Focusrite Control 2 and provide the QR screenshot path or hex payload when prompted.
4. Your X25519 client identity is saved with restricted ACLs in `%APPDATA%\FocusriteControlService\client-key.json`.

---

## Quick API Examples

Default base URL: `http://127.0.0.1:41780` (see full reference in [docs/API.md](docs/API.md)).

```powershell
# Service & Scarlett health
Invoke-RestMethod http://127.0.0.1:41780/api/v1/health

# Read current MAIN / ALT status
Invoke-RestMethod http://127.0.0.1:41780/api/v1/monitor/alt

# Switch to ALT monitor group (hardware readback verified)
Invoke-RestMethod -Method Put http://127.0.0.1:41780/api/v1/monitor/alt `
  -ContentType 'application/json' -Body '{"enabled":true}'

# Toggle MAIN / ALT
Invoke-RestMethod -Method Post http://127.0.0.1:41780/api/v1/monitor/alt/toggle

# Configure volume safety limit (-12 dB max, reject louder commands)
Invoke-RestMethod -Method Put http://127.0.0.1:41780/api/v1/monitor/limits `
  -ContentType 'application/json' -Body '{"enabled":true,"maxMonitorGainDb":-12,"behavior":"reject"}'
```

---

## Service Control & Uninstall

```powershell
.\scripts\service-ctl.ps1 start
.\scripts\service-ctl.ps1 stop
.\scripts\service-ctl.ps1 restart
.\scripts\service-ctl.ps1 status
.\scripts\service-ctl.ps1 diagnostics
.\scripts\service-ctl.ps1 logs
```

Uninstall (removes scheduled tasks and binaries while preserving config, pairing keys, Focusrite Control 2, and official audio drivers):

```powershell
.\scripts\uninstall.ps1
# Add -PurgeData to also remove %APPDATA%\FocusriteControlService
```

---

## Testing

```powershell
# Automated hardware-free unit & integration tests (incl. real local TCP MQTT broker)
npm test

# Safe live read-only check on a connected Scarlett 18i20 4th Gen
npm run test:live

# Live check including safe MAIN/ALT round-trip switch (enforces gain <= -10 dB)
node test/live-hardware.mjs --test-alt-switch
```

---

## Documentation

- [Architecture & Lifecycle](docs/ARCHITECTURE.md)
- [Focusrite Control 2 Windows Behavior Findings](docs/FC2-BEHAVIOR.md)
- [REST API v1 Reference](docs/API.md)
- [MQTT & Home Assistant / Siri Setup](docs/MQTT.md)
- [Hardware Verification Matrix](docs/VERIFICATION.md)
- [Security Policy](SECURITY.md)
- [Changelog](CHANGELOG.md)

---

## Known Limitations

- **User-Session FC2 Requirement:** Focusrite Control 2 embeds its AES70 server inside its desktop GUI process (`Focusrite Control 2.exe`), so hardware control becomes `READY` once a user logs into Session 1.
- **AES70 Protocol Scope:** Sample rate, clock source, clock sync, and main output clipping are not exposed in Focusrite Control 2 v1.1250.0.0's AES70 object tree and are marked unavailable.
- **Direct USB Transport:** Intentionally not auto-enabled to avoid competing with Focusrite Control 2 or interfering with Windows Focusrite ASIO/WDM audio playback.

## Credits

AES70/FC2 authentication and secretstream framing build upon reverse-engineering insights from [alexanderdalesio/focusrite-control-2-api](https://github.com/alexanderdalesio/focusrite-control-2-api).

## License

[MIT](LICENSE) © 2026 Julian Brendlin
