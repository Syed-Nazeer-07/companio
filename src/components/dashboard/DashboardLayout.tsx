import React from 'react';
import { version as appVersion } from '../../../package.json';
import { MessageSquare, Terminal, History, Sliders, Bot, Mic, UserRound, HelpCircle, ExternalLink, LayoutGrid } from 'lucide-react';
import { AppSettings } from '../../types';

export type DashboardTab = 'home' | 'workspaces' | 'characters' | 'ai' | 'voice' | 'automation' | 'history' | 'settings' | 'help';

export const DASHBOARD_NAV_ITEMS = [
  { id: 'home', label: 'Chat', icon: MessageSquare },
  { id: 'workspaces', label: 'Workspaces', icon: LayoutGrid },
  { id: 'characters', label: 'Pets', icon: UserRound },
  { id: 'settings', label: 'Settings', icon: Sliders },
  { id: 'ai', label: 'Intelligence', icon: Bot },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'automation', label: 'Actions', icon: Terminal },
  { id: 'history', label: 'History & memory', icon: History },
  { id: 'help', label: 'Help', icon: HelpCircle }
] as const;

interface Props {
  currentTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  settings: AppSettings;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onLaunchOverlay: () => void;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}

const isSettingsTab = (tab: DashboardTab) => ['settings', 'ai', 'voice', 'automation', 'history'].includes(tab);

export const DashboardLayout: React.FC<Props> = ({
  currentTab, onSelectTab, settings, onLaunchOverlay, scrollContainerRef, children
}) => {
  const activeItem = DASHBOARD_NAV_ITEMS.find(item => item.id === currentTab) || DASHBOARD_NAV_ITEMS[0];
  const settingsOpen = isSettingsTab(currentTab);

  function navItem(item: typeof DASHBOARD_NAV_ITEMS[number], nested = false) {
    const Icon = item.icon;
    const active = currentTab === item.id;
    return (
      <button key={item.id} type="button" data-nav-tab={item.id}
        aria-current={active ? 'page' : undefined}
        onClick={() => onSelectTab(item.id)}
        className={'control-nav-item ' + (active || (item.id === 'settings' && settingsOpen) ? 'is-active ' : '') + (nested ? 'control-nav-subitem' : '')}>
        <Icon className="w-4 h-4 shrink-0" />
        <span className="truncate">{item.label}</span>
      </button>
    );
  }

  return (
    <div className="control-center flex h-screen w-screen overflow-hidden" data-theme={settings.theme}>
      <aside className="control-sidebar flex flex-col shrink-0">
        <div className="flex items-center gap-3 px-5 pt-7 pb-7">
          <img src={import.meta.env.BASE_URL + 'companio-icon.svg'} alt="" className="h-8 w-8 shrink-0" />
          <span className="font-display font-semibold text-[17px] tracking-tight">Companio</span>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 space-y-1" aria-label="Control Center navigation">
          {DASHBOARD_NAV_ITEMS.slice(0, 4).map(item => navItem(item))}
          {settingsOpen && <div className="control-nav-group" aria-label="Settings sections">
            {DASHBOARD_NAV_ITEMS.slice(4, 8).map(item => navItem(item, true))}
          </div>}
        </nav>
        <div className="px-3 pb-4 space-y-3">
          {navItem(DASHBOARD_NAV_ITEMS[8])}
          <div className="border-t border-[var(--studio-border)] pt-4">
            <button type="button" onClick={onLaunchOverlay} className="desktop-btn-primary w-full">
              <ExternalLink className="w-3.5 h-3.5 shrink-0" /><span>Open assistant</span>
            </button>
            <p className="mt-2 text-center text-[11px] text-[var(--studio-muted)]"><kbd>{settings.activationShortcut}</kbd></p>
            <p className="mt-4 px-2 text-[10px] text-[var(--studio-muted)]">{appVersion} · Preview build</p>
          </div>
        </div>
      </aside>
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[var(--studio-bg)]">
        <header className="control-header h-14 px-6 flex items-center shrink-0">
          <span className="text-sm font-medium text-[var(--studio-ink)]">{settingsOpen && currentTab !== 'settings' ? 'Settings / ' : ''}{activeItem.label}</span>
        </header>
        <div ref={scrollContainerRef} className={'control-content flex-1 overflow-y-auto ' + (currentTab === 'home' ? 'is-chat' : 'px-6 py-6')} data-scroll-host="control-center">
          <div className={currentTab === 'home' ? 'h-full' : 'max-w-5xl mx-auto'}>{children}</div>
        </div>
      </main>
    </div>
  );
};
