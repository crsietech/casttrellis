import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';

const execFileAsync = promisify(execFile);

function fileExists(p: string): boolean {
  try {
    return Boolean(p) && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  if (!fileExists(file)) return false;
  if (process.platform === 'win32') return true;
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findInPath(exeName: string): Promise<string | null> {
  if (process.platform !== 'win32') {
    const directories = (process.env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute);
    const fallback = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/usr/bin'];
    for (const dir of [...directories, ...fallback]) {
      const candidate = path.join(dir, exeName);
      if (isExecutable(candidate)) return candidate;
    }
    return null;
  }
  try {
    const { stdout } = await execFileAsync('where.exe', [exeName], {
      windowsHide: true,
      timeout: 3000,
    });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      if (isExecutable(line)) return line;
    }
    return null;
  } catch {
    return null;
  }
}

function findExeInSubdirs(baseDir: string, exeName: string, maxDepth = 2): string | null {
  if (!baseDir || !fs.existsSync(baseDir)) return null;
  const direct = path.join(baseDir, exeName);
  if (fileExists(direct)) return direct;
  if (maxDepth <= 0) return null;

  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (maxDepth === 2 && !/scrcpy|platform-tools|android/i.test(entry.name)) continue;
      const found = findExeInSubdirs(path.join(baseDir, entry.name), exeName, maxDepth - 1);
      if (found) return found;
    }
  } catch {
    return null;
  }
  return null;
}

export async function resolveBinary(
  kind: 'adb' | 'scrcpy',
  configuredPath?: string
): Promise<string | null> {
  const exeName = process.platform === 'win32' ? kind + '.exe' : kind;

  // 1. User-configured path
  if (configuredPath && isExecutable(configuredPath.trim())) {
    return configuredPath.trim();
  }

  // 2. Prefer the packaged tools after any explicit user override.
  const bundled = path.join(process.resourcesPath, 'scrcpy-tools', exeName);
  if (isExecutable(bundled)) return bundled;

  if (process.platform !== 'win32') {
    if (kind === 'adb') {
      const sdkRoots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
        path.join(os.homedir(), 'Library', 'Android', 'sdk'),
        path.join(os.homedir(), 'Android', 'Sdk')];
      for (const root of sdkRoots) {
        if (!root || !path.isAbsolute(root)) continue;
        const candidate = path.join(root, 'platform-tools', exeName);
        if (isExecutable(candidate)) return candidate;
      }
    }
    return findInPath(exeName);
  }

  // 3. Candidate local directories (next to executable, app root, parent folder)
  const appPath = app.getAppPath();
  const execDir = path.dirname(process.execPath);
  const candidates = [
    path.join(execDir, exeName),
    path.join(execDir, '..', exeName),
    path.join(appPath, exeName),
    path.join(appPath, '..', exeName),
    path.join(process.cwd(), exeName),
    path.join(process.cwd(), '..', exeName),
  ];

  // Also check portable exe launch dir (electron-builder portable sets PORTABLE_EXECUTABLE_DIR)
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    candidates.unshift(path.join(process.env.PORTABLE_EXECUTABLE_DIR, exeName));
    candidates.unshift(path.join(process.env.PORTABLE_EXECUTABLE_DIR, '..', exeName));
  }

  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  if (kind === 'adb') {
    candidates.push(path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
  }

  // Common Windows package manager shims & install directories
  candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', exeName));
  candidates.push(path.join(os.homedir(), 'scoop', 'shims', exeName));
  candidates.push(path.join('C:\\scrcpy', exeName));
  candidates.push(path.join('C:\\Program Files\\scrcpy', exeName));

  for (const candidate of candidates) {
    if (fileExists(candidate)) {
      return path.resolve(candidate);
    }
  }

  // 4. System PATH
  const inPath = await findInPath(exeName);
  if (inPath) return inPath;

  // 5. Search common user folders (Desktop, Downloads, Documents) for scrcpy* / platform-tools*
  const searchRoots = [
    path.join(os.homedir(), 'Desktop'),
    path.join(os.homedir(), 'Downloads'),
    path.join(os.homedir(), 'Documents'),
    'C:\\',
  ];
  for (const root of searchRoots) {
    const found = findExeInSubdirs(root, exeName, 2);
    if (found) return path.resolve(found);
  }

  return null;
}

export async function getAdbVersion(adbPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(adbPath, ['version'], {
      windowsHide: true,
      timeout: 4000,
    });
    const match = stdout.match(/Version\s+([^\r\n]+)/i) || stdout.match(/version\s+([^\r\n]+)/i);
    return match ? match[1].trim() : stdout.split(/\r?\n/)[0]?.trim() || 'Detected';
  } catch {
    return '';
  }
}

export async function getScrcpyVersion(scrcpyPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(scrcpyPath, ['--version'], {
      windowsHide: true,
      timeout: 4000,
    });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() || '';
    const match = firstLine.match(/scrcpy\s+([^\s]+)/i);
    return match ? match[1] : firstLine || 'Detected';
  } catch {
    return '';
  }
}
