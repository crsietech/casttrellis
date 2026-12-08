import React from 'react';
import { Radar, RefreshCw, Wifi } from 'lucide-react';
import type { AndroidDevice, SystemStatus } from '../types/ipc';
import { DeviceCard } from './DeviceCard';

interface DiscoverViewProps {
  systemStatus: SystemStatus | null;
  devices: AndroidDevice[];
  scanning: boolean;
  refreshing: boolean;
  busy: boolean;
  onScanNetwork: () => void;
  onRefreshDevices: () => void;
  onConnect: (device: AndroidDevice) => void;
  onDisconnect: (device: AndroidDevice) => void;
  onStartScrcpy: (device: AndroidDevice) => void;
  onStopScrcpy: (device: AndroidDevice) => void;
  onPair: (device: AndroidDevice) => void;
}

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  systemStatus,
  devices,
  scanning,
  refreshing,
  busy,
  onScanNetwork,
  onRefreshDevices,
  onConnect,
  onDisconnect,
  onStartScrcpy,
  onStopScrcpy,
  onPair,
}) => {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Discover Devices</h2>
          <p className="text-sm text-slate-500">
            Detects Android devices via ADB, mDNS Wireless Debugging services, and local subnet
            checks.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={scanning || busy}
            onClick={onScanNetwork}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 shadow-sm"
          >
            <Radar className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning Local Subnet...' : 'Scan Network'}
          </button>

          <button
            type="button"
            disabled={refreshing || busy}
            onClick={onRefreshDevices}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh ADB &amp; mDNS
          </button>
        </div>
      </div>

      {/* Local Subnets Info */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-800 mb-2">
          <Wifi className="w-4 h-4 text-blue-600" />
          Active PC Network Interfaces
        </div>
        {systemStatus?.localSubnets.length ? (
          <div className="flex flex-wrap gap-2">
            {systemStatus.localSubnets.map((sub) => (
              <div
                key={`${sub.interfaceName}-${sub.ip}`}
                className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700"
              >
                <span className="font-semibold">{sub.interfaceName}:</span>{' '}
                <span className="font-mono">{sub.ip}</span>{' '}
                <span className="text-slate-400">({sub.cidr})</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-rose-600">
            No active IPv4 network interfaces detected. Connect your PC to Wi-Fi or Ethernet.
          </p>
        )}
      </div>

      {devices.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center">
          <Radar className="w-9 h-9 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-800">No devices discovered yet</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-lg mx-auto">
            On your Android phone, open <strong>Settings → Developer options → Wireless debugging</strong>{' '}
            and ensure it is turned on. Click <strong>Scan Network</strong> to search your subnet.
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
    </div>
  );
};
