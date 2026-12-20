# REST API v1 Reference

Default base URL: `http://127.0.0.1:41780`

## Authentication

- When bound to `127.0.0.1` with no `api.accessToken`, local requests are permitted without a header.
- When `api.accessToken` is set (mandatory with >= 32 characters for any non-localhost bind), include:
  ```http
  Authorization: Bearer <your-access-token>
  ```

## Endpoints

### Health, Device & State
- `GET /api/v1/health` — Service uptime, 9-state FSM status, FC2 status, API/MQTT/Agent status, last communication timestamp.
- `GET /api/v1/device` — Product name, serial, firmware, active monitor group, capability flags, honest `available: false` markers for unexposed fields (`sampleRate`, `clockSource`, `clockSync`).
- `GET /api/v1/state` — Full current state (monitor, headphones, 8 analogue preamps, outputs, mixes).

### Monitor Profiles & Master Monitor
- `GET /api/v1/monitor/alt` — Current ALT status (`connected`, `alt`, `position`, `profileKey`, `profile`).
- `PUT /api/v1/monitor/alt` — Body: `{ "enabled": true }` (hardware-verified readback).
- `POST /api/v1/monitor/alt/toggle` — Toggles between MAIN (0) and ALT (1).
- `GET /api/v1/monitor/profiles` — Returns configured MAIN/ALT profile labels.
- `PUT /api/v1/monitor/profiles` — Body:
  ```json
  {
    "main": { "position": 0, "name": "Desktop 2.1" },
    "alt": { "position": 1, "name": "Desktop 2.0" }
  }
  ```
- `GET /api/v1/monitor/limits` — Returns configured volume safety limits (`enabled`, `maxMonitorGainDb`, `maxHeadphoneGainDb`, `maxOutputGainDb`, `applyToApi`, `applyToMqtt`, `applyToTray`, `behavior`).
- `PUT /api/v1/monitor/limits` — Update volume safety limits (e.g., `{ "enabled": true, "maxMonitorGainDb": -10, "behavior": "reject" }`). Requests exceeding the limit return HTTP `400` (`VOLUME_LIMIT_EXCEEDED`) in `reject` mode or cap softly in `clamp` mode.
- `PUT /api/v1/monitor/gain` — Body: `{ "gain": -24 }` or `{ "delta": 2 }`.
- `PUT /api/v1/monitor/mute` — Body: `{ "muted": true }`.
- `POST /api/v1/monitor/mute/toggle`
- `PUT /api/v1/monitor/dim` — Body: `{ "dim": true }`.
- `POST /api/v1/monitor/dim/toggle`

### Headphones, Inputs, Outputs & Mixes
- `GET /api/v1/headphones`
- `PUT /api/v1/headphones/:id/gain` — e.g. `headphones-1` or `headphones-2`, body `{ "gain": -30 }`.
- `GET /api/v1/inputs` — All 8 analogue preamps (`?refresh=1` to force live poll).
- `PATCH /api/v1/inputs/:index` — Update `gain`, `airOn`, `airMode`, `safe`, `instrument`, `customName`, or `phantomPower`.
  > Enabling `phantomPower: true` requires `"confirmPhantomPower": true` in the request body; otherwise returns HTTP `409 Conflict`.
- `GET /api/v1/outputs`
- `PUT /api/v1/outputs/:index/gain` — Body: `{ "gain": -20 }`.
- `GET /api/v1/mixes`
- `PATCH /api/v1/mixes/:index` — Body: `{ "gain": 0, "mute": false }`.
- `PATCH /api/v1/mixes/:index/channels/:channelIndex` — Body: `{ "gain": -6, "pan": 0, "mute": false, "solo": false }`.

### Configuration & Diagnostics
- `GET /api/v1/config` — Returns redacted configuration (never exposes secrets).
- `PATCH /api/v1/config` — Validates and atomically persists partial config updates.
- `GET /api/v1/diagnostics` — Full diagnostic bundle (health, FC2 discovery info, FSM history, recent sanitized logs).
- `POST /api/v1/reconnect` — Triggers immediate reconnection.
- `POST /api/v1/rediscover` — Clears capability cache and runs full AES70 `GetMembers()` discovery.
