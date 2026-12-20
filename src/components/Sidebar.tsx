import React from 'react';
import {
  LayoutDashboard,
  Radar,
  KeyRound,
  Smartphone,
  MonitorPlay,
  Camera,
  Tv,
  Film,
  History,
  Settings,
  ExternalLink,
  Mail,
} from 'lucide-react';
import { APP_NAME, CRSIE_WEBSITE, CRSIE_EMAIL, CRSIE_CONTACT_URL } from '../branding';

export type NavTab =
  | 'dashboard'
  | 'discover'
  | 'pair'
  | 'connected'
  | 'mirroring'
  | 'camera'
  | 'obs'
  | 'recordings'
  | 'history'
  | 'settings';

interface SidebarProps {
  platform?: string;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  connectedCount: number;
  discoveredCount: number;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'discover', label: 'Discover Devices', icon: Radar },
  { id: 'pair', label: 'Pair Device', icon: KeyRound },
  { id: 'connected', label: 'Connected Devices', icon: Smartphone },
  { id: 'mirroring', label: 'Screen Mirroring', icon: MonitorPlay },
  { id: 'camera', label: 'Camera Streaming', icon: Camera },
  { id: 'obs', label: 'OBS Studio', icon: Tv },
  { id: 'recordings', label: 'Recordings', icon: Film },
  { id: 'history', label: 'Connection History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  platform,
  activeTab,
  onSelectTab,
  connectedCount,
  discoveredCount,
}) => {
  return (
    <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between select-none">
      <div>
        <div className="px-5 py-5 border-b border-slate-100 flex items-center gap-3">
          <img src="./casttrellis.png" alt="" className="w-9 h-9 shrink-0" />
          <div>
            <h1 className="text-sm font-semibold text-slate-900 leading-tight">
              {APP_NAME}
            </h1>
            <p className="text-xs text-slate-500">Android ADB &amp; scrcpy</p>
          </div>
        </div>

        <nav className="p-3 space-y-1">
          {NAV_ITEMS.filter((item) => item.id !== 'obs' || platform === 'win32').map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const badge =
              item.id === 'connected' && connectedCount > 0
                ? connectedCount
                : item.id === 'discover' && discoveredCount > 0
                  ? discoveredCount
                  : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                  {item.label}
                </span>
                {badge !== null && (
                  <span
                    className={`px-2 py-0.5 text-xs rounded-full font-semibold ${
                      isActive ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-100 text-xs text-slate-400">
        <a
          href={CRSIE_WEBSITE}
          target="_blank"
          rel="noopener noreferrer"
          className="mb-2 inline-flex items-center gap-1 font-medium text-slate-700 hover:text-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
        >
          Developed by CRSIE <ExternalLink className="size-3" aria-hidden="true" />
        </a>
        <a
          href={CRSIE_CONTACT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mb-2 flex items-start gap-2 font-medium text-slate-700 hover:text-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
        >
          <Mail className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block">Contact us</span>
            <span className="block break-all font-normal text-slate-500">{CRSIE_EMAIL}</span>
          </span>
        </a>
        <p className="mt-0.5">{platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : 'Windows'}</p>
      </div>
    </aside>
  );
};
