#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>
#include <process.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../common/phonelink_shm.h"

#ifndef PW_RENDERFULLCONTENT
#define PW_RENDERFULLCONTENT 0x00000002
#endif

struct ShmChannel {
    HANDLE hMap = NULL;
    PhoneLinkShmHeader* hdr = NULL;
    uint8_t* pixels = NULL;
    CRITICAL_SECTION cs;
    bool initialized = false;
};

static ShmChannel g_channels[4]; /* 0=Screen, 1=Camera, 2=Front, 3=Rear */
static volatile LONG g_running = 1;
static volatile LONG g_captureScreen = 0;
static volatile DWORD g_screenTargetPid = 0;
static volatile int g_screenTargetFps = 30;

static const wchar_t* CHANNEL_NAMES[4] = {
    PHONELINK_SHM_SCREEN,
    PHONELINK_SHM_CAMERA,
    PHONELINK_SHM_FRONT_CAMERA,
    PHONELINK_SHM_REAR_CAMERA
};

static uint64_t GetTimeNs() {
    static LARGE_INTEGER freq = {};
    if (freq.QuadPart == 0) QueryPerformanceFrequency(&freq);
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    return (uint64_t)((now.QuadPart * 1000000000ULL) / (uint64_t)freq.QuadPart);
}

static bool InitShmChannel(int idx) {
    ShmChannel& ch = g_channels[idx];
    if (ch.initialized) return true;
    InitializeCriticalSection(&ch.cs);

    SECURITY_DESCRIPTOR sd;
    InitializeSecurityDescriptor(&sd, SECURITY_DESCRIPTOR_REVISION);
    SetSecurityDescriptorDacl(&sd, TRUE, NULL, FALSE);
    SECURITY_ATTRIBUTES sa = { sizeof(SECURITY_ATTRIBUTES), &sd, FALSE };

    ch.hMap = CreateFileMappingW(
        INVALID_HANDLE_VALUE, &sa, PAGE_READWRITE,
        0, (DWORD)PHONELINK_SHM_TOTAL_SIZE, CHANNEL_NAMES[idx]
    );
    if (!ch.hMap) return false;
    void* view = MapViewOfFile(ch.hMap, FILE_MAP_ALL_ACCESS, 0, 0, PHONELINK_SHM_TOTAL_SIZE);
    if (!view) {
        CloseHandle(ch.hMap);
        ch.hMap = NULL;
        return false;
    }
    ch.hdr = (PhoneLinkShmHeader*)view;
    ch.pixels = (uint8_t*)view + sizeof(PhoneLinkShmHeader);
    memset(ch.hdr, 0, sizeof(PhoneLinkShmHeader));
    ch.hdr->magic = PHONELINK_SHM_MAGIC;
    ch.hdr->version = PHONELINK_SHM_VERSION;
    ch.initialized = true;
    return true;
}

static void WriteFrameToChannel(int idx, const uint8_t* data, uint32_t w, uint32_t h, uint32_t fps, uint32_t format) {
    if (idx < 0 || idx > 3) return;
    if (w == 0 || h == 0 || w > PHONELINK_MAX_WIDTH || h > PHONELINK_MAX_HEIGHT) return;
    ShmChannel& ch = g_channels[idx];
    if (!ch.initialized) return;

    EnterCriticalSection(&ch.cs);
    uint64_t seq = ch.hdr->frame_seq;
    ch.hdr->frame_seq = seq + 1; /* odd = writing */
    MemoryBarrier();

    ch.hdr->magic = PHONELINK_SHM_MAGIC;
    ch.hdr->version = PHONELINK_SHM_VERSION;
    ch.hdr->width = w;
    ch.hdr->height = h;
    ch.hdr->stride = w * 4;
    ch.hdr->fps_num = fps > 0 ? fps : 30;
    ch.hdr->fps_den = 1;
    ch.hdr->timestamp_ns = GetTimeNs();
    ch.hdr->active = 1;

    size_t totalPixels = (size_t)w * (size_t)h;
    if (format == 0) {
        /* BGRA32 direct copy */
        memcpy(ch.pixels, data, totalPixels * 4);
    } else {
        /* RGBA32 -> BGRA32 */
        const uint8_t* src = data;
        uint8_t* dst = ch.pixels;
        for (size_t i = 0; i < totalPixels; i++) {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
            dst[3] = src[3];
            src += 4;
            dst += 4;
        }
    }

    MemoryBarrier();
    ch.hdr->frame_seq = seq + 2; /* even = ready */
    LeaveCriticalSection(&ch.cs);
}

static void DeactivateChannel(int idx) {
    if (idx < 0 || idx > 3) return;
    ShmChannel& ch = g_channels[idx];
    if (!ch.initialized) return;
    EnterCriticalSection(&ch.cs);
    ch.hdr->active = 0;
    LeaveCriticalSection(&ch.cs);
}

/* Find scrcpy.exe windows for screen and camera capture */
struct FindWinCtx {
    DWORD targetPid;
    HWND screenHwnd;
    HWND cameraHwnd;
    bool cameraIsFront;
};

static bool IsPidScrcpy(DWORD pid) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return false;
    PROCESSENTRY32W pe = {};
    pe.dwSize = sizeof(pe);
    bool match = false;
    if (Process32FirstW(snap, &pe)) {
        do {
            if (pe.th32ProcessID == pid) {
                if (_wcsicmp(pe.szExeFile, L"scrcpy.exe") == 0) match = true;
                break;
            }
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    return match;
}

static BOOL CALLBACK EnumWinProc(HWND hwnd, LPARAM lParam) {
    FindWinCtx* ctx = (FindWinCtx*)lParam;
    if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return TRUE;

    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (ctx->targetPid != 0) {
        if (pid != ctx->targetPid) return TRUE;
    } else {
        if (!IsPidScrcpy(pid)) return TRUE;
    }

    RECT rc = {};
    GetClientRect(hwnd, &rc);
    if (rc.right - rc.left >= 100 && rc.bottom - rc.top >= 100) {
        wchar_t title[128] = {};
        GetWindowTextW(hwnd, title, 128);
        if (wcsncmp(title, L"PhoneLink Camera", 16) == 0) {
            ctx->cameraHwnd = hwnd;
            ctx->cameraIsFront = (wcsstr(title, L"front") != NULL);
        } else if (!ctx->screenHwnd) {
            ctx->screenHwnd = hwnd;
        }
    }
    return TRUE;
}

static void CaptureWindowToChannel(HWND hwnd, int channel, uint8_t* buf, int fps) {
    RECT rc = {};
    GetClientRect(hwnd, &rc);
    uint32_t w = (uint32_t)(rc.right - rc.left);
    uint32_t h = (uint32_t)(rc.bottom - rc.top);
    if (w < 64 || h < 64 || w > PHONELINK_MAX_WIDTH || h > PHONELINK_MAX_HEIGHT) return;

    HDC hdcWin = GetDC(hwnd);
    HDC hdcMem = CreateCompatibleDC(hdcWin);
    HBITMAP hBmp = CreateCompatibleBitmap(hdcWin, (int)w, (int)h);
    HGDIOBJ oldObj = SelectObject(hdcMem, hBmp);

    BOOL ok = PrintWindow(hwnd, hdcMem, PW_RENDERFULLCONTENT);
    if (!ok) {
        ok = BitBlt(hdcMem, 0, 0, (int)w, (int)h, hdcWin, 0, 0, SRCCOPY);
    }

    if (ok) {
        BITMAPINFO bmi = {};
        bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        bmi.bmiHeader.biWidth = (LONG)w;
        bmi.bmiHeader.biHeight = -(LONG)h; /* top-down */
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;
        if (GetDIBits(hdcMem, hBmp, 0, h, buf, &bmi, DIB_RGB_COLORS)) {
            WriteFrameToChannel(channel, buf, w, h, (uint32_t)fps, 0);
        }
    }

    SelectObject(hdcMem, oldObj);
    DeleteObject(hBmp);
    DeleteDC(hdcMem);
    ReleaseDC(hwnd, hdcWin);
}

static unsigned __stdcall ScreenCaptureThread(void*) {
    uint8_t* buf = (uint8_t*)malloc(PHONELINK_MAX_PIXELS);
    if (!buf) return 0;

    while (InterlockedCompareExchange(&g_running, 1, 1) == 1) {
        bool doScreen = (InterlockedCompareExchange(&g_captureScreen, 1, 1) == 1);
        FindWinCtx ctx = { (DWORD)g_screenTargetPid, NULL, NULL, false };
        EnumWindows(EnumWinProc, (LPARAM)&ctx);

        if (doScreen && ctx.screenHwnd) {
            CaptureWindowToChannel(ctx.screenHwnd, 0, buf, g_screenTargetFps);
        } else if (!doScreen) {
            DeactivateChannel(0);
        }

        if (ctx.cameraHwnd) {
            int subCh = ctx.cameraIsFront ? 2 : 3;
            CaptureWindowToChannel(ctx.cameraHwnd, subCh, buf, g_screenTargetFps);
            CaptureWindowToChannel(ctx.cameraHwnd, 1, buf, g_screenTargetFps);
        }

        if (!ctx.screenHwnd && !ctx.cameraHwnd) {
            Sleep(100);
            continue;
        }

        int delayMs = g_screenTargetFps >= 60 ? 16 : 33;
        Sleep(delayMs);
    }

    free(buf);
    return 0;
}

static bool ReadExact(HANDLE hPipe, void* dst, DWORD bytes) {
    uint8_t* p = (uint8_t*)dst;
    DWORD remaining = bytes;
    while (remaining > 0) {
        DWORD read = 0;
        if (!ReadFile(hPipe, p, remaining, &read, NULL) || read == 0) {
            return false;
        }
        p += read;
        remaining -= read;
    }
    return true;
}

static unsigned __stdcall PipeServerThread(void*) {
    uint8_t* pktBuf = (uint8_t*)malloc(PHONELINK_MAX_PIXELS);
    if (!pktBuf) return 0;

    while (InterlockedCompareExchange(&g_running, 1, 1) == 1) {
        HANDLE hPipe = CreateNamedPipeW(
            PHONELINK_PIPE_NAME,
            PIPE_ACCESS_INBOUND,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            4,
            0,
            1024 * 1024 * 8,
            0,
            NULL
        );
        if (hPipe == INVALID_HANDLE_VALUE) {
            Sleep(200);
            continue;
        }

        BOOL connected = ConnectNamedPipe(hPipe, NULL) ? TRUE : (GetLastError() == ERROR_PIPE_CONNECTED);
        if (connected) {
            PhoneLinkPipePacket pkt;
            while (InterlockedCompareExchange(&g_running, 1, 1) == 1 && ReadExact(hPipe, &pkt, sizeof(pkt))) {
                if (pkt.magic != PHONELINK_SHM_MAGIC || pkt.data_bytes > PHONELINK_MAX_PIXELS) {
                    break;
                }
                if (pkt.data_bytes > 0) {
                    if (!ReadExact(hPipe, pktBuf, pkt.data_bytes)) break;
                    WriteFrameToChannel((int)pkt.channel, pktBuf, pkt.width, pkt.height, pkt.fps, pkt.format);
                    /* Mirror Front/Rear into unified PhoneLink Camera channel as well */
                    if (pkt.channel == 2 || pkt.channel == 3) {
                        WriteFrameToChannel(1, pktBuf, pkt.width, pkt.height, pkt.fps, pkt.format);
                    }
                } else {
                    /* 0-byte packet = deactivate channel */
                    DeactivateChannel((int)pkt.channel);
                }
            }
        }

        DisconnectNamedPipe(hPipe);
        CloseHandle(hPipe);
    }

    free(pktBuf);
    return 0;
}

int wmain(int argc, wchar_t* argv[]) {
    for (int i = 0; i < 4; i++) {
        if (!InitShmChannel(i)) {
            fprintf(stderr, "Failed to initialize shared memory channel %d\n", i);
            return 1;
        }
    }

    for (int i = 1; i < argc; i++) {
        if (wcscmp(argv[i], L"--screen") == 0) {
            g_captureScreen = 1;
        } else if (wcscmp(argv[i], L"--screen-pid") == 0 && i + 1 < argc) {
            g_screenTargetPid = (DWORD)_wtoi(argv[++i]);
            g_captureScreen = 1;
        } else if (wcscmp(argv[i], L"--fps") == 0 && i + 1 < argc) {
            g_screenTargetFps = _wtoi(argv[++i]);
        }
    }

    HANDLE tPipe = (HANDLE)_beginthreadex(NULL, 0, PipeServerThread, NULL, 0, NULL);
    HANDLE tScreen = (HANDLE)_beginthreadex(NULL, 0, ScreenCaptureThread, NULL, 0, NULL);

    /* Wait for stdin EOF (when Electron parent closes/exits, bridge exits cleanly) */
    char tmp[64];
    while (fgets(tmp, sizeof(tmp), stdin) != NULL) {
        if (strncmp(tmp, "screen_on", 9) == 0) {
            InterlockedExchange(&g_captureScreen, 1);
        } else if (strncmp(tmp, "screen_off", 10) == 0) {
            InterlockedExchange(&g_captureScreen, 0);
        } else if (strncmp(tmp, "quit", 4) == 0) {
            break;
        }
    }

    InterlockedExchange(&g_running, 0);
    if (tScreen) { WaitForSingleObject(tScreen, 2000); CloseHandle(tScreen); }
    /* Cancel blocking pipe if needed */
    HANDLE wake = CreateFileW(PHONELINK_PIPE_NAME, GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL);
    if (wake != INVALID_HANDLE_VALUE) CloseHandle(wake);
    if (tPipe) { WaitForSingleObject(tPipe, 2000); CloseHandle(tPipe); }

    for (int i = 0; i < 4; i++) {
        DeactivateChannel(i);
        if (g_channels[i].hdr) UnmapViewOfFile(g_channels[i].hdr);
        if (g_channels[i].hMap) CloseHandle(g_channels[i].hMap);
        if (g_channels[i].initialized) DeleteCriticalSection(&g_channels[i].cs);
    }
    return 0;
}
