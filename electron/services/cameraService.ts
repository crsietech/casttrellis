import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow } from 'electron';
import type {
  CameraErrorCode,
  CameraInfo,
  CameraStartResult,
  CameraStreamOptions,
  OperationResult,
} from '../../src/types/ipc';
import { isValidBitRate, isValidSerial } from '../utils/validation';
import { resolveBinary } from './binaryResolver';
import { addLog } from './logService';
import { getObsStatus, startObsOutput } from './obsService';
import { addHistoryEntry, loadSettings } from './storage';

const execFileAsync = promisify(execFile);
const activeCameraProcesses = new Map<string, ChildProcess>();
const cameraCache = new Map<string, CameraInfo[]>();

const RESOLUTION_MAP: Record<CameraStreamOptions['resolution'], { w: number; h: number; str: string }> = {
  '480p': { w: 640, h: 480, str: '640x480' },
  '720p': { w: 1280, h: 720, str: '1280x720' },
  '1080p': { w: 1920, h: 1080, str: '1920x1080' },
  '1440p': { w: 2560, h: 1440, str: '2560x1440' },
};

interface CameraCaptureConfig {
  size?: string;
  fps?: number;
  useOpenGlSurface?: boolean;
}

const FALLBACK_LADDER: Array<CameraCaptureConfig & { size: string }> = [
  { size: '1280x720', fps: 30 },
  { size: '1280x720', fps: 15 },
  { size: '640x480', fps: 30 },
  { size: '640x480', fps: 15 },
];

const REAR_FALLBACK_LADDER: typeof FALLBACK_LADDER = [
  { size: '1280x720' },
  { size: '1280x960' },
  { size: '1280x960', fps: 15 },
  { size: '640x480' },
];

export function getRunningCameraSerials(): Set<string> {
  return new Set(activeCameraProcesses.keys());
}

export function classifyScrcpyCameraError(stderr: string): CameraErrorCode {
  if (/permission denied|SecurityException|CAMERA_DISABLED|in use by another/i.test(stderr)) {
    return 'CAMERA_ACCESS_DENIED';
  }
  if (/unsupported.*size|invalid.*size/i.test(stderr)) {
    return 'UNSUPPORTED_RESOLUTION';
  }
  if (/unsupported.*fps|invalid.*fps/i.test(stderr)) {
    return 'UNSUPPORTED_FPS';
  }
  if (/Camera configuration error/i.test(stderr)) {
    return 'CAMERA_CONFIG_REJECTED';
  }
  if (/Could not open camera|Failed to open|Demuxer error/i.test(stderr)) {
    return 'CAMERA_INIT_FAILED';
  }
  return 'UNKNOWN';
}

export async function listDeviceCameras(serial: string): Promise<OperationResult<CameraInfo[]>> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.', data: [] };
  }

  const settings = loadSettings();
  const scrcpyPath = await resolveBinary('scrcpy', settings.scrcpyPath);
  if (!scrcpyPath) {
    return {
      ok: false,
      message: 'scrcpy.exe not found. Configure scrcpy path in Settings.',
      data: [],
    };
  }
  const adbPath = await resolveBinary('adb', settings.adbPath);
  const env = { ...process.env, ...(adbPath ? { ADB: adbPath } : {}) };

  try {
    const { stdout, stderr } = await execFileAsync(
      scrcpyPath,
      ['-s', serial, '--list-camera-sizes'],
      {
        cwd: path.dirname(scrcpyPath),
        env,
        windowsHide: true,
        timeout: 10000,
      }
    );
    const combined = `${stdout}\n${stderr}`;
    const cameras: CameraInfo[] = [];
    let currentCam: CameraInfo | null = null;

    for (const line of combined.split(/\r?\n/)) {
      const match = line.match(/--camera-id=([^\s]+)\s*\(([^)]+)\)/i);
      if (match) {
        const id = match[1].trim();
        const details = match[2];
        const lower = details.toLowerCase();
        const facing: CameraInfo['facing'] = lower.includes('front')
          ? 'front'
          : lower.includes('external')
            ? 'external'
            : 'back';

        const fpsMatch = details.match(/fps=\{([^}]+)\}/i);
        const supportedFps = fpsMatch
          ? fpsMatch[1]
              .split(',')
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isFinite(n) && n > 0)
              .sort((a, b) => a - b)
          : [];

        currentCam = { id, facing, sizes: [], supportedFps, rawLine: line.trim() };
        cameras.push(currentCam);
        continue;
      }

      const sizeMatch = line.match(/^\s*-\s*(\d+x\d+)\s*$/);
      if (sizeMatch && currentCam) {
        currentCam.sizes.push(sizeMatch[1]);
      }
    }

    if (cameras.length > 0) {
      cameraCache.set(serial, cameras);
    }

    return {
      ok: true,
      message:
        cameras.length > 0
          ? `Found ${cameras.length} camera(s) on ${serial}.`
          : 'No cameras detected. Direct Camera requires Android 12 or newer.',
      data: cameras,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to query device cameras.';
    return { ok: false, message: msg, data: [] };
  }
}

function trySpawnScrcpyCamera(
  serial: string,
  scrcpyPath: string,
  adbPath: string | null,
  options: CameraStreamOptions,
  { size: chosenSize, fps: chosenFps, useOpenGlSurface }: CameraCaptureConfig
): Promise<{ ok: boolean; errorCode?: CameraErrorCode; stderr?: string; timedOut?: boolean }> {
  const args: string[] = [
    '-s',
    serial,
    '--video-source=camera',
    `--window-title=PhoneLink Camera (${options.facing})`,
  ];

  if (options.cameraId) {
    args.push(`--camera-id=${options.cameraId}`);
  } else {
    args.push(`--camera-facing=${options.facing}`);
  }

  if (chosenSize) {
    args.push(`--camera-size=${chosenSize}`);
  }
  if (chosenFps) {
    args.push(`--camera-fps=${chosenFps}`);
  }
  if (useOpenGlSurface) {
    // Capture rotation adds an Android OpenGL surface. Counter-rotate preview and recording.
    args.push('--capture-orientation=180', '--orientation=180');
  }
  if (options.bitRate && isValidBitRate(options.bitRate)) {
    args.push(`--video-bit-rate=${options.bitRate}`);
  }
  if (options.audioEnabled) {
    args.push('--audio-source=mic');
  } else {
    args.push('--no-audio');
  }
  if (options.fullscreen) {
    args.push('--fullscreen');
  }

  if (options.recordEnabled) {
    const safeSerial = serial.replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir =
      options.recordPath && fs.existsSync(options.recordPath)
        ? options.recordPath
        : path.join(os.homedir(), 'Videos');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const outFile = path.join(dir, `camera-${safeSerial}-${timestamp}.mp4`);
    args.push('--record', outFile);
  }

  addLog('info', 'scrcpy', `Attempting scrcpy camera for ${serial}: ${args.join(' ')}`);

  return new Promise((resolve) => {
    const env = { ...process.env, ...(adbPath ? { ADB: adbPath } : {}) };
    const child = spawn(scrcpyPath, args, {
      cwd: path.dirname(scrcpyPath),
      env,
      shell: false,
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    activeCameraProcesses.set(serial, child);

    let output = '';
    let settled = false;
    let timedOut = false;
    const wireless = serial.includes(':') || serial.includes('._adb-tls-connect');
    const startupWindowMs = wireless ? 25_000 : options.facing === 'back' ? 5_000 : 2_600;

    const startupTimer = setTimeout(() => {
      if (wireless) {
        timedOut = true;
        child.kill();
        return;
      }
      settled = true;
      resolve({ ok: true });
    }, startupWindowMs);

    const captureOutput = (stream: NodeJS.ReadableStream | null, level: 'info' | 'warn') => {
      let tail = '';
      stream?.on('data', (chunk: Buffer) => {
        const raw = chunk.toString('utf-8');
        output = (output + raw).slice(-4000);
        const message = raw.trim();
        if (message) addLog(level, 'scrcpy', `[camera:${serial}] ${message}`);
        const text = tail + raw;
        if (!settled && !timedOut && /\bTexture(?: \([^\r\n)]+\))?:\s*\d+x\d+/i.test(text)) {
          clearTimeout(startupTimer);
          settled = true;
          resolve({ ok: true });
        }
        tail = text.slice(-100);
      });
    };
    captureOutput(child.stdout, 'info');
    captureOutput(child.stderr, 'warn');

    child.on('error', (err) => {
      clearTimeout(startupTimer);
      activeCameraProcesses.delete(serial);
      if (!settled) {
        settled = true;
        resolve({ ok: false, errorCode: 'CAMERA_INIT_FAILED', stderr: err.message });
      } else {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('camera:exited', { serial, code: -1, stderr: err.message });
          }
        }
      }
    });

    child.on('close', (code) => {
      clearTimeout(startupTimer);
      if (activeCameraProcesses.get(serial) === child) activeCameraProcesses.delete(serial);
      addLog('info', 'scrcpy', `Camera stream exited for ${serial} (code ${code ?? 'null'})`);

      if (!settled) {
        settled = true;
        const errorCode = timedOut ? 'CAMERA_INIT_FAILED' : classifyScrcpyCameraError(output);
        resolve({ ok: false, errorCode, stderr: output, timedOut });
        return;
      }

      let friendlyErr = code && code !== 0 ? output : undefined;
      if (friendlyErr && /Camera configuration error/i.test(friendlyErr)) {
        friendlyErr = `Android rejected the Direct Camera configuration (${chosenSize ?? 'default'}, ${chosenFps ?? 'default'} FPS).`;
      }
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('camera:exited', {
            serial,
            code,
            stderr: friendlyErr,
          });
        }
      }
    });
  });
}

export async function startScrcpyCamera(
  serial: string,
  options: CameraStreamOptions
): Promise<CameraStartResult> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.', errorCode: 'UNKNOWN' };
  }
  if (activeCameraProcesses.has(serial)) {
    return { ok: false, message: `Camera stream is already active for ${serial}.` };
  }

  const settings = loadSettings();
  const scrcpyPath = await resolveBinary('scrcpy', settings.scrcpyPath);
  if (!scrcpyPath) {
    return {
      ok: false,
      message: 'Direct Camera requires scrcpy.exe. Set its location in Settings.',
      errorCode: 'SCRCPY_MISSING',
    };
  }
  const adbPath = await resolveBinary('adb', settings.adbPath);

  let cameras = cameraCache.get(serial);
  if (!cameras) {
    const listed = await listDeviceCameras(serial);
    cameras = listed.data ?? [];
  }

  const matchedCam = options.cameraId
    ? cameras.find((c) => c.id === options.cameraId)
    : cameras.find((c) => c.facing === options.facing);

  const requestedRes = RESOLUTION_MAP[options.resolution];
  let primarySize: string | undefined = requestedRes?.str;
  let primaryFps: number | undefined = options.fps > 0 ? options.fps : undefined;

  if (matchedCam) {
    if (primarySize && matchedCam.sizes.length > 0 && !matchedCam.sizes.includes(primarySize)) {
      const parsed = matchedCam.sizes
        .map((s) => {
          const [w, h] = s.split('x').map(Number);
          return { s, w, h };
        })
        .filter((x) => Number.isFinite(x.w) && Number.isFinite(x.h))
        .sort((a, b) => b.w - a.w);
      const bestFit = parsed.find((p) => p.w <= requestedRes.w) ?? parsed[parsed.length - 1];
      primarySize = bestFit?.s;
    }

    if (
      primaryFps &&
      matchedCam.supportedFps.length > 0 &&
      !matchedCam.supportedFps.includes(primaryFps)
    ) {
      const belowOrEqual = matchedCam.supportedFps.filter((f) => f <= primaryFps!);
      primaryFps =
        belowOrEqual.length > 0
          ? belowOrEqual[belowOrEqual.length - 1]
          : matchedCam.supportedFps[matchedCam.supportedFps.length - 1];
    }
  }

  // Build deduplicated configuration list: primary + supported fallback ladder
  const candidates: CameraCaptureConfig[] = [
    { size: primarySize, fps: primaryFps },
  ];

  const seenKeys = new Set<string>([`${primarySize ?? 'default'}@${primaryFps ?? 'default'}`]);

  const fallbackLadder = options.facing === 'back'
    ? [...REAR_FALLBACK_LADDER, ...FALLBACK_LADDER]
    : FALLBACK_LADDER;
  for (const fb of fallbackLadder) {
    // Only include configurations supported by the device
    if (matchedCam) {
      if (matchedCam.sizes.length > 0 && !matchedCam.sizes.includes(fb.size)) continue;
      if (fb.fps && matchedCam.supportedFps.length > 0 && !matchedCam.supportedFps.includes(fb.fps)) continue;
    }
    const key = `${fb.size}@${fb.fps ?? 'default'}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      candidates.push({ size: fb.size, fps: fb.fps });
    }
  }

  const attemptedConfigs: string[] = [];
  let lastErrorCode: CameraErrorCode = 'UNKNOWN';
  let triedOpenGlSurface = false;

  for (const cfg of candidates) {
    const fpsLabel = cfg.fps ? `${cfg.fps} FPS` : 'automatic FPS';
    const captureLabel = cfg.useOpenGlSurface ? ' (OpenGL capture)' : '';
    const label = `${cfg.size ?? 'default'} @ ${fpsLabel}${captureLabel}`;
    attemptedConfigs.push(label);

    const attempt = await trySpawnScrcpyCamera(
      serial,
      scrcpyPath,
      adbPath,
      options,
      cfg
    );

    if (attempt.ok) {
      addHistoryEntry({
        action: 'scrcpy_start',
        deviceName: serial,
        target: serial,
        status: 'success',
        message: `Direct Camera started (${label})`,
      });

      // Automatically publish scrcpy Camera to OBS (PhoneLink Camera / Front / Rear)
      void getObsStatus().then((obs) => {
        void startObsOutput({ screen: obs.screenOutputActive, camera: true });
      });

      return {
        ok: true,
        activeEngine: 'scrcpy',
        activeConfig: label,
        attemptedConfigs,
        message:
          attemptedConfigs.length > 1
            ? `Direct Camera started using a fallback configuration (${label}).`
            : `Direct Camera started (${label}).`,
      };
    }

    lastErrorCode = attempt.errorCode ?? 'UNKNOWN';

    if (attempt.timedOut) {
      return {
        ok: false,
        errorCode: lastErrorCode,
        fallbackRecommended: true,
        attemptedConfigs,
        message: `No camera preview arrived from ${serial} within 25 seconds. Check the wireless ADB connection and retry.`,
      };
    }

    if (options.facing === 'back' && lastErrorCode === 'CAMERA_CONFIG_REJECTED' && !triedOpenGlSurface) {
      // Rear cameras can reject the encoder's surface even after the camera opens.
      candidates.splice(attemptedConfigs.length, 0, { size: '640x480', useOpenGlSurface: true });
      triedOpenGlSurface = true;
    }

    // Never assume lowering resolution bypasses explicit OS/OEM permission denial
    if (lastErrorCode === 'CAMERA_ACCESS_DENIED') {
      return {
        ok: false,
        errorCode: lastErrorCode,
        fallbackRecommended: false,
        attemptedConfigs,
        message:
          'Android denied camera access. Check camera privacy settings or try Browser WebRTC.',
      };
    }
  }

  return {
    ok: false,
    errorCode: lastErrorCode,
    fallbackRecommended: true,
    attemptedConfigs,
    message: `Direct Camera could not start after trying ${attemptedConfigs.join(', ')}. Try Browser WebRTC.`,
  };
}

export async function stopScrcpyCamera(serial: string): Promise<OperationResult> {
  const child = activeCameraProcesses.get(serial);
  if (!child) {
    return { ok: false, message: `No active Direct Camera stream for ${serial}.` };
  }
  try {
    child.kill('SIGTERM');
    activeCameraProcesses.delete(serial);
    return { ok: true, message: `Stopped camera stream for ${serial}.` };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to stop camera stream.',
    };
  }
}

export function stopAllCameraStreams(): void {
  for (const [serial, child] of activeCameraProcesses.entries()) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    activeCameraProcesses.delete(serial);
  }
}
