# Changelog

All notable changes to this project are documented in this file.

## [1.0.0] - 2026-12-20

### Added
- Standalone Windows 11 background service (`src/`) with explicit 9-state connection FSM, bounded exponential backoff, and sleep/wake watchdog.
- Pure Node.js mDNS/DNS-SD discovery (`_ocaws._tcp.local.`) with Windows local port fallback and server public key pinning.
- Dynamic AES70 `GetMembers()` object discovery and per-serial/firmware capability caching.
- Comprehensive Scarlett 18i20 4th Gen controls: Master monitor (gain, mute, dim, MAIN/ALT with custom labels, L/R meters), Headphones 1 & 2, all 8 analogue preamps (with mandatory +48V phantom power confirmation), 34 outputs, and Mix A–F.
- Hardware-verified readbacks with bounded async settle retries plus real-time AES70 event subscriptions.
- Configurable **Volume Safety Limits** for REST API, MQTT / Home Assistant, and Tray / Hotkeys (`reject` or `clamp` mode).
- Localhost-first REST API v1 with mandatory Bearer token authentication for LAN access.
- Optional lazy-loaded MQTT bridge with LWT availability, retained state, live connection tester, and Home Assistant MQTT Discovery (HomeKit Bridge / Siri ready).
- Native `.NET 8` WPF Windows 11 Tray Companion (`FocusriteTray.exe`) with modern sidebar Settings & Status windows, Light/Dark/System theme, 5 Gain-Halo tray states, quick-control popup, interactive click-to-record global shortcut recorder, and taskbar-free Focusrite Control 2 background mode (`SW_HIDE`).
- One-time non-destructive migration of legacy `focusrite-control-2-api` pairing identities and fresh pairing support.
- Self-contained Windows x64 release packager (`scripts/build-release.ps1`) bundling Node.js and .NET runtimes.
- Full automated test suite (31 tests including real local TCP MQTT broker) and safe live hardware test script.
