import React from 'react';
import type { DeviceStatus } from '../types/ipc';

interface StatusBadgeProps {
  status: DeviceStatus;
}

const STATUS_STYLES: Record<DeviceStatus, { label: string; classes: string; dot: string }> = {
  connected: {
    label: 'Connected',
    classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
  },
  offline: {
    label: 'Offline',
    classes: 'bg-amber-50 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
  },
  unauthorized: {
    label: 'Unauthorized',
    classes: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-500',
  },
  disconnected: {
    label: 'Disconnected',
    classes: 'bg-slate-100 text-slate-600 border-slate-200',
    dot: 'bg-slate-400',
  },
  discovered: {
    label: 'Discovered',
    classes: 'bg-blue-50 text-blue-700 border-blue-200',
    dot: 'bg-blue-500',
  },
  pairing_available: {
    label: 'Pairing Ready',
    classes: 'bg-amber-50 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
  },
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES.disconnected;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${cfg.classes}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
};
