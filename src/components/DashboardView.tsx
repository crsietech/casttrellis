import React, { useState } from 'react';
import {
  RefreshCw,
  Radar,
  Link2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Wifi,
  Terminal,
  MonitorPlay,
  Edit3,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import type { AndroidDevice, SavedDevice, SystemStatus } from '../types/ipc';
import { DeviceCard } from './DeviceCard';

interface DashboardViewProps {
  systemStatus: SystemStatus | null;
  devices: AndroidDevice[];
  savedDevices: SavedDevice[];
  scanning: boolean;
  refreshing: boolean;
  busy: boolean;
  onScanNetwork: () => void;
  onRefreshDevices: () => void;
  onConnectAll: () => void;
  onConnect: (device: AndroidDevice) => void;
  onDisconnect: (device: AndroidDevice) => void;
  onStartScrcpy: (device: AndroidDevice) => void;
  onStopScrcpy: (device: AndroidDevice) => void;
  onPair: (device: AndroidDevice) => void;
  onReconnectSaved: (saved: SavedDevice) => void;
  onRenameSaved: (id: string, name: string) => void;
  onRemoveSaved: (id: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  systemStatus,
  devices,
  savedDevices,
  scanning,
  refreshing,
  busy,
  onScanNetwork,
  onRefreshDevices,
  onConnectAll,
  onConnect,
  onDisconnect,
  onStartScrcpy,
  onStopScrcpy,
  onPair,
  onReconnectSaved,
  onRenameSaved,
  onRemoveSaved,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const connectedCount = devices.filter((d) => d.status === 'connected').length;
  const wirelessCount = devices.filter(
    (d) => d.connectionType !== 'usb' && (d.status === 'connected' || d.status === 'discovered')
  ).length;

  return (
    <div className="space-y-6">
      {/* Header & Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Dashboard</h2>
          <p className="text-sm text-slate-500">
            Manage Android Wireless Debugging connections and launch scrcpy screen mirroring.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={scanning || busy}
            onClick={onScanNetwork}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 shadow-sm transition-colors"
          >
            <Radar className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning...' : 'Scan Network'}
          </button>

          <button
            type="button"
            disabled={refreshing || busy}
            onClick={onRefreshDevices}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 shadow-sm transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Devices
          </button>

          <button
            type="button"
            disabled={busy || savedDevices.length === 0}
            onClick={onConnectAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 shadow-sm transition-colors"
          >
            <Link2 className="w-4 h-4" />
            Connect All
          </button>
        </div>
      </div>

      {/* System & Service Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Device Discovery Status */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Device Discovery
            </span>
            <Radar className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-lg font-semibold text-slate-900">
              {scanning ? 'Scanning...' : `${devices.length} Found`}
            </span>
            <span className="text-xs text-slate-500">{connectedCount} connected</span>
          </div>
          <p className="mt-1 text-xs text-slate-400 truncate">
            {systemStatus?.localSubnets.length
              ? `Subnet: ${systemStatus.localSubnets[0].subnetPrefix}.0/24`
              : 'No active IPv4 subnet'}
          </p>
        </div>

        {/* Wireless Debugging Status */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              Wireless Debugging
            </span>
            <Wifi className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-lg font-semibold text-slate-900">
              {wirelessCount > 0 ? 'Active' : 'Ready'}
            </span>
            {wirelessCount > 0 && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                {wirelessCount} wireless
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">mDNS &amp; dynamic port aware</p>
        </div>

        {/* ADB Service Status */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              ADB Service
            </span>
            <Terminal className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            {systemStatus?.adbAvailable ? (
              systemStatus.adbServerRunning ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="text-lg font-semibold text-slate-900">Running</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="text-lg font-semibold text-slate-900">Stopped</span>
                </>
              )
            ) : (
              <>
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="text-lg font-semibold text-rose-700">Missing</span>
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400 truncate">
            {systemStatus?.adbVersion ? `v${systemStatus.adbVersion}` : 'Configure adb.exe in Settings'}
          </p>
        </div>

        {/* scrcpy Status */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
              scrcpy Installation
            </span>
            <MonitorPlay className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            {systemStatus?.scrcpyAvailable ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-lg font-semibold text-slate-900">Installed</span>
              </>
            ) : (
              <>
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="text-lg font-semibold text-rose-700">Missing</span>
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400 truncate">
            {systemStatus?.scrcpyVersion
              ? `Genymobile v${systemStatus.scrcpyVersion}`
              : 'Configure scrcpy.exe in Settings'}
          </p>
        </div>
      </div>

      {/* Active & Discovered Devices */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-slate-900">Devices</h3>
          <span className="text-xs text-slate-500">
            {devices.length === 0 ? 'No devices detected yet' : `${devices.length} device(s)`}
          </span>
        </div>

        {devices.length === 0 ? (
          <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center">
            <Radar className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700">No Android devices detected</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Enable <strong>Wireless debugging</strong> in Android Developer Options on the same
              Wi-Fi network, then click <strong>Scan Network</strong> or go to{' '}
              <strong>Pair Device</strong>.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {devices.map((device) => (
              <DeviceCard
                key={device.id}
                device={device}
                busy={busy}
                onConnect={onConnect}
                onDisconnect={onDisconnect}
                onStartScrcpy={onStartScrcpy}
                onStopScrcpy={onStopScrcpy}
                onPair={onPair}
              />
            ))}
          </div>
        )}
      </section>

      {/* Saved Devices */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Saved Devices</h3>
            <p className="text-xs text-slate-500">
              IP addresses and ports are revalidated before reconnecting.
            </p>
          </div>
        </div>

        {savedDevices.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 text-xs text-slate-500">
            No saved devices yet. Once you connect to a device, it will appear here for one-click
            reconnection.
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm divide-y divide-slate-100">
            {savedDevices.map((saved) => {
              const isEditing = editingId === saved.id;
              return (
                <div
                  key={saved.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    {isEditing ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          className="px-2.5 py-1 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onRenameSaved(saved.id, editingName);
                            setEditingId(null);
                          }}
                          className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-md"
                          title="Save name"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-md"
                          title="Cancel"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm font-semibold text-slate-900 truncate">{saved.name}</p>
                        <p className="text-xs text-slate-500">
                          {saved.manufacturer} {saved.model} • Last:{' '}
                          <span className="font-mono">
                            {saved.lastIp}:{saved.lastPort}
                          </span>{' '}
                          • {new Date(saved.lastConnectedAt).toLocaleString()}
                        </p>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onReconnectSaved(saved)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Reconnect
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(saved.id);
                        setEditingName(saved.name);
                      }}
                      className="p-1.5 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
                      title="Rename device"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveSaved(saved.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                      title="Remove saved device"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
