import { contextBridge, ipcRenderer } from 'electron';
import type {
  AndroidDevice,
  AppSettings,
  CameraStreamOptions,
  ConnectRequest,
  LogEntry,
  PairRequest,
  QrPairStatusEvent,
  ScrcpyOptions,
  WebRtcSignalMessage,
  WebRtcSignalingStatus,
  WirelessDebugAPI,
} from '../src/types/ipc';

const api: WirelessDebugAPI = {
  openUninstallSettings: () => ipcRenderer.invoke('settings:openUninstall'),
  getSystemStatus: () => ipcRenderer.invoke('system:getStatus'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
  selectExecutable: (kind: 'adb' | 'scrcpy') => ipcRenderer.invoke('dialog:selectExecutable', kind),
  selectRecordFolder: () => ipcRenderer.invoke('dialog:selectRecordFolder'),

  refreshDevices: () => ipcRenderer.invoke('devices:refresh'),
  scanNetwork: () => ipcRenderer.invoke('devices:scanNetwork'),

  pairDevice: (req: PairRequest) => ipcRenderer.invoke('adb:pair', req),
  startQrPairing: () => ipcRenderer.invoke('adb:startQrPairing'),
  cancelQrPairing: () => ipcRenderer.invoke('adb:cancelQrPairing'),
  connectDevice: (req: ConnectRequest) => ipcRenderer.invoke('adb:connect', req),
  disconnectDevice: (serial: string) => ipcRenderer.invoke('adb:disconnect', serial),
  disconnectAll: () => ipcRenderer.invoke('adb:disconnectAll'),
  connectAllSaved: () => ipcRenderer.invoke('adb:connectAllSaved'),

  getSavedDevices: () => ipcRenderer.invoke('saved:list'),
  renameSavedDevice: (id: string, name: string) => ipcRenderer.invoke('saved:rename', id, name),
  removeSavedDevice: (id: string) => ipcRenderer.invoke('saved:remove', id),

  startScrcpy: (serial: string, options: ScrcpyOptions) =>
    ipcRenderer.invoke('scrcpy:start', serial, options),
  stopScrcpy: (serial: string) => ipcRenderer.invoke('scrcpy:stop', serial),
  getRunningScrcpy: () => ipcRenderer.invoke('scrcpy:running'),

  listDeviceCameras: (serial: string) => ipcRenderer.invoke('camera:list', serial),
  startScrcpyCamera: (serial: string, options: CameraStreamOptions) =>
    ipcRenderer.invoke('camera:startScrcpy', serial, options),
  stopScrcpyCamera: (serial: string) => ipcRenderer.invoke('camera:stopScrcpy', serial),
  getRunningCameraStreams: () => ipcRenderer.invoke('camera:running'),

  startWebRtcServer: () => ipcRenderer.invoke('webrtc:startServer'),
  stopWebRtcServer: () => ipcRenderer.invoke('webrtc:stopServer'),
  getWebRtcStatus: () => ipcRenderer.invoke('webrtc:getStatus'),
  sendWebRtcSignal: (msg: WebRtcSignalMessage) => ipcRenderer.invoke('webrtc:sendSignal', msg),
  setupAdbReverseForWebRtc: (serial: string) => ipcRenderer.invoke('webrtc:adbReverse', serial),
  openPhoneCameraSender: (serial, facing) => ipcRenderer.invoke('webrtc:openPhoneSender', serial, facing),
  getDevicePowerTelemetry: (serial: string) => ipcRenderer.invoke('camera:getTelemetry', serial),
  setPhoneScreenState: (serial: string, screenOff: boolean) =>
    ipcRenderer.invoke('camera:setScreenState', serial, screenOff),

  getObsStatus: () => ipcRenderer.invoke('obs:getStatus'),
  installObsPlugin: () => ipcRenderer.invoke('obs:installPlugin'),
  registerVirtualCamera: () => ipcRenderer.invoke('obs:registerVcam'),
  startObsOutput: (opts: { screen: boolean; camera: boolean }) =>
    ipcRenderer.invoke('obs:startOutput', opts),
  stopObsOutput: () => ipcRenderer.invoke('obs:stopOutput'),
  pushObsCameraFrame: (
    channel: 1 | 2 | 3,
    width: number,
    height: number,
    fps: number,
    rgbaBytes: Uint8Array
  ) => ipcRenderer.send('obs:pushCameraFrame', channel, width, height, fps, rgbaBytes),

  listRecordings: () => ipcRenderer.invoke('recordings:list'),
  openRecording: (filePath: string) => ipcRenderer.invoke('recordings:open', filePath),
  openRecordingsFolder: () => ipcRenderer.invoke('recordings:openFolder'),
  deleteRecording: (filePath: string) => ipcRenderer.invoke('recordings:delete', filePath),
  saveRecordedBlob: (bytes: Uint8Array, filename: string, folder?: string) =>
    ipcRenderer.invoke('recordings:saveBlob', bytes, filename, folder),
  saveSnapshot: (dataUrl: string, folder?: string) =>
    ipcRenderer.invoke('recordings:saveSnapshot', dataUrl, folder),

  runDiagnostics: () => ipcRenderer.invoke('diagnostics:run'),
  restartAdb: () => ipcRenderer.invoke('adb:restart'),
  clearAdbState: (confirmEraseKeys: boolean) =>
    ipcRenderer.invoke('adb:clearState', confirmEraseKeys),

  getHistory: () => ipcRenderer.invoke('history:get'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  getLogs: () => ipcRenderer.invoke('logs:get'),
  clearLogs: () => ipcRenderer.invoke('logs:clear'),

  onDevicesUpdated: (cb: (devices: AndroidDevice[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, devices: AndroidDevice[]) => cb(devices);
    ipcRenderer.on('devices:updated', listener);
    return () => ipcRenderer.removeListener('devices:updated', listener);
  },

  onQrPairStatus: (cb: (ev: QrPairStatusEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, ev: QrPairStatusEvent) => cb(ev);
    ipcRenderer.on('adb:qrStatus', listener);
    return () => ipcRenderer.removeListener('adb:qrStatus', listener);
  },

  onLogAdded: (cb: (entry: LogEntry) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, entry: LogEntry) => cb(entry);
    ipcRenderer.on('log:added', listener);
    return () => ipcRenderer.removeListener('log:added', listener);
  },

  onScrcpyExited: (
    cb: (payload: { serial: string; code: number | null; stderr?: string }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { serial: string; code: number | null; stderr?: string }
    ) => cb(payload);
    ipcRenderer.on('scrcpy:exited', listener);
    return () => ipcRenderer.removeListener('scrcpy:exited', listener);
  },

  onCameraExited: (
    cb: (payload: { serial: string; code: number | null; stderr?: string }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { serial: string; code: number | null; stderr?: string }
    ) => cb(payload);
    ipcRenderer.on('camera:exited', listener);
    return () => ipcRenderer.removeListener('camera:exited', listener);
  },

  onWebRtcSignal: (cb: (msg: WebRtcSignalMessage) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, msg: WebRtcSignalMessage) => cb(msg);
    ipcRenderer.on('webrtc:signal', listener);
    return () => ipcRenderer.removeListener('webrtc:signal', listener);
  },

  onWebRtcStatusChanged: (cb: (status: WebRtcSignalingStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: WebRtcSignalingStatus) =>
      cb(status);
    ipcRenderer.on('webrtc:status', listener);
    return () => ipcRenderer.removeListener('webrtc:status', listener);
  },
};

contextBridge.exposeInMainWorld('wirelessDebug', api);
