# CastTrellis

A modern Windows 10/11 desktop application built with **Electron**, **React**, **TypeScript**, **Vite**, and **Tailwind CSS** that simplifies Android Wireless Debugging (`adb`) and screen mirroring (`scrcpy`).

Developed by [CRSIE](https://crsie.com/). CastTrellis uses [Genymobile scrcpy](https://github.com/Genymobile/scrcpy) for screen mirroring and Direct Camera.

## Features

- **Automatic Device Discovery**:
  - Reads connected, offline, and unauthorized devices via `adb devices -l`.
  - Discovers Android 11+ Wireless Debugging and pairing services via `adb mdns services`.
  - Scans active local IPv4 subnets on configurable TCP ports with bounded concurrency and short timeouts.
- **Wireless Pairing (`adb pair`)**:
  - Dedicated **Pair Device** view with IP address, pairing port, and 6-digit pairing code inputs.
  - Pairing codes are never stored or written to logs (redacted automatically).
- **Wireless Connection (`adb connect`)**:
  - Enforces separation between pairing port and connection port.
  - Verifies connection state via `adb devices -l` and persists saved devices for one-click reconnection.
  - Background auto-reconnection for dropped wireless devices (configurable in Settings).
- **Screen Mirroring**:
  - Auto-detects `adb.exe` and `scrcpy.exe` from the parent/app folder, `PATH`, or Android SDK, or lets you browse for them in Settings.
  - Supports fullscreen, max resolution, video bitrate, max FPS, MP4 screen recording, stay-awake, turn-screen-off, always-on-top, and multi-device selection (`-s DEVICE_SERIAL`).
- **Connection Diagnostics & History**:
  - Detects missing binaries, ADB server down, offline/unauthorized devices, Wi-Fi subnet mismatches, pairing failures, and timeouts.
  - One-click repair actions: Restart ADB, Disconnect All, Clear ADB Server State (preserving keys unless explicitly confirmed).

## Security & Process Architecture

- All `adb` and `scrcpy` commands run exclusively in the Electron main process using `child_process.execFile` and `child_process.spawn` with `shell: false` and strict input validation (`isValidIPv4`, `isValidPort`, `isValidPairingCode`, `isValidSerial`).
- Renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`, communicating only through typed `contextBridge` IPC channels in `electron/preload.ts`.

## Development & Build

```powershell
cd wireless-debug-connect
npm install
npm run typecheck
npm run build
```

To run in development mode:

```powershell
npm run dev
```

To package the Windows x64 portable executable and NSIS installer:

```powershell
npm run package:win
```

Output binaries are generated in `wireless-debug-connect/release/`.
