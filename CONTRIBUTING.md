# Contributing

Contributions, bug reports, and device compatibility reports for other Focusrite Control 2 interfaces are very welcome!

## Development Setup

1. Clone the repository and install Node.js dependencies:
   ```powershell
   npm install
   ```
2. Run the automated test suite (no hardware required):
   ```powershell
   npm test
   ```
3. Build the `.NET 8` WPF Tray Companion:
   ```powershell
   .\scripts\build-tray.ps1
   ```

## Guidelines

- Keep hardware-free unit and integration tests passing (`npm test`) for all changes.
- Never commit private keys, serial numbers, tokens, or personal configuration files.
- Never add automatic startup writes that alter preamp gains, 48V phantom power, or audio routing.
- Mark unsupported AES70 attributes explicitly as `{ available: false }` rather than returning fabricated defaults.
