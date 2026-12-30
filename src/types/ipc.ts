export type DeviceStatus =
  | 'connected'
  | 'offline'
  | 'unauthorized'
  | 'disconnected'
  | 'discovered'
  | 'pairing_available';

export interface AndroidDevice {
  id: string; // unique key: ip:port or serial
  serial: string;
  ip?: string;
  port?: number;
  pairingPort?: number;
  connectionType: 'wireless' | 'usb' | 'mdns' | 'network';
  name: string;
  manufacturer: string;
  model: string;
  androidVersion: string;
  status: DeviceStatus;
  paired: boolean;
  scrcpyRunning: boolean;
  mdnsServiceName?: string;
  lastSeen: string;
}

export interface SavedDevice {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  androidVersion: string;
  lastIp: string;
  lastPort: number;
  lastConnectedAt: string;
}

export interface ScrcpyOptions {
  fullscreen: boolean;
  maxSize: number; // 0 = native, or 720, 1080, 1440, 1920
  bitRate: string; // e.g. '8M', '16M'
  maxFps: number; // 0 = default, or 30, 60, 90, 120
  recordEnabled: boolean;
  recordPath: string;
  stayAwake: boolean;
  turnScreenOff: boolean;
  alwaysOnTop: boolean;
  noAudio: boolean;
}

export type CameraFacing = 'front' | 'back';
export type CameraResolution = '480p' | '720p' | '1080p' | '1440p';
export type CameraMethod = 'auto' | 'scrcpy' | 'webrtc';

export type CameraErrorCode =
  | 'CAMERA_CONFIG_REJECTED'
  | 'CAMERA_ACCESS_DENIED'
  | 'UNSUPPORTED_RESOLUTION'
  | 'UNSUPPORTED_FPS'
  | 'CAMERA_INIT_FAILED'
  | 'SCRCPY_MISSING'
  | 'UNKNOWN';

export interface CameraStartResult extends OperationResult {
  errorCode?: CameraErrorCode;
  activeEngine?: 'scrcpy' | 'webrtc';
  fallbackRecommended?: boolean;
  attemptedConfigs?: string[];
  activeConfig?: string;
}

export interface CameraInfo {
  id: string;
  facing: 'front' | 'back' | 'external';
  sizes: string[];
  supportedFps: number[];
  rawLine: string;
}

export interface CameraStreamOptions {
  method: CameraMethod;
  facing: CameraFacing;
  cameraId?: string;
  resolution: CameraResolution;
  fps: 15 | 24 | 30 | 60;
  bitRate: '2M' | '4M' | '8M' | '12M';
  audioEnabled: boolean;
  fullscreen: boolean;
  recordEnabled: boolean;
  recordPath: string;
  autoAdaptQuality: boolean;
}

export interface RecordingFile {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
  source: 'camera' | 'mirroring';
}

export interface WebRtcSignalingStatus {
  running: boolean;
  port: number;
  localUrls: string[];
  connectedPeers: number;
}

export interface WebRtcSignalMessage {
  peerId: string;
  type: 'offer' | 'answer' | 'ice-candidate' | 'peer-joined' | 'peer-left' | 'control' | 'status';
  payload: unknown;
}

export interface DevicePowerTelemetry {
  displayOn: boolean;
  wakefulness: string;
  batteryLevel: number | null;
  temperatureC: number | null;
}

export interface ObsIntegrationStatus {
  obsInstalled: boolean;
  obsPath: string;
  obsVersion: string;
  nativePluginInstalled: boolean;
  nativePluginPath: string;
  virtualCamRegistered: boolean;
  bridgeRunning: boolean;
  screenOutputActive: boolean;
  cameraOutputActive: boolean;
}

export interface AppSettings {
  adbPath: string;
  scrcpyPath: string;
  autoReconnect: boolean;
  reconnectIntervalSec: number;
  scanPorts: number[];
  scanTimeoutMs: number;
  scanConcurrency: number;
  defaultScrcpyOptions: ScrcpyOptions;
}

export interface SystemStatus {
  platform: string;
  uninstallMode?: 'windows' | 'portable' | 'mac' | 'appimage';
  adbAvailable: boolean;
  adbPath: string;
  adbVersion: string;
  adbServerRunning: boolean;
  scrcpyAvailable: boolean;
  scrcpyPath: string;
  scrcpyVersion: string;
  localSubnets: Array<{
    interfaceName: string;
    ip: string;
    cidr: string;
    subnetPrefix: string;
  }>;
}

export interface PairRequest {
  ip: string;
  pairingPort: number;
  pairingCode: string;
}

export interface QrPairSession {
  sessionId: string;
  qrDataUrl: string;
  serviceName: string;
  expiresAt: string;
}

export interface QrPairStatusEvent {
  sessionId: string;
  state: 'waiting' | 'pairing' | 'connecting' | 'paired' | 'connected' | 'error' | 'cancelled';
  message: string;
  ip?: string;
  pairingPort?: number;
  device?: AndroidDevice;
}

export interface ConnectRequest {
  ip: string;
  port: number;
  deviceName?: string;
}

export interface OperationResult<T = unknown> {
  ok: boolean;
  message: string;
  data?: T;
  errorCode?: string;
}

export interface ConnectionHistoryEntry {
  id: string;
  timestamp: string;
  action: 'pair' | 'connect' | 'disconnect' | 'reconnect' | 'scrcpy_start' | 'scrcpy_stop' | 'diagnostic';
  deviceName: string;
  target: string;
  status: 'success' | 'warning' | 'error';
  message: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: 'adb' | 'discovery' | 'scrcpy' | 'system';
  message: string;
}

export interface DiagnosticIssue {
  id: string;
  code: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  description: string;
  cause: string;
  repairAction?:
    | 'restart_adb'
    | 'reconnect_device'
    | 'disconnect_all'
    | 'clear_adb_state'
    | 'open_settings'
    | 'open_pair';
  repairLabel?: string;
  targetSerial?: string;
}

export interface WirelessDebugAPI {
  openUninstallSettings: () => Promise<void>;
  getSystemStatus: () => Promise<SystemStatus>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<OperationResult<AppSettings>>;
  selectExecutable: (kind: 'adb' | 'scrcpy') => Promise<string | null>;
  selectRecordFolder: () => Promise<string | null>;

  // Discovery & Devices
  refreshDevices: () => Promise<OperationResult<AndroidDevice[]>>;
  scanNetwork: () => Promise<OperationResult<AndroidDevice[]>>;

  // Pairing & Connection
  pairDevice: (req: PairRequest) => Promise<OperationResult>;
  startQrPairing: () => Promise<OperationResult<QrPairSession>>;
  cancelQrPairing: () => Promise<void>;
  connectDevice: (req: ConnectRequest) => Promise<OperationResult<AndroidDevice>>;
  disconnectDevice: (serial: string) => Promise<OperationResult>;
  disconnectAll: () => Promise<OperationResult>;
  connectAllSaved: () => Promise<OperationResult<{ connected: number; failed: number }>>;

  // Saved Devices
  getSavedDevices: () => Promise<SavedDevice[]>;
  renameSavedDevice: (id: string, name: string) => Promise<SavedDevice[]>;
  removeSavedDevice: (id: string) => Promise<SavedDevice[]>;

  // scrcpy
  startScrcpy: (serial: string, options: ScrcpyOptions) => Promise<OperationResult>;
  stopScrcpy: (serial: string) => Promise<OperationResult>;
  getRunningScrcpy: () => Promise<string[]>;

  // Camera Streaming (Method B: scrcpy camera + Method A: local WebRTC)
  listDeviceCameras: (serial: string) => Promise<OperationResult<CameraInfo[]>>;
  startScrcpyCamera: (serial: string, options: CameraStreamOptions) => Promise<CameraStartResult>;
  stopScrcpyCamera: (serial: string) => Promise<OperationResult>;
  getRunningCameraStreams: () => Promise<string[]>;

  startWebRtcServer: () => Promise<OperationResult<WebRtcSignalingStatus>>;
  stopWebRtcServer: () => Promise<OperationResult<WebRtcSignalingStatus>>;
  getWebRtcStatus: () => Promise<WebRtcSignalingStatus>;
  sendWebRtcSignal: (msg: WebRtcSignalMessage) => Promise<OperationResult>;
  setupAdbReverseForWebRtc: (serial: string) => Promise<OperationResult>;
  openPhoneCameraSender: (serial: string, facing?: CameraFacing) => Promise<OperationResult>;
  getDevicePowerTelemetry: (serial: string) => Promise<OperationResult<DevicePowerTelemetry>>;
  setPhoneScreenState: (serial: string, screenOff: boolean) => Promise<OperationResult<DevicePowerTelemetry>>;

  // OBS Studio Integration (Native Plugin + Virtual Camera)
  getObsStatus: () => Promise<ObsIntegrationStatus>;
  installObsPlugin: () => Promise<OperationResult<ObsIntegrationStatus>>;
  registerVirtualCamera: () => Promise<OperationResult<ObsIntegrationStatus>>;
  startObsOutput: (opts: { screen: boolean; camera: boolean }) => Promise<OperationResult<ObsIntegrationStatus>>;
  stopObsOutput: () => Promise<OperationResult<ObsIntegrationStatus>>;
  pushObsCameraFrame: (
    channel: 1 | 2 | 3,
    width: number,
    height: number,
    fps: number,
    rgbaBytes: Uint8Array
  ) => void;

  // Recordings & Snapshots
  listRecordings: () => Promise<RecordingFile[]>;
  openRecording: (filePath: string) => Promise<OperationResult>;
  openRecordingsFolder: () => Promise<OperationResult>;
  deleteRecording: (filePath: string) => Promise<OperationResult>;
  saveRecordedBlob: (
    bytes: Uint8Array,
    filename: string,
    folder?: string
  ) => Promise<OperationResult<RecordingFile>>;
  saveSnapshot: (dataUrl: string, folder?: string) => Promise<OperationResult<string>>;

  // Diagnostics & ADB Maintenance
  runDiagnostics: () => Promise<DiagnosticIssue[]>;
  restartAdb: () => Promise<OperationResult>;
  clearAdbState: (confirmEraseKeys: boolean) => Promise<OperationResult>;

  // History & Logs
  getHistory: () => Promise<ConnectionHistoryEntry[]>;
  clearHistory: () => Promise<void>;
  getLogs: () => Promise<LogEntry[]>;
  clearLogs: () => Promise<void>;

  // Events from main process
  onDevicesUpdated: (cb: (devices: AndroidDevice[]) => void) => () => void;
  onQrPairStatus: (cb: (ev: QrPairStatusEvent) => void) => () => void;
  onLogAdded: (cb: (entry: LogEntry) => void) => () => void;
  onScrcpyExited: (cb: (payload: { serial: string; code: number | null; stderr?: string }) => void) => () => void;
  onCameraExited: (cb: (payload: { serial: string; code: number | null; stderr?: string }) => void) => () => void;
  onWebRtcSignal: (cb: (msg: WebRtcSignalMessage) => void) => () => void;
  onWebRtcStatusChanged: (cb: (status: WebRtcSignalingStatus) => void) => () => void;
}
