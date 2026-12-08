/**
 * Input validation and sensitive data redaction utilities.
 * Ensures all arguments passed to child_process.execFile/spawn are safe and well-formed.
 */

export function isValidIPv4(ip: string): boolean {
  const trimmed = ip.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function isValidPairingCode(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

/**
 * Validates an ADB serial (either IP:port or USB/mDNS serial) against safe characters.
 * Prevents any shell metacharacters or whitespace injection.
 */
export function isValidSerial(serial: string): boolean {
  return /^[a-zA-Z0-9._:\-]+$/.test(serial) && serial.length > 0 && serial.length <= 128;
}

/**
 * Validates bitRate strings like "8M", "16M", "8000K", or numeric strings.
 */
export function isValidBitRate(bitRate: string): boolean {
  return /^\d+[KkMm]?$/.test(bitRate.trim());
}

/**
 * Redacts sensitive values (such as 6-digit pairing codes) from log strings.
 */
export function redactSensitive(text: string, explicitSecrets: string[] = []): string {
  let result = text;
  for (const secret of explicitSecrets) {
    if (secret && secret.trim().length > 0) {
      const escaped = secret.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(escaped, 'g'), '******');
    }
  }
  // Also redact pairing code patterns if they appear in command output
  result = result.replace(/(pair\s+\d+\.\d+\.\d+\.\d+:\d+\s+)\d{6}/gi, '$1******');
  return result;
}
