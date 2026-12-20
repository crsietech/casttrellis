import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import QRCode from 'qrcode';
import type {
  AndroidDevice,
  ConnectRequest,
  DeviceStatus,
  OperationResult,
  PairRequest,
  QrPairSession,
  QrPairStatusEvent,
} from '../../src/types/ipc';
import {
  isValidIPv4,
  isValidPairingCode,
  isValidPort,
  isValidSerial,
} from '../utils/validation';
import { resolveBinary } from './binaryResolver';
import { addLog } from './logService';
import { addHistoryEntry, loadSettings, upsertSavedDevice } from './storage';

const execFileAsync = promisify(execFile);

interface DevicePropsCache {
  manufacturer: string;
  model: string;
  androidVersion: string;
}

const propsCache = new Map<string, DevicePropsCache>();

export interface MdnsServiceEntry {
  serviceName: string;
  serviceType: '_adb-tls-connect._tcp' | '_adb-tls-pairing._tcp' | string;
  ip: string;
  port: number;
}

async function getAdbPathOrThrow(): Promise<string> {
  const settings = loadSettings();
  const adbPath = await resolveBinary('adb', settings.adbPath);
  if (!adbPath) {
    throw new Error('ADB executable not found. Configure the ADB path in Settings.');
  }
  return adbPath;
}

export async function runAdb(
  args: string[],
  timeoutMs = 10000,
  secrets: string[] = []
): Promise<{ stdout: string; stderr: string }> {
  const adbPath = await getAdbPathOrThrow();
  const env = {
    ...process.env,
    ADB_MDNS_OPENSCREEN: '1',
    ADB_MDNS: '1',
  };
  try {
    const result = await execFileAsync(adbPath, args, {
      env,
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024 * 4,
    });
    return { stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string; killed?: boolean };
    if (e.killed) {
      addLog('error', 'adb', `ADB command timed out: adb ${args.join(' ')}`, secrets);
      throw new Error('ADB command timed out.');
    }
    const raw = `${e.stdout ?? ''} ${e.stderr ?? ''} ${e.message ?? ''}`.trim();
    const combined = secrets.reduce((message, secret) => message.split(secret).join('[redacted]'), raw);
    addLog('warn', 'adb', `ADB command failed (${args[0]}): ${combined}`, secrets);
    throw new Error(combined || 'ADB command failed.');
  }
}

async function getDeviceProp(serial: string, prop: string): Promise<string> {
  if (!isValidSerial(serial)) return '';
  try {
    const { stdout } = await runAdb(['-s', serial, 'shell', 'getprop', prop], 4000);
    return stdout.trim();
  } catch {
    return '';
  }
}

async function resolveDeviceProps(serial: string, fallbackModel: string): Promise<DevicePropsCache> {
  const cached = propsCache.get(serial);
  if (cached) return cached;

  const [manufacturer, model, androidVersion] = await Promise.all([
    getDeviceProp(serial, 'ro.product.manufacturer'),
    getDeviceProp(serial, 'ro.product.model'),
    getDeviceProp(serial, 'ro.build.version.release'),
  ]);

  const resolved: DevicePropsCache = {
    manufacturer: manufacturer || 'Android',
    model: model || fallbackModel || 'Android Device',
    androidVersion: androidVersion || 'Unknown',
  };
  propsCache.set(serial, resolved);
  return resolved;
}

function mapAdbState(state: string): DeviceStatus {
  switch (state) {
    case 'device':
      return 'connected';
    case 'offline':
      return 'offline';
    case 'unauthorized':
      return 'unauthorized';
    default:
      return 'disconnected';
  }
}

export async function getAdbDevices(runningScrcpySerials: Set<string>): Promise<AndroidDevice[]> {
  const { stdout } = await runAdb(['devices', '-l'], 6000);
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('List of devices'));

  const devices: AndroidDevice[] = [];

  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;

    const serial = parts[0];
    const state = parts[1] === 'no' && parts[2] === 'permissions' ? 'unauthorized' : parts[1];
    const status = mapAdbState(state);

    let modelHint = '';
    for (const token of parts.slice(2)) {
      if (token.startsWith('model:')) {
        modelHint = token.slice('model:'.length).replace(/_/g, ' ');
      }
    }

    const ipPortMatch = serial.match(/^(\d+\.\d+\.\d+\.\d+):(\d+)$/);
    const isWireless = Boolean(ipPortMatch) || serial.includes('._adb-tls-connect');

    let props: DevicePropsCache = {
      manufacturer: 'Android',
      model: modelHint || 'Android Device',
      androidVersion: 'Unknown',
    };

    if (status === 'connected') {
      props = await resolveDeviceProps(serial, modelHint);
    }

    devices.push({
      id: serial,
      serial,
      ip: ipPortMatch ? ipPortMatch[1] : undefined,
      port: ipPortMatch ? Number(ipPortMatch[2]) : undefined,
      connectionType: isWireless ? 'wireless' : 'usb',
      name: props.model,
      manufacturer: props.manufacturer,
      model: props.model,
      androidVersion: props.androidVersion,
      status,
      paired: status === 'connected' || status === 'offline',
      scrcpyRunning: runningScrcpySerials.has(serial),
      lastSeen: new Date().toISOString(),
    });
  }

  return devices;
}

export async function getMdnsServices(): Promise<MdnsServiceEntry[]> {
  try {
    const { stdout } = await runAdb(['mdns', 'services'], 5000);
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('List of discovered'));

    const entries: MdnsServiceEntry[] = [];
    for (const line of lines) {
      // Example: adb-R5CR123456-abc123  _adb-tls-connect._tcp.  192.168.1.45:38421
      // Or:      adb-R5CR123456-abc123._adb-tls-connect._tcp.   192.168.1.45:38421
      const record = line.match(/^(\S+?)(?:\s+|\.)(_adb(?:-tls-(?:connect|pairing))?\._tcp)\.?\s+(\d+\.\d+\.\d+\.\d+):(\d+)$/i);
      if (!record) continue;
      const [, serviceName, rawType, ip, rawPort] = record;
      const port = Number(rawPort);
      if (!isValidIPv4(ip) || !isValidPort(port)) continue;
      const serviceType = rawType.toLowerCase();
      entries.push({ serviceName, serviceType, ip, port });
    }
    return entries;
  } catch {
    return [];
  }
}

export async function checkAdbServerRunning(): Promise<boolean> {
  try {
    await runAdb(['get-state'], 2500);
    return true;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    // `adb get-state` exits non-zero when no devices are attached, but the daemon is still running.
    if (msg.includes('no devices/emulators found') || msg.includes('more than one device')) {
      return true;
    }
    try {
      await runAdb(['devices'], 3000);
      return true;
    } catch {
      return false;
    }
  }
}

export async function pairDevice(req: PairRequest): Promise<OperationResult> {
  const ip = req.ip.trim();
  const port = Number(req.pairingPort);
  const code = req.pairingCode.trim();

  if (!isValidIPv4(ip)) {
    return { ok: false, message: 'Invalid IPv4 address.', errorCode: 'INVALID_IP' };
  }
  if (!isValidPort(port)) {
    return { ok: false, message: 'Pairing port must be between 1 and 65535.', errorCode: 'INVALID_PORT' };
  }
  if (!isValidPairingCode(code)) {
    return {
      ok: false,
      message: 'Pairing code must be a 6-digit number.',
      errorCode: 'INVALID_CODE',
    };
  }

  addLog('info', 'adb', `Attempting wireless pairing with ${ip}:${port}`);

  try {
    const { stdout, stderr } = await runAdb(
      ['pair', `${ip}:${port}`, code],
      15000,
      [code]
    );
    const output = `${stdout} ${stderr}`.trim();

    if (/successfully paired/i.test(output)) {
      addLog('info', 'adb', `Successfully paired with ${ip}:${port}`);
      addHistoryEntry({
        action: 'pair',
        deviceName: ip,
        target: `${ip}:${port}`,
        status: 'success',
        message: 'Paired successfully via Wireless Debugging.',
      });
      return {
        ok: true,
        message: `Successfully paired with ${ip}:${port}. Now enter the Wireless Debugging connection port (different from the pairing port) to connect.`,
      };
    }

    addHistoryEntry({
      action: 'pair',
      deviceName: ip,
      target: `${ip}:${port}`,
      status: 'error',
      message: output || 'Pairing failed.',
    });
    return {
      ok: false,
      message: output || 'Pairing failed. Verify the pairing code and port.',
      errorCode: 'PAIRING_FAILED',
    };
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : 'Pairing failed.';
    let errorCode = 'PAIRING_FAILED';
    let friendly = raw;

    if (/timed out/i.test(raw)) {
      errorCode = 'TIMEOUT';
      friendly = 'Pairing timed out. Ensure your PC and phone are on the same Wi-Fi network.';
    } else if (/failed to pair|protocol fault|wrong/i.test(raw)) {
      errorCode = 'INCORRECT_CODE_OR_PORT';
      friendly = 'Pairing failed. Check that the 6-digit code and pairing port match your phone screen.';
    }

    addHistoryEntry({
      action: 'pair',
      deviceName: ip,
      target: `${ip}:${port}`,
      status: 'error',
      message: friendly,
    });
    return { ok: false, message: friendly, errorCode };
  }
}

export async function connectDevice(
  req: ConnectRequest,
  runningScrcpySerials: Set<string>
): Promise<OperationResult<AndroidDevice>> {
  const ip = req.ip.trim();
  const port = Number(req.port);

  if (!isValidIPv4(ip)) {
    return { ok: false, message: 'Invalid IPv4 address.', errorCode: 'INVALID_IP' };
  }
  if (!isValidPort(port)) {
    return { ok: false, message: 'Connection port must be between 1 and 65535.', errorCode: 'INVALID_PORT' };
  }

  const target = `${ip}:${port}`;
  addLog('info', 'adb', `Connecting to ${target}...`);

  try {
    const { stdout, stderr } = await runAdb(['connect', target], 10000);
    const output = `${stdout} ${stderr}`.trim();

    if (/cannot connect|failed to connect|unable to connect|refused/i.test(output)) {
      addHistoryEntry({
        action: 'connect',
        deviceName: req.deviceName || ip,
        target,
        status: 'error',
        message: output,
      });
      return {
        ok: false,
        message: `Could not connect to ${target}: ${output}`,
        errorCode: 'CONNECTION_REFUSED',
      };
    }

    // Verify via `adb devices -l` that the device is actually in `device` state
    const devices = await getAdbDevices(runningScrcpySerials);
    const matched = devices.find((d) => d.serial === target);

    if (!matched) {
      return {
        ok: false,
        message: `ADB did not report ${target} in device list. Output: ${output}`,
        errorCode: 'NOT_IN_DEVICE_LIST',
      };
    }

    if (matched.status !== 'connected') {
      const statusMsg =
        matched.status === 'unauthorized'
          ? 'Device is unauthorized. Please accept the USB/Wireless debugging prompt on your phone.'
          : `Device is currently ${matched.status}.`;
      addHistoryEntry({
        action: 'connect',
        deviceName: matched.name,
        target,
        status: 'warning',
        message: statusMsg,
      });
      return {
        ok: false,
        message: statusMsg,
        data: matched,
        errorCode: matched.status.toUpperCase(),
      };
    }

    // Save to persistent Saved Devices
    upsertSavedDevice({
      id: `${matched.manufacturer}-${matched.model}`.replace(/\s+/g, '_').toLowerCase(),
      name: req.deviceName || matched.name,
      manufacturer: matched.manufacturer,
      model: matched.model,
      androidVersion: matched.androidVersion,
      lastIp: ip,
      lastPort: port,
      lastConnectedAt: new Date().toISOString(),
    });

    addHistoryEntry({
      action: 'connect',
      deviceName: matched.name,
      target,
      status: 'success',
      message: `Connected (${matched.manufacturer} ${matched.model}, Android ${matched.androidVersion})`,
    });

    addLog('info', 'adb', `Connected to ${target} (${matched.name})`);
    return {
      ok: true,
      message: `Connected to ${matched.name} (${target})`,
      data: matched,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Connection failed.';
    addHistoryEntry({
      action: 'connect',
      deviceName: req.deviceName || ip,
      target,
      status: 'error',
      message: msg,
    });
    return {
      ok: false,
      message: msg,
      errorCode: /timed out/i.test(msg) ? 'TIMEOUT' : 'CONNECT_ERROR',
    };
  }
}

export async function disconnectDevice(serial: string): Promise<OperationResult> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.' };
  }
  try {
    const { stdout, stderr } = await runAdb(['disconnect', serial], 5000);
    const msg = `${stdout} ${stderr}`.trim() || `Disconnected ${serial}`;
    addLog('info', 'adb', msg);
    addHistoryEntry({
      action: 'disconnect',
      deviceName: serial,
      target: serial,
      status: 'success',
      message: msg,
    });
    return { ok: true, message: msg };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to disconnect.';
    return { ok: false, message: msg };
  }
}

export async function disconnectAll(): Promise<OperationResult> {
  try {
    const { stdout, stderr } = await runAdb(['disconnect'], 5000);
    const msg = `${stdout} ${stderr}`.trim() || 'Disconnected all wireless devices.';
    addLog('info', 'adb', msg);
    addHistoryEntry({
      action: 'disconnect',
      deviceName: 'All Wireless Devices',
      target: 'all',
      status: 'success',
      message: msg,
    });
    return { ok: true, message: msg };
  } catch (err: unknown) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to disconnect all.' };
  }
}

export async function restartAdb(): Promise<OperationResult> {
  addLog('info', 'adb', 'Restarting ADB server...');
  try {
    await runAdb(['kill-server'], 5000).catch(() => undefined);
    await runAdb(['start-server'], 10000);
    propsCache.clear();
    addLog('info', 'adb', 'ADB server restarted successfully.');
    addHistoryEntry({
      action: 'diagnostic',
      deviceName: 'ADB Server',
      target: 'localhost:5037',
      status: 'success',
      message: 'ADB server restarted.',
    });
    return { ok: true, message: 'ADB server restarted successfully.' };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to restart ADB server.';
    return { ok: false, message: msg };
  }
}

export async function clearAdbState(confirmEraseKeys: boolean): Promise<OperationResult> {
  try {
    await runAdb(['kill-server'], 5000).catch(() => undefined);
    propsCache.clear();

    if (confirmEraseKeys) {
      const androidDir = path.join(os.homedir(), '.android');
      for (const keyFile of ['adbkey', 'adbkey.pub']) {
        const full = path.join(androidDir, keyFile);
        if (fs.existsSync(full)) {
          fs.unlinkSync(full);
        }
      }
      addLog('warn', 'adb', 'Saved ADB keys erased upon explicit user confirmation.');
    }

    await runAdb(['start-server'], 10000);
    addHistoryEntry({
      action: 'diagnostic',
      deviceName: 'ADB State',
      target: 'localhost:5037',
      status: 'success',
      message: confirmEraseKeys
        ? 'ADB server state and saved ADB keys cleared.'
        : 'ADB server state cleared (keys preserved).',
    });
    return {
      ok: true,
      message: confirmEraseKeys
        ? 'ADB server state and saved keys cleared.'
        : 'ADB server state cleared (saved keys preserved).',
    };
  } catch (err: unknown) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to clear ADB state.' };
  }
}

let activeQrTimer: NodeJS.Timeout | null = null;
let activeQrSessionId: string | null = null;

export function cancelQrPairingSession(): void {
  if (activeQrTimer) {
    clearTimeout(activeQrTimer);
    activeQrTimer = null;
  }
  activeQrSessionId = null;
}

export async function startQrPairingSession(
  onStatus: (ev: QrPairStatusEvent) => void,
  getRunningScrcpy: () => Set<string>
): Promise<OperationResult<QrPairSession>> {
  cancelQrPairingSession();
  const sessionId = crypto.randomBytes(6).toString('hex');
  activeQrSessionId = sessionId;
  const isCurrent = () => activeQrSessionId === sessionId;
  const serviceName = `studio-${crypto.randomBytes(5).toString('hex')}`;
  const password = crypto.randomBytes(8).toString('hex');
  const cancelled = { ok: false, message: 'QR pairing was cancelled.' };

  try {
    const { stdout, stderr } = await runAdb(['mdns', 'check'], 4000);
    if (!isCurrent()) return cancelled;
    if (/disabled|unavailable|unknown command/i.test(`${stdout} ${stderr}`)) {
      cancelQrPairingSession();
      return { ok: false, message: 'ADB network discovery is unavailable. Use the 6-digit pairing option.' };
    }
  } catch {
    if (!isCurrent()) return cancelled;
    cancelQrPairingSession();
    return { ok: false, message: 'Could not start ADB network discovery. Check ADB in Settings or use the 6-digit pairing option.' };
  }

  try {
    const qrDataUrl = await QRCode.toDataURL(`WIFI:T:ADB;S:${serviceName};P:${password};;`, {
      margin: 4,
      scale: 8,
      errorCorrectionLevel: 'M',
    });
    if (!isCurrent()) return cancelled;

    const scanDeadline = Date.now() + 120_000;
    const report = (event: Omit<QrPairStatusEvent, 'sessionId'>, finished = false) => {
      if (!isCurrent()) return;
      if (finished) cancelQrPairingSession();
      onStatus({ sessionId, ...event });
    };

    const poll = async () => {
      if (!isCurrent()) return;
      if (Date.now() >= scanDeadline) {
        report({
          state: 'error',
          message: 'No phone was discovered before the QR code expired. Check that both devices are on the same network, then regenerate the code or use 6-digit pairing.',
        }, true);
        return;
      }

      try {
        const services = await getMdnsServices();
        if (!isCurrent()) return;
        const pairMatch = services.find(
          (service) => service.serviceType === '_adb-tls-pairing._tcp' && service.serviceName.toLowerCase() === serviceName
        );
        if (!pairMatch || Date.now() >= scanDeadline) {
          activeQrTimer = setTimeout(poll, 1000);
          return;
        }

        const host = { ip: pairMatch.ip, pairingPort: pairMatch.port };
        report({ ...host, state: 'pairing', message: `Phone found at ${host.ip}. Pairing…` });
        const { stdout, stderr } = await runAdb(['pair', `${host.ip}:${host.pairingPort}`, password], 15_000, [password]);
        if (!isCurrent()) return;
        const output = `${stdout} ${stderr}`;
        if (!/successfully paired/i.test(output)) {
          report({ state: 'error', message: 'Android could not complete pairing. Generate a new QR code and scan it again.' }, true);
          return;
        }

        addLog('info', 'adb', `QR paired with ${host.ip}:${host.pairingPort}`);
        report({ ...host, state: 'connecting', message: 'Paired. Looking for the Wireless debugging connection port…' });
        const guid = output.match(/\[guid=([^\]\s]+)\]/i)?.[1].toLowerCase();
        const mdnsInstance = (serial: string) => serial.toLowerCase().replace(/\._adb-tls-connect\._tcp\.?$/, '');
        const connectionDeadline = Date.now() + 20_000;
        while (isCurrent() && Date.now() < connectionDeadline) {
          const devices = await getAdbDevices(getRunningScrcpy()).catch(() => []);
          if (!isCurrent()) return;
          const autoConnected = devices.find((device) =>
            device.connectionType === 'wireless' && device.status === 'connected' &&
            ((device.ip === host.ip && device.port !== host.pairingPort) ||
              (guid && mdnsInstance(device.serial) === guid))
          );
          if (autoConnected) {
            report({ ...host, state: 'connected', message: `Paired and connected to ${autoConnected.name}.`, device: autoConnected }, true);
            return;
          }

          const endpoints = await getMdnsServices();
          if (!isCurrent()) return;
          const endpoint = endpoints.find((service) =>
            service.serviceType === '_adb-tls-connect._tcp' && service.ip === host.ip && service.port !== host.pairingPort
          );
          if (endpoint) {
            const result = await connectDevice({ ip: endpoint.ip, port: endpoint.port }, getRunningScrcpy());
            if (!isCurrent()) return;
            if (result.ok && result.data) {
              report({ ...host, state: 'connected', message: `Paired and connected to ${result.data.name}.`, device: result.data }, true);
              return;
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }

        report({
          ...host,
          state: 'paired',
          message: 'Pairing succeeded. Enter the port shown on the main Wireless debugging screen to connect.',
        }, true);
      } catch (err: unknown) {
        report({ state: 'error', message: err instanceof Error ? err.message : 'QR pairing failed.' }, true);
      }
    };

    report({ state: 'waiting', message: 'On your phone, open Wireless debugging and choose Pair device with QR code.' });
    activeQrTimer = setTimeout(poll, 1000);
    return {
      ok: true,
      message: 'QR pairing session started.',
      data: { sessionId, qrDataUrl, serviceName, expiresAt: new Date(scanDeadline).toISOString() },
    };
  } catch (err: unknown) {
    if (!isCurrent()) return cancelled;
    cancelQrPairingSession();
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to generate QR code.' };
  }
}
