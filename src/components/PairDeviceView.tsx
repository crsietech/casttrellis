import React, { useEffect, useRef, useState } from 'react';
import {
  KeyRound,
  Plug,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Info,
  ShieldCheck,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import type {
  AndroidDevice,
  OperationResult,
  QrPairSession,
  QrPairStatusEvent,
} from '../types/ipc';

interface PairDeviceViewProps {
  prefillDevice: AndroidDevice | null;
  devices: AndroidDevice[];
  onPair: (ip: string, pairingPort: number, pairingCode: string) => Promise<OperationResult>;
  onConnect: (ip: string, port: number, deviceName?: string) => Promise<OperationResult>;
}

export const PairDeviceView: React.FC<PairDeviceViewProps> = ({
  prefillDevice,
  devices,
  onPair,
  onConnect,
}) => {
  const [pairMode, setPairMode] = useState<'qr' | 'code'>('qr');
  const [qrSession, setQrSession] = useState<QrPairSession | null>(null);
  const [qrStatus, setQrStatus] = useState<QrPairStatusEvent | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const qrRequest = useRef(0);
  const qrActive = useRef(false);

  const [ip, setIp] = useState('');
  const [pairingPort, setPairingPort] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [showCode, setShowCode] = useState(false);

  const [connectionPort, setConnectionPort] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('');

  const [pairingBusy, setPairingBusy] = useState(false);
  const [connectBusy, setConnectBusy] = useState(false);
  const [pairResult, setPairResult] = useState<OperationResult | null>(null);
  const [connectResult, setConnectResult] = useState<OperationResult | null>(null);

  useEffect(() => {
    if (prefillDevice) {
      if (prefillDevice.ip) setIp(prefillDevice.ip);
      if (prefillDevice.pairingPort) setPairingPort(String(prefillDevice.pairingPort));
      if (prefillDevice.port && prefillDevice.status !== 'pairing_available') {
        setConnectionPort(String(prefillDevice.port));
      }
    }
  }, [prefillDevice]);

  useEffect(() => {
    const api = window.wirelessDebug;
    if (!api) return;
    const unsub = api.onQrPairStatus((ev) => {
      if (!qrActive.current) return;
      setQrStatus(ev);
      if (ev.ip) setIp(ev.ip);
      if (ev.pairingPort) setPairingPort(String(ev.pairingPort));
      if (ev.device?.port) setConnectionPort(String(ev.device.port));
    });
    return () => {
      qrActive.current = false;
      qrRequest.current++;
      unsub();
      void api.cancelQrPairing();
    };
  }, []);

  const handleGenerateQr = async () => {
    const request = ++qrRequest.current;
    qrActive.current = true;
    setQrSession(null);
    setQrStatus(null);
    setConnectionPort('');
    setConnectResult(null);
    setQrLoading(true);
    try {
      const res = await window.wirelessDebug.startQrPairing();
      if (request !== qrRequest.current) return;
      if (res.ok && res.data) {
        setQrSession(res.data);
      } else {
        setQrStatus({
          sessionId: '',
          state: 'error',
          message: res.message || 'Failed to generate QR code.',
        });
      }
    } catch {
      if (request === qrRequest.current) {
        setQrStatus({ sessionId: '', state: 'error', message: 'Could not generate a QR code. Try again or use the 6-digit option.' });
      }
    } finally {
      if (request === qrRequest.current) setQrLoading(false);
    }
  };

  const handleCancelQr = () => {
    qrRequest.current++;
    qrActive.current = false;
    void window.wirelessDebug.cancelQrPairing();
    setQrLoading(false);
    setQrSession(null);
    setQrStatus(null);
  };

  // If mDNS detects a _adb-tls-connect._tcp port for the same IP after pairing, suggest it
  const mdnsConnectMatch = devices.find(
    (d) =>
      d.ip === ip.trim() &&
      d.port &&
      d.status !== 'pairing_available' &&
      String(d.port) !== pairingPort.trim()
  );

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairResult(null);
    setPairingBusy(true);
    try {
      const res = await onPair(ip.trim(), Number(pairingPort), pairingCode.trim());
      setPairResult(res);
      if (res.ok) {
        // Clear pairing code from memory immediately after pairing
        setPairingCode('');
      }
    } finally {
      setPairingBusy(false);
    }
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectResult(null);

    const connPortNum = Number(connectionPort);
    if (pairingPort.trim() && connectionPort.trim() === pairingPort.trim()) {
      setConnectResult({
        ok: false,
        message:
          'The connection port is different from the pairing port. Check the main Wireless debugging screen on your phone for the IP address & Port.',
      });
      return;
    }

    setConnectBusy(true);
    try {
      const res = await onConnect(ip.trim(), connPortNum, deviceLabel.trim() || undefined);
      setConnectResult(res);
      if (res.ok && pairMode === 'qr' && qrStatus?.state === 'paired') {
        setQrStatus({ ...qrStatus, state: 'connected', message: res.message });
      }
    } finally {
      setConnectBusy(false);
    }
  };

  const connectForm = (
    <form
      onSubmit={handleConnectSubmit}
      className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-5 space-y-4"
    >
      <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
        <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
          <Plug className="w-4 h-4" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Connect Wireless Debugging
          </h3>
          <p className="text-xs text-slate-500">Use the port shown on the main Wireless debugging screen.</p>
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-700 mb-1">
          Device IP Address
        </label>
        <input
          type="text"
          required
          placeholder="e.g. 192.168.1.45"
          value={ip}
          onChange={(e) => setIp(e.target.value)}
          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="block text-xs font-medium text-slate-700">
            Connection Port (from main Wireless debugging screen)
          </label>
          {mdnsConnectMatch?.port && (
            <button
              type="button"
              onClick={() => setConnectionPort(String(mdnsConnectMatch.port))}
              className="text-xs text-blue-600 hover:underline font-medium"
            >
              Use detected port {mdnsConnectMatch.port}
            </button>
          )}
        </div>
        <input
          type="number"
          required
          min={1}
          max={65535}
          placeholder="e.g. 38421 (different from pairing port)"
          value={connectionPort}
          onChange={(e) => setConnectionPort(e.target.value)}
          className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-700 mb-1">
          Friendly Name (Optional)
        </label>
        <input
          type="text"
          placeholder="e.g. Pixel 8 Pro"
          value={deviceLabel}
          onChange={(e) => setDeviceLabel(e.target.value)}
          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {connectResult && (
        <div
          className={`p-3 rounded-lg text-xs flex items-start gap-2 ${
            connectResult.ok
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {connectResult.ok ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <span>{connectResult.message}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={connectBusy}
        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
      >
        <Plug className="w-4 h-4" />
        {connectBusy ? 'Connecting & Verifying...' : 'Connect & Save Device'}
      </button>
    </form>
  );

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">Pair &amp; Connect Device</h2>
        <p className="text-sm text-slate-500">
          Pair a new Android 11+ device using Wireless Debugging, then connect using its current
          connection port.
        </p>
      </div>

      {/* Pair Method Switcher */}
      <div className="inline-flex rounded-xl bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => setPairMode('qr')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            pairMode === 'qr'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <QrCode className="w-4 h-4 text-blue-600" />
          Pair with QR Code
        </button>
        <button
          type="button"
          onClick={() => {
            if (pairMode === 'qr') handleCancelQr();
            setPairMode('code');
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
            pairMode === 'code'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <KeyRound className="w-4 h-4 text-blue-600" />
          Pair with 6-Digit Code
        </button>
      </div>

      {pairMode === 'qr' ? (
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-6 grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
          <div className="flex flex-col items-center justify-center p-4 bg-slate-50 rounded-xl border border-slate-200 min-h-[260px]">
            {qrSession?.qrDataUrl && !['connected', 'paired', 'error'].includes(qrStatus?.state ?? '') ? (
              <img
                src={qrSession.qrDataUrl}
                alt="Android Wireless Debugging QR Code"
                className="w-56 h-56 rounded-lg shadow-sm bg-white [image-rendering:pixelated]"
              />
            ) : (
              <div className="text-center space-y-2 text-slate-400">
                <QrCode className="w-12 h-12 mx-auto text-slate-300" />
                <p className="text-xs">{qrLoading ? 'Generating QR code…' :
                  qrStatus?.state === 'connected' ? 'Device connected' :
                  qrStatus?.state === 'paired' ? 'Device paired' : 'Generate a QR code to begin'}</p>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Scan QR Code with Your Phone
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                On your Android 11+ phone, go to{' '}
                <strong>Settings → Developer options → Wireless debugging</strong> and tap{' '}
                <strong>Pair device with QR code</strong>.
              </p>
            </div>

            {qrStatus && (
              <div
                className={`p-3 rounded-lg text-xs flex items-start gap-2 border ${
                  qrStatus.state === 'connected' || qrStatus.state === 'paired'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : qrStatus.state === 'error'
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                {qrStatus.state === 'connected' || qrStatus.state === 'paired' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : qrStatus.state === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <RefreshCw className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 animate-spin" />
                )}
                <span>{qrStatus.message}</span>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={qrLoading}
                onClick={() => void handleGenerateQr()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <QrCode className="w-4 h-4" />
                {qrSession ? 'Regenerate QR Code' : 'Generate QR Code'}
              </button>

              {qrSession && (
                <button
                  type="button"
                  onClick={handleCancelQr}
                  className="px-4 py-2.5 rounded-lg text-sm font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Instructions Banner */}
          <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 flex gap-3">
        <Info className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
        <div className="text-xs text-blue-900 space-y-1">
          <p className="font-semibold">How Android Wireless Debugging Ports Work</p>
          <p>
            1. On your phone, go to{' '}
            <strong>Settings → Developer options → Wireless debugging</strong> and tap{' '}
            <strong>Pair device with pairing code</strong>.
          </p>
          <p>
            2. Enter the <strong>IP address</strong>, <strong>Pairing port</strong>, and{' '}
            <strong>6-digit Wi-Fi pairing code</strong> in Step 1 below. (Pairing codes are never
            stored or logged.)
          </p>
          <p>
            3. After pairing succeeds, close that popup on your phone and read the{' '}
            <strong>IP address &amp; Port</strong> on the main Wireless debugging screen for Step 2.
            The pairing port and connection port are always different.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Step 1: Pair Device */}
        <form
          onSubmit={handlePairSubmit}
          className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-5 space-y-4"
        >
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Step 1: Pair New Device</h3>
              <p className="text-xs text-slate-500">Executes adb pair IP:PAIRING_PORT</p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Device IP Address
            </label>
            <input
              type="text"
              required
              placeholder="e.g. 192.168.1.45"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Pairing Port
              </label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                placeholder="e.g. 41235"
                value={pairingPort}
                onChange={(e) => setPairingPort(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                6-Digit Pairing Code
              </label>
              <div className="relative">
                <input
                  type={showCode ? 'text' : 'password'}
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  placeholder="6 digits"
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full px-3 py-2 pr-9 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowCode((s) => !s)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                  title={showCode ? 'Hide code' : 'Show code'}
                >
                  {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {pairResult && (
            <div
              className={`p-3 rounded-lg text-xs flex items-start gap-2 ${
                pairResult.ok
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {pairResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{pairResult.message}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={pairingBusy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            <ShieldCheck className="w-4 h-4" />
            {pairingBusy ? 'Pairing Device...' : 'Pair Device'}
          </button>
        </form>

        {connectForm}
      </div>
        </>
      )}
      {pairMode === 'qr' && qrStatus?.state === 'paired' && connectForm}
    </div>
  );
};
