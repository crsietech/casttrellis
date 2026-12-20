import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type {
  AndroidDevice,
  AppSettings,
  CameraStreamOptions,
  ConnectionHistoryEntry,
  DiagnosticIssue,
  LogEntry,
  ObsIntegrationStatus,
  RecordingFile,
  SavedDevice,
  ScrcpyOptions,
  SystemStatus,
  WebRtcSignalingStatus,
} from './types/ipc';
import { Sidebar, type NavTab } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { DiscoverView } from './components/DiscoverView';
import { PairDeviceView } from './components/PairDeviceView';
import { ConnectedDevicesView } from './components/ConnectedDevicesView';
import { ScreenMirroringView } from './components/ScreenMirroringView';
import { CameraStreamingView } from './components/CameraStreamingView';
import { ObsStudioView } from './components/ObsStudioView';
import { RecordingsView } from './components/RecordingsView';
import { HistoryAndDiagnosticsView } from './components/HistoryAndDiagnosticsView';
import { SettingsView } from './components/SettingsView';

const DEFAULT_SCRCPY_OPTS: ScrcpyOptions = {
  fullscreen: false,
  maxSize: 1920,
  bitRate: '8M',
  maxFps: 60,
  recordEnabled: false,
  recordPath: '',
  stayAwake: true,
  turnScreenOff: false,
  alwaysOnTop: false,
  noAudio: false,
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [scrcpyOptions, setScrcpyOptions] = useState<ScrcpyOptions>(DEFAULT_SCRCPY_OPTS);

  const [devices, setDevices] = useState<AndroidDevice[]>([]);
  const [savedDevices, setSavedDevices] = useState<SavedDevice[]>([]);
  const [history, setHistory] = useState<ConnectionHistoryEntry[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticIssue[]>([]);
  const [recordings, setRecordings] = useState<RecordingFile[]>([]);
  const [runningCameraSerials, setRunningCameraSerials] = useState<string[]>([]);
  const [webrtcStatus, setWebrtcStatus] = useState<WebRtcSignalingStatus>({
    running: false,
    port: 8765,
    localUrls: [],
    connectedPeers: 0,
  });
  const [obsStatus, setObsStatus] = useState<ObsIntegrationStatus | null>(null);

  const [scanning, setScanning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prefillPairDevice, setPrefillPairDevice] = useState<AndroidDevice | null>(null);

  const [toast, setToast] = useState<{ ok: boolean; message: string } | null>(null);

  const showToast = useCallback((ok: boolean, message: string) => {
    setToast({ ok, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadAll = useCallback(async () => {
    const api = window.wirelessDebug;
    if (!api) return;
    const [sys, cfg, devRes, saved, hist, logList, diag, recs, camRunning, rtcStat, obsStat] =
      await Promise.all([
        api.getSystemStatus(),
        api.getSettings(),
        api.refreshDevices(),
        api.getSavedDevices(),
        api.getHistory(),
        api.getLogs(),
        api.runDiagnostics(),
        api.listRecordings(),
        api.getRunningCameraStreams(),
        api.getWebRtcStatus(),
        api.getObsStatus(),
      ]);
    setSystemStatus(sys);
    setSettings(cfg);
    setScrcpyOptions(cfg.defaultScrcpyOptions);
    if (devRes.data) setDevices(devRes.data);
    setSavedDevices(saved);
    setHistory(hist);
    setLogs(logList);
    setDiagnostics(diag);
    setRecordings(recs);
    setRunningCameraSerials(camRunning);
    setWebrtcStatus(rtcStat);
    setObsStatus(obsStat);
  }, []);

  useEffect(() => {
    void loadAll();
    const api = window.wirelessDebug;
    if (!api) return;

    const unsubDevices = api.onDevicesUpdated((nextDevices) => {
      setDevices(nextDevices);
    });
    const unsubLogs = api.onLogAdded((entry) => {
      setLogs((prev) => [entry, ...prev].slice(0, 500));
    });
    const unsubScrcpy = api.onScrcpyExited(({ serial, code, stderr }) => {
      if (code && code !== 0) {
        showToast(false, `scrcpy exited for ${serial} (code ${code})${stderr ? `: ${stderr}` : ''}`);
      }
      void api.refreshDevices().then((r) => {
        if (r.data) setDevices(r.data);
      });
    });
    const unsubCamera = api.onCameraExited(({ serial, code, stderr }) => {
      if (code && code !== 0) {
        showToast(
          false,
          `Camera stream exited for ${serial} (code ${code})${stderr ? `: ${stderr}` : ''}`
        );
      }
      void api.getRunningCameraStreams().then(setRunningCameraSerials);
      void api.listRecordings().then(setRecordings);
    });
    const unsubWebrtcStatus = api.onWebRtcStatusChanged((status) => {
      setWebrtcStatus(status);
    });

    return () => {
      unsubDevices();
      unsubLogs();
      unsubScrcpy();
      unsubCamera();
      unsubWebrtcStatus();
    };
  }, [loadAll, showToast]);

  const syncAfterAction = useCallback(async () => {
    const api = window.wirelessDebug;
    const [sys, saved, hist, diag] = await Promise.all([
      api.getSystemStatus(),
      api.getSavedDevices(),
      api.getHistory(),
      api.runDiagnostics(),
    ]);
    setSystemStatus(sys);
    setSavedDevices(saved);
    setHistory(hist);
    setDiagnostics(diag);
  }, []);

  const handleRefreshDevices = async () => {
    setRefreshing(true);
    try {
      const res = await window.wirelessDebug.refreshDevices();
      if (res.data) setDevices(res.data);
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setRefreshing(false);
    }
  };

  const handleScanNetwork = async () => {
    setScanning(true);
    try {
      const res = await window.wirelessDebug.scanNetwork();
      if (res.data) setDevices(res.data);
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setScanning(false);
    }
  };

  const handleConnect = async (device: AndroidDevice) => {
    if (!device.ip || !device.port) {
      setPrefillPairDevice(device);
      setActiveTab('pair');
      return;
    }
    setBusy(true);
    try {
      const res = await window.wirelessDebug.connectDevice({
        ip: device.ip,
        port: device.port,
        deviceName: device.name,
      });
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (device: AndroidDevice) => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.disconnectDevice(device.serial);
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectAll = async () => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.disconnectAll();
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConnectAll = async () => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.connectAllSaved();
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleStartScrcpy = async (serial: string, opts: ScrcpyOptions) => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.startScrcpy(serial, opts);
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleStopScrcpy = async (serial: string) => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.stopScrcpy(serial);
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleReconnectSaved = async (saved: SavedDevice) => {
    setBusy(true);
    try {
      // Check if mDNS currently advertises a fresh port for this IP
      const refreshed = await window.wirelessDebug.refreshDevices();
      const freshMatch = refreshed.data?.find(
        (d) => d.ip === saved.lastIp && d.port && d.status !== 'pairing_available'
      );
      const portToUse = freshMatch?.port ?? saved.lastPort;

      const res = await window.wirelessDebug.connectDevice({
        ip: saved.lastIp,
        port: portToUse,
        deviceName: saved.name,
      });
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRenameSaved = async (id: string, name: string) => {
    const updated = await window.wirelessDebug.renameSavedDevice(id, name);
    setSavedDevices(updated);
  };

  const handleRemoveSaved = async (id: string) => {
    const updated = await window.wirelessDebug.removeSavedDevice(id);
    setSavedDevices(updated);
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const res = await window.wirelessDebug.saveSettings(next);
    if (res.data) {
      setSettings(res.data);
      setScrcpyOptions(res.data.defaultScrcpyOptions);
    }
    await syncAfterAction();
    showToast(res.ok, res.message);
  };

  const handleRestartAdb = async () => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.restartAdb();
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleClearAdbState = async (confirmEraseKeys: boolean) => {
    setBusy(true);
    try {
      const res = await window.wirelessDebug.clearAdbState(confirmEraseKeys);
      await syncAfterAction();
      showToast(res.ok, res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRepairAction = async (issue: DiagnosticIssue) => {
    switch (issue.repairAction) {
      case 'restart_adb':
      case 'reconnect_device':
        await handleRestartAdb();
        await handleRefreshDevices();
        break;
      case 'disconnect_all':
        await handleDisconnectAll();
        break;
      case 'open_settings':
        setActiveTab('settings');
        break;
      case 'open_pair':
        setActiveTab('pair');
        break;
      default:
        break;
    }
  };

  const hasNativeObs = systemStatus?.platform === 'win32';
  const connectedCount = devices.filter((d) => d.status === 'connected').length;

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 text-slate-900">
      <Sidebar
        platform={systemStatus?.platform}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        connectedCount={connectedCount}
        discoveredCount={devices.length}
      />

      <main className="flex-1 overflow-y-auto p-6 lg:p-8 relative">
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 max-w-md rounded-xl border shadow-lg px-4 py-3 flex items-start gap-2.5 text-xs ${
              toast.ok
                ? 'bg-white border-emerald-200 text-emerald-900'
                : 'bg-white border-rose-200 text-rose-900'
            }`}
          >
            {toast.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <span className="flex-1">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            systemStatus={systemStatus}
            devices={devices}
            savedDevices={savedDevices}
            scanning={scanning}
            refreshing={refreshing}
            busy={busy}
            onScanNetwork={handleScanNetwork}
            onRefreshDevices={handleRefreshDevices}
            onConnectAll={handleConnectAll}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            onStartScrcpy={(dev) => handleStartScrcpy(dev.serial, scrcpyOptions)}
            onStopScrcpy={(dev) => handleStopScrcpy(dev.serial)}
            onPair={(dev) => {
              setPrefillPairDevice(dev);
              setActiveTab('pair');
            }}
            onReconnectSaved={handleReconnectSaved}
            onRenameSaved={handleRenameSaved}
            onRemoveSaved={handleRemoveSaved}
          />
        )}

        {activeTab === 'discover' && (
          <DiscoverView
            systemStatus={systemStatus}
            devices={devices}
            scanning={scanning}
            refreshing={refreshing}
            busy={busy}
            onScanNetwork={handleScanNetwork}
            onRefreshDevices={handleRefreshDevices}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            onStartScrcpy={(dev) => handleStartScrcpy(dev.serial, scrcpyOptions)}
            onStopScrcpy={(dev) => handleStopScrcpy(dev.serial)}
            onPair={(dev) => {
              setPrefillPairDevice(dev);
              setActiveTab('pair');
            }}
          />
        )}

        {activeTab === 'pair' && (
          <PairDeviceView
            prefillDevice={prefillPairDevice}
            devices={devices}
            onPair={async (ip, pairingPort, pairingCode) => {
              const res = await window.wirelessDebug.pairDevice({
                ip,
                pairingPort,
                pairingCode,
              });
              await syncAfterAction();
              return res;
            }}
            onConnect={async (ip, port, deviceName) => {
              const res = await window.wirelessDebug.connectDevice({
                ip,
                port,
                deviceName,
              });
              await syncAfterAction();
              return res;
            }}
          />
        )}

        {activeTab === 'connected' && (
          <ConnectedDevicesView
            devices={devices}
            busy={busy}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            onDisconnectAll={handleDisconnectAll}
            onStartScrcpy={(dev) => handleStartScrcpy(dev.serial, scrcpyOptions)}
            onStopScrcpy={(dev) => handleStopScrcpy(dev.serial)}
            onPair={(dev) => {
              setPrefillPairDevice(dev);
              setActiveTab('pair');
            }}
          />
        )}

        {activeTab === 'mirroring' && (
          <ScreenMirroringView
            systemStatus={systemStatus}
            devices={devices}
            options={scrcpyOptions}
            obsScreenActive={Boolean(obsStatus?.screenOutputActive)}
            onChangeOptions={setScrcpyOptions}
            onStartScrcpy={handleStartScrcpy}
            onStopScrcpy={handleStopScrcpy}
            onToggleObsScreen={hasNativeObs ? async (enable) => {
              const res = enable
                ? await window.wirelessDebug.startObsOutput({
                    screen: true,
                    camera: Boolean(obsStatus?.cameraOutputActive),
                  })
                : await window.wirelessDebug.startObsOutput({
                    screen: false,
                    camera: Boolean(obsStatus?.cameraOutputActive),
                  });
              if (res.data) setObsStatus(res.data);
              showToast(res.ok, res.message);
            } : undefined}
            onSelectRecordFolder={() => window.wirelessDebug.selectRecordFolder()}
          />
        )}

        <div
          className={
            activeTab === 'camera'
              ? 'block'
              : 'fixed -left-[9999px] top-0 w-[640px] h-[360px] opacity-0 pointer-events-none'
          }
        >
          <CameraStreamingView
            systemStatus={systemStatus}
            devices={devices}
            runningCameraSerials={runningCameraSerials}
            webrtcStatus={webrtcStatus}
            obsCameraActive={Boolean(obsStatus?.cameraOutputActive)}
            onEnableObsCamera={hasNativeObs ? () => {
              if (!obsStatus?.cameraOutputActive) {
                void window.wirelessDebug
                  .startObsOutput({
                    screen: Boolean(obsStatus?.screenOutputActive),
                    camera: true,
                  })
                  .then((res) => {
                    if (res.data) setObsStatus(res.data);
                  });
              }
            } : undefined}
            onRefreshCameras={async (serial) => {
              const res = await window.wirelessDebug.listDeviceCameras(serial);
              showToast(res.ok, res.message);
              return res.data ?? [];
            }}
            onStartScrcpyCamera={async (serial: string, opts: CameraStreamOptions) => {
              const res = await window.wirelessDebug.startScrcpyCamera(serial, opts);
              setRunningCameraSerials(await window.wirelessDebug.getRunningCameraStreams());
              showToast(res.ok, res.message);
              return res;
            }}
            onStopScrcpyCamera={async (serial: string) => {
              const res = await window.wirelessDebug.stopScrcpyCamera(serial);
              setRunningCameraSerials(await window.wirelessDebug.getRunningCameraStreams());
              setRecordings(await window.wirelessDebug.listRecordings());
              showToast(res.ok, res.message);
            }}
            onStartWebRtcServer={async () => {
              const res = await window.wirelessDebug.startWebRtcServer();
              if (res.data) setWebrtcStatus(res.data);
              showToast(res.ok, res.message);
            }}
            onStopWebRtcServer={async () => {
              const res = await window.wirelessDebug.stopWebRtcServer();
              if (res.data) setWebrtcStatus(res.data);
              showToast(res.ok, res.message);
            }}
            onSetupAdbReverse={async (serial) => {
              const res = await window.wirelessDebug.setupAdbReverseForWebRtc(serial);
              showToast(res.ok, res.message);
            }}
            onOpenPhoneCameraSender={async (serial, facing) => {
              const res = await window.wirelessDebug.openPhoneCameraSender(serial, facing);
              setWebrtcStatus(await window.wirelessDebug.getWebRtcStatus());
              showToast(res.ok, res.message);
              return res.ok;
            }}
            onSelectRecordFolder={() => window.wirelessDebug.selectRecordFolder()}
            onToast={showToast}
            onRecordingSaved={() => {
              void window.wirelessDebug.listRecordings().then(setRecordings);
            }}
          />
        </div>

        {activeTab === 'obs' && hasNativeObs && (
          <ObsStudioView
            obsStatus={obsStatus}
            busy={busy}
            onRefresh={async () => {
              setObsStatus(await window.wirelessDebug.getObsStatus());
            }}
            onInstallPlugin={async () => {
              setBusy(true);
              try {
                const res = await window.wirelessDebug.installObsPlugin();
                if (res.data) setObsStatus(res.data);
                showToast(res.ok, res.message);
              } finally {
                setBusy(false);
              }
            }}
            onRegisterVcam={async () => {
              setBusy(true);
              try {
                const res = await window.wirelessDebug.registerVirtualCamera();
                if (res.data) setObsStatus(res.data);
                showToast(res.ok, res.message);
              } finally {
                setBusy(false);
              }
            }}
            onStartOutput={async (opts) => {
              setBusy(true);
              try {
                const res = await window.wirelessDebug.startObsOutput(opts);
                if (res.data) setObsStatus(res.data);
                showToast(res.ok, res.message);
              } finally {
                setBusy(false);
              }
            }}
            onStopOutput={async () => {
              setBusy(true);
              try {
                const res = await window.wirelessDebug.stopObsOutput();
                if (res.data) setObsStatus(res.data);
                showToast(res.ok, res.message);
              } finally {
                setBusy(false);
              }
            }}
          />
        )}

        {activeTab === 'recordings' && (
          <RecordingsView
            recordings={recordings}
            onRefresh={async () => {
              setRecordings(await window.wirelessDebug.listRecordings());
            }}
            onOpenRecording={async (filePath) => {
              const res = await window.wirelessDebug.openRecording(filePath);
              if (!res.ok) showToast(false, res.message);
            }}
            onOpenFolder={async () => {
              const res = await window.wirelessDebug.openRecordingsFolder();
              if (!res.ok) showToast(false, res.message);
            }}
            onDeleteRecording={async (filePath) => {
              const res = await window.wirelessDebug.deleteRecording(filePath);
              setRecordings(await window.wirelessDebug.listRecordings());
              showToast(res.ok, res.message);
            }}
          />
        )}

        {activeTab === 'history' && (
          <HistoryAndDiagnosticsView
            diagnostics={diagnostics}
            history={history}
            logs={logs}
            busy={busy}
            onRunDiagnostics={async () => {
              const diag = await window.wirelessDebug.runDiagnostics();
              setDiagnostics(diag);
            }}
            onRestartAdb={handleRestartAdb}
            onDisconnectAll={handleDisconnectAll}
            onClearAdbState={handleClearAdbState}
            onRepairAction={handleRepairAction}
            onClearHistory={async () => {
              await window.wirelessDebug.clearHistory();
              setHistory([]);
            }}
            onClearLogs={async () => {
              await window.wirelessDebug.clearLogs();
              setLogs([]);
            }}
          />
        )}

        {activeTab === 'settings' && settings && (
          <SettingsView
            settings={settings}
            systemStatus={systemStatus}
            onSaveSettings={handleSaveSettings}
            onSelectExecutable={(kind) => window.wirelessDebug.selectExecutable(kind)}
          />
        )}
      </main>
    </div>
  );
};
