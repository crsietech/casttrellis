import { existsSync } from 'node:fs';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { APP_NAME, CRSIE_WEBSITE, CRSIE_CONTACT_URL } from '../src/branding';
import type {
  AndroidDevice,
  AppSettings,
  CameraFacing,
  CameraStreamOptions,
  ConnectRequest,
  PairRequest,
  ScrcpyOptions,
  SystemStatus,
  WebRtcSignalMessage,
} from '../src/types/ipc';
import {
  cancelQrPairingSession,
  checkAdbServerRunning,
  clearAdbState,
  connectDevice,
  disconnectAll,
  disconnectDevice,
  getMdnsServices,
  pairDevice,
  restartAdb,
  startQrPairingSession,
} from './services/adbService';
import { getAdbVersion, getScrcpyVersion, resolveBinary } from './services/binaryResolver';
import { runDiagnostics } from './services/diagnosticsService';
import { getLocalSubnets, refreshAllDevices } from './services/discoveryService';
import { addLog, clearLogs, getLogs } from './services/logService';
import {
  getRunningScrcpySerials,
  startScrcpy,
  stopAllScrcpy,
  stopScrcpy,
} from './services/scrcpyService';
import {
  getRunningCameraSerials,
  listDeviceCameras,
  startScrcpyCamera,
  stopAllCameraStreams,
  stopScrcpyCamera,
} from './services/cameraService';
import {
  deleteRecording,
  listRecordings,
  openRecording,
  openRecordingsFolder,
  saveRecordedBlob,
  saveSnapshot,
} from './services/recordingsService';
import {
  getWebRtcStatus,
  openPhoneCameraSender,
  sendWebRtcSignal,
  setupAdbReverseForWebRtc,
  startWebRtcServer,
  stopWebRtcServer,
} from './services/webrtcSignalingService';
import { getDevicePowerTelemetry, setPhoneScreenState } from './services/cameraPowerService';
import {
  getObsStatus,
  installObsPlugin,
  pushObsCameraFrame,
  registerVirtualCamera,
  startObsOutput,
  stopObsOutput,
} from './services/obsService';
import {
  clearHistoryStorage,
  loadHistory,
  loadSavedDevices,
  loadSettings,
  saveSavedDevices,
  saveSettings,
} from './services/storage';

let mainWindow: BrowserWindow | null = null;
let autoReconnectTimer: NodeJS.Timeout | null = null;
const recentlyDisconnectedByUser = new Set<string>();

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    icon: app.isPackaged
      ? path.join(__dirname, '..', 'dist', 'casttrellis.png')
      : path.join(app.getAppPath(), 'public', 'casttrellis.png'),
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ frameName, url }) => {
    if (url === CRSIE_WEBSITE || url === CRSIE_CONTACT_URL) {
      void shell.openExternal(url).catch((error: Error) => {
        addLog('warn', 'system', `Could not open the CRSIE link: ${error.message}`);
      });
      return { action: 'deny' };
    }
    if (frameName === 'PhoneLinkCameraWindow') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1280,
          height: 720,
          title: 'PhoneLink Camera Preview',
          backgroundColor: '#000000',
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    return { action: 'deny' };
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (!app.isPackaged && process.argv.includes('--dev')) {
    void mainWindow.loadURL('http://localhost:5173');
  } else {
    const indexHtml = path.join(__dirname, '..', 'dist', 'index.html');
    void mainWindow.loadFile(indexHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function broadcastDevices(devices: AndroidDevice[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('devices:updated', devices);
    }
  }
}

async function getSystemStatus(): Promise<SystemStatus> {
  const settings = loadSettings();
  const [adbPath, scrcpyPath] = await Promise.all([
    resolveBinary('adb', settings.adbPath),
    resolveBinary('scrcpy', settings.scrcpyPath),
  ]);

  const [adbVersion, scrcpyVersion, adbServerRunning] = await Promise.all([
    adbPath ? getAdbVersion(adbPath) : Promise.resolve(''),
    scrcpyPath ? getScrcpyVersion(scrcpyPath) : Promise.resolve(''),
    adbPath ? checkAdbServerRunning() : Promise.resolve(false),
  ]);

  return {
    platform: process.platform,
    uninstallMode: uninstallMode(),
    adbAvailable: Boolean(adbPath),
    adbPath: adbPath ?? '',
    adbVersion,
    adbServerRunning,
    scrcpyAvailable: Boolean(scrcpyPath),
    scrcpyPath: scrcpyPath ?? '',
    scrcpyVersion,
    localSubnets: getLocalSubnets(),
  };
}

function uninstallMode(): SystemStatus['uninstallMode'] {
  if (!app.isPackaged) return;
  if (process.platform === 'win32') {
    const uninstaller = path.join(path.dirname(process.execPath), 'Uninstall CastTrellis.exe');
    return !process.env.PORTABLE_EXECUTABLE_FILE && existsSync(uninstaller) ? 'windows' : 'portable';
  }
  if (process.platform === 'darwin') return 'mac';
  if (process.platform === 'linux' && process.env.APPIMAGE) return 'appimage';
}

function setupAutoReconnect(): void {
  if (autoReconnectTimer) {
    clearInterval(autoReconnectTimer);
    autoReconnectTimer = null;
  }

  const settings = loadSettings();
  let lastUsbDevices = '[]';
  let polling = false;
  let lastReconnect = 0;
  const reconnectInterval = Math.max(5000, (settings.reconnectIntervalSec || 10) * 1000);
  autoReconnectTimer = setInterval(async () => {
    if (polling || BrowserWindow.getAllWindows().length === 0) return;
    polling = true;
    try {
      const running = getRunningScrcpySerials();
      const current = await refreshAllDevices(running, false);
      const usbDevices = JSON.stringify(current
        .filter((device) => device.connectionType === 'usb')
        .map(({ serial, status }) => [serial, status]).sort());
      if (usbDevices !== lastUsbDevices) {
        lastUsbDevices = usbDevices;
        broadcastDevices(current);
      }
      if (!settings.autoReconnect || Date.now() - lastReconnect < reconnectInterval) return;
      lastReconnect = Date.now();
      const offlineDevices = current.filter(
        (d) =>
          d.status === 'offline' &&
          d.ip &&
          d.port &&
          !recentlyDisconnectedByUser.has(d.serial)
      );

      if (offlineDevices.length === 0) return;

      const mdns = await getMdnsServices().catch(() => []);
      for (const dev of offlineDevices) {
        if (!dev.ip || !dev.port) continue;
        // Prefer fresh mDNS dynamic port if available for that IP
        const freshMdns = mdns.find(
          (m) => m.ip === dev.ip && m.serviceType === '_adb-tls-connect._tcp'
        );
        const targetPort = freshMdns ? freshMdns.port : dev.port;
        addLog('info', 'adb', `Auto-reconnecting to ${dev.ip}:${targetPort}...`);
        await connectDevice({ ip: dev.ip, port: targetPort, deviceName: dev.name }, running);
      }

      const updated = await refreshAllDevices(getRunningScrcpySerials(), false);
      broadcastDevices(updated);
    } catch {
      // Ignore background poll errors
    } finally {
      polling = false;
    }
  }, 3000);
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:getStatus', async () => getSystemStatus());

  ipcMain.handle('settings:openUninstall', async () => {
    switch (uninstallMode()) {
      case 'windows':
        return shell.openExternal('ms-settings:appsfeatures');
      case 'portable':
        return shell.showItemInFolder(process.env.PORTABLE_EXECUTABLE_FILE || process.execPath);
      case 'mac':
        return shell.showItemInFolder(path.resolve(process.execPath, '../../..'));
      case 'appimage':
        return shell.showItemInFolder(process.env.APPIMAGE!);
      default:
        throw new Error('Unsupported application package');
    }
  });
  ipcMain.handle('settings:get', () => loadSettings());

  ipcMain.handle('settings:save', (_event, nextSettings: AppSettings) => {
    const saved = saveSettings(nextSettings);
    setupAutoReconnect();
    addLog('info', 'system', 'Settings saved.');
    return { ok: true, message: 'Settings saved.', data: saved };
  });

  ipcMain.handle('dialog:selectExecutable', async (_event, kind: 'adb' | 'scrcpy') => {
    const windows = process.platform === 'win32';
    const res = await dialog.showOpenDialog({
      title: 'Select ' + kind + (windows ? '.exe' : ''),
      properties: ['openFile'],
      ...(windows ? { filters: [{ name: 'Windows Executable', extensions: ['exe'] }] } : {}),
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:selectRecordFolder', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Select Screen Recording Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('devices:refresh', async () => {
    try {
      const devices = await refreshAllDevices(getRunningScrcpySerials(), false);
      broadcastDevices(devices);
      return { ok: true, message: `Found ${devices.length} device(s).`, data: devices };
    } catch (err: unknown) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to refresh devices.',
        data: [],
      };
    }
  });

  ipcMain.handle('devices:scanNetwork', async () => {
    try {
      const devices = await refreshAllDevices(getRunningScrcpySerials(), true);
      broadcastDevices(devices);
      return {
        ok: true,
        message: `Network scan complete. ${devices.length} device(s) found.`,
        data: devices,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Network scan failed.',
        data: [],
      };
    }
  });

  ipcMain.handle('adb:pair', async (_event, req: PairRequest) => {
    const result = await pairDevice(req);
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return result;
  });

  ipcMain.handle('adb:startQrPairing', async () => {
    return startQrPairingSession(
      async (ev) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('adb:qrStatus', ev);
          }
        }
        if (ev.state === 'connected') {
          const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
          broadcastDevices(devices);
        }
      },
      () => getRunningScrcpySerials()
    );
  });

  ipcMain.handle('adb:cancelQrPairing', () => {
    cancelQrPairingSession();
  });

  ipcMain.handle('adb:connect', async (_event, req: ConnectRequest) => {
    recentlyDisconnectedByUser.delete(`${req.ip.trim()}:${req.port}`);
    const result = await connectDevice(req, getRunningScrcpySerials());
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return result;
  });

  ipcMain.handle('adb:disconnect', async (_event, serial: string) => {
    recentlyDisconnectedByUser.add(serial);
    const result = await disconnectDevice(serial);
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return result;
  });

  ipcMain.handle('adb:disconnectAll', async () => {
    const result = await disconnectAll();
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return result;
  });

  ipcMain.handle('adb:connectAllSaved', async () => {
    const saved = loadSavedDevices();
    const mdns = await getMdnsServices().catch(() => []);
    let connected = 0;
    let failed = 0;

    for (const dev of saved) {
      // Check if mDNS has an updated dynamic port for this device's IP
      const mdnsMatch = mdns.find(
        (m) => m.ip === dev.lastIp && m.serviceType === '_adb-tls-connect._tcp'
      );
      const port = mdnsMatch ? mdnsMatch.port : dev.lastPort;
      const res = await connectDevice(
        { ip: dev.lastIp, port, deviceName: dev.name },
        getRunningScrcpySerials()
      );
      if (res.ok) connected++;
      else failed++;
    }

    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return {
      ok: connected > 0 || saved.length === 0,
      message:
        saved.length === 0
          ? 'No saved devices to connect.'
          : `Connected ${connected} device(s)${failed > 0 ? `, ${failed} unreachable (ports may have changed)` : ''}.`,
      data: { connected, failed },
    };
  });

  ipcMain.handle('saved:list', () => loadSavedDevices());

  ipcMain.handle('saved:rename', (_event, id: string, name: string) => {
    const list = loadSavedDevices();
    const updated = list.map((d) => (d.id === id ? { ...d, name: name.trim() || d.name } : d));
    saveSavedDevices(updated);
    return updated;
  });

  ipcMain.handle('saved:remove', (_event, id: string) => {
    const list = loadSavedDevices().filter((d) => d.id !== id);
    saveSavedDevices(list);
    return list;
  });

  ipcMain.handle('scrcpy:start', async (_event, serial: string, options: ScrcpyOptions) => {
    const res = await startScrcpy(serial, options);
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return res;
  });

  ipcMain.handle('scrcpy:stop', async (_event, serial: string) => {
    const res = await stopScrcpy(serial);
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return res;
  });

  ipcMain.handle('scrcpy:running', () => Array.from(getRunningScrcpySerials()));

  // Camera Streaming (Method B: scrcpy camera)
  ipcMain.handle('camera:list', async (_event, serial: string) => listDeviceCameras(serial));
  ipcMain.handle('camera:startScrcpy', async (_event, serial: string, options: CameraStreamOptions) =>
    startScrcpyCamera(serial, options)
  );
  ipcMain.handle('camera:stopScrcpy', async (_event, serial: string) => stopScrcpyCamera(serial));
  ipcMain.handle('camera:running', () => Array.from(getRunningCameraSerials()));

  // Camera Streaming (Method A: local WebRTC signaling)
  ipcMain.handle('webrtc:startServer', async () => startWebRtcServer());
  ipcMain.handle('webrtc:stopServer', async () => stopWebRtcServer());
  ipcMain.handle('webrtc:getStatus', () => getWebRtcStatus());
  ipcMain.handle('webrtc:sendSignal', (_event, msg: WebRtcSignalMessage) => sendWebRtcSignal(msg));
  ipcMain.handle('webrtc:adbReverse', async (_event, serial: string) =>
    setupAdbReverseForWebRtc(serial)
  );
  ipcMain.handle('webrtc:openPhoneSender', async (_event, serial: string, facing?: CameraFacing) =>
    openPhoneCameraSender(serial, facing)
  );
  ipcMain.handle('camera:getTelemetry', async (_event, serial: string) =>
    getDevicePowerTelemetry(serial)
  );
  ipcMain.handle('camera:setScreenState', async (_event, serial: string, screenOff: boolean) =>
    setPhoneScreenState(serial, screenOff)
  );

  // OBS Studio Integration
  ipcMain.handle('obs:getStatus', async () => getObsStatus());
  ipcMain.handle('obs:installPlugin', async () => installObsPlugin());
  ipcMain.handle('obs:registerVcam', async () => registerVirtualCamera());
  ipcMain.handle('obs:startOutput', async (_event, opts: { screen: boolean; camera: boolean }) =>
    startObsOutput(opts)
  );
  ipcMain.handle('obs:stopOutput', async () => stopObsOutput());
  ipcMain.on(
    'obs:pushCameraFrame',
    (
      _event,
      channel: 1 | 2 | 3,
      width: number,
      height: number,
      fps: number,
      rgbaBytes: Uint8Array
    ) => {
      pushObsCameraFrame(channel, width, height, fps, rgbaBytes);
    }
  );

  // Recordings & Snapshots
  ipcMain.handle('recordings:list', () => listRecordings());
  ipcMain.handle('recordings:open', async (_event, filePath: string) => openRecording(filePath));
  ipcMain.handle('recordings:openFolder', async () => openRecordingsFolder());
  ipcMain.handle('recordings:delete', (_event, filePath: string) => deleteRecording(filePath));
  ipcMain.handle(
    'recordings:saveBlob',
    (_event, bytes: Uint8Array, filename: string, folder?: string) =>
      saveRecordedBlob(bytes, filename, folder)
  );
  ipcMain.handle('recordings:saveSnapshot', (_event, dataUrl: string, folder?: string) =>
    saveSnapshot(dataUrl, folder)
  );

  ipcMain.handle('diagnostics:run', async () => runDiagnostics());

  ipcMain.handle('adb:restart', async () => {
    const res = await restartAdb();
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return res;
  });

  ipcMain.handle('adb:clearState', async (_event, confirmEraseKeys: boolean) => {
    const res = await clearAdbState(confirmEraseKeys);
    const devices = await refreshAllDevices(getRunningScrcpySerials(), false).catch(() => []);
    broadcastDevices(devices);
    return res;
  });

  ipcMain.handle('history:get', () => loadHistory());
  ipcMain.handle('history:clear', () => clearHistoryStorage());
  ipcMain.handle('logs:get', () => getLogs());
  ipcMain.handle('logs:clear', () => clearLogs());
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();
  setupAutoReconnect();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  if (autoReconnectTimer) {
    clearInterval(autoReconnectTimer);
  }
  stopAllScrcpy();
  stopAllCameraStreams();
  void stopObsOutput();
  void stopWebRtcServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
