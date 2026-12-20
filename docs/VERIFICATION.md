# Verification Report & Feature Matrix

Verified on **Windows 11**, **Focusrite Control 2 v1.1250.0.0**, and **Focusrite Scarlett 18i20 4th Gen** (Firmware `4.0.2827`, USB `VID_1235&PID_821D`).

## Feature & Hardware Verification Matrix

| Area / Feature | Discovered via AES70 | Implemented | Automated Test | Live Hardware / Installed System Verified | Notes |
|---|:---:|:---:|:---:|:---:|---|
| **Dynamic mDNS (`_ocaws._tcp.local.`)** | N/A | Yes | Yes | **Yes** | Discovered `127.0.0.1:58322` (onboarding `58323`) & server public key |
| **Client Identity Migration (One-Time)** | N/A | Yes | Yes | **Yes** | Migrated once to `%APPDATA%\FocusriteControlService\client-key.json`; original preserved; zero runtime dependency on `focusrite-control-2-api` |
| **AES70 Dynamic `GetMembers()` Discovery** | **Yes** | Yes | Yes | **Yes** | Discovered `DeviceInfo`, `MainOutputs`, 8 preamps, 34 outputs, 2 headphone pairs, 6 mixes |
| **MAIN / ALT Switching + Readback** | **Yes** (ONo `4113`) | Yes | Yes | **Yes** | Round-trip verified with bounded readback settle retry |
| **Custom MAIN / ALT Profile Labels** | N/A | Yes | Yes | **Yes** | Verified `PUT /api/v1/monitor/profiles` (`Desktop 2.1` / `Desktop 2.0`) & restored |
| **Master Monitor Volume (dB)** | **Yes** (ONo `4118`, `-127..0 dB`) | Yes | Yes | **Yes** | Verified `-42 -> -43 -> -42 dB` with hardware readback |
| **Master Monitor Mute** | **Yes** (ONo `4116`) | Yes | Yes | **Yes** | Verified toggle & restore with hardware readback |
| **Master Monitor Dim** | **Yes** (ONo `4117`) | Yes | Yes | **Yes** | Verified toggle & restore (caught & fixed async USB FCP settle timing) |
| **Master Output L/R Meters** | **Yes** (`4114`, `4115`) | Yes | Yes | **Yes (Read)** | Live L/R dB values read cleanly |
| **Master Output Clipping Indicator** | **Not exposed** | Honest `available: false` | Yes | **Verified absent** | Marked unavailable rather than fabricated |
| **Headphones 1 & 2 Volume** | **Yes** (`4487–4508`) | Yes | Yes | **Yes** | HP1 (`-127 -> -126 -> -127 dB`) and HP2 (`-69 -> -70 -> -69 dB`) verified |
| **8 Analogue Preamps (Read)** | **Yes** (Inputs 1–8) | Yes | Yes | **Yes (Read-Only)** | All 8 preamps read (gain, level, peak, clip, 48V, Air, AirMode, Safe, Inst on 1–2, AutoGain) |
| **8 Analogue Preamps (Write & 48V Guard)** | **Yes** | Yes | Yes | **Skipped by safety rule** | Not modified during live test to preserve user gains & 48V safety; 48V confirmation guard verified via automated tests |
| **Line Outputs & Mixes A–F** | **Yes** (34 outputs, 6 mixes) | Yes | Yes | **Yes (Read-Only)** | All 34 outputs & 6 mixes discovered and read; routing not altered |
| **Sample Rate / Clock Source / Sync** | **Not exposed** (`Settings` empty) | Honest `available: false` | Yes | **Verified absent** | Marked unavailable rather than fabricated |
| **Real-Time AES70 Push -> Tray SSE Sync** | **Yes** (6 subscriptions) | Yes | Yes | **Yes (2 ms)** | External AES70 change reached Tray IPC SSE stream in **2 ms**; physical front-panel knob/button uses the same FC2 push path (user physical confirmation recommended) |
| **FC2 Window Hide (`SW_HIDE`) & Restore** | N/A | Yes | N/A | **Yes** | `fc2.show` (`Visible=True`) & `fc2.hide` (`Visible=False`, off taskbar, service stays `READY`) |
| **FC2 Termination & Auto-Recovery** | N/A | Yes | Yes | **Yes (8.1 s)** | Killed FC2 PID `45760` → Tray auto-launched PID `34436` → hidden off taskbar → FSM returned `READY` in 8.1 s |
| **Closing Tray Keeps Service Running** | N/A | Yes | N/A | **Yes** | Stopped `FocusriteTray.exe` → service stayed `READY` → restarted Tray → IPC reconnected |
| **USB Disconnect / Reconnect Recovery** | N/A | Yes (`WAITING_FOR_DEVICE`) | Yes | **Automated only** | Physical USB unplug/replug not simulated destructively to avoid disrupting audio playback; FSM `WAITING_FOR_DEVICE` verified in automated tests |
| **Tray Icon, Hotkeys & WPF UI** | N/A | Yes | Build 0 err | **Process/IPC/Windows verified** | Installed `FocusriteTray.exe` running in Session 1 with active `NotifyIcon` & `FocusriteTrayHotkeyHost`; visual click-through of popup/settings recommended directly on desktop |
| **MQTT Availability, Retained, Reconnect & HA Discovery** | N/A | Yes | **Yes (Real TCP Broker)** | **Yes (Local TCP Broker)** | Verified with real `mqtt` npm client: LWT `offline`, retained `online`/state, 5 HA Discovery configs, inbound command, broker drop & auto-reconnect |
| **Uninstall Reversibility & Firewall** | N/A | Yes | Yes | **Yes** | Removed both tasks cleanly; FC2, official USB driver, keys, and Windows Firewall all untouched |
| **Self-Contained Release Package** | N/A | Yes | Yes | **Yes (98.81 MB ZIP)** | Bundles `node.exe` + self-contained single-file `FocusriteTray.exe` for clean Windows 11 x64 PCs |

## Remaining Known Limitations

1. **Background Model**: Uses Windows Task Scheduler (`FocusriteControlService` + `FocusriteControlTray`) rather than a native Win32 SCM service binary; hardware control requires a logged-in Session 1 user because Focusrite Control 2 embeds its AES70 server in its desktop GUI process.
2. **Physical Hardware Checks**: Physical USB unplug/replug, physical front-panel button/knob movement, and visual inspection of the WPF tray popup/settings windows on the user's monitor should be confirmed interactively by the user.
3. **Self-Contained Tray Memory Footprint**: Because `FocusriteTray.exe` bundles the .NET 8 WPF desktop runtime for zero-prerequisite installation, working set is ~250 MB in self-contained mode (compared to ~40–60 MB in framework-dependent mode).
