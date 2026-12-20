# Security Policy

## Security Design

- **Localhost-Only by Default:** The REST API binds strictly to `127.0.0.1` by default. Binding to any non-loopback host is rejected by configuration validation unless an `api.accessToken` of at least 32 characters is configured and verified via `crypto.timingSafeEqual`.
- **Authenticated Local IPC:** Communication between the background service and `FocusriteTray.exe` is strictly loopback-only (`127.0.0.1`) and authenticated via a 256-bit random token stored with restricted file ACLs.
- **Private Key Protection:** The X25519 client identity (`client-key.json`) is stored locally with restricted NTFS/POSIX permissions, never logged, never returned via API/IPC, and never committed to source control.
- **Server Identity Pinning:** Unexpected changes to Focusrite Control 2's advertised server public key halt automatic connection in `PAIRING_REQUIRED` until explicitly authorized by the user.
- **Hardware Safety Guards:**
  - Enabling +48V phantom power always requires explicit confirmation (`confirmPhantomPower: true` in REST/IPC and a confirmation dialog in the UI).
  - Configurable maximum volume safety limits protect speakers and headphones from accidental loud API, MQTT, or shortcut commands.
  - Windows Firewall settings and official Focusrite audio drivers are never modified.

## Reporting a Vulnerability

If you discover a security issue, please open a private security advisory on GitHub or contact the maintainer directly rather than posting exploit details publicly.
