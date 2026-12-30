# CastTrellis

CastTrellis by [CRSIE](https://crsie.com/) pairs Android phones with Windows, mirrors and records the screen, and sends phone camera video to OBS Studio.

**[Download the Windows x64 setup EXE](https://github.com/crsietech/casttrellis/releases/download/v1.0.6/CastTrellis-1.0.6-Windows-x64-Setup.exe)** · [All releases](https://github.com/crsietech/casttrellis/releases)

## Screenshots

| Dashboard | Pair & Connect Device |
| --- | --- |
| [![Dashboard showing device discovery, ADB and scrcpy status](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png) | [![Wireless pairing and connection forms with the six-digit code option selected](docs/screenshots/pair-device.png)](docs/screenshots/pair-device.png) |
| **Screen Mirroring** | **Camera Streaming** |
| [![Screen resolution, bitrate, frame rate and recording options](docs/screenshots/screen-mirroring.png)](docs/screenshots/screen-mirroring.png) | [![Camera selection, streaming settings and preview](docs/screenshots/camera-streaming.png)](docs/screenshots/camera-streaming.png) |

## Install on Windows

1. On Windows 10 or 11 (64-bit), download and run the setup EXE. It installs CastTrellis for your Windows user and opens the app. The setup EXE is unsigned, so Windows may show a publisher warning.
2. If you downloaded a bundled build, CastTrellis detects ADB and scrcpy automatically. The tools are available offline after installation.
3. If your build requires external tools, extract the [official scrcpy Windows x64 ZIP](https://github.com/Genymobile/scrcpy/releases). If detection fails, select both executables in CastTrellis **Settings** and save.

For a portable copy, download the [Windows x64 ZIP](https://github.com/crsietech/casttrellis/releases/download/v1.0.6/CastTrellis-1.0.6-Windows-x64-CRSIE.zip), extract the entire archive, and open `CastTrellis.exe` from the extracted folder.

## Uninstall on Windows

In CastTrellis, go to **Settings → Uninstall CastTrellis → Open Windows uninstall settings**. Close CastTrellis, find it in the Windows app list, and select **Uninstall**. Opening the list alone leaves the app installed.

For portable copies, follow the file removal instructions below.

## macOS and Linux builds

Download the package for your computer under [CastTrellis v1.0.6 release assets](https://github.com/crsietech/casttrellis/releases/tag/v1.0.6).

- **macOS Apple Silicon:** Extract the arm64 ZIP and open CastTrellis.
- **macOS Intel:** Extract the x64 ZIP and open CastTrellis.
- **Linux x64:** Make the AppImage executable and run it.

These builds include platform-specific versions of ADB and scrcpy. The OBS native plugin and virtual camera require Windows.

The [desktop builds workflow](https://github.com/crsietech/casttrellis/actions/workflows/desktop-builds.yml) builds and checks the packages on each host. The unsigned macOS ZIPs for v1.0.6 were [cross-packaged on Linux](https://github.com/crsietech/casttrellis/actions/runs/52769146877). Archive checks verified architecture and executable permissions. Native macOS launch testing is still needed. On Linux, your distribution may require Android USB device rules to grant ADB access to the phone.

## Remove a portable or downloaded app

In **Settings → Uninstall CastTrellis**, show the app in your file manager, then quit CastTrellis. On macOS, move CastTrellis.app to the Trash. On Linux, delete the AppImage. On Windows, delete the portable EXE or extracted app folder after saving any recordings from it.

## Pair and connect your phone

1. Connect the PC and phone to the same local network. Wireless debugging requires Android 11 or newer.
2. On your phone, enable **Developer options**. On most phones, tap **Build number** seven times in **Settings → About phone**. Then open **Developer options → Wireless debugging** and turn it on.
3. In CastTrellis, open **Pair Device**. On your phone, choose **Pair device with pairing code**. Enter the IP address, pairing port, and six-digit code shown in the phone's popup. Click **Pair Device**.
4. Close the pairing popup on your phone. Read **IP address & port** on the main **Wireless debugging** screen. Enter that port in the connection step and connect. The pairing popup and the main screen provide separate port values.
5. Confirm the phone appears in **Connected Devices**. For USB, enable **USB debugging**, connect a data cable, unlock your phone, and approve the debugging prompt. CastTrellis updates **Connected Devices** automatically after a USB change.

## Mirror, record, or stream

| What you want to do | Where to start |
| --- | --- |
| Mirror the Android screen | Open **Screen Mirroring**, select your phone, and start mirroring. Set resolution, bitrate, or FPS before starting if needed. |
| Record the screen | Enable MP4 recording in **Screen Mirroring** before starting. Find saved files under **Recordings**. |
| Stream the front or rear camera | Open **Camera Streaming → Direct Camera**, choose the connected phone and camera, then click **Start Camera Stream**. Direct Camera requires Android 12 or newer and a scrcpy build with camera support. |
| Use the phone browser as a camera | Select **Browser WebRTC**, click **Start Local WebRTC Receiver**, then use **1-Click Open Camera on Phone**. Grant camera access on the phone and keep the browser open in the foreground. |
| Send video to OBS Studio | In CastTrellis, open **OBS Studio** and install the native plugin. Start mirroring or camera streaming, then click **Start OBS Output**. Restart OBS if it was open and add **PhoneLink Screen** or **PhoneLink Camera** under **Sources**. For the virtual camera, use **Register Virtual Camera**, then add **Video Capture Device → PhoneLink Camera** in OBS. |

## Troubleshooting

- **Device is offline or missing.** Check that wireless debugging is on and both devices are on the same network. Recheck the connection port after a Wi-Fi change. For USB, unlock the phone and look for the debugging authorization prompt.
- **Rear camera fails in Direct Camera.** Try a lower resolution or FPS, test the front camera, then try **Browser WebRTC** if the rear camera still fails. Camera support varies by phone and Android build.
- **Camera freezes when you lock the phone.** Browser camera capture may pause when the browser is backgrounded or the phone locks. Keep the phone unlocked for Browser WebRTC. For screen-off streaming, test Direct Camera on your device, since phone firmware determines what works.
- **OBS source is blank.** Confirm the preview works in CastTrellis, click **Start OBS Output**, and restart OBS after installing the plugin.

## Build from source

CastTrellis uses Electron, React, TypeScript, and Vite. With Node.js and npm installed, run these commands from the repository root.

```powershell
npm ci
npm run typecheck
npm run build
npm run dev
```

Run `npm run package:win` to build Windows x64 packages into `release/`. The packaging configuration uses the native OBS, virtual-camera, and bridge files listed in `package.json`.

Run `npm run package:win:bundled` to include ADB and scrcpy in the Windows x64 installer and portable executable. The build fetches and verifies the official scrcpy v5.0.1 Windows x64 ZIP, then writes to `release/bundled/`. To reuse an archive, set `CASTTRELLIS_SCRCPY_ARCHIVE` to its path before building. See [third-party notices and sources](THIRD-PARTY-SCRCPY.md).

Run `npm run package:desktop:bundled` on a supported macOS or Linux host to build for its platform and architecture.

CastTrellis uses [Genymobile scrcpy](https://github.com/Genymobile/scrcpy) for screen mirroring and Direct Camera. ADB, scrcpy, and OBS Studio are separate projects.

## Contact us

For support, feedback, or questions about CastTrellis, email [crsietech@gmail.com](mailto:crsietech@gmail.com) or visit [CRSIE](https://crsie.com/).
