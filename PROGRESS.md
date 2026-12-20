# Project Progress Checklist

## Phase 1: Repository analysis & Focusrite Control 2 investigation
- [x] Inspect existing `focusrite-control-2-api` repository and verified pairing identity
- [x] Verify Scarlett 18i20 4th Gen AES70 object hierarchy (`DeviceInfo`, `MainOutputs`, `Inputs` 1-8, `Outputs` 1-34 incl. Headphones 1 & 2, `Mixes` A-F)
- [x] Investigate Focusrite Control 2 (`v1.1250.0.0`) Windows behavior, ports, services, CLI flags, window close, minimize, and hidden-background (`SW_HIDE`) operation
- [x] Verify mDNS (`_ocaws._tcp.local.`) discovery and AES70 event subscriptions (`OnPositionChanged`)
- [x] Create standalone `focusrite-control-service` project and document architecture

## Phase 2: Dynamic FC2 discovery & stable connection handling
- [x] Pure Node.js mDNS/DNS-SD discovery for `_ocaws._tcp.local.` + Windows local port fallback
- [x] Scarlett USB/PnP presence detection and FC2 process detection
- [x] X25519 + XChaCha20-Poly1305 secure transport preserving existing client identity (never regenerate/expose keys)
- [x] Server identity pinning and unexpected key-change protection
- [x] Dynamic AES70 `GetMembers()` object discovery and per-device/firmware capability cache
- [x] Explicit 9-state connection state machine with bounded exponential backoff

## Phase 3: Monitor profiles, extended hardware control & state synchronization
- [x] Generic MAIN/ALT monitor profiles with customizable labels
- [x] Hardware-verified writes (readback check after every write)
- [x] Master monitor controls (gain, mute, dim, ALT, L/R meters)
- [x] Input controls for all 8 analogue preamps (gain, level, peak, clipping, 48V with explicit confirmation, Air, Air mode, Instrument, Clip Safe, Auto Gain status, names)
- [x] Output controls (Headphones 1 & 2, line outputs, routing status, names)
- [x] Basic mixer controls (Mix A-F volume, mute, channel gain/pan/mute/solo, destination status)
- [x] Real-time AES70 event subscriptions + configurable fallback polling

## Phase 4: Windows background service, local IPC & native Windows tray companion
- [x] Core Windows background service orchestrator + graceful shutdown + rotating logs
- [x] Authenticated local-only IPC server (token-authenticated HTTP/JSON + SSE event stream)
- [x] Native lightweight WPF (.NET 8) Windows tray application (`FocusriteTray.exe`, 0 warnings / 0 errors)
- [x] 5 tray icon states (Connected, Disconnected, Connecting, Warning, Error) + live tooltips
- [x] Compact quick-control popup (device status, MAIN/ALT, master volume, mute/dim, HP1/HP2, actions)
- [x] Modern tabbed Settings window (General, Monitor Profiles, Integrations, Device, Shortcuts, Advanced) + Device Status/Controls window
- [x] Configurable global keyboard shortcuts (`RegisterHotKey`)
- [x] Focusrite Control 2 user-session launcher + taskbar-free hidden background mode (`SW_HIDE`) with Show/Hide toggle from tray

## Phase 5: REST API & configuration
- [x] Configuration schema, validation, atomic persistence, legacy key migration
- [x] REST API v1 endpoints (`/api/v1/health`, `/device`, `/state`, `/monitor/*`, `/inputs/*`, `/outputs/*`, `/mixes/*`, `/config`, `/diagnostics`)
- [x] Localhost-only default binding + mandatory Bearer token authentication for LAN access

## Phase 6: MQTT & Home Assistant integration
- [x] Optional lazy-loaded MQTT bridge with TLS, auth, LWT availability
- [x] Home Assistant MQTT Discovery (ALT switch, active profile sensor, volume/mute/dim entities, HomeKit Bridge compatible)
- [x] Hardware-confirmed state reporting (never report success before readback)

## Phase 7: Installation, automated & live tests, and documentation
- [x] Automated unit & integration test suite (`npm test` — 28/28 passing)
- [x] Safe live hardware verification on connected Scarlett 18i20 4th Gen (`node test/live-hardware.mjs --test-alt-switch` passing)
- [x] PowerShell install, uninstall, build, and service control scripts
- [x] Complete `README.md`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/MQTT.md`, `docs/FC2-BEHAVIOR.md`
