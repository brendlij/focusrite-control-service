# MQTT & Home Assistant Integration

MQTT support is optional and disabled by default (`mqtt.enabled: false`). The `mqtt` npm package is an optional dependency loaded only when MQTT is enabled.

## Default Topics (`baseTopic = "focusrite/scarlett"`)

| Topic | Direction | Payload |
|---|---|---|
| `focusrite/scarlett/availability` | Publish (LWT + retained) | `online` / `offline` |
| `focusrite/scarlett/monitor/alt/state` | Publish (retained) | `ON` / `OFF` |
| `focusrite/scarlett/monitor/alt/set` | Subscribe | `ON` / `OFF` / `TOGGLE` |
| `focusrite/scarlett/monitor/profile/state` | Publish (retained) | Active profile label (e.g. `Desktop 2.1`) |
| `focusrite/scarlett/monitor/volume/state` | Publish (retained) | Monitor gain in dB (e.g. `-25`) |
| `focusrite/scarlett/monitor/volume/set` | Subscribe | Numeric dB within hardware range (`-127`..`0`) |
| `focusrite/scarlett/monitor/mute/state` | Publish (retained) | `ON` / `OFF` |
| `focusrite/scarlett/monitor/mute/set` | Subscribe | `ON` / `OFF` / `TOGGLE` |
| `focusrite/scarlett/monitor/dim/state` | Publish (retained) | `ON` / `OFF` |
| `focusrite/scarlett/monitor/dim/set` | Subscribe | `ON` / `OFF` / `TOGGLE` |

> **Volume Safety Limit:** When `safety.enabled` and `safety.applyToMqtt` are enabled (default: `-10 dB`), both incoming `monitor/volume/set` commands and the Home Assistant Discovery `number` slider `max` value are capped/enforced at `safety.maxMonitorGainDb` so accidental full-scale (`0 dB`) commands cannot blast your monitors.

> **Hardware-Confirmed Reporting:** A command received on any `.../set` topic is NEVER echoed to `.../state` until the Scarlett hardware confirms the change via AES70 readback.

## Home Assistant MQTT Discovery & Apple HomeKit / Siri

When `mqtt.discoveryEnabled` is `true`, the service automatically publishes Home Assistant MQTT Discovery configs under `<discoveryPrefix>` (default `homeassistant`):

- `switch.<node>_monitor_alt` — **ALT Monitor Group** (`switch` domain)
- `sensor.<node>_monitor_profile` — **Active Monitor Profile** (`sensor` domain)
- `number.<node>_monitor_volume` — **Monitor Volume** (`number` domain, dB slider)
- `switch.<node>_monitor_mute` — **Monitor Mute**
- `switch.<node>_monitor_dim` — **Monitor Dim**

### Exposing ALT to Siri via Home Assistant HomeKit Bridge

1. In Home Assistant, open **Settings → Devices & Services → HomeKit Bridge** (or configure `homekit:` in `configuration.yaml`).
2. Include the `switch` domain (or specifically `switch.focusrite_<serial>_monitor_alt`).
3. In the Apple Home app, rename the switch to whatever phrase you prefer (e.g., *"Studio ALT"* or *"Desktop Monitors"*).
4. Ask Siri: *"Hey Siri, turn on Studio ALT"* — Home Assistant publishes `ON` to `focusrite/scarlett/monitor/alt/set`, the Windows service switches the Scarlett via AES70, verifies readback, and confirms state back to Home Assistant and HomeKit.
