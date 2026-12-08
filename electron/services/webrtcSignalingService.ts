import crypto from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { BrowserWindow } from 'electron';
import type {
  CameraFacing,
  OperationResult,
  WebRtcSignalingStatus,
  WebRtcSignalMessage,
} from '../../src/types/ipc';
import { isValidSerial } from '../utils/validation';
import { runAdb } from './adbService';
import { getLocalSubnets } from './discoveryService';
import { addLog } from './logService';

const SIGNALING_PORT = 8765;
let server: http.Server | null = null;
const peers = new Map<string, Duplex>();

function buildWsFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header: Buffer;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

function parseWsFrames(
  buffer: Buffer,
  onMessage: (text: string) => void,
  onClose: () => void
): Buffer {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
      headerLen = 10;
    }

    const maskLen = masked ? 4 : 0;
    const totalLen = headerLen + maskLen + payloadLen;
    if (offset + totalLen > buffer.length) break;

    if (opcode === 0x8) {
      onClose();
      return Buffer.alloc(0);
    }

    const payloadStart = offset + headerLen + maskLen;
    const data = Buffer.from(buffer.subarray(payloadStart, payloadStart + payloadLen));

    if (masked) {
      const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4);
      for (let i = 0; i < data.length; i++) {
        data[i] ^= mask[i % 4];
      }
    }

    if (opcode === 0x1) {
      onMessage(data.toString('utf8'));
    }

    offset += totalLen;
  }

  return buffer.subarray(offset);
}

function emitStatusChanged(): void {
  const status = getWebRtcStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('webrtc:status', status);
    }
  }
}

function emitSignalToRenderer(msg: WebRtcSignalMessage): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('webrtc:signal', msg);
    }
  }
}

export function getWebRtcStatus(): WebRtcSignalingStatus {
  const subnets = getLocalSubnets();
  const localUrls = subnets.map((s) => `ws://${s.ip}:${SIGNALING_PORT}`);
  localUrls.push(`ws://127.0.0.1:${SIGNALING_PORT}`);

  return {
    running: Boolean(server),
    port: SIGNALING_PORT,
    localUrls,
    connectedPeers: peers.size,
  };
}

const PHONE_CAMERA_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CastTrellis Camera</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 16px; }
    .card { max-width: 480px; margin: 0 auto; background: #1e293b; border-radius: 14px; padding: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.3); }
    h1 { font-size: 18px; margin: 0 0 6px; }
    p { font-size: 13px; color: #94a3b8; margin: 0 0 14px; }
    video { width: 100%; border-radius: 10px; background: #020617; aspect-ratio: 16/9; object-fit: cover; }
    .row { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
    select, button { flex: 1; padding: 11px 12px; border-radius: 10px; border: 1px solid #334155; font-size: 14px; font-weight: 600; }
    select { background: #0f172a; color: #f8fafc; }
    button { cursor: pointer; border: none; color: #fff; background: #2563eb; }
    button.stop { background: #e11d48; }
    button.sec { background: #334155; }
    label { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-top: 10px; color: #cbd5e1; }
    .status { margin-top: 10px; font-size: 12px; color: #38bdf8; }
  </style>
</head>
<body>
  <div class="card">
    <h1>CastTrellis Camera</h1>
    <p>Streams your Android camera directly to your PC over local WebRTC.</p>
    <video id="localVideo" autoplay playsinline muted></video>
    <div class="row">
      <select id="facingSelect">
        <option value="environment">Rear Camera</option>
        <option value="user">Front Camera</option>
      </select>
      <select id="resSelect">
        <option value="1280x720">720p</option>
        <option value="1920x1080" selected>1080p</option>
        <option value="2560x1440">1440p</option>
        <option value="640x480">480p</option>
      </select>
      <select id="fpsSelect">
        <option value="15">15 FPS</option>
        <option value="30" selected>30 FPS</option>
        <option value="60">60 FPS</option>
      </select>
    </div>
    <label><input type="checkbox" id="audioCheck" /> Include Microphone Audio</label>
    <div class="row">
      <button id="startBtn">Start Camera Stream</button>
      <button id="switchBtn" class="sec">Switch Camera</button>
    </div>
    <div class="status" id="statusEl">Idle. Tap Start Camera Stream to grant permission.</div>
  </div>
  <script>
    const localVideo = document.getElementById('localVideo');
    const facingSelect = document.getElementById('facingSelect');
    const resSelect = document.getElementById('resSelect');
    const fpsSelect = document.getElementById('fpsSelect');
    const audioCheck = document.getElementById('audioCheck');
    const startBtn = document.getElementById('startBtn');
    const switchBtn = document.getElementById('switchBtn');
    const statusEl = document.getElementById('statusEl');
    const facing = new URLSearchParams(location.search).get('facing');
    if (facing === 'user') facingSelect.value = facing;
    let ws = null, pc = null, stream = null, streaming = false;

    async function getCameraStream() {
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
        stream = null;
        await new Promise(r => setTimeout(r, 150));
      }
      const [w, h] = resSelect.value.split('x').map(Number);
      const fps = Number(fpsSelect.value) || 30;
      const facingMode = { exact: facingSelect.value };
      const videoConstraint = {
        facingMode,
        width: { ideal: w },
        height: { ideal: h },
        frameRate: { ideal: fps }
      };

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: audioCheck.checked
        });
      } catch (err) {
        if (err.name === 'NotAllowedError' || err.name === 'SecurityError') throw err;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
          audio: audioCheck.checked
        });
      }
      localVideo.srcObject = stream;
      return stream;
    }

    async function startStream() {
      try {
        statusEl.textContent = 'Requesting camera permission...';
        const s = await getCameraStream();
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(proto + '//' + location.host);
        ws.onopen = async () => {
          statusEl.textContent = 'Connected to PC. Starting WebRTC...';
          pc = new RTCPeerConnection({ iceServers: [] });
          s.getTracks().forEach(t => pc.addTrack(t, s));
          pc.onicecandidate = e => {
            if (e.candidate) ws.send(JSON.stringify({ type: 'ice-candidate', payload: e.candidate.toJSON() }));
          };
          pc.onconnectionstatechange = () => {
            statusEl.textContent = 'Stream state: ' + pc.connectionState;
          };
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(JSON.stringify({ type: 'offer', payload: offer }));
          streaming = true;
          startBtn.textContent = 'Stop Camera Stream';
          startBtn.classList.add('stop');
        };
        ws.onmessage = async (ev) => {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'answer') await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          else if (msg.type === 'ice-candidate') await pc.addIceCandidate(new RTCIceCandidate(msg.payload));
          else if (msg.type === 'control' && msg.payload?.action === 'switch_camera') {
            facingSelect.value = msg.payload.facing === 'front' ? 'user' : 'environment';
            await switchActiveCamera();
          } else if (msg.type === 'control' && msg.payload?.action === 'apply_constraints') {
            if (msg.payload.size) resSelect.value = msg.payload.size;
            if (msg.payload.fps) fpsSelect.value = String(msg.payload.fps);
            await switchActiveCamera();
          }
        };
        ws.onclose = () => stopStream();
      } catch (err) {
        statusEl.textContent = 'Error: ' + err.message;
        stopStream();
      }
    }

    async function switchActiveCamera() {
      if (!streaming || !pc) return;
      const s = await getCameraStream();
      const newVideoTrack = s.getVideoTracks()[0];
      const sender = pc.getSenders().find(sd => sd.track && sd.track.kind === 'video');
      if (sender && newVideoTrack) await sender.replaceTrack(newVideoTrack);
    }

    function stopStream() {
      streaming = false;
      startBtn.textContent = 'Start Camera Stream';
      startBtn.classList.remove('stop');
      if (ws) { ws.close(); ws = null; }
      if (pc) { pc.close(); pc = null; }
      if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      localVideo.srcObject = null;
      statusEl.textContent = 'Camera stopped.';
    }

    startBtn.onclick = () => streaming ? stopStream() : startStream();
    switchBtn.onclick = async () => {
      facingSelect.value = facingSelect.value === 'environment' ? 'user' : 'environment';
      if (streaming) await switchActiveCamera();
    };
  </script>
</body>
</html>`;

export async function startWebRtcServer(): Promise<OperationResult<WebRtcSignalingStatus>> {
  if (server) {
    return { ok: true, message: 'WebRTC signaling server is already running.', data: getWebRtcStatus() };
  }

  return new Promise((resolve) => {
    const httpServer = http.createServer((req, res) => {
      if (req.url?.split('?')[0] === '/camera' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(PHONE_CAMERA_HTML);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ service: 'CastTrellis Camera Signaling', status: 'ready' }));
    });

    httpServer.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.destroy();
        return;
      }

      const acceptKey = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');

      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${acceptKey}`,
          '',
          '',
        ].join('\r\n')
      );

      const peerId = `android-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      peers.set(peerId, socket);
      addLog('info', 'system', `Android camera peer connected (${peerId})`);
      emitStatusChanged();
      emitSignalToRenderer({ peerId, type: 'peer-joined', payload: { remoteAddress: req.socket.remoteAddress } });

      let recvBuf: Buffer = Buffer.alloc(0);

      socket.on('data', (chunk: Buffer) => {
        recvBuf = Buffer.concat([recvBuf, chunk]);
        recvBuf = parseWsFrames(
          recvBuf,
          (text) => {
            try {
              const parsed = JSON.parse(text) as { type?: string; payload?: unknown };
              if (
                parsed.type === 'offer' ||
                parsed.type === 'answer' ||
                parsed.type === 'ice-candidate' ||
                parsed.type === 'control' ||
                parsed.type === 'status'
              ) {
                emitSignalToRenderer({
                  peerId,
                  type: parsed.type,
                  payload: parsed.payload,
                });
              }
            } catch {
              // ignore malformed JSON
            }
          },
          () => socket.destroy()
        );
      });

      const cleanup = () => {
        if (peers.delete(peerId)) {
          addLog('info', 'system', `Android camera peer disconnected (${peerId})`);
          emitStatusChanged();
          emitSignalToRenderer({ peerId, type: 'peer-left', payload: null });
        }
      };

      socket.on('close', cleanup);
      socket.on('error', cleanup);
    });

    httpServer.on('error', (err) => {
      server = null;
      resolve({ ok: false, message: `Failed to start WebRTC signaling server: ${err.message}` });
    });

    httpServer.listen(SIGNALING_PORT, '0.0.0.0', () => {
      server = httpServer;
      const status = getWebRtcStatus();
      addLog('info', 'system', `Local WebRTC signaling server listening on port ${SIGNALING_PORT}`);
      emitStatusChanged();
      resolve({ ok: true, message: `Local signaling server started on port ${SIGNALING_PORT}.`, data: status });
    });
  });
}

export async function stopWebRtcServer(): Promise<OperationResult<WebRtcSignalingStatus>> {
  for (const [, socket] of peers.entries()) {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
  peers.clear();

  if (server) {
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
    });
    server = null;
  }

  const status = getWebRtcStatus();
  emitStatusChanged();
  return { ok: true, message: 'WebRTC signaling server stopped.', data: status };
}

export function sendWebRtcSignal(msg: WebRtcSignalMessage): OperationResult {
  const socket = peers.get(msg.peerId);
  if (!socket || socket.destroyed) {
    return { ok: false, message: `Peer ${msg.peerId} is not connected.` };
  }
  const frame = buildWsFrame(JSON.stringify({ type: msg.type, payload: msg.payload }));
  socket.write(frame);
  return { ok: true, message: 'Signal sent.' };
}

export async function setupAdbReverseForWebRtc(serial: string): Promise<OperationResult> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.' };
  }
  try {
    await runAdb(['-s', serial, 'reverse', `tcp:${SIGNALING_PORT}`, `tcp:${SIGNALING_PORT}`], 5000);
    return {
      ok: true,
      message: `ADB reverse tunnel active: phone ws://127.0.0.1:${SIGNALING_PORT} -> PC port ${SIGNALING_PORT}.`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to configure adb reverse.',
    };
  }
}

export async function openPhoneCameraSender(serial: string, facing?: CameraFacing): Promise<OperationResult> {
  if (!isValidSerial(serial)) {
    return { ok: false, message: 'Invalid device serial.' };
  }
  try {
    const receiver = await startWebRtcServer();
    if (!receiver.ok) return receiver;
    await runAdb(['-s', serial, 'reverse', `tcp:${SIGNALING_PORT}`, `tcp:${SIGNALING_PORT}`], 5000);
    const browserFacing = facing === 'front' ? 'user' : 'environment';
    await runAdb(
      [
        '-s',
        serial,
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        `http://127.0.0.1:${SIGNALING_PORT}/camera?facing=${browserFacing}`,
      ],
      6000
    );
    return {
      ok: true,
      message:
        'Opened Camera Sender on your phone. Tap "Start Camera Stream" and allow camera permission.',
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to open Camera Sender on phone.',
    };
  }
}
