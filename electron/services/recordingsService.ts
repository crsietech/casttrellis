import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shell } from 'electron';
import type { OperationResult, RecordingFile } from '../../src/types/ipc';
import { loadSettings } from './storage';

export function getRecordingsDir(customFolder?: string): string {
  if (customFolder && fs.existsSync(customFolder)) {
    return customFolder;
  }
  const settings = loadSettings();
  if (
    settings.defaultScrcpyOptions.recordPath &&
    fs.existsSync(settings.defaultScrcpyOptions.recordPath)
  ) {
    return settings.defaultScrcpyOptions.recordPath;
  }
  const videosDir = path.join(os.homedir(), 'Videos');
  if (!fs.existsSync(videosDir)) {
    fs.mkdirSync(videosDir, { recursive: true });
  }
  return videosDir;
}

export function listRecordings(): RecordingFile[] {
  const dir = getRecordingsDir();
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: RecordingFile[] = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(mp4|webm|mkv)$/i.test(entry.name)) continue;
      if (!/^(camera-|scrcpy-)/i.test(entry.name)) continue;

      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      files.push({
        id: fullPath,
        name: entry.name,
        path: fullPath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        source: entry.name.toLowerCase().startsWith('camera-') ? 'camera' : 'mirroring',
      });
    }

    return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export async function openRecording(filePath: string): Promise<OperationResult> {
  if (!fs.existsSync(filePath)) {
    return { ok: false, message: 'Recording file not found.' };
  }
  const err = await shell.openPath(filePath);
  if (err) return { ok: false, message: err };
  return { ok: true, message: 'Opened recording.' };
}

export async function openRecordingsFolder(): Promise<OperationResult> {
  const dir = getRecordingsDir();
  const err = await shell.openPath(dir);
  if (err) return { ok: false, message: err };
  return { ok: true, message: 'Opened recordings folder.' };
}

export function deleteRecording(filePath: string): OperationResult {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return { ok: true, message: 'Recording deleted.' };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to delete recording.',
    };
  }
}

export function saveRecordedBlob(
  bytes: Uint8Array,
  filename: string,
  folder?: string
): OperationResult<RecordingFile> {
  try {
    const dir = getRecordingsDir(folder);
    const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const outPath = path.join(dir, safeName);
    fs.writeFileSync(outPath, Buffer.from(bytes));
    const stat = fs.statSync(outPath);
    return {
      ok: true,
      message: `Saved recording to ${outPath}`,
      data: {
        id: outPath,
        name: safeName,
        path: outPath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        source: 'camera',
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to save recording.',
    };
  }
}

export function saveSnapshot(dataUrl: string, folder?: string): OperationResult<string> {
  try {
    const match = dataUrl.match(/^data:image\/png;base64,(.+)$/);
    if (!match) {
      return { ok: false, message: 'Invalid snapshot image data.' };
    }
    const dir = getRecordingsDir(folder);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outPath = path.join(dir, `camera-snapshot-${timestamp}.png`);
    fs.writeFileSync(outPath, Buffer.from(match[1], 'base64'));
    return { ok: true, message: `Snapshot saved: ${outPath}`, data: outPath };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to save snapshot.',
    };
  }
}
