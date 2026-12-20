# Bundled scrcpy and ADB

The optional bundles ship the unmodified Genymobile scrcpy v5.0.1 archive contents for each platform. CastTrellis launches ADB and scrcpy as separate processes. The original scrcpy license accompanies the tools.

| Component | Exact upstream source or release | License |
| --- | --- | --- |
| scrcpy 5.0.1 client and Android server | [Source and Windows build scripts](https://github.com/Genymobile/scrcpy/tree/v5.0.1) | Apache-2.0 |
| ADB and Windows USB libraries from Platform-Tools 37.0.1 | [Android Open Source Project ADB](https://android.googlesource.com/platform/packages/modules/adb/) and [upstream package provenance](https://github.com/Genymobile/scrcpy/blob/v5.0.1/app/deps/adb_windows.sh) | See upstream component notices |
| FFmpeg 9.0.2 | [Source](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz) and [build configuration](https://github.com/Genymobile/scrcpy/blob/v5.0.1/app/deps/ffmpeg.sh) | LGPL-2.1-or-later |
| dav1d 1.5.4, linked into the FFmpeg libraries | [Source](https://downloads.videolan.org/pub/videolan/dav1d/1.5.4/dav1d-1.5.4.tar.xz) and [build configuration](https://github.com/Genymobile/scrcpy/blob/v5.0.1/app/deps/dav1d.sh) | BSD-2-Clause |
| SDL 3.4.18 | [Source](https://github.com/libsdl-org/SDL/archive/refs/tags/release-3.4.18.tar.gz) and [build configuration](https://github.com/Genymobile/scrcpy/blob/v5.0.1/app/deps/sdl.sh) | Zlib |
| libusb 1.0.30 | [Source](https://github.com/libusb/libusb/archive/refs/tags/v1.0.30.tar.gz) and [build configuration](https://github.com/Genymobile/scrcpy/blob/v5.0.1/app/deps/libusb.sh) | LGPL-2.1-or-later |

The Windows FFmpeg and libusb shared libraries can be replaced with compatible builds. For the static macOS and Linux distributions, the corresponding build scripts and dependency sources are linked above. The binaries are in the [official scrcpy release](https://github.com/Genymobile/scrcpy/releases/tag/v5.0.1).
