import React from 'react';
import { Film, FolderOpen, Play, Trash2, RefreshCw, Camera, MonitorPlay } from 'lucide-react';
import type { RecordingFile } from '../types/ipc';

interface RecordingsViewProps {
  recordings: RecordingFile[];
  onRefresh: () => void;
  onOpenRecording: (filePath: string) => void;
  onOpenFolder: () => void;
  onDeleteRecording: (filePath: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const RecordingsView: React.FC<RecordingsViewProps> = ({
  recordings,
  onRefresh,
  onOpenRecording,
  onOpenFolder,
  onDeleteRecording,
}) => {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Recordings</h2>
          <p className="text-sm text-slate-500">
            Manage camera and screen mirroring MP4 recordings saved on Windows.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-sm"
          >
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
          <button
            type="button"
            onClick={onOpenFolder}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 shadow-sm"
          >
            <FolderOpen className="w-4 h-4" />
            Open Recordings Folder
          </button>
        </div>
      </div>

      {recordings.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center">
          <Film className="w-9 h-9 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-800">No recordings found</h3>
          <p className="text-xs text-slate-500 mt-1">
            Enable recording in <strong>Camera Streaming</strong> or{' '}
            <strong>Screen Mirroring</strong> to save MP4 files here.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm divide-y divide-slate-100">
          {recordings.map((rec) => (
            <div
              key={rec.id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    rec.source === 'camera'
                      ? 'bg-blue-50 text-blue-600'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {rec.source === 'camera' ? (
                    <Camera className="w-4 h-4" />
                  ) : (
                    <MonitorPlay className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{rec.name}</p>
                  <p className="text-xs text-slate-500">
                    {formatBytes(rec.sizeBytes)} • {new Date(rec.createdAt).toLocaleString()} •{' '}
                    <span className="capitalize">{rec.source}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenRecording(rec.path)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Play className="w-3.5 h-3.5" />
                  Play
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteRecording(rec.path)}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                  title="Delete recording"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
