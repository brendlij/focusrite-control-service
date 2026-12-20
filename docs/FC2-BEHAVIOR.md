# Focusrite Control 2 (Windows) Empirical Behavior Findings

Verified on **Windows 11** with **Focusrite Control 2 v1.1250.0.0** and **Scarlett 18i20 4th Gen** (USB `VID_1235&PID_821D`, Firmware `4.0.2827`).

## Key Findings

| Question | Verified Result |
|---|---|
| Does FC2 install a Windows Service for AES70? | **No.** No Focusrite Windows service owns the AES70 server. |
| Which process owns the AES70 ports? | `C:\Program Files\Focusrite\Focusrite Control 2\Focusrite Control 2.exe` directly owns both TCP listening sockets (`0.0.0.0:<securePort>` and `0.0.0.0:<onboardingPort>`, e.g., `58322` and `58323`) inside interactive **Session 1**. |
| Is the FC2 server available before user login? | **No.** Because `Focusrite Control 2.exe` is an interactive user-session GUI application (JUCE), the AES70 server only exists while FC2 is running in a logged-in user session. |
| Does closing FC2's window terminate the server? | **Yes.** Sending `WM_CLOSE` (clicking the window's X button) shuts down `Focusrite Control 2.exe` cleanly (`Application shut down` in `%APPDATA%\Focusrite\Focusrite Control 2\fc2.log`) and immediately closes the AES70 listening ports. |
| Does minimizing FC2 keep the server operational? | **Yes.** Minimizing keeps the process, mDNS `_ocaws._tcp.local.` advertisement, and AES70 WebSocket server fully operational—but leaves an entry on the Windows taskbar. |
| Does FC2 natively have a Windows "minimize to tray" or "background mode"? | **No.** Although the cross-platform JUCE binary compiles `scarlett::SystemTrayIcon` (used for the macOS menu bar icon: *"Open FC2" / "Quit FC2" / "Close Window"*), on Windows FC2 v1.1250.0.0 neither exposes a tray setting nor stays running on `WM_CLOSE`. Supported CLI flags include `--bypass-updater`, `--skip-first-update-check`, `--auto-connect`, `--disable-oca-server`, and `--allow-multiple-instances`, with no `--minimized` or `--headless` flag. |
| **Can FC2 run in the background without appearing in the taskbar?** | **Yes — verified!** Calling Win32 `ShowWindow(fc2MainHwnd, SW_HIDE)` from the user-session companion hides the FC2 window completely from the taskbar while keeping `Focusrite Control 2.exe`, mDNS `_ocaws._tcp.local.`, AES70 commands, and AES70 event subscriptions 100% operational. Calling `ShowWindow(fc2MainHwnd, SW_RESTORE)` + `SetForegroundWindow(fc2MainHwnd)` from our native Windows tray icon brings FC2 back instantly whenever needed. |
| What happens when FC2 is restarted or updated? | Listening ports may change dynamically within `58322–59321` (matching FC2's `MakeFirewallChanges.cmd` range). Dynamic mDNS discovery (`_ocaws._tcp.local.`) advertises the active `onboardingPort` (SRV), `securePort` (TXT), and `publicKey` (TXT). Paired client keys stored in `%APPDATA%\Focusrite\Focusrite Control 2\settings.xml` persist across restarts. |

## Architectural Consequence

Because Focusrite Control 2 runs only in the interactive user session (Session 1) and owns the AES70 endpoints:

1. **Core Background Service (`focusrite-control-service`)** runs independently (as a Windows Service or scheduled background daemon), manages the connection state machine, AES70 protocol, dynamic object discovery, REST API, MQTT/Home Assistant bridge, rotating logs, and authenticated local IPC. It remains operational even when the Scarlett is disconnected or FC2 is stopped.
2. **User-Session Companion & Tray App (`FocusriteTray.exe`)** runs automatically on user login (via Windows Task Scheduler), connects to the background service over authenticated local IPC, and:
   - Launches `Focusrite Control 2.exe` in the interactive user session (with `--bypass-updater --skip-first-update-check`) when requested or enabled, never spawning duplicates.
   - Optionally hides FC2's main window (`SW_HIDE`) so FC2 stays completely off the taskbar while our lightweight native tray icon provides instant access to **Open/Hide Focusrite Control 2**, quick volume/mute/dim/ALT/headphone controls, global shortcuts, and full device status/settings.
   - Closing the tray app never stops the background service.
