import React from 'react';
import {
  Smartphone,
  Wifi,
  Usb,
  Play,
  Square,
  Plug,
  Unplug,
  KeyRound,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import type { AndroidDevice } from '../types/ipc';
import { StatusBadge } from './StatusBadge';

interface DeviceCardProps {
  device: AndroidDevice;
  busy?: boolean;
  onConnect: (device: AndroidDevice) => void;
  onDisconnect: (device: AndroidDevice) => void;
  onStartScrcpy: (device: AndroidDevice) => void;
  onStopScrcpy: (device: AndroidDevice) => void;
  onPair: (device: AndroidDevice) => void;
}

export const DeviceCard: React.FC<DeviceCardProps> = ({
  device,
  busy = false,
  onConnect,
  onDisconnect,
  onStartScrcpy,
  onStopScrcpy,
  onPair,
}) => {
  const isConnected = device.status === 'connected';
  const canConnect =
    !isConnected && device.status !== 'pairing_available' && Boolean(device.ip && device.port);

  return (
    <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-5 flex flex-col justify-between gap-4 hover:border-slate-300 transition-colors">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                isConnected
                  ? 'bg-emerald-50 text-emerald-600'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">{device.name}</h3>
              <p className="text-xs text-slate-500 truncate">
                {device.manufacturer} • Android {device.androidVersion}
              </p>
            </div>
          </div>
          <StatusBadge status={device.status} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-y-2 gap-x-4 text-xs border-t border-slate-100 pt-3">
          <div>
            <span className="text-slate-400 block">IP Address</span>
            <span className="font-mono text-slate-700 font-medium">
              {device.ip || (device.connectionType === 'usb' ? 'USB Cable' : '—')}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">
              {device.pairingPort ? 'Pairing Port' : 'Debugging Port'}
            </span>
            <span className="font-mono text-slate-700 font-medium">
              {device.port ?? device.pairingPort ?? '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Transport</span>
            <span className="inline-flex items-center gap-1 text-slate-700 font-medium capitalize">
              {device.connectionType === 'usb' ? (
                <Usb className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-blue-500" />
              )}
              {device.connectionType}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Pairing Status</span>
            <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
              {device.paired ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Paired
                </>
              ) : (
                <>
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-500" /> Not Paired
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
        {device.status === 'pairing_available' || !device.paired ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onPair(device)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 disabled:opacity-50 transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Pair Device
          </button>
        ) : null}

        {canConnect && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onConnect(device)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            <Plug className="w-3.5 h-3.5" />
            Connect
          </button>
        )}

        {isConnected && device.connectionType !== 'usb' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onDisconnect(device)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50 transition-colors"
          >
            <Unplug className="w-3.5 h-3.5" />
            Disconnect
          </button>
        )}

        {isConnected &&
          (device.scrcpyRunning ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onStopScrcpy(device)}
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              Stop scrcpy
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => onStartScrcpy(device)}
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              Start scrcpy
            </button>
          ))}
      </div>
    </div>
  );
};
