import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const FOCUSRITE_VENDOR_HEX = '1235';

async function runPowerShell(script, timeoutMs = 4500) {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: timeoutMs, windowsHide: true },
  );
  return stdout.trim();
}

export async function probeWindowsHardwareAndFc2() {
  if (process.platform !== 'win32') {
    return {
      supported: false,
      scarlettConnected: null,
      scarlettDevices: [],
      fc2Running: null,
      fc2Processes: [],
      listeningPorts: [],
    };
  }

  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$devs = @(Get-CimInstance Win32_PnPEntity | Where-Object {
  ($_.PNPDeviceID -match 'VID_${FOCUSRITE_VENDOR_HEX}' -and $_.Status -eq 'OK') -or
  ($_.Name -match 'Scarlett' -and $_.Status -eq 'OK')
} | Select-Object Name, PNPDeviceID, Status, PNPClass)

$procs = @(Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq 'Focusrite Control 2.exe'
} | Select-Object ProcessId, SessionId, ExecutablePath)

$pids = @($procs | ForEach-Object { $_.ProcessId })
$ports = @()
if ($pids.Count -gt 0) {
  $ports = @(Get-NetTCPConnection -State Listen | Where-Object { $pids -contains $_.OwningProcess } | Select-Object -ExpandProperty LocalPort | Sort-Object -Unique)
}

[PSCustomObject]@{
  scarlettDevices = $devs
  fc2Processes = $procs
  listeningPorts = $ports
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

  try {
    const raw = await runPowerShell(script, 5000);
    if (!raw) {
      return {
        supported: true,
        scarlettConnected: false,
        scarlettDevices: [],
        fc2Running: false,
        fc2Processes: [],
        listeningPorts: [],
      };
    }
    const parsed = JSON.parse(raw);
    const scarlettDevices = Array.isArray(parsed.scarlettDevices)
      ? parsed.scarlettDevices
      : (parsed.scarlettDevices ? [parsed.scarlettDevices] : []);
    const fc2Processes = Array.isArray(parsed.fc2Processes)
      ? parsed.fc2Processes
      : (parsed.fc2Processes ? [parsed.fc2Processes] : []);
    const listeningPorts = (Array.isArray(parsed.listeningPorts)
      ? parsed.listeningPorts
      : (parsed.listeningPorts ? [parsed.listeningPorts] : []))
      .map(Number)
      .filter((p) => Number.isInteger(p) && p > 0)
      .sort((a, b) => a - b);

    return {
      supported: true,
      scarlettConnected: scarlettDevices.length > 0,
      scarlettDevices: scarlettDevices.map((d) => ({
        name: d.Name,
        instanceId: d.PNPDeviceID,
        status: d.Status,
        class: d.PNPClass,
      })),
      fc2Running: fc2Processes.length > 0,
      fc2Processes: fc2Processes.map((p) => ({
        pid: Number(p.ProcessId),
        sessionId: Number(p.SessionId),
        executablePath: p.ExecutablePath,
      })),
      listeningPorts,
    };
  } catch (error) {
    return {
      supported: true,
      scarlettConnected: null,
      scarlettDevices: [],
      fc2Running: null,
      fc2Processes: [],
      listeningPorts: [],
      probeError: error.message,
    };
  }
}

export async function discoverFc2LocalPortsFallback() {
  const probe = await probeWindowsHardwareAndFc2();
  if (!probe.fc2Running || probe.listeningPorts.length === 0) {
    return null;
  }
  const ports = probe.listeningPorts;
  return {
    host: '127.0.0.1',
    securePort: ports[0],
    onboardingPort: ports[1] ?? ports[0] + 1,
    ports,
    isLocal: true,
    source: 'local-process-ports',
  };
}
