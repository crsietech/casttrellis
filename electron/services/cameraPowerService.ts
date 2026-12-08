import type { DevicePowerTelemetry, OperationResult } from '../../src/types/ipc';
import { isValidSerial } from '../utils/validation';
import { runAdb } from './adbService';
import { addLog } from './logService';

export async function getDevicePowerTelemetry(
  serial: string
): Promise<OperationResult<DevicePowerTelemetry>> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.' };
  }

  try {
    const [batteryRes, powerRes] = await Promise.all([
      runAdb(['-s', serial, 'shell', 'dumpsys', 'battery'], 4000).catch(() => ({ stdout: '' })),
      runAdb(['-s', serial, 'shell', 'dumpsys', 'power'], 4000).catch(() => ({ stdout: '' })),
    ]);

    const levelMatch = batteryRes.stdout.match(/^\s*level:\s*(\d+)/m);
    const tempMatch = batteryRes.stdout.match(/^\s*temperature:\s*(\d+)/m);
    const wakeMatch = powerRes.stdout.match(/mWakefulness=([A-Za-z]+)/);

    const wakefulness = wakeMatch ? wakeMatch[1] : 'Unknown';
    const displayOn = wakefulness.toLowerCase() === 'awake';

    return {
      ok: true,
      message: 'Telemetry updated.',
      data: {
        displayOn,
        wakefulness,
        batteryLevel: levelMatch ? Number(levelMatch[1]) : null,
        temperatureC: tempMatch ? Number(tempMatch[1]) / 10 : null,
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to query device power telemetry.',
    };
  }
}

export async function setPhoneScreenState(
  serial: string,
  screenOff: boolean
): Promise<OperationResult<DevicePowerTelemetry>> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.' };
  }

  try {
    // 223 = KEYCODE_SLEEP (safe power-off without toggling if already asleep)
    // 224 = KEYCODE_WAKEUP (safe wake without toggling off if already awake)
    const keycode = screenOff ? '223' : '224';
    await runAdb(['-s', serial, 'shell', 'input', 'keyevent', keycode], 5000);
    addLog('info', 'adb', `Sent ${screenOff ? 'SLEEP (223)' : 'WAKEUP (224)'} to ${serial}`);

    // Brief pause for PowerManagerService state transition, then verify real state
    await new Promise((r) => setTimeout(r, 350));
    const telemetry = await getDevicePowerTelemetry(serial);

    return {
      ok: true,
      message: screenOff
        ? 'Phone display sleep requested. Note: some OEMs pause browser tabs when locked; use the CameraX Foreground Service companion app for guaranteed screen-off streaming.'
        : 'Phone display woken.',
      data: telemetry.data,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to change phone screen state.',
    };
  }
}
