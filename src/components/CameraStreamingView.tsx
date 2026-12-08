import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Play,
  Square,
  SwitchCamera,
  Mic,
  MicOff,
  Maximize2,
  Circle,
  Aperture,
  FolderOpen,
  Wifi,
  Usb,
  ShieldCheck,
  RefreshCw,
  RotateCcw,
  Activity,
  Moon,
  Sun,
  Battery,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import type {
  AndroidDevice,
  CameraFacing,
  CameraInfo,
  CameraStartResult,
  CameraStreamOptions,
  DevicePowerTelemetry,
  SystemStatus,
  WebRtcSignalingStatus,
} from '../types/ipc';

interface CameraStreamingViewProps {
  systemStatus: SystemStatus | null;
  devices: AndroidDevice[];
  runningCameraSerials: string[];
  webrtcStatus: WebRtcSignalingStatus;
  obsCameraActive?: boolean;
  onEnableObsCamera?: () => void;
  onRefreshCameras: (serial: string) => Promise<CameraInfo[]>;
  onStartScrcpyCamera: (serial: string, options: CameraStreamOptions) => Promise<CameraStartResult>;
  onStopScrcpyCamera: (serial: string) => Promise<void>;
  onStartWebRtcServer: () => Promise<void>;
  onStopWebRtcServer: () => Promise<void>;
  onSetupAdbReverse: (serial: string) => Promise<void>;
  onOpenPhoneCameraSender: (serial: string, facing: CameraFacing) => Promise<boolean>;
  onSelectRecordFolder: () => Promise<string | null>;
  onToast: (ok: boolean, message: string) => void;
  onRecordingSaved: () => void;
}

const DEFAULT_CAMERA_OPTS: CameraStreamOptions = {
  method: 'scrcpy',
  facing: 'back',
  resolution: '1080p',
  fps: 30,
  bitRate: '4M',
  audioEnabled: false,
  fullscreen: false,
  recordEnabled: false,
  recordPath: '',
  autoAdaptQuality: true,
};

const RES_TO_DIM: Record<CameraStreamOptions['resolution'], string> = {
  '480p': '640x480',
  '720p': '1280x720',
  '1080p': '1920x1080',
  '1440p': '2560x1440',
};

export const CameraStreamingView: React.FC<CameraStreamingViewProps> = ({
  systemStatus,
  devices,
  runningCameraSerials,
  webrtcStatus,
  obsCameraActive = false,
  onEnableObsCamera,
  onRefreshCameras,
  onStartScrcpyCamera,
  onStopScrcpyCamera,
  onStartWebRtcServer,
  onStopWebRtcServer,
  onSetupAdbReverse,
  onOpenPhoneCameraSender,
  onSelectRecordFolder,
  onToast,
  onRecordingSaved,
}) => {
  const connectedDevices = devices.filter((d) => d.status === 'connected');
  const [selectedSerial, setSelectedSerial] = useState('');
  const [options, setOptions] = useState<CameraStreamOptions>(DEFAULT_CAMERA_OPTS);
  const [detectedCameras, setDetectedCameras] = useState<CameraInfo[]>([]);
  const [loadingCameras, setLoadingCameras] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [initStatus, setInitStatus] = useState<string>('Idle');
  const [permissionStatus, setPermissionStatus] = useState<string>('Not requested');
  const [activeEngineLabel, setActiveEngineLabel] = useState<string>('None');

  // WebRTC live preview state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const activePeerIdRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const popoutWindowRef = useRef<Window | null>(null);
  const [popoutOpen, setPopoutOpen] = useState(false);

  const [webrtcStreamActive, setWebrtcStreamActive] = useState(false);
  const [webrtcConnState, setWebrtcConnState] = useState<string>('idle');
  const [liveStats, setLiveStats] = useState({
    fps: 0,
    resolution: '—',
    bitrateKbps: 0,
    latencyMs: 0,
    quality: 'Good',
  });

  const [isRecordingWebRtc, setIsRecordingWebRtc] = useState(false);
  const [recordDurationSec, setRecordDurationSec] = useState(0);
  const [recordBytes, setRecordBytes] = useState(0);

  // Screen-Off Camera Mode state & telemetry
  const [screenOffMode, setScreenOffMode] = useState(false);
  const [keepCameraRunning, setKeepCameraRunning] = useState(true);
  const [streamDurationSec, setStreamDurationSec] = useState(0);
  const [powerTelemetry, setPowerTelemetry] = useState<DevicePowerTelemetry>({
    displayOn: true,
    wakefulness: 'Awake',
    batteryLevel: null,
    temperatureC: null,
  });
  const [streamInterruptionMsg, setStreamInterruptionMsg] = useState<string | null>(null);

  useEffect(() => {
    if (connectedDevices.length > 0 && !connectedDevices.some((d) => d.serial === selectedSerial)) {
      setSelectedSerial(connectedDevices[0].serial);
    } else if (connectedDevices.length === 0) {
      setSelectedSerial('');
    }
  }, [connectedDevices, selectedSerial]);

  // Auto-query camera capabilities when target device changes
  useEffect(() => {
    if (!selectedSerial) {
      setDetectedCameras([]);
      return;
    }
    let cancelled = false;
    setLoadingCameras(true);
    void onRefreshCameras(selectedSerial)
      .then((list) => {
        if (!cancelled) setDetectedCameras(list);
      })
      .finally(() => {
        if (!cancelled) setLoadingCameras(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSerial]);

  const isScrcpyCameraRunning = Boolean(
    selectedSerial && runningCameraSerials.includes(selectedSerial)
  );
  const isAnyStreamActive = isScrcpyCameraRunning || webrtcStreamActive;

  // WebRTC signaling listener
  useEffect(() => {
    const api = window.wirelessDebug;
    if (!api) return;

    const cleanupPeer = () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      peerRef.current?.close();
      peerRef.current = null;
      activePeerIdRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setWebrtcStreamActive(false);
      setWebrtcConnState('idle');
    };

    const unsub = api.onWebRtcSignal(async (msg) => {
      if (msg.type === 'peer-left' && msg.peerId === activePeerIdRef.current) {
        const wasActive = Boolean(videoRef.current?.srcObject);
        cleanupPeer();
        if (wasActive) {
          setStreamInterruptionMsg(
            'Camera stream interrupted (Android disconnected or terminated camera access). Wake the phone, bring the Camera app to the foreground, and disable battery optimization for uninterrupted screen-off streaming.'
          );
        }
        onToast(false, 'Android camera companion disconnected.');
        return;
      }

      if (msg.type === 'offer') {
        cleanupPeer();
        activePeerIdRef.current = msg.peerId;
        const pc = new RTCPeerConnection({
          iceServers: [], // Local LAN / USB only; no external STUN/TURN needed
        });
        peerRef.current = pc;

        pc.ontrack = (event) => {
          const video = videoRef.current;
          if (video && event.streams[0]) {
            setInitStatus('Receiving WebRTC track, waiting for video frames...');
            video.srcObject = event.streams[0];
            const markReady = () => {
              if (video.videoWidth > 0) {
                setWebrtcStreamActive(true);
                setInitStatus(
                  `Streaming (${video.videoWidth}x${video.videoHeight}, Browser WebRTC)`
                );
                setPermissionStatus('Granted');
                setActiveEngineLabel('Browser WebRTC');
                onEnableObsCamera?.();
              }
            };
            video.onloadeddata = markReady;
            video.onplaying = markReady;
            void video.play().catch(() => undefined);

            // Sync stream to pop-out camera window if open
            const pop = popoutWindowRef.current;
            if (pop && !pop.closed) {
              const popVid = pop.document.getElementById('camVideo') as HTMLVideoElement | null;
              if (popVid) {
                popVid.srcObject = event.streams[0];
                void popVid.play().catch(() => undefined);
              }
            }
          }
        };

        pc.onconnectionstatechange = () => {
          setWebrtcConnState(pc.connectionState);
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            setWebrtcStreamActive(false);
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            void api.sendWebRtcSignal({
              peerId: msg.peerId,
              type: 'ice-candidate',
              payload: event.candidate.toJSON(),
            });
          }
        };

        const offer = msg.payload as RTCSessionDescriptionInit;
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await api.sendWebRtcSignal({
          peerId: msg.peerId,
          type: 'answer',
          payload: answer,
        });
      } else if (msg.type === 'ice-candidate' && peerRef.current) {
        const candidate = msg.payload as RTCIceCandidateInit;
        await peerRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => undefined);
      }
    });

    return () => {
      unsub();
      cleanupPeer();
    };
  }, [onToast]);

  // Live WebRTC stats polling
  useEffect(() => {
    if (!webrtcStreamActive || !peerRef.current) return;
    let lastBytes = 0;
    let lastTs = 0;

    const timer = setInterval(async () => {
      const pc = peerRef.current;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let fps = 0;
        let width = 0;
        let height = 0;
        let bitrateKbps = 0;
        let latencyMs = 0;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            fps = Math.round(report.framesPerSecond || 0);
            width = report.frameWidth || 0;
            height = report.frameHeight || 0;
            if (lastTs > 0 && report.timestamp > lastTs) {
              const dtSec = (report.timestamp - lastTs) / 1000;
              bitrateKbps = Math.round(((report.bytesReceived - lastBytes) * 8) / dtSec / 1000);
            }
            lastBytes = report.bytesReceived || 0;
            lastTs = report.timestamp || 0;
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            latencyMs = Math.round((report.currentRoundTripTime || 0) * 1000);
          }
        });

        const quality =
          latencyMs > 180 || (fps > 0 && fps < 12)
            ? 'Poor'
            : latencyMs > 80
              ? 'Fair'
              : 'Excellent';

        setLiveStats({
          fps,
          resolution: width && height ? `${width}x${height}` : options.resolution,
          bitrateKbps,
          latencyMs,
          quality,
        });
      } catch {
        // ignore stats errors
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [webrtcStreamActive, options.resolution]);

  // Stream duration timer
  useEffect(() => {
    if (!webrtcStreamActive) {
      setStreamDurationSec(0);
      return;
    }
    const timer = setInterval(() => {
      setStreamDurationSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [webrtcStreamActive]);

  // Poll real battery, thermal, and display ON/OFF state from Android via ADB
  useEffect(() => {
    if (!selectedSerial) return;
    const poll = async () => {
      const res = await window.wirelessDebug.getDevicePowerTelemetry(selectedSerial);
      if (res.ok && res.data) {
        setPowerTelemetry(res.data);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => clearInterval(timer);
  }, [selectedSerial]);

  // Push live WebRTC video frames into OBS Shared Memory + Virtual Camera when active
  useEffect(() => {
    if (!webrtcStreamActive || !obsCameraActive) return;
    const video = videoRef.current;
    if (!video) return;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const intervalMs = options.fps >= 60 ? 16 : 33;
    const timer = setInterval(() => {
      if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return;
      const w = Math.min(video.videoWidth, 1920);
      const h = Math.min(video.videoHeight, 1080);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(video, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      const channel = options.facing === 'front' ? 2 : 3;
      const bytes = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
      window.wirelessDebug.pushObsCameraFrame(channel, w, h, options.fps, bytes);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [webrtcStreamActive, obsCameraActive, options.facing, options.fps]);

  // Recording duration timer
  useEffect(() => {
    if (!isRecordingWebRtc) return;
    const timer = setInterval(() => {
      setRecordDurationSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRecordingWebRtc]);

  const handleQueryCameras = async () => {
    if (!selectedSerial) return;
    setLoadingCameras(true);
    try {
      const list = await onRefreshCameras(selectedSerial);
      setDetectedCameras(list);
    } finally {
      setLoadingCameras(false);
    }
  };

  const handleStartCamera = async (overrideOpts?: CameraStreamOptions) => {
    if (!selectedSerial || startingCamera) return;
    const opts = overrideOpts ?? options;

    if (opts.method === 'webrtc') {
      setStartingCamera(true);
      setInitStatus('Opening camera sender in the phone browser…');
      try {
        const opened = await onOpenPhoneCameraSender(selectedSerial, opts.facing);
        if (opened) {
          setInitStatus('Tap Start Camera Stream on your phone');
          setPermissionStatus('Waiting for permission on phone');
          setActiveEngineLabel('Browser WebRTC');
        } else {
          setInitStatus('Could not open the phone camera sender');
          setActiveEngineLabel('None');
        }
      } finally {
        setStartingCamera(false);
      }
      return;
    }

    // Never interrupt an active WebRTC stream because scrcpy failed or was attempted
    if (webrtcStreamActive) {
      onToast(
        false,
        'Stop the active Browser WebRTC stream before switching to Direct Camera.'
      );
      return;
    }

    setStartingCamera(true);
    setInitStatus('Starting Direct Camera…');
    setActiveEngineLabel('Direct Camera');

    try {
      const res = await onStartScrcpyCamera(selectedSerial, opts);
      if (res.ok) {
        setInitStatus(`Streaming (${res.activeConfig ?? opts.resolution})`);
        setPermissionStatus('ADB Shell');
        setActiveEngineLabel('Direct Camera');
        return;
      }

      if (res.errorCode === 'CAMERA_ACCESS_DENIED') {
        setInitStatus('Camera access denied by Android');
        setPermissionStatus('Denied');
        setActiveEngineLabel('None');
        return;
      }

      setInitStatus(res.message);
      setActiveEngineLabel('None');
    } finally {
      setStartingCamera(false);
    }
  };

  const applyLiveConstraints = async (nextRes: CameraStreamOptions['resolution'], nextFps: CameraStreamOptions['fps']) => {
    if (activePeerIdRef.current) {
      await window.wirelessDebug.sendWebRtcSignal({
        peerId: activePeerIdRef.current,
        type: 'control',
        payload: {
          action: 'apply_constraints',
          size: RES_TO_DIM[nextRes],
          fps: nextFps,
        },
      });
    }
  };

  const setFacingAndApply = async (nextFacing: CameraFacing) => {
    if (options.facing === nextFacing) return;
    const nextOpts: CameraStreamOptions = { ...options, facing: nextFacing, cameraId: undefined };
    setOptions(nextOpts);

    if (activePeerIdRef.current) {
      await window.wirelessDebug.sendWebRtcSignal({
        peerId: activePeerIdRef.current,
        type: 'control',
        payload: { action: 'switch_camera', facing: nextFacing },
      });
    } else if (isScrcpyCameraRunning && selectedSerial) {
      await onStopScrcpyCamera(selectedSerial);
      await handleStartCamera(nextOpts);
    }
  };

  const handleSwitchFacing = async () => {
    await setFacingAndApply(options.facing === 'back' ? 'front' : 'back');
  };

  useEffect(() => {
    (window as unknown as { __phonelinkSwitchCamera?: () => void }).__phonelinkSwitchCamera = () => {
      void setFacingAndApply(options.facing === 'back' ? 'front' : 'back');
    };
  });

  const handleStartWebRtcRecording = () => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    if (!stream) return;

    recordedChunksRef.current = [];
    setRecordBytes(0);
    setRecordDurationSec(0);

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=h264')
      ? 'video/webm;codecs=h264'
      : 'video/webm';

    const recorder = new MediaRecorder(stream, { mimeType });
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        recordedChunksRef.current.push(e.data);
        setRecordBytes((b) => b + e.data.size);
      }
    };

    recorder.onstop = async () => {
      setIsRecordingWebRtc(false);
      const blob = new Blob(recordedChunksRef.current, { type: mimeType });
      const buffer = new Uint8Array(await blob.arrayBuffer());
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const res = await window.wirelessDebug.saveRecordedBlob(
        buffer,
        `camera-webrtc-${ts}.mp4`,
        options.recordPath || undefined
      );
      onToast(res.ok, res.message);
      onRecordingSaved();
    };

    recorder.start(1000);
    setIsRecordingWebRtc(true);
  };

  const handleStopWebRtcRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSnapshot = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      onToast(false, 'No active WebRTC video frame to capture.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const res = await window.wirelessDebug.saveSnapshot(dataUrl, options.recordPath || undefined);
    onToast(res.ok, res.message);
  };

  const handleFullscreen = () => {
    if (previewContainerRef.current?.requestFullscreen) {
      void previewContainerRef.current.requestFullscreen();
    }
  };

  const handleOpenPopoutWindow = () => {
    if (popoutWindowRef.current && !popoutWindowRef.current.closed) {
      popoutWindowRef.current.focus();
      return;
    }

    const pop = window.open('', 'PhoneLinkCameraWindow', 'width=1280,height=720');
    if (!pop) {
      onToast(false, 'Could not open separate camera window.');
      return;
    }

    (window as unknown as { __phonelinkSwitchCamera?: () => void }).__phonelinkSwitchCamera = () => {
      void handleSwitchFacing();
    };

    pop.document.open();
    pop.document.write(`<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>PhoneLink Camera Preview</title>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; display: flex; align-items: center; justify-content: center; position: relative; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    video { width: 100%; height: 100%; object-fit: contain; background: #000; }
    .controls { position: absolute; top: 12px; right: 12px; opacity: 0; transition: opacity 0.2s ease; z-index: 10; }
    body:hover .controls { opacity: 1; }
    button { background: rgba(15, 23, 42, 0.85); color: #fff; border: 1px solid rgba(255,255,255,0.2); padding: 8px 14px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; backdrop-filter: blur(6px); }
    button:hover { background: #2563eb; border-color: #3b82f6; }
  </style>
</head>
<body>
  <video id="camVideo" autoplay playsinline muted></video>
  <div class="controls">
    <button onclick="if (window.opener && window.opener.__phonelinkSwitchCamera) window.opener.__phonelinkSwitchCamera()">Switch Front / Rear</button>
  </div>
</body>
</html>`);
    pop.document.close();

    popoutWindowRef.current = pop;
    setPopoutOpen(true);

    const stream = videoRef.current?.srcObject as MediaStream | null;
    if (stream) {
      const popVid = pop.document.getElementById('camVideo') as HTMLVideoElement | null;
      if (popVid) {
        popVid.srcObject = stream;
        void popVid.play().catch(() => undefined);
      }
    }

    pop.addEventListener('beforeunload', () => {
      popoutWindowRef.current = null;
      setPopoutOpen(false);
    });
  };

  const handleStopAllCamera = async () => {
    if (selectedSerial && isScrcpyCameraRunning) {
      await onStopScrcpyCamera(selectedSerial);
    }
    if (isRecordingWebRtc) {
      handleStopWebRtcRecording();
    }
    if (peerRef.current) {
      peerRef.current.close();
      peerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setWebrtcStreamActive(false);
    setWebrtcConnState('idle');
    setStreamInterruptionMsg(null);
  };

  const handleTurnScreenOff = async () => {
    if (!selectedSerial || !webrtcStreamActive) {
      onToast(false, 'Confirm active video frames on Windows before turning the phone screen off.');
      return;
    }
    setStreamInterruptionMsg(null);
    const res = await window.wirelessDebug.setPhoneScreenState(selectedSerial, true);
    if (res.data) setPowerTelemetry(res.data);
    onToast(res.ok, res.message);
  };

  const handleWakeScreen = async () => {
    if (!selectedSerial) return;
    const res = await window.wirelessDebug.setPhoneScreenState(selectedSerial, false);
    if (res.data) setPowerTelemetry(res.data);
    onToast(res.ok, res.message);
  };

  const handleToggleScreenOffMode = async () => {
    const next = !screenOffMode;
    setScreenOffMode(next);
    if (next && webrtcStreamActive && selectedSerial) {
      await handleTurnScreenOff();
    } else if (!next && selectedSerial && !powerTelemetry.displayOn) {
      await handleWakeScreen();
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Camera Streaming</h2>
          <p className="text-sm text-slate-500">
            Stream your Android front or rear camera over Wi-Fi or USB independently of screen
            mirroring.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${
              isAnyStreamActive
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isAnyStreamActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
              }`}
            />
            {isAnyStreamActive ? 'Camera Streaming Active' : 'Camera Idle'}
          </span>

          {isAnyStreamActive && (
            <button
              type="button"
              onClick={handleStopAllCamera}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-700 shadow-sm"
            >
              <Square className="w-3.5 h-3.5" />
              Stop Streaming
            </button>
          )}
        </div>
      </div>

      {/* Privacy Notice */}
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 flex items-center gap-3 text-xs text-emerald-900">
        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
        <span>
          <strong>Privacy Guard:</strong> Camera and microphone activate only on explicit user
          action over your local network or USB. Streams are never exposed to the public internet.
        </span>
      </div>

      {/* Method Switcher */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Controls */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Streaming Engine
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={webrtcStreamActive}
                onClick={() => setOptions({ ...options, method: 'scrcpy' })}
                className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
                  options.method === 'scrcpy'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Direct Camera
                <span className="block text-[10px] opacity-75">Default · Android 12+</span>
              </button>
              <button
                type="button"
                onClick={() => setOptions({ ...options, method: 'webrtc' })}
                className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                  options.method === 'webrtc'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Browser WebRTC
                <span className="block text-[10px] opacity-75">Phone browser</span>
              </button>
            </div>
          </div>

          {/* Target Device */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Connected Device</label>
              {options.method === 'scrcpy' && selectedSerial && (
                <button
                  type="button"
                  onClick={handleQueryCameras}
                  disabled={loadingCameras}
                  className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingCameras ? 'animate-spin' : ''}`} />
                  Detect Cameras
                </button>
              )}
            </div>
            <select
              value={selectedSerial}
              onChange={(e) => setSelectedSerial(e.target.value)}
              disabled={connectedDevices.length === 0}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50"
            >
              {connectedDevices.length === 0 ? (
                <option value="">No connected ADB devices</option>
              ) : (
                connectedDevices.map((d) => (
                  <option key={d.serial} value={d.serial}>
                    {d.name} ({d.serial})
                  </option>
                ))
              )}
            </select>
          </div>

          {detectedCameras.length > 0 && options.method === 'scrcpy' && (
            <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1">
              <span className="font-medium text-slate-700">Detected Cameras:</span>
              {detectedCameras.map((c) => (
                <div key={c.id} className="text-[11px] font-mono text-slate-600 truncate">
                  ID {c.id} ({c.facing})
                </div>
              ))}
            </div>
          )}

          {/* Camera Facing */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">Camera</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void setFacingAndApply('back')}
                  className={`py-1.5 rounded-lg text-xs font-medium border ${
                    options.facing === 'back'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  Rear
                </button>
                <button
                  type="button"
                  onClick={() => void setFacingAndApply('front')}
                  className={`py-1.5 rounded-lg text-xs font-medium border ${
                    options.facing === 'front'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  Front
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSwitchFacing}
              className="mt-5 p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              title="Switch Front / Rear Camera"
            >
              <SwitchCamera className="w-4 h-4" />
            </button>
          </div>

          {/* Quality Selectors */}
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Resolution
              </label>
              <select
                value={options.resolution}
                onChange={(e) => {
                  const nextRes = e.target.value as CameraStreamOptions['resolution'];
                  setOptions({ ...options, resolution: nextRes });
                  void applyLiveConstraints(nextRes, options.fps);
                }}
                className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="480p">480p</option>
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="1440p">1440p</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">FPS</label>
              <select
                value={options.fps}
                onChange={(e) => {
                  const nextFps = Number(e.target.value) as CameraStreamOptions['fps'];
                  setOptions({ ...options, fps: nextFps });
                  void applyLiveConstraints(options.resolution, nextFps);
                }}
                className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value={15}>15 FPS</option>
                <option value={24}>24 FPS</option>
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">Bitrate</label>
              <select
                value={options.bitRate}
                onChange={(e) =>
                  setOptions({
                    ...options,
                    bitRate: e.target.value as CameraStreamOptions['bitRate'],
                  })
                }
                className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="2M">2 Mbps</option>
                <option value="4M">4 Mbps</option>
                <option value="8M">8 Mbps</option>
                <option value="12M">12 Mbps</option>
              </select>
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-2 pt-1">
            <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
              <span className="flex items-center gap-2">
                {options.audioEnabled ? (
                  <Mic className="w-4 h-4 text-blue-600" />
                ) : (
                  <MicOff className="w-4 h-4 text-slate-400" />
                )}
                Microphone Audio (Requires Permission)
              </span>
              <input
                type="checkbox"
                checked={options.audioEnabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setOptions({ ...options, audioEnabled: enabled });
                  if (videoRef.current) videoRef.current.muted = !enabled;
                }}
                className="rounded border-slate-300"
              />
            </label>

            <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
              <span>Adaptive Quality (Network Conditions)</span>
              <input
                type="checkbox"
                checked={options.autoAdaptQuality}
                onChange={(e) => setOptions({ ...options, autoAdaptQuality: e.target.checked })}
                className="rounded border-slate-300"
              />
            </label>

            {options.method === 'scrcpy' && (
              <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                <span>Record Camera Stream to MP4</span>
                <input
                  type="checkbox"
                  checked={options.recordEnabled}
                  onChange={(e) => setOptions({ ...options, recordEnabled: e.target.checked })}
                  className="rounded border-slate-300"
                />
              </label>
            )}
          </div>

          {/* Recording Folder */}
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Recording folder (default: Videos)"
              value={options.recordPath}
              onChange={(e) => setOptions({ ...options, recordPath: e.target.value })}
              className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
            />
            <button
              type="button"
              onClick={async () => {
                const f = await onSelectRecordFolder();
                if (f) setOptions({ ...options, recordPath: f });
              }}
              className="p-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200"
              title="Select folder"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Action Buttons */}
          {options.method !== 'webrtc' ? (
            <div className="space-y-2">
              {isScrcpyCameraRunning ? (
                <button
                  type="button"
                  onClick={() => selectedSerial && onStopScrcpyCamera(selectedSerial)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-rose-600 text-white hover:bg-rose-700"
                >
                  <Square className="w-4 h-4" />
                  Stop Camera Stream
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!selectedSerial || startingCamera || !systemStatus?.scrcpyAvailable}
                  onClick={() => void handleStartCamera()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Play className="w-4 h-4" />
                  {startingCamera ? 'Starting / Testing Fallback...' : 'Start Camera Stream'}
                </button>
              )}

              <button
                type="button"
                disabled={!selectedSerial || startingCamera}
                onClick={async () => {
                  if (isScrcpyCameraRunning && selectedSerial) {
                    await onStopScrcpyCamera(selectedSerial);
                  }
                  await handleStartCamera();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Camera
              </button>
              {options.facing === 'back' && !isScrcpyCameraRunning && (
                <button
                  type="button"
                  disabled={!selectedSerial || startingCamera || webrtcStreamActive}
                  onClick={() => {
                    const fallback: CameraStreamOptions = { ...options, method: 'webrtc' };
                    setOptions(fallback);
                    void handleStartCamera(fallback);
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Try Rear Camera in Phone Browser
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {webrtcStatus.running ? (
                <button
                  type="button"
                  onClick={onStopWebRtcServer}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-700"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop Local WebRTC Receiver
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartWebRtcServer}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Wifi className="w-4 h-4" />
                  Start Local WebRTC Receiver
                </button>
              )}

              {selectedSerial && (
                <>
                  <button
                    type="button"
                    disabled={startingCamera || webrtcStreamActive}
                    onClick={() => void handleStartCamera()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm"
                  >
                    <Camera className="w-4 h-4" />
                    1-Click Open Camera on Phone (Rear &amp; Front)
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetupAdbReverse(selectedSerial)}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    Enable USB Tunnel (adb reverse)
                  </button>
                </>
              )}

              {webrtcStatus.running && (
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                  <p className="font-semibold text-slate-700">
                    Connect Android Companion App to:
                  </p>
                  {webrtcStatus.localUrls.map((u) => (
                    <p key={u} className="font-mono text-blue-700 break-all">
                      {u}
                    </p>
                  ))}
                  <p className="text-slate-500">
                    Connected peers: {webrtcStatus.connectedPeers} • State: {webrtcConnState}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Large Live Camera Preview */}
        <div className="lg:col-span-2 flex flex-col gap-3">
          <div
            ref={previewContainerRef}
            className="relative bg-slate-950 rounded-xl overflow-hidden border border-slate-800 aspect-video flex items-center justify-center shadow-sm"
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted={!options.audioEnabled}
              className={`w-full h-full object-contain ${
                webrtcStreamActive ? 'opacity-100' : 'opacity-0 pointer-events-none absolute inset-0'
              }`}
            />

            {!webrtcStreamActive && (
              <div className="text-center px-6 py-10 text-slate-400 space-y-2">
                <Camera className="w-10 h-10 mx-auto text-slate-600" />
                {isScrcpyCameraRunning ? (
                  <>
                    <p className="text-sm font-medium text-emerald-400">
                      Direct Camera is streaming
                    </p>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      The camera feed is playing in a separate window.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-slate-300">Camera Preview Ready</p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Direct Camera opens a separate window. Browser WebRTC plays here.
                    </p>
                  </>
                )}
              </div>
            )}

            {/* Overlay Telemetry Bar */}
            <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-1 rounded-md bg-black/65 text-white text-[11px] font-medium uppercase">
                  {options.facing} Camera
                </span>
                {webrtcStreamActive && (
                  <>
                    <span className="px-2 py-1 rounded-md bg-black/65 text-emerald-300 text-[11px] font-mono">
                      {liveStats.fps} FPS
                    </span>
                    <span className="px-2 py-1 rounded-md bg-black/65 text-slate-200 text-[11px] font-mono">
                      {liveStats.resolution}
                    </span>
                    <span className="px-2 py-1 rounded-md bg-black/65 text-slate-200 text-[11px] font-mono">
                      {liveStats.bitrateKbps} kbps
                    </span>
                    <span className="px-2 py-1 rounded-md bg-black/65 text-slate-200 text-[11px] font-mono">
                      {liveStats.latencyMs} ms • {liveStats.quality}
                    </span>
                  </>
                )}
              </div>

              {isRecordingWebRtc && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600/90 text-white text-[11px] font-medium">
                  <Circle className="w-2.5 h-2.5 fill-current animate-pulse" />
                  REC {Math.floor(recordDurationSec / 60)}:
                  {String(recordDurationSec % 60).padStart(2, '0')} •{' '}
                  {(recordBytes / (1024 * 1024)).toFixed(1)} MB
                </span>
              )}
            </div>
          </div>

          {/* Preview Action Bar */}
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {webrtcStreamActive &&
                (isRecordingWebRtc ? (
                  <button
                    type="button"
                    onClick={handleStopWebRtcRecording}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-700"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop Recording
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartWebRtcRecording}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
                  >
                    <Circle className="w-3.5 h-3.5 fill-current" />
                    Start Recording
                  </button>
                ))}

              <button
                type="button"
                disabled={!webrtcStreamActive}
                onClick={handleSnapshot}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                <Aperture className="w-3.5 h-3.5" />
                Take Snapshot
              </button>

              <button
                type="button"
                onClick={handleSwitchFacing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <SwitchCamera className="w-3.5 h-3.5" />
                Switch Camera
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleOpenPopoutWindow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
                title="Open camera-only window for OBS Window Capture"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {popoutOpen ? 'Focus Camera Window' : 'Pop Out Camera Window'}
              </button>
              <button
                type="button"
                onClick={handleFullscreen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Fullscreen Preview
              </button>
            </div>
          </div>

          {/* Camera Diagnostics Panel */}
          {(() => {
            const activeCam =
              detectedCameras.find((c) => c.facing === options.facing) ?? detectedCameras[0];
            return (
              <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Activity className="w-4 h-4 text-blue-600" />
                    Camera Diagnostics
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    Engine: <strong className="text-slate-800">{activeEngineLabel}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block">Camera ID</span>
                    <span className="font-mono font-medium text-slate-800">
                      {activeCam?.id ?? '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Facing Direction</span>
                    <span className="font-medium text-slate-800 capitalize">
                      {activeCam?.facing ?? options.facing}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Permission Status</span>
                    <span className="font-medium text-slate-800">{permissionStatus}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Supported FPS</span>
                    <span className="font-mono text-slate-700">
                      {activeCam?.supportedFps.length
                        ? activeCam.supportedFps.join(', ')
                        : '—'}
                    </span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-slate-400 block">Initialization Status</span>
                    <span className="font-medium text-slate-800">{initStatus}</span>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <span className="text-slate-400 block">Supported Resolutions</span>
                    <span className="font-mono text-[11px] text-slate-600 break-words">
                      {activeCam?.sizes.length
                        ? activeCam.sizes.slice(0, 14).join(', ') +
                          (activeCam.sizes.length > 14 ? ` (+${activeCam.sizes.length - 14} more)` : '')
                        : 'Querying or unavailable'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* SCREEN-OFF CAMERA MODE Panel */}
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-blue-600" />
                <span className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                  Screen-Off Camera Mode
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleScreenOffMode()}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                    screenOffMode
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                  }`}
                >
                  Screen-Off Mode: {screenOffMode ? 'ON' : 'OFF'}
                </button>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepCameraRunning}
                    onChange={(e) => setKeepCameraRunning(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Keep Camera Running
                </label>
              </div>
            </div>

            {streamInterruptionMsg && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{streamInterruptionMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 rounded-lg p-3 border border-slate-100">
              <div>
                <span className="text-slate-400 block">Phone Display</span>
                <span
                  className={`font-semibold ${
                    powerTelemetry.displayOn ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {powerTelemetry.displayOn ? 'ON' : 'OFF'} ({powerTelemetry.wakefulness})
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Camera</span>
                <span className="font-semibold text-slate-800 uppercase">{options.facing}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Camera Service</span>
                <span
                  className={`font-semibold ${
                    isAnyStreamActive ? 'text-emerald-700' : 'text-slate-600'
                  }`}
                >
                  {isAnyStreamActive ? 'ACTIVE' : 'STOPPED'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">WebRTC</span>
                <span
                  className={`font-semibold ${
                    webrtcStreamActive ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {webrtcStreamActive ? 'CONNECTED' : 'DISCONNECTED'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Live FPS</span>
                <span className="font-mono font-medium text-slate-800">
                  {webrtcStreamActive ? `${liveStats.fps} FPS` : '0 FPS'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Network Bitrate</span>
                <span className="font-mono font-medium text-slate-800">
                  {webrtcStreamActive ? `${liveStats.bitrateKbps} kbps` : '0 kbps'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Stream Duration</span>
                <span className="font-mono font-medium text-slate-800">
                  {Math.floor(streamDurationSec / 60)}:
                  {String(streamDurationSec % 60).padStart(2, '0')}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Battery &amp; Temp</span>
                <span className="inline-flex items-center gap-1 font-mono font-medium text-slate-800">
                  <Battery className="w-3.5 h-3.5 text-emerald-600" />
                  {powerTelemetry.batteryLevel !== null ? `${powerTelemetry.batteryLevel}%` : '—'}
                  {powerTelemetry.temperatureC !== null
                    ? ` (${powerTelemetry.temperatureC.toFixed(1)}°C)`
                    : ''}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!selectedSerial || !webrtcStreamActive}
                onClick={() => void handleTurnScreenOff()}
                title={
                  !webrtcStreamActive
                    ? 'Start camera stream and confirm video frames first'
                    : 'Turn phone screen off while keeping camera running'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Moon className="w-3.5 h-3.5" />
                Turn Phone Screen Off
              </button>

              <button
                type="button"
                disabled={!selectedSerial}
                onClick={() => void handleWakeScreen()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                <Sun className="w-3.5 h-3.5" />
                Wake Phone Screen
              </button>

              <button
                type="button"
                disabled={!isAnyStreamActive}
                onClick={() => void handleStopAllCamera()}
                className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Camera Stream
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
