import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import type { ObsIntegrationStatus, OperationResult } from '../../src/types/ipc';
import { addLog } from './logService';

const execFileAsync = promisify(execFile);

const VCAM_CLSID = '{B4E8D910-5A2F-4C91-9A7B-7E6D5C4B3A21}';
const PIPE_PATH = '\\\\.\\pipe\\PhoneLinkFramePipe';
const SHM_MAGIC = 0x504c5348;

let bridgeProc: ChildProcess | null = null;
let pipeSocket: net.Socket | null = null;
let screenOutputActive = false;
let cameraOutputActive = false;

function resolveNativeAsset(relPath: string): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', 'native', relPath),
    path.join(app.getAppPath(), 'native', relPath),
    path.join(process.cwd(), 'native', relPath),
    path.join(__dirname, '..', 'native', relPath),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return path.resolve(c);
  }
  return null;
}

function getObsExePath(): string | null {
  const candidates = [
    'C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe',
    'C:\\Program Files (x86)\\obs-studio\\bin\\64bit\\obs64.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getObsPluginTargetPath(): string {
  const programData = process.env.ProgramData || 'C:\\ProgramData';
  return path.join(
    programData,
    'obs-studio',
    'plugins',
    'phonelink-obs-plugin',
    'bin',
    '64bit',
    'phonelink-obs-plugin.dll'
  );
}

async function isVcamRegistered(): Promise<boolean> {
  try {
    await execFileAsync(
      'reg.exe',
      ['query', `HKCU\\Software\\Classes\\CLSID\\${VCAM_CLSID}\\InprocServer32`],
      { windowsHide: true, timeout: 3000 }
    );
    return true;
  } catch {
    return false;
  }
}

async function getFileVersion(exePath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `(Get-Item '${exePath.replace(/'/g, "''")}').VersionInfo.ProductVersion`,
      ],
      { windowsHide: true, timeout: 4000 }
    );
    return stdout.trim();
  } catch {
    return '';
  }
}

export async function getObsStatus(): Promise<ObsIntegrationStatus> {
  const obsPath = getObsExePath();
  const pluginTarget = getObsPluginTargetPath();
  const systemPlugin = 'C:\\Program Files\\obs-studio\\obs-plugins\\64bit\\phonelink-obs-plugin.dll';
  const nativePluginInstalled = fs.existsSync(pluginTarget) || fs.existsSync(systemPlugin);
  const virtualCamRegistered = await isVcamRegistered();
  const obsVersion = obsPath ? await getFileVersion(obsPath) : '';

  return {
    obsInstalled: Boolean(obsPath),
    obsPath: obsPath ?? '',
    obsVersion,
    nativePluginInstalled,
    nativePluginPath: fs.existsSync(pluginTarget)
      ? pluginTarget
      : fs.existsSync(systemPlugin)
        ? systemPlugin
        : pluginTarget,
    virtualCamRegistered,
    bridgeRunning: Boolean(bridgeProc && !bridgeProc.killed),
    screenOutputActive,
    cameraOutputActive,
  };
}

export async function installObsPlugin(): Promise<OperationResult<ObsIntegrationStatus>> {
  const src = resolveNativeAsset(path.join('obs-plugin', 'phonelink-obs-plugin.dll'));
  if (!src) {
    return {
      ok: false,
      message: 'Compiled phonelink-obs-plugin.dll not found in native/obs-plugin.',
    };
  }

  const target = getObsPluginTargetPath();
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(src, target);
    addLog('info', 'system', `Installed native OBS plugin to ${target}`);
    return {
      ok: true,
      message: `Native OBS plugin installed to ${target}. Restart OBS Studio if it is currently open.`,
      data: await getObsStatus(),
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'EBUSY' && fs.existsSync(target)) {
      return {
        ok: true,
        message:
          'Native OBS plugin is already installed and currently loaded in OBS Studio. Close OBS Studio first if you want to overwrite it.',
        data: await getObsStatus(),
      };
    }
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to install OBS plugin.',
    };
  }
}

export async function registerVirtualCamera(): Promise<OperationResult<ObsIntegrationStatus>> {
  const src = resolveNativeAsset(path.join('vcam', 'phonelink-vcam64.dll'));
  if (!src) {
    return {
      ok: false,
      message: 'Compiled phonelink-vcam64.dll not found in native/vcam.',
    };
  }

  try {
    await execFileAsync('regsvr32.exe', ['/s', src], { windowsHide: true, timeout: 6000 });
    addLog('info', 'system', `Registered Windows Virtual Camera: ${src}`);
    return {
      ok: true,
      message: 'Registered "PhoneLink Camera" Windows Virtual Camera.',
      data: await getObsStatus(),
    };
  } catch {
    // DirectShow category registration requires UAC elevation when not running as admin
    try {
      const escaped = src.replace(/'/g, "''");
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$p = Start-Process regsvr32.exe -ArgumentList '/s', '${escaped}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`,
        ],
        { windowsHide: true, timeout: 30000 }
      );
      addLog('info', 'system', `Registered Windows Virtual Camera (elevated): ${src}`);
      return {
        ok: true,
        message: 'Registered "PhoneLink Camera" Windows Virtual Camera.',
        data: await getObsStatus(),
      };
    } catch (err2: unknown) {
      return {
        ok: false,
        message:
          err2 instanceof Error
            ? err2.message
            : 'Failed to register virtual camera. Close OBS Studio and accept the UAC prompt.',
      };
    }
  }
}

function ensurePipeConnected(): void {
  if (pipeSocket && !pipeSocket.destroyed) return;
  const sock = net.createConnection(PIPE_PATH);
  sock.on('error', () => {
    if (pipeSocket === sock) pipeSocket = null;
  });
  sock.on('close', () => {
    if (pipeSocket === sock) pipeSocket = null;
  });
  pipeSocket = sock;
}

export async function startObsOutput(opts: {
  screen: boolean;
  camera: boolean;
}): Promise<OperationResult<ObsIntegrationStatus>> {
  const bridgeExe = resolveNativeAsset(path.join('bridge', 'phonelink-shm-bridge.exe'));
  if (!bridgeExe) {
    return {
      ok: false,
      message: 'phonelink-shm-bridge.exe not found in native/bridge.',
    };
  }

  if (!bridgeProc || bridgeProc.killed) {
    const args = opts.screen ? ['--screen', '--fps', '30'] : ['--fps', '30'];
    bridgeProc = spawn(bridgeExe, args, {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    bridgeProc.on('exit', () => {
      bridgeProc = null;
      screenOutputActive = false;
      cameraOutputActive = false;
      pipeSocket?.destroy();
      pipeSocket = null;
    });
    addLog('info', 'system', 'Started PhoneLink OBS Shared Memory bridge.');
    await new Promise((r) => setTimeout(r, 250));
  } else if (bridgeProc.stdin && !bridgeProc.stdin.destroyed) {
    bridgeProc.stdin.write(opts.screen ? 'screen_on\n' : 'screen_off\n');
  }

  screenOutputActive = opts.screen;
  cameraOutputActive = opts.camera;

  if (opts.camera) {
    ensurePipeConnected();
  }

  return {
    ok: true,
    message: `OBS output active (${[
      opts.screen ? 'PhoneLink Screen' : null,
      opts.camera ? 'PhoneLink Camera' : null,
    ]
      .filter(Boolean)
      .join(' + ') || 'Idle'}).`,
    data: await getObsStatus(),
  };
}

export async function stopObsOutput(): Promise<OperationResult<ObsIntegrationStatus>> {
  screenOutputActive = false;
  cameraOutputActive = false;
  pipeSocket?.destroy();
  pipeSocket = null;

  if (bridgeProc && !bridgeProc.killed) {
    try {
      bridgeProc.stdin?.write('quit\n');
      bridgeProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    bridgeProc = null;
  }

  addLog('info', 'system', 'Stopped PhoneLink OBS output.');
  return {
    ok: true,
    message: 'OBS output stopped.',
    data: await getObsStatus(),
  };
}

export function pushObsCameraFrame(
  channel: 1 | 2 | 3,
  width: number,
  height: number,
  fps: number,
  rgbaBytes: Uint8Array
): void {
  if (!cameraOutputActive || !bridgeProc || bridgeProc.killed) return;
  if (!pipeSocket || pipeSocket.destroyed) {
    ensurePipeConnected();
    return;
  }
  if (pipeSocket.writableLength > 1024 * 1024 * 16) {
    // Drop frame if pipe is backpressured to avoid memory buildup
    return;
  }

  const hdr = Buffer.allocUnsafe(28);
  hdr.writeUInt32LE(SHM_MAGIC, 0);
  hdr.writeUInt32LE(channel, 4);
  hdr.writeUInt32LE(width, 8);
  hdr.writeUInt32LE(height, 12);
  hdr.writeUInt32LE(fps, 16);
  hdr.writeUInt32LE(1, 20); // format = 1 (RGBA32)
  hdr.writeUInt32LE(rgbaBytes.byteLength, 24);

  pipeSocket.write(hdr);
  pipeSocket.write(Buffer.from(rgbaBytes.buffer, rgbaBytes.byteOffset, rgbaBytes.byteLength));
}
