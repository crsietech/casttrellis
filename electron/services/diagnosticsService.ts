import type { DiagnosticIssue } from '../../src/types/ipc';
import { checkAdbServerRunning, getAdbDevices, getMdnsServices } from './adbService';
import { resolveBinary } from './binaryResolver';
import { getLocalSubnets } from './discoveryService';
import { getLogs } from './logService';
import { getRunningScrcpySerials } from './scrcpyService';
import { loadSavedDevices, loadSettings } from './storage';

export async function runDiagnostics(): Promise<DiagnosticIssue[]> {
  const issues: DiagnosticIssue[] = [];
  const settings = loadSettings();

  const [adbPath, scrcpyPath] = await Promise.all([
    resolveBinary('adb', settings.adbPath),
    resolveBinary('scrcpy', settings.scrcpyPath),
  ]);

  if (!adbPath) {
    issues.push({
      id: 'adb-missing',
      code: 'ADB_MISSING',
      severity: 'error',
      title: 'ADB Executable Missing',
      description: 'adb.exe could not be located automatically.',
      cause: 'Android Platform Tools (adb.exe) is not in the app directory, parent directory, or system PATH.',
      repairAction: 'open_settings',
      repairLabel: 'Configure ADB Path',
    });
  }

  if (!scrcpyPath) {
    issues.push({
      id: 'scrcpy-missing',
      code: 'SCRCPY_MISSING',
      severity: 'error',
      title: 'scrcpy Executable Missing',
      description: 'The scrcpy.exe dependency was not found.',
      cause: 'scrcpy.exe is not in the expected folder or PATH.',
      repairAction: 'open_settings',
      repairLabel: 'Configure scrcpy Path',
    });
  }

  const subnets = getLocalSubnets();
  if (subnets.length === 0) {
    issues.push({
      id: 'no-network',
      code: 'NO_LOCAL_NETWORK',
      severity: 'error',
      title: 'No Active Local Network',
      description: 'Windows did not report an active IPv4 Wi-Fi or Ethernet interface.',
      cause: 'PC is disconnected from Wi-Fi/LAN, which prevents Wireless Debugging discovery and connection.',
    });
  }

  if (adbPath) {
    const serverRunning = await checkAdbServerRunning();
    if (!serverRunning) {
      issues.push({
        id: 'adb-server-down',
        code: 'ADB_SERVER_UNAVAILABLE',
        severity: 'error',
        title: 'ADB Server Unavailable',
        description: 'The ADB background daemon on port 5037 is not responding.',
        cause: 'The ADB server has stopped or is blocked by another process.',
        repairAction: 'restart_adb',
        repairLabel: 'Restart ADB Server',
      });
    } else {
      const [devices, mdnsServices] = await Promise.all([
        getAdbDevices(getRunningScrcpySerials()).catch(() => []),
        getMdnsServices().catch(() => []),
      ]);

      for (const dev of devices) {
        if (dev.status === 'offline') {
          issues.push({
            id: `offline-${dev.serial}`,
            code: 'DEVICE_OFFLINE',
            severity: 'warning',
            title: `Device Offline: ${dev.name || dev.serial}`,
            description: `ADB sees ${dev.serial} in an offline state.`,
            cause:
              'The phone Wi-Fi dropped, Wireless Debugging toggled off, or the dynamic port changed.',
            repairAction: 'reconnect_device',
            repairLabel: 'Restart ADB & Refresh',
            targetSerial: dev.serial,
          });
        } else if (dev.status === 'unauthorized') {
          issues.push({
            id: `unauth-${dev.serial}`,
            code: 'ADB_UNAUTHORIZED',
            severity: 'error',
            title: `ADB Unauthorized: ${dev.serial}`,
            description: 'The Android device has not authorized this PC.',
            cause:
              'The "Allow USB/Wireless debugging?" dialog on the Android screen has not been accepted.',
            repairAction: 'open_pair',
            repairLabel: 'Pair / Re-authorize',
            targetSerial: dev.serial,
          });
        }
      }

      // Check Wi-Fi subnet mismatch for saved devices
      const saved = loadSavedDevices();
      if (subnets.length > 0 && saved.length > 0) {
        const activePrefixes = new Set(subnets.map((s) => s.subnetPrefix));
        for (const s of saved) {
          const octets = s.lastIp.split('.');
          if (octets.length === 4) {
            const prefix = `${octets[0]}.${octets[1]}.${octets[2]}`;
            if (!activePrefixes.has(prefix)) {
              issues.push({
                id: `subnet-${s.id}`,
                code: 'WIFI_NETWORK_MISMATCH',
                severity: 'warning',
                title: `Possible Wi-Fi Mismatch for ${s.name}`,
                description: `Saved IP ${s.lastIp} is not on the PC's current subnet (${[...activePrefixes].join(', ')}.x).`,
                cause:
                  'Your phone or PC may be on a different Wi-Fi network, guest network, or VPN.',
              });
            }
          }
        }
      }

      if (devices.length === 0 && mdnsServices.length === 0) {
        issues.push({
          id: 'wireless-debug-hint',
          code: 'WIRELESS_DEBUGGING_DISABLED_OR_IDLE',
          severity: 'info',
          title: 'No Wireless Debugging Devices Detected',
          description: 'No devices are currently connected or advertising via mDNS.',
          cause:
            'Wireless Debugging may be turned off on the phone, or the phone is on a different Wi-Fi/AP-isolated network.',
          repairAction: 'open_pair',
          repairLabel: 'Pair New Device',
        });
      }
    }
  }

  // Inspect recent logs for pairing/timeout/port failures
  const recentLogs = getLogs().slice(0, 25);
  const hasPairingErr = recentLogs.some(
    (l) => l.level !== 'info' && /pair|wrong|protocol fault/i.test(l.message)
  );
  if (hasPairingErr) {
    issues.push({
      id: 'recent-pairing-error',
      code: 'PAIRING_FAILED',
      severity: 'warning',
      title: 'Recent Pairing Error Detected',
      description: 'A recent pairing attempt failed (incorrect pairing code or pairing port).',
      cause:
        'Android regenerates the 6-digit pairing code and pairing port each time you open the "Pair device with pairing code" dialog.',
      repairAction: 'open_pair',
      repairLabel: 'Retry Pairing',
    });
  }

  const hasTimeoutErr = recentLogs.some(
    (l) => l.level !== 'info' && /timed out|timeout/i.test(l.message)
  );
  if (hasTimeoutErr) {
    issues.push({
      id: 'recent-timeout',
      code: 'CONNECTION_TIMEOUT',
      severity: 'warning',
      title: 'Connection Timeout Detected',
      description: 'An ADB command or connection attempt timed out.',
      cause:
        'Incorrect connection port, firewall blocking outbound connections, or device asleep/disconnected from Wi-Fi.',
      repairAction: 'restart_adb',
      repairLabel: 'Restart ADB',
    });
  }

  return issues;
}
