import React from 'react';
import { Smartphone, Unplug } from 'lucide-react';
import type { AndroidDevice } from '../types/ipc';
import { DeviceCard } from './DeviceCard';

interface ConnectedDevicesViewProps {
  devices: AndroidDevice[];
  busy: boolean;
  onConnect: (device: AndroidDevice) => void;
  onDisconnect: (device: AndroidDevice) => void;
  onDisconnectAll: () => void;
  onStartScrcpy: (device: AndroidDevice) => void;
  onStopScrcpy: (device: AndroidDevice) => void;
  onPair: (device: AndroidDevice) => void;
}

export const ConnectedDevicesView: React.FC<ConnectedDevicesViewProps> = ({
  devices,
  busy,
  onConnect,
  onDisconnect,
  onDisconnectAll,
  onStartScrcpy,
  onStopScrcpy,
  onPair,
}) => {
  const activeDevices = devices.filter(
    (d) => d.status === 'connected' || d.status === 'offline' || d.status === 'unauthorized'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Connected Devices</h2>
          <p className="text-sm text-slate-500">
            All Android devices currently attached to ADB (wireless and USB).
          </p>
        </div>

        <button
          type="button"
          disabled={busy || activeDevices.length === 0}
          onClick={onDisconnectAll}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 shadow-sm"
        >
          <Unplug className="w-4 h-4" />
          Disconnect All
        </button>
      </div>

      {activeDevices.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center">
          <Smartphone className="w-9 h-9 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-800">No devices currently attached</h3>
          <p className="text-xs text-slate-500 mt-1">
            Connect with a USB data cable and approve USB debugging on the phone, or open Pair Device for Wi-Fi.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {activeDevices.map((device) => (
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
