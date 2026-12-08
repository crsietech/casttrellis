import React, { useState } from 'react';
import {
  Tv,
  CheckCircle2,
  XCircle,
  Play,
  Square,
  Download,
  Copy,
  RefreshCw,
  MonitorPlay,
  Camera,
  Check,
} from 'lucide-react';
import type { ObsIntegrationStatus } from '../types/ipc';

interface ObsStudioViewProps {
  obsStatus: ObsIntegrationStatus | null;
  busy: boolean;
  onRefresh: () => Promise<void>;
  onInstallPlugin: () => Promise<void>;
  onRegisterVcam: () => Promise<void>;
  onStartOutput: (opts: { screen: boolean; camera: boolean }) => Promise<void>;
  onStopOutput: () => Promise<void>;
}

const OBS_INSTRUCTIONS = `OBS Studio Setup for CastTrellis

Method A — Native OBS Plugin (Recommended, Lowest Latency):
1. In the CastTrellis OBS Studio tab, click "Install Native OBS Plugin".
2. Start Screen Mirroring and/or Phone Camera streaming, then click "Start OBS Output".
3. Open OBS Studio (restart OBS once if it was already open).
4. In OBS Sources, click "+" and select any of:
   - PhoneLink Screen
   - PhoneLink Camera (auto-follows active front/rear camera)
   - PhoneLink Front Camera
   - PhoneLink Rear Camera

Method B — Windows Virtual Camera (Webcam):
1. In the CastTrellis OBS Studio tab, click "Register Virtual Camera".
2. Start Phone Camera streaming and click "Start OBS Output".
3. In OBS Sources, click "+" -> "Video Capture Device" -> select "PhoneLink Camera".`;

export const ObsStudioView: React.FC<ObsStudioViewProps> = ({
  obsStatus,
  busy,
  onRefresh,
  onInstallPlugin,
  onRegisterVcam,
  onStartOutput,
  onStopOutput,
}) => {
  const [enableScreen, setEnableScreen] = useState(true);
  const [enableCamera, setEnableCamera] = useState(true);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(OBS_INSTRUCTIONS);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const isRunning = Boolean(obsStatus?.bridgeRunning);

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">OBS Studio Integration</h2>
          <p className="text-sm text-slate-500">
            Expose Android Screen and Front/Rear Cameras directly to OBS Studio 64-bit via Native
            OBS Plugin &amp; Windows Virtual Camera.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-sm"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh Status
        </button>
      </div>

      {/* Detection & Installation Status Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* OBS Installation */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">OBS Studio (64-bit)</span>
            <Tv className="w-4 h-4 text-slate-500" />
          </div>
          <div className="flex items-center gap-2">
            {obsStatus?.obsInstalled ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-sm font-semibold text-slate-900">
                  Detected {obsStatus.obsVersion ? `v${obsStatus.obsVersion}` : ''}
                </span>
              </>
            ) : (
              <>
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="text-sm font-semibold text-rose-700">Not Found</span>
              </>
            )}
          </div>
          <p className="text-[11px] text-slate-400 font-mono truncate">
            {obsStatus?.obsPath || 'Install OBS Studio 64-bit'}
          </p>
        </div>

        {/* Native OBS Plugin */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">
              Native OBS Plugin
            </span>
            {obsStatus?.nativePluginInstalled ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <XCircle className="w-4 h-4 text-amber-500" />
            )}
          </div>
          <p className="text-sm font-semibold text-slate-900">
            {obsStatus?.nativePluginInstalled ? 'Installed' : 'Not Installed'}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onInstallPlugin()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {obsStatus?.nativePluginInstalled ? 'Reinstall Plugin' : 'Install Native OBS Plugin'}
          </button>
        </div>

        {/* Windows Virtual Camera */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 uppercase">
              Virtual Camera (DirectShow)
            </span>
            {obsStatus?.virtualCamRegistered ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <XCircle className="w-4 h-4 text-amber-500" />
            )}
          </div>
          <p className="text-sm font-semibold text-slate-900">
            {obsStatus?.virtualCamRegistered ? 'Registered (PhoneLink Camera)' : 'Not Registered'}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onRegisterVcam()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {obsStatus?.virtualCamRegistered ? 'Re-register Virtual Cam' : 'Register Virtual Camera'}
          </button>
        </div>
      </div>

      {/* Output Control Panel */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">OBS Output Streams</h3>
            <p className="text-xs text-slate-500">
              Select which streams to publish over local Shared Memory to OBS Studio.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {isRunning ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onStopOutput()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 shadow-sm"
              >
                <Square className="w-4 h-4" />
                Stop OBS Output
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || (!enableScreen && !enableCamera)}
                onClick={() =>
                  void onStartOutput({ screen: enableScreen, camera: enableCamera })
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 shadow-sm"
              >
                <Play className="w-4 h-4" />
                Start OBS Output
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-center justify-between p-4 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={enableScreen}
                onChange={(e) => setEnableScreen(e.target.checked)}
                className="w-4 h-4 text-blue-600 rounded border-slate-300"
              />
              <MonitorPlay className="w-5 h-5 text-blue-600" />
              <div>
                <span className="text-sm font-semibold text-slate-900 block">
                  PhoneLink Screen
                </span>
                <span className="text-xs text-slate-500">
                  Captures active scrcpy mirror window
                </span>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                obsStatus?.screenOutputActive
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {obsStatus?.screenOutputActive ? 'Active' : 'Idle'}
            </span>
          </label>

          <label className="flex items-center justify-between p-4 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={enableCamera}
                onChange={(e) => setEnableCamera(e.target.checked)}
                className="w-4 h-4 text-blue-600 rounded border-slate-300"
              />
              <Camera className="w-5 h-5 text-emerald-600" />
              <div>
                <span className="text-sm font-semibold text-slate-900 block">
                  PhoneLink Camera (Front / Rear)
                </span>
                <span className="text-xs text-slate-500">
                  Streams live WebRTC frames to OBS &amp; Virtual Cam
                </span>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                obsStatus?.cameraOutputActive
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {obsStatus?.cameraOutputActive ? 'Active' : 'Idle'}
            </span>
          </label>
        </div>
      </div>

      {/* Setup Instructions */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">OBS Studio Setup Instructions</h3>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-700 hover:bg-slate-200"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy OBS Setup Instructions
              </>
            )}
          </button>
        </div>
        <pre className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3.5 whitespace-pre-wrap font-sans leading-relaxed">
          {OBS_INSTRUCTIONS}
        </pre>
      </div>
    </div>
  );
};
