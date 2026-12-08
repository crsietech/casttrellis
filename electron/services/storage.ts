import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, ConnectionHistoryEntry, SavedDevice } from '../../src/types/ipc';

const DEFAULT_SETTINGS: AppSettings = {
  adbPath: '',
  scrcpyPath: '',
  autoReconnect: true,
  reconnectIntervalSec: 10,
  scanPorts: [5555],
  scanTimeoutMs: 350,
  scanConcurrency: 24,
  defaultScrcpyOptions: {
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
  },
};

function getDataDir(): string {
  const dir = app.getPath('userData');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function readJsonFile<T>(filename: string, fallback: T): T {
  try {
    const filePath = path.join(getDataDir(), filename);
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile<T>(filename: string, data: T): void {
  const filePath = path.join(getDataDir(), filename);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

export function loadSettings(): AppSettings {
  const loaded = readJsonFile<Partial<AppSettings>>('settings.json', {});
  return {
    ...DEFAULT_SETTINGS,
    ...loaded,
    defaultScrcpyOptions: {
      ...DEFAULT_SETTINGS.defaultScrcpyOptions,
      ...(loaded.defaultScrcpyOptions ?? {}),
    },
  };
}

export function saveSettings(settings: AppSettings): AppSettings {
  const merged: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...settings,
    defaultScrcpyOptions: {
      ...DEFAULT_SETTINGS.defaultScrcpyOptions,
      ...(settings.defaultScrcpyOptions ?? {}),
    },
  };
  writeJsonFile('settings.json', merged);
  return merged;
}

export function loadSavedDevices(): SavedDevice[] {
  return readJsonFile<SavedDevice[]>('saved-devices.json', []);
}

export function saveSavedDevices(devices: SavedDevice[]): void {
  writeJsonFile('saved-devices.json', devices);
}

export function upsertSavedDevice(device: SavedDevice): SavedDevice[] {
  const list = loadSavedDevices();
  const idx = list.findIndex(
    (d) =>
      d.id === device.id ||
      (d.lastIp === device.lastIp && d.model === device.model && device.model !== 'Unknown')
  );
  if (idx >= 0) {
    // Preserve custom user-given name if existing
    const existing = list[idx];
    list[idx] = {
      ...existing,
      ...device,
      name: existing.name && existing.name !== existing.model ? existing.name : device.name,
    };
  } else {
    list.unshift(device);
  }
  saveSavedDevices(list);
  return list;
}

export function loadHistory(): ConnectionHistoryEntry[] {
  return readJsonFile<ConnectionHistoryEntry[]>('history.json', []);
}

export function addHistoryEntry(
  entry: Omit<ConnectionHistoryEntry, 'id' | 'timestamp'>
): ConnectionHistoryEntry[] {
  const list = loadHistory();
  const item: ConnectionHistoryEntry = {
    ...entry,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
  };
  list.unshift(item);
  if (list.length > 200) list.length = 200;
  writeJsonFile('history.json', list);
  return list;
}

export function clearHistoryStorage(): void {
  writeJsonFile('history.json', []);
}
