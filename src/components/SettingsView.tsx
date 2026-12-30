import React, { useEffect, useState } from 'react';
import { FolderOpen, Save, CheckCircle2 } from 'lucide-react';
import type { AppSettings, SystemStatus } from '../types/ipc';

const uninstallOptions = {
  windows: ['Open Windows uninstall settings', 'Close CastTrellis after opening Windows Settings. Find CastTrellis in the app list and choose Uninstall.'],
  portable: ['Show in File Explorer', 'Close CastTrellis and delete the portable EXE or the extracted app folder. Save any recordings in that folder first.'],
  mac: ['Show in Finder', 'Quit CastTrellis, then move CastTrellis.app to the Trash.'],
  appimage: ['Show AppImage in file manager', 'Quit CastTrellis, then delete the CastTrellis AppImage.'],
};

interface SettingsViewProps {
  settings: AppSettings;
  systemStatus: SystemStatus | null;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onSelectExecutable: (kind: 'adb' | 'scrcpy') => Promise<string | null>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  systemStatus,
  onSaveSettings,
  onSelectExecutable,
}) => {
  const uninstall = systemStatus?.uninstallMode && uninstallOptions[systemStatus.uninstallMode];
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [portsInput, setPortsInput] = useState(settings.scanPorts.join(', '));
  const [savedBanner, setSavedBanner] = useState(false);
  const [uninstallError, setUninstallError] = useState(false);

  useEffect(() => {
    setDraft(settings);
    setPortsInput(settings.scanPorts.join(', '));
  }, [settings]);

  const handleBrowse = async (kind: 'adb' | 'scrcpy') => {
    const picked = await onSelectExecutable(kind);
    if (picked) {
      setDraft((prev) => ({
        ...prev,
        [kind === 'adb' ? 'adbPath' : 'scrcpyPath']: picked,
      }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPorts = portsInput
      .split(',')
      .map((p) => Number(p.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);

    await onSaveSettings({
      ...draft,
      scanPorts: parsedPorts.length > 0 ? parsedPorts : [5555],
    });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3000);
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500">
          Configure ADB/scrcpy executable paths, auto-reconnection, and network discovery.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-6 space-y-6"
      >
        {/* Executable Paths */}
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Executables
          </h3>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ADB Executable Path (leave blank for auto-detection)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={systemStatus?.adbPath || 'Auto-detect adb.exe'}
                value={draft.adbPath}
                onChange={(e) => setDraft({ ...draft, adbPath: e.target.value })}
                className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => handleBrowse('adb')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <FolderOpen className="w-4 h-4" />
                Browse
              </button>
            </div>
            {systemStatus?.adbPath && (
              <p className="mt-1 text-[11px] text-slate-400 font-mono truncate">
                Resolved: {systemStatus.adbPath}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              scrcpy executable path (leave blank for auto-detection)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={systemStatus?.scrcpyPath || 'Auto-detect scrcpy.exe'}
                value={draft.scrcpyPath}
                onChange={(e) => setDraft({ ...draft, scrcpyPath: e.target.value })}
                className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => handleBrowse('scrcpy')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <FolderOpen className="w-4 h-4" />
                Browse
              </button>
            </div>
            {systemStatus?.scrcpyPath && (
              <p className="mt-1 text-[11px] text-slate-400 font-mono truncate">
                Resolved: {systemStatus.scrcpyPath}
              </p>
            )}
          </div>
        </div>

        {/* Auto Reconnect */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Auto-Reconnection
          </h3>

          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoReconnect}
              onChange={(e) => setDraft({ ...draft, autoReconnect: e.target.checked })}
              className="w-4 h-4 text-blue-600 rounded border-slate-300"
            />
            <span className="text-sm text-slate-700">
              Automatically reconnect offline wireless devices when reachable
            </span>
          </label>

          <div className="max-w-xs">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Check Interval (seconds)
            </label>
            <input
              type="number"
              min={5}
              max={120}
              value={draft.reconnectIntervalSec}
              onChange={(e) =>
                setDraft({ ...draft, reconnectIntervalSec: Number(e.target.value) || 10 })
              }
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Network Scan */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Local Network Discovery
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Scan Ports (comma-separated)
              </label>
              <input
                type="text"
                value={portsInput}
                onChange={(e) => setPortsInput(e.target.value)}
                placeholder="5555"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Timeout (ms)
              </label>
              <input
                type="number"
                min={150}
                max={2000}
                value={draft.scanTimeoutMs}
                onChange={(e) =>
                  setDraft({ ...draft, scanTimeoutMs: Number(e.target.value) || 350 })
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Max Concurrency
              </label>
              <input
                type="number"
                min={4}
                max={48}
                value={draft.scanConcurrency}
                onChange={(e) =>
                  setDraft({ ...draft, scanConcurrency: Number(e.target.value) || 24 })
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-slate-100">
          {savedBanner ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
              Settings saved
            </span>
          ) : (
            <span />
          )}

          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
          >
            <Save className="w-4 h-4" />
            Save Settings
          </button>
        </div>
      </form>
      {uninstall && (
        <section className="mt-6 border-t border-slate-200 pt-4">
          <h3 className="text-sm font-semibold text-slate-900">Uninstall CastTrellis</h3>
          <p className="mt-1 text-sm text-slate-600">
            {uninstall[1]}
          </p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
            onClick={async () => {
              setUninstallError(false);
              try {
                await window.wirelessDebug.openUninstallSettings();
              } catch {
                setUninstallError(true);
              }
            }}
          >
            {uninstall[0]}
          </button>
          {uninstallError && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {systemStatus?.uninstallMode === 'windows'
                ? 'Press Win + I and select Apps, then Installed apps or Apps & features.'
                : 'Could not show the app. Open its download or installation folder manually.'}
            </p>
          )}
        </section>
      )}
    </div>
  );
};
