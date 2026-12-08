import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow } from 'electron';
import type { OperationResult, ScrcpyOptions } from '../../src/types/ipc';
import { isValidBitRate, isValidSerial } from '../utils/validation';
import { resolveBinary } from './binaryResolver';
import { addLog } from './logService';
import { getObsStatus, startObsOutput } from './obsService';
import { addHistoryEntry, loadSettings } from './storage';

const activeProcesses = new Map<string, ChildProcess>();

export function getRunningScrcpySerials(): Set<string> {
  return new Set(activeProcesses.keys());
}

export async function startScrcpy(
  serial: string,
  options: ScrcpyOptions
): Promise<OperationResult> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.' };
  }

  if (activeProcesses.has(serial)) {
    return { ok: false, message: `scrcpy is already running for ${serial}.` };
  }

  const settings = loadSettings();
  const scrcpyPath = await resolveBinary('scrcpy', settings.scrcpyPath);
  if (!scrcpyPath) {
    return {
      ok: false,
      message: 'Screen mirroring requires scrcpy.exe. Set its location in Settings.',
      errorCode: 'SCRCPY_MISSING',
    };
  }

  const adbPath = await resolveBinary('adb', settings.adbPath);

  const args: string[] = ['-s', serial, '--window-title=PhoneLink Screen'];

  if (options.fullscreen) {
    args.push('--fullscreen');
  }
  if (options.maxSize > 0 && Number.isInteger(options.maxSize)) {
    args.push('--max-size', String(options.maxSize));
  }
  if (options.bitRate && isValidBitRate(options.bitRate)) {
    args.push('--video-bit-rate', options.bitRate.trim());
  }
  if (options.maxFps > 0 && Number.isInteger(options.maxFps)) {
    args.push('--max-fps', String(options.maxFps));
  }
  if (options.stayAwake) {
    args.push('--stay-awake');
  }
  if (options.turnScreenOff) {
    args.push('--turn-screen-off');
  }
  if (options.alwaysOnTop) {
    args.push('--always-on-top');
  }
  if (options.noAudio) {
    args.push('--no-audio');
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
    const outFile = path.join(dir, `scrcpy-${safeSerial}-${timestamp}.mp4`);
    args.push('--record', outFile);
  }

  addLog('info', 'scrcpy', `Launching scrcpy for ${serial} (${args.join(' ')})`);

  try {
    const env = { ...process.env };
    if (adbPath) {
      env.ADB = adbPath;
    }

    const child = spawn(scrcpyPath, args, {
      cwd: path.dirname(scrcpyPath),
      env,
      shell: false,
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    activeProcesses.set(serial, child);

    let stderrBuffer = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8').trim();
      if (text) {
        stderrBuffer = `${stderrBuffer}\n${text}`.slice(-2000);
        addLog('warn', 'scrcpy', `[${serial}] ${text}`);
      }
    });

    child.on('error', (err) => {
      activeProcesses.delete(serial);
      addLog('error', 'scrcpy', `Failed to start scrcpy for ${serial}: ${err.message}`);
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('scrcpy:exited', { serial, code: -1, stderr: err.message });
        }
      }
    });

    child.on('exit', (code) => {
      activeProcesses.delete(serial);
      addLog('info', 'scrcpy', `scrcpy exited for ${serial} (code ${code ?? 'null'})`);
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('scrcpy:exited', {
            serial,
            code,
            stderr: code && code !== 0 ? stderrBuffer : undefined,
          });
        }
      }
    });

    addHistoryEntry({
      action: 'scrcpy_start',
      deviceName: serial,
      target: serial,
      status: 'success',
      message: `Started scrcpy mirroring`,
    });

    // Automatically publish scrcpy Screen Mirroring to OBS (PhoneLink Screen)
    void getObsStatus().then((obs) => {
      void startObsOutput({ screen: true, camera: obs.cameraOutputActive });
    });

    return { ok: true, message: `Started scrcpy for ${serial}.` };
  } catch (err: unknown) {
    activeProcesses.delete(serial);
    const msg = err instanceof Error ? err.message : 'Failed to launch scrcpy.';
    return { ok: false, message: msg };
  }
}

export async function stopScrcpy(serial: string): Promise<OperationResult> {
  const child = activeProcesses.get(serial);
  if (!child) {
    return { ok: false, message: `No active scrcpy session for ${serial}.` };
  }

  try {
    child.kill('SIGTERM');
    activeProcesses.delete(serial);
    addHistoryEntry({
      action: 'scrcpy_stop',
      deviceName: serial,
      target: serial,
      status: 'success',
      message: 'Stopped scrcpy mirroring.',
    });
    return { ok: true, message: `Stopped scrcpy for ${serial}.` };
  } catch (err: unknown) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to stop scrcpy.' };
  }
}

export function stopAllScrcpy(): void {
  for (const [serial, child] of activeProcesses.entries()) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    activeProcesses.delete(serial);
  }
}
