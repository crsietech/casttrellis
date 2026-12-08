import { BrowserWindow } from 'electron';
import type { LogEntry } from '../../src/types/ipc';
import { redactSensitive } from '../utils/validation';

const MAX_LOGS = 500;
const logs: LogEntry[] = [];

export function addLog(
  level: LogEntry['level'],
  source: LogEntry['source'],
  message: string,
  secrets: string[] = []
): LogEntry {
  const entry: LogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    level,
    source,
    message: redactSensitive(message, secrets),
  };

  logs.unshift(entry);
  if (logs.length > MAX_LOGS) {
    logs.length = MAX_LOGS;
  }

  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('log:added', entry);
    }
  }

  return entry;
}

export function getLogs(): LogEntry[] {
  return [...logs];
}

export function clearLogs(): void {
  logs.length = 0;
}
