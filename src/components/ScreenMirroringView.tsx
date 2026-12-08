import React, { useEffect, useState } from 'react';
import {
  MonitorPlay,
  Play,
  Square,
  FolderOpen,
  Smartphone,
  Video,
  Maximize,
  Sun,
  Moon,
  Tv,
} from 'lucide-react';
import type { AndroidDevice, ScrcpyOptions, SystemStatus } from '../types/ipc';

interface ScreenMirroringViewProps {
  systemStatus: SystemStatus | null;
  devices: AndroidDevice[];
  options: ScrcpyOptions;
  obsScreenActive?: boolean;
  onChangeOptions: (opts: ScrcpyOptions) => void;
  onStartScrcpy: (serial: string, opts: ScrcpyOptions) => void;
  onStopScrcpy: (serial: string) => void;
  onToggleObsScreen?: (enable: boolean) => void;
  onSelectRecordFolder: () => Promise<string | null>;
}

export const ScreenMirroringView: React.FC<ScreenMirroringViewProps> = ({
  systemStatus,
  devices,
  options,
  obsScreenActive = false,
  onChangeOptions,
  onStartScrcpy,
  onStopScrcpy,
  onToggleObsScreen,
  onSelectRecordFolder,
}) => {
  const connectedDevices = devices.filter((d) => d.status === 'connected');
  const [selectedSerial, setSelectedSerial] = useState<string>('');

  useEffect(() => {
    if (connectedDevices.length > 0 && !connectedDevices.some((d) => d.serial === selectedSerial)) {
      setSelectedSerial(connectedDevices[0].serial);
    } else if (connectedDevices.length === 0) {
      setSelectedSerial('');
    }
  }, [connectedDevices, selectedSerial]);

  const activeDevice = connectedDevices.find((d) => d.serial === selectedSerial);
  const isRunning = Boolean(activeDevice?.scrcpyRunning);

  const handleBrowseFolder = async () => {
    const folder = await onSelectRecordFolder();
    if (folder) {
      onChangeOptions({ ...options, recordPath: folder });
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">Screen Mirroring (scrcpy)</h2>
        <p className="text-sm text-slate-500">
          Mirror your Android screen with custom resolution, bitrate, frame rate, and
          recording options.
        </p>
      </div>

      {!systemStatus?.scrcpyAvailable && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-800">
          <strong>scrcpy.exe not found.</strong> Set the scrcpy executable path in <strong>Settings</strong> before starting screen mirroring.
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-6 space-y-6">
        {/* Device Selector & Launch */}
        <div className="flex flex-col sm:flex-row sm:items-end gap-4 pb-5 border-b border-slate-100">
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Target Connected Device
            </label>
            <div className="relative">
              <Smartphone className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <select
                value={selectedSerial}
                onChange={(e) => setSelectedSerial(e.target.value)}
                disabled={connectedDevices.length === 0}
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 disabled:text-slate-400"
              >
                {connectedDevices.length === 0 ? (
                  <option value="">No connected devices available</option>
                ) : (
                  connectedDevices.map((d) => (
                    <option key={d.serial} value={d.serial}>
                      {d.name} ({d.serial}) {d.scrcpyRunning ? '• Mirroring Active' : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="shrink-0">
            {isRunning ? (
              <button
                type="button"
                disabled={!selectedSerial}
                onClick={() => onStopScrcpy(selectedSerial)}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 shadow-sm"
              >
                <Square className="w-4 h-4" />
                Stop Mirroring
              </button>
            ) : (
              <button
                type="button"
                disabled={!selectedSerial || !systemStatus?.scrcpyAvailable}
                onClick={() => onStartScrcpy(selectedSerial, options)}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 shadow-sm"
              >
                <Play className="w-4 h-4" />
                Start Mirroring
              </button>
            )}
          </div>
        </div>

        {/* Video Quality Settings */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Max Resolution
            </label>
            <select
              value={options.maxSize}
              onChange={(e) => onChangeOptions({ ...options, maxSize: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value={0}>Native (Full Resolution)</option>
              <option value={1080}>1080p (1080 max)</option>
              <option value={1440}>1440p (1440 max)</option>
              <option value={1920}>1920p (1920 max)</option>
              <option value={2560}>2560p (2560 max)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Video Bitrate
            </label>
            <select
              value={options.bitRate}
              onChange={(e) => onChangeOptions({ ...options, bitRate: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="4M">4 Mbps (Low Latency / Weak Wi-Fi)</option>
              <option value="8M">8 Mbps (Balanced Default)</option>
              <option value="12M">12 Mbps (High Quality)</option>
              <option value="16M">16 Mbps (Very High)</option>
              <option value="24M">24 Mbps (Ultra)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Frame Rate (FPS)
            </label>
            <select
              value={options.maxFps}
              onChange={(e) => onChangeOptions({ ...options, maxFps: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value={0}>Default (Device Native)</option>
              <option value={30}>30 FPS</option>
              <option value={60}>60 FPS</option>
              <option value={90}>90 FPS</option>
              <option value={120}>120 FPS</option>
            </select>
          </div>
        </div>

        {/* Display & Power Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={options.fullscreen}
              onChange={(e) => onChangeOptions({ ...options, fullscreen: e.target.checked })}
              className="w-4 h-4 text-blue-600 rounded border-slate-300"
            />
            <Maximize className="w-4 h-4 text-slate-500" />
            <div>
              <span className="text-sm font-medium text-slate-800 block">Fullscreen Mode</span>
              <span className="text-xs text-slate-500">Launch scrcpy in fullscreen</span>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={options.stayAwake}
              onChange={(e) => onChangeOptions({ ...options, stayAwake: e.target.checked })}
              className="w-4 h-4 text-blue-600 rounded border-slate-300"
            />
            <Sun className="w-4 h-4 text-slate-500" />
            <div>
              <span className="text-sm font-medium text-slate-800 block">Keep Screen Awake</span>
              <span className="text-xs text-slate-500">Prevent phone from sleeping</span>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={options.turnScreenOff}
              onChange={(e) => onChangeOptions({ ...options, turnScreenOff: e.target.checked })}
              className="w-4 h-4 text-blue-600 rounded border-slate-300"
            />
            <Moon className="w-4 h-4 text-slate-500" />
            <div>
              <span className="text-sm font-medium text-slate-800 block">
                Turn Off Phone Display
              </span>
              <span className="text-xs text-slate-500">Save battery while mirroring</span>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={options.alwaysOnTop}
              onChange={(e) => onChangeOptions({ ...options, alwaysOnTop: e.target.checked })}
              className="w-4 h-4 text-blue-600 rounded border-slate-300"
            />
            <MonitorPlay className="w-4 h-4 text-slate-500" />
            <div>
              <span className="text-sm font-medium text-slate-800 block">Always on Top</span>
              <span className="text-xs text-slate-500">Keep mirror window above others</span>
            </div>
          </label>
        </div>

        {/* Screen Recording */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={options.recordEnabled}
              onChange={(e) => onChangeOptions({ ...options, recordEnabled: e.target.checked })}
              className="w-4 h-4 text-blue-600 rounded border-slate-300"
            />
            <Video className="w-4 h-4 text-slate-600" />
            <span className="text-sm font-medium text-slate-800">
              Record Screen to MP4 while mirroring
            </span>
          </label>

          {options.recordEnabled && (
            <div className="flex gap-2 pl-6">
              <input
                type="text"
                placeholder="Default: Windows Videos folder"
                value={options.recordPath}
                onChange={(e) => onChangeOptions({ ...options, recordPath: e.target.value })}
                className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={handleBrowseFolder}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <FolderOpen className="w-4 h-4" />
                Browse
              </button>
            </div>
          )}
        </div>

        {/* Direct OBS Studio Output for Screen Mirroring */}
        {onToggleObsScreen && (
          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Tv className="w-4 h-4 text-blue-600" />
              <div>
                <span className="text-sm font-medium text-slate-800 block">
                  Stream Screen Mirror to OBS Studio (PhoneLink Screen)
                </span>
                <span className="text-xs text-slate-500">
                  Publishes the scrcpy mirror window to OBS Native Plugin &amp; Video Capture Device
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleObsScreen(!obsScreenActive)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors shrink-0 ${
                obsScreenActive
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {obsScreenActive ? 'OBS Screen Output: ON' : 'Send Screen to OBS'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
