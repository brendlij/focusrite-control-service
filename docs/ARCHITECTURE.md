# Architecture

`focusrite-control-service` separates hardware communication, capability discovery, authoritative state, Windows background execution, local IPC, external integrations, and the native desktop UI into independent layers.

## Layered Design

```mermaid
flowchart TD
    HW["Scarlett 18i20 4th Gen (USB Audio + Control)"]
    FC2["Focusrite Control 2.exe (Session 1 • Embedded AES70/OCA Server)"]
    PROTO["Protocol Layer (mDNS _ocaws._tcp.local., X25519 + XChaCha20-Poly1305, AES70)"]
    DISC["Discovery & Capability Cache (GetMembers() tree traversal, per-serial/firmware cache)"]
    STATE["Authoritative State & 9-State Connection FSM (Verified readback + push subscriptions)"]
    SVC["Core Background Service (Lifecycle, Sleep/Wake Watchdog, Rotating Logs, Config)"]
    API["REST API v1 (Localhost-first + Bearer Token for LAN)"]
    MQTT["Optional MQTT Bridge (Home Assistant Discovery + HomeKit/Siri)"]
    IPC["Authenticated Local-Only IPC (127.0.0.1 + 256-bit Token + SSE)"]
    TRAY["FocusriteTray.exe (Native .NET 8 WPF Tray, Quick Popup, Settings, Global Hotkeys, FC2 Background Hider)"]

    HW <--> FC2
    FC2 <--> PROTO
    PROTO <--> DISC
    DISC <--> STATE
    STATE <--> SVC
    SVC <--> API
    SVC <--> MQTT
    SVC <--> IPC
    IPC <--> TRAY
    TRAY -. "Launch / Show / Hide (SW_HIDE)" .-> FC2
```

## Background Process Model: Windows Task Scheduler vs. Native Windows Service (SCM)

`install.ps1` intentionally uses **Windows Task Scheduler** rather than a native Win32 SCM `SERVICE_WIN32_OWN_PROCESS` wrapper (such as `nssm` or `WinSW`):

| Mode | Trigger & Account | Lifecycle & User-Session Notes |
|---|---|---|
| **Default (`.\scripts\install.ps1`)** | Two least-privilege per-user tasks (`AtLogOn`, current user): `FocusriteControlService` (hidden `wscript.exe` → `node.exe`, `RestartCount=999`, `RestartInterval=1m`) + `FocusriteControlTray` (`FocusriteTray.exe`) | Requires **no Administrator rights**, starts automatically on Windows login, survives closing the tray UI, and auto-restarts on crash. |
| **System Startup (`.\scripts\install.ps1 -AtSystemStartup`)** | `FocusriteControlService` runs `AtStartup` under `SYSTEM` (elevated); `FocusriteControlTray` runs `AtLogOn` in Session 1 | Core REST/MQTT/IPC service is online before login. Hardware control still transitions to `READY` once a user logs into Session 1 and `Focusrite Control 2.exe` is active, because FC2 embeds the AES70 server inside its interactive Session 1 GUI process. |

> **Clarification:** The background component is a **scheduled background process** (monitored and auto-restarted by Windows Task Scheduler), not a native SCM Windows Service binary. This avoids third-party service wrappers and unnecessary SYSTEM elevation while providing independent lifecycle management from the tray UI.

## Session 0 vs. User Session

On Windows 11, Focusrite Control 2 (`Focusrite Control 2.exe`) embeds the AES70/OCA server directly in its GUI process inside the interactive user session (Session 1). There is no standalone Focusrite AES70 Windows service. See [FC2-BEHAVIOR.md](FC2-BEHAVIOR.md) for the full empirical analysis.

- **Core Background Service (`src/index.js run`)** operates completely independently of any GUI window and stays online even when the Scarlett is unplugged or Focusrite Control 2 is closed.
- **Native Windows Tray Companion (`FocusriteTray.exe`)** runs in the interactive user session at login, communicates with the core service over authenticated loopback IPC (`X-IPC-Token` + SSE), launches Focusrite Control 2 without duplicates when missing, and hides FC2's main window via `ShowWindow(SW_HIDE)` so FC2 stays off the Windows taskbar while keeping AES70 100% functional.
- Closing `FocusriteTray.exe` never stops the background service.

## Connection State Machine

Explicit states:

1. `DISCONNECTED` — Service stopped or idle
2. `WAITING_FOR_DEVICE` — Scarlett USB PnP device absent
3. `WAITING_FOR_FC2` — `Focusrite Control 2.exe` not running; requests user-session agent launch (with duplicate-prevention cooldown)
4. `DISCOVERING` — Querying `_ocaws._tcp.local.` via mDNS with local TCP port fallback
5. `PAIRING_REQUIRED` — Missing/rejected client key or unexpected FC2 server public key change (blocks connection until explicitly authorized)
6. `CONNECTING` — Establishing X25519 + XChaCha20-Poly1305 session and running dynamic `GetMembers()` discovery
7. `READY` — Connected, state synced, AES70 event subscriptions active
8. `RECONNECTING` — Transient drop / sleep wake / FC2 restart with bounded exponential backoff + jitter
9. `ERROR` — Unexpected communication error; enters bounded exponential backoff recovery

## Security & Safety Guarantees

- **Client Identity Preservation**: Existing X25519 keys are reused and never regenerated, logged, or exposed via API/IPC.
- **Server Identity Pinning**: Unexpected changes to FC2's advertised server public key halt automatic connection in `PAIRING_REQUIRED` until explicitly authorized.
- **Localhost-First API**: REST API binds to `127.0.0.1` by default; binding to any non-loopback address is rejected by config validation unless a >= 32-character `api.accessToken` is configured.
- **Authenticated Local IPC**: Strictly loopback-bound (`127.0.0.1`) with a 256-bit random token verified using `crypto.timingSafeEqual`.
- **Hardware Write Verification**: Every write (ALT, gain, mute, dim, headphones, inputs, outputs, mixes) is followed by a readback verification before updating state or publishing to MQTT.
- **48V Phantom Power Guard**: Enabling +48V requires explicit confirmation (`confirmPhantomPower: true` in REST/IPC and an explicit confirmation dialog in the tray UI). Input settings are never altered on startup or reconnection.
- **Honest Capability Reporting**: Fields not exposed by FC2's AES70 server (such as `sampleRate`, `clockSource`, `clockSync`, and `MainOutputs` clipping) are explicitly reported as `{ "available": false }` rather than fabricated.
