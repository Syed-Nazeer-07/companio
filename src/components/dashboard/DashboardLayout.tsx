import React from 'react';
import {
  Home,
  Bot,
  Sliders,
  Mic,
  History,
  Terminal,
  HelpCircle,
  Sparkles,
  Sun,
  Moon,
  ExternalLink
} from 'lucide-react';
import { AppSettings } from '../../types';
import { getCompanionProfile } from '../characters/characterCollection';

export type DashboardTab = 'home' | 'characters' | 'ai' | 'voice' | 'automation' | 'history' | 'settings' | 'help';

export const DASHBOARD_NAV_ITEMS: Array<{
  id: DashboardTab;
  label: string;
  section: 'Workspace' | 'Personalize' | 'System';
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Home', section: 'Workspace', icon: Home },
  { id: 'automation', label: 'Automation & Tools', section: 'Workspace', icon: Terminal },
  { id: 'characters', label: 'Character Studio', section: 'Personalize', icon: Sparkles },
  { id: 'ai', label: 'AI Intelligence', section: 'Personalize', icon: Bot },
  { id: 'voice', label: 'Voice Settings', section: 'Personalize', icon: Mic },
  { id: 'history', label: 'History & Logs', section: 'System', icon: History },
  { id: 'settings', label: 'Settings', section: 'System', icon: Sliders },
  { id: 'help', label: 'Help & Docs', section: 'System', icon: HelpCircle }
];

interface Props {
  currentTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  settings: AppSettings;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onLaunchOverlay: () => void;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}

export const DashboardLayout: React.FC<Props> = ({
  currentTab,
  onSelectTab,
  settings,
  onUpdateSettings,
  onLaunchOverlay,
  scrollContainerRef,
  children
}) => {
  const sections: Array<'Workspace' | 'Personalize' | 'System'> = ['Workspace', 'Personalize', 'System'];
  const activeProfile = getCompanionProfile(settings.characterId || 'sparky');
  const displayName = settings.characterName?.trim() || activeProfile.name;
  const activeItem = DASHBOARD_NAV_ITEMS.find((item) => item.id === currentTab) || DASHBOARD_NAV_ITEMS[0];
  const isDark = settings.theme === 'dark';

  const providerBadge =
    settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local'
      ? 'Local AI'
      : settings.ai.provider === 'mock'
        ? 'Built-in Mode'
        : settings.ai.provider === 'local'
          ? 'External Local'
          : `Cloud (${settings.ai.provider})`;

  return (
    <div
      className="control-center flex h-screen w-screen overflow-hidden select-none"
      data-theme={settings.theme}
    >
      {/* Persistent Navigation Sidebar */}
      <aside className="control-sidebar w-56 shrink-0 flex flex-col">
        <div className="px-4 py-4 border-b border-[var(--studio-border)]">
          <div className="flex items-center gap-2.5">
            <div
              className="h-7 w-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 text-white"
              style={{ background: activeProfile.palette.primary }}
              aria-hidden="true"
            >
              C
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-semibold tracking-tight text-[var(--studio-ink)] leading-none">
                Companio
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--studio-muted)] truncate">
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                  style={{ background: activeProfile.palette.primary }}
                />
                <span className="truncate">{displayName}</span>
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4" aria-label="Control Center navigation">
          {sections.map((section) => (
            <div key={section}>
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--studio-muted-2)]">
                {section}
              </div>
              <div className="space-y-0.5">
                {DASHBOARD_NAV_ITEMS.filter((item) => item.section === section).map((item) => {
                  const Icon = item.icon;
                  const active = currentTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-nav-tab={item.id}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => onSelectTab(item.id)}
                      className={`control-nav-item ${active ? 'is-active' : ''}`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-[var(--studio-border)] space-y-2.5">
          <div className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)]">
            <span className="text-[11px] font-medium text-[var(--studio-muted)] truncate">
              {providerBadge}
            </span>
            <span className="font-mono text-[10px] text-[var(--studio-muted-2)] shrink-0">
              {settings.activationShortcut}
            </span>
          </div>

          <button
            type="button"
            onClick={onLaunchOverlay}
            className="desktop-btn-primary w-full"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Launch Overlay</span>
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[var(--studio-bg)]">
        <header className="control-header h-12 px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-[var(--studio-muted)]">{activeItem.section}</span>
            <span className="text-xs text-[var(--studio-muted-2)]">/</span>
            <span className="text-xs font-semibold text-[var(--studio-ink)] truncate">{activeItem.label}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onUpdateSettings && (
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: isDark ? 'light' : 'dark' })}
                title={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
                aria-label={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
                className="desktop-btn-secondary !px-2.5 !py-1.5"
              >
                {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
              </button>
            )}
          </div>
        </header>

        <div
          ref={scrollContainerRef}
          className="control-content flex-1 overflow-y-auto px-6 py-5"
          data-scroll-host="control-center"
        >
          <div className="max-w-5xl mx-auto">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
};
