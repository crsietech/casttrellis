import net from 'node:net';
import os from 'node:os';
import type { AndroidDevice, SystemStatus } from '../../src/types/ipc';
import { getAdbDevices, getMdnsServices } from './adbService';
import { addLog } from './logService';
import { loadSavedDevices, loadSettings } from './storage';

export function getLocalSubnets(): SystemStatus['localSubnets'] {
  const interfaces = os.networkInterfaces();
  const subnets: SystemStatus['localSubnets'] = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      // Skip link-local 169.254.x.x
      if (addr.address.startsWith('169.254.')) continue;

      const octets = addr.address.split('.');
      if (octets.length !== 4) continue;
      const subnetPrefix = `${octets[0]}.${octets[1]}.${octets[2]}`;
      subnets.push({
        interfaceName: name,
        ip: addr.address,
        cidr: addr.cidr || `${subnetPrefix}.0/24`,
        subnetPrefix,
      });
    }
  }

  return subnets;
}

function checkTcpPort(ip: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, ip);
  });
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const current = nextIndex++;
      results[current] = await tasks[current]();
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export async function refreshAllDevices(
  runningScrcpySerials: Set<string>,
  includeNetworkScan = false
): Promise<AndroidDevice[]> {
  const [adbDevices, mdnsServices] = await Promise.all([
    getAdbDevices(runningScrcpySerials).catch(() => [] as AndroidDevice[]),
    getMdnsServices().catch(() => []),
  ]);

  const savedDevices = loadSavedDevices();
  const deviceMap = new Map<string, AndroidDevice>();

  // 1. Add devices directly reported by `adb devices -l`
  for (const dev of adbDevices) {
    deviceMap.set(dev.serial, dev);
  }

  // 2. Merge mDNS-discovered Wireless Debugging services
  for (const svc of mdnsServices) {
    const serialKey = `${svc.ip}:${svc.port}`;
    const existing = deviceMap.get(serialKey);

    if (svc.serviceType === '_adb-tls-connect._tcp') {
      if (existing) {
        existing.mdnsServiceName = svc.serviceName;
      } else {
        const savedMatch = savedDevices.find((s) => s.lastIp === svc.ip);
        deviceMap.set(serialKey, {
          id: serialKey,
          serial: serialKey,
          ip: svc.ip,
          port: svc.port,
          connectionType: 'mdns',
          name: savedMatch?.name || `Android (${svc.ip})`,
          manufacturer: savedMatch?.manufacturer || 'Android',
          model: savedMatch?.model || 'Wireless Debugging',
          androidVersion: savedMatch?.androidVersion || '11+',
          status: 'discovered',
          paired: Boolean(savedMatch),
          scrcpyRunning: false,
          mdnsServiceName: svc.serviceName,
          lastSeen: new Date().toISOString(),
        });
      }
    } else if (svc.serviceType === '_adb-tls-pairing._tcp') {
      // Pairing service advertised by a device waiting to be paired
      const pairingKey = `pair:${svc.ip}:${svc.port}`;
      if (!deviceMap.has(pairingKey)) {
        deviceMap.set(pairingKey, {
          id: pairingKey,
          serial: pairingKey,
          ip: svc.ip,
          pairingPort: svc.port,
          connectionType: 'mdns',
          name: `Pairing Ready (${svc.ip})`,
          manufacturer: 'Android',
          model: 'Wireless Pairing',
          androidVersion: '11+',
          status: 'pairing_available',
          paired: false,
          scrcpyRunning: false,
          mdnsServiceName: svc.serviceName,
          lastSeen: new Date().toISOString(),
        });
      }
    }
  }

  // 3. Optional non-aggressive local subnet TCP port check
  if (includeNetworkScan) {
    const settings = loadSettings();
    const subnets = getLocalSubnets();
    const ports = settings.scanPorts.length > 0 ? settings.scanPorts : [5555];
    const timeoutMs = Math.max(150, Math.min(2000, settings.scanTimeoutMs || 350));
    const concurrency = Math.max(4, Math.min(48, settings.scanConcurrency || 24));

    // Prioritize primary Wi-Fi/Ethernet subnets (skip virtual/VPN if >2 subnets)
    const targetSubnets = subnets.slice(0, 2);
    addLog(
      'info',
      'discovery',
      `Scanning ${targetSubnets.map((s) => `${s.subnetPrefix}.0/24`).join(', ')} on port(s) ${ports.join(', ')}`
    );

    const tasks: Array<() => Promise<{ ip: string; port: number } | null>> = [];
    for (const subnet of targetSubnets) {
      for (let host = 1; host <= 254; host++) {
        const ip = `${subnet.subnetPrefix}.${host}`;
        if (ip === subnet.ip) continue;
        for (const port of ports) {
          tasks.push(async () => {
            const open = await checkTcpPort(ip, port, timeoutMs);
            return open ? { ip, port } : null;
          });
        }
      }
    }

    const hits = await runWithConcurrency(tasks, concurrency);
    for (const hit of hits) {
      if (!hit) continue;
      const serialKey = `${hit.ip}:${hit.port}`;
      if (!deviceMap.has(serialKey)) {
        const savedMatch = savedDevices.find((s) => s.lastIp === hit.ip);
        deviceMap.set(serialKey, {
          id: serialKey,
          serial: serialKey,
          ip: hit.ip,
          port: hit.port,
          connectionType: 'network',
          name: savedMatch?.name || `Android (${hit.ip})`,
          manufacturer: savedMatch?.manufacturer || 'Android',
          model: savedMatch?.model || 'TCP/IP ADB',
          androidVersion: savedMatch?.androidVersion || 'Unknown',
          status: 'discovered',
          paired: Boolean(savedMatch),
          scrcpyRunning: false,
          lastSeen: new Date().toISOString(),
        });
      }
    }
  }

  return Array.from(deviceMap.values());
}
