import React, { useState } from 'react';
import {
  Stethoscope,
  RefreshCw,
  RotateCcw,
  Unplug,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  History,
  ScrollText,
} from 'lucide-react';
import type { ConnectionHistoryEntry, DiagnosticIssue, LogEntry } from '../types/ipc';

interface HistoryAndDiagnosticsViewProps {
  diagnostics: DiagnosticIssue[];
  history: ConnectionHistoryEntry[];
  logs: LogEntry[];
  busy: boolean;
  onRunDiagnostics: () => void;
  onRestartAdb: () => void;
  onDisconnectAll: () => void;
  onClearAdbState: (confirmEraseKeys: boolean) => void;
  onRepairAction: (issue: DiagnosticIssue) => void;
  onClearHistory: () => void;
  onClearLogs: () => void;
}

export const HistoryAndDiagnosticsView: React.FC<HistoryAndDiagnosticsViewProps> = ({
  diagnostics,
  history,
  logs,
  busy,
  onRunDiagnostics,
  onRestartAdb,
  onDisconnectAll,
  onClearAdbState,
  onRepairAction,
  onClearHistory,
  onClearLogs,
}) => {
  const [subTab, setSubTab] = useState<'diagnostics' | 'history' | 'logs'>('diagnostics');
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [eraseKeysChecked, setEraseKeysChecked] = useState(false);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Connection History &amp; Diagnostics
          </h2>
          <p className="text-sm text-slate-500">
            Troubleshoot ADB/scrcpy issues, review past connections, and inspect redacted logs.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setSubTab('diagnostics')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'diagnostics'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5" />
            Diagnostics ({diagnostics.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'history'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            History ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'logs'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            Logs ({logs.length})
          </button>
        </div>
      </div>

      {subTab === 'diagnostics' && (
        <div className="space-y-5">
          {/* Quick Repair Actions */}
          <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onRunDiagnostics}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Run Diagnostics
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onRestartAdb}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restart ADB
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onDisconnectAll}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
            >
              <Unplug className="w-3.5 h-3.5" />
              Disconnect All
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowClearConfirm(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear ADB Server State
            </button>
          </div>

          {showClearConfirm && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
              <p className="text-xs font-semibold text-amber-900">
                Confirm Clear ADB Server State
              </p>
              <p className="text-xs text-amber-800">
                This will restart the ADB daemon. Your saved ADB pairing keys in{' '}
                <code>~/.android</code> are preserved by default unless you explicitly check the box
                below.
              </p>
              <label className="flex items-center gap-2 text-xs text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={eraseKeysChecked}
                  onChange={(e) => setEraseKeysChecked(e.target.checked)}
                  className="rounded border-amber-400"
                />
                Also erase saved ADB keys (requires re-pairing all devices)
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearAdbState(eraseKeysChecked);
                    setShowClearConfirm(false);
                    setEraseKeysChecked(false);
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600 text-white hover:bg-amber-700"
                >
                  Confirm &amp; Clear
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowClearConfirm(false);
                    setEraseKeysChecked(false);
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-200"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Diagnostics Results */}
          {diagnostics.length === 0 ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-emerald-900">All Checks Passed</p>
                <p className="text-xs text-emerald-700">
                  ADB, scrcpy, and local network configuration look healthy.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {diagnostics.map((issue) => {
                const Icon =
                  issue.severity === 'error'
                    ? XCircle
                    : issue.severity === 'warning'
                      ? AlertTriangle
                      : Info;
                const colors =
                  issue.severity === 'error'
                    ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                    : issue.severity === 'warning'
                      ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                      : 'bg-blue-50/70 border-blue-200 text-blue-900';

                return (
                  <div
                    key={issue.id}
                    className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${colors}`}
                  >
                    <div className="flex items-start gap-3">
                      <Icon className="w-5 h-5 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="text-sm font-semibold">{issue.title}</p>
                        <p className="text-xs opacity-90">{issue.description}</p>
                        <p className="text-xs opacity-75">
                          <strong>Likely cause:</strong> {issue.cause}
                        </p>
                      </div>
                    </div>

                    {issue.repairAction && issue.repairLabel && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRepairAction(issue)}
                        className="shrink-0 px-3.5 py-2 rounded-lg text-xs font-medium bg-white text-slate-800 border border-slate-200 hover:bg-slate-50 shadow-sm"
                      >
                        {issue.repairLabel}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'history' && (
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800">Connection Activity</span>
            <button
              type="button"
              onClick={onClearHistory}
              className="text-xs text-slate-500 hover:text-rose-600"
            >
              Clear History
            </button>
          </div>
          {history.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">No connection history yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
              {history.map((h) => (
                <div key={h.id} className="p-3.5 flex items-center justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          h.status === 'success'
                            ? 'bg-emerald-500'
                            : h.status === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                        }`}
                      />
                      <span className="font-semibold text-slate-800">{h.deviceName}</span>
                      <span className="font-mono text-slate-400">{h.target}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase text-[10px]">
                        {h.action}
                      </span>
                    </div>
                    <p className="text-slate-600 mt-1 truncate">{h.message}</p>
                  </div>
                  <span className="text-slate-400 shrink-0">
                    {new Date(h.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'logs' && (
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800">
              Application Logs (Sensitive Data Redacted)
            </span>
            <button
              type="button"
              onClick={onClearLogs}
              className="text-xs text-slate-500 hover:text-rose-600"
            >
              Clear Logs
            </button>
          </div>
          {logs.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">No logs recorded yet.</p>
          ) : (
            <div className="p-3 bg-slate-900 text-slate-200 font-mono text-xs rounded-b-xl max-h-[500px] overflow-y-auto space-y-1.5">
              {logs.map((l) => (
                <div key={l.id} className="leading-relaxed">
                  <span className="text-slate-500">
                    [{new Date(l.timestamp).toLocaleTimeString()}]
                  </span>{' '}
                  <span
                    className={
                      l.level === 'error'
                        ? 'text-rose-400'
                        : l.level === 'warn'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }
                  >
                    [{l.source.toUpperCase()}]
                  </span>{' '}
                  <span>{l.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
