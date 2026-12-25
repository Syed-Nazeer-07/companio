import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react';
import { AppSettings, CharacterId } from './types';
import { dbService } from './services/dbService';
import { desktopBridge, isNativeDesktop } from './services/desktopBridge';
import { RETIRED_CHARACTERS, getCompanionProfile } from './components/characters/characterCollection';
import { DesktopCompanionOverlay } from './components/overlay/DesktopCompanionOverlay';
import { DashboardLayout, type DashboardTab } from './components/dashboard/DashboardLayout';
import { TabSkeleton } from './components/ui/DesktopPrimitives';
import { migrateVoicePreferences } from './services/voicePreferences';
import { DEFAULT_SETTINGS } from './services/defaultSettings';

const loadCharacterStudioPage = () => import('./components/dashboard/CharacterStudioPage').then(m => ({ default: m.CharacterStudioPage }));
const loadAutomationPage = () => import('./components/dashboard/AutomationPage').then(m => ({ default: m.AutomationPage }));
const loadAiConfigPage = () => import('./components/dashboard/AiConfigPage').then(m => ({ default: m.AiConfigPage }));
const loadVoiceSettingsPage = () => import('./components/dashboard/VoiceSettingsPage').then(m => ({ default: m.VoiceSettingsPage }));
const loadHistoryPage = () => import('./components/dashboard/HistoryPage').then(m => ({ default: m.HistoryPage }));
const loadSettingsPage = () => import('./components/dashboard/SettingsPage').then(m => ({ default: m.SettingsPage }));
const loadHelpPage = () => import('./components/dashboard/HelpPage').then(m => ({ default: m.HelpPage }));
const loadWorkspacesPage = () => import('./components/dashboard/WorkspacesPage').then(m => ({ default: m.WorkspacesPage }));

const CharacterStudioPage = lazy(loadCharacterStudioPage);
const AutomationPage = lazy(loadAutomationPage);
const AiConfigPage = lazy(loadAiConfigPage);
const VoiceSettingsPage = lazy(loadVoiceSettingsPage);
const HistoryPage = lazy(loadHistoryPage);
const SettingsPage = lazy(loadSettingsPage);
const HelpPage = lazy(loadHelpPage);
const WorkspacesPage = lazy(loadWorkspacesPage);
const SetupWizardModal = lazy(() => import('./components/onboarding/SetupWizardModal').then(m => ({ default: m.SetupWizardModal })));
const SetupBootstrapperView = lazy(() => import('./components/onboarding/SetupBootstrapperView').then(m => ({ default: m.SetupBootstrapperView })));

const PRELOADABLE_TABS: Array<() => Promise<unknown>> = [
  loadAutomationPage,
  loadCharacterStudioPage,
  loadAiConfigPage,
  loadVoiceSettingsPage,
  loadHistoryPage,
  loadSettingsPage,
  loadHelpPage,
  loadWorkspacesPage
];

interface NavMetrics {
  activeTab: DashboardTab;
  visitedTabs: DashboardTab[];
  switchCount: number;
  duplicateClickNoOps: number;
  lastSwitchDurationMs: number;
  switchHistory: Array<{ from: DashboardTab; to: DashboardTab; durationMs: number; repeatVisit: boolean }>;
  mountCounts: Record<string, number>;
}

const KeepAliveTabPane: React.FC<{
  tab: DashboardTab;
  active: boolean;
  label: string;
  children: React.ReactNode;
}> = ({ tab, active, label, children }) => {
  useEffect(() => {
    const win = window as unknown as { __companioNavMetrics?: NavMetrics };
    if (win.__companioNavMetrics) {
      win.__companioNavMetrics.mountCounts[tab] = (win.__companioNavMetrics.mountCounts[tab] || 0) + 1;
    }
  }, [tab]);

  return (
    <div
      className="control-tab-pane"
      data-tab-pane={tab}
      data-active={active ? 'true' : 'false'}
      hidden={!active}
      aria-hidden={!active}
    >
      <Suspense fallback={<TabSkeleton label={`Loading ${label}…`} />}>
        {children}
      </Suspense>
    </div>
  );
};

// Merge nested preferences so older, partial, or malformed saved settings
// cannot replace an entire settings section with null or missing fields.
const mergeSettings = (saved: Partial<AppSettings> = {}): AppSettings => {
  const validSection = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : {};

  const savedVoice = validSection(saved.voice);
  const migratedVoice = migrateVoicePreferences(savedVoice);
  const characterId = RETIRED_CHARACTERS[saved.characterId || ''] || saved.characterId || DEFAULT_SETTINGS.characterId;
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    characterId,
    // A companion still carrying an old default name takes the new pet's name.
    characterName: ['Sparky', 'Pixel', 'Mochi', 'Cloudie', 'Kiko', 'Boba'].includes(saved.characterName || '')
      ? getCompanionProfile(characterId).name : saved.characterName || DEFAULT_SETTINGS.characterName,
    character: { ...DEFAULT_SETTINGS.character, ...validSection(saved.character) },
    ai: { ...DEFAULT_SETTINGS.ai, ...validSection(saved.ai) },
    voice: { ...DEFAULT_SETTINGS.voice, ...migratedVoice },
    overlay: {
      ...DEFAULT_SETTINGS.overlay,
      ...validSection(saved.overlay),
      appearance: saved.overlay?.appearance === 'character' ? 'character' : 'minimal'
    },
    screenAwareness: { ...DEFAULT_SETTINGS.screenAwareness!, ...validSection(saved.screenAwareness) }
  };
};

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => mergeSettings(dbService.loadSettings()));
  const settingsRef = useRef(settings);
  const [historyReady, setHistoryReady] = useState(false);

  const [currentTab, setCurrentTab] = useState<DashboardTab>('home');
  const [visitedTabs, setVisitedTabs] = useState<DashboardTab[]>(['home']);
  const [viewMode, setViewMode] = useState<'overlay' | 'dashboard' | 'setup'>('overlay');
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const tabScrollPositionsRef = useRef<Partial<Record<DashboardTab, number>>>({});
  const navSwitchStartRef = useRef<{ from: DashboardTab; to: DashboardTab; startedAt: number; repeatVisit: boolean } | null>(null);

  useEffect(() => {
    const win = window as unknown as { __companioNavMetrics?: NavMetrics };
    if (!win.__companioNavMetrics) {
      win.__companioNavMetrics = {
        activeTab: currentTab,
        visitedTabs,
        switchCount: 0,
        duplicateClickNoOps: 0,
        lastSwitchDurationMs: 0,
        switchHistory: [],
        mountCounts: {}
      };
    }
  }, []);

  // Preload Control Center tab bundles during idle time so first visits feel instantaneous
  useEffect(() => {
    if (viewMode !== 'dashboard' || !historyReady) return;
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      PRELOADABLE_TABS.forEach((loader) => {
        void loader().catch(() => {});
      });
    };
    const idleApi = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof idleApi.requestIdleCallback === 'function') {
      const id = idleApi.requestIdleCallback(warm, { timeout: 1200 });
      return () => {
        cancelled = true;
        idleApi.cancelIdleCallback?.(id);
      };
    }
    const timer = window.setTimeout(warm, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [viewMode, historyReady]);

  const handleSelectTab = useCallback((nextTab: DashboardTab) => {
    const win = window as unknown as { __companioNavMetrics?: NavMetrics };
    if (nextTab === currentTab) {
      if (win.__companioNavMetrics) {
        win.__companioNavMetrics.duplicateClickNoOps += 1;
      }
      return;
    }

    if (contentScrollRef.current) {
      tabScrollPositionsRef.current[currentTab] = contentScrollRef.current.scrollTop;
    }

    const repeatVisit = visitedTabs.includes(nextTab);
    navSwitchStartRef.current = {
      from: currentTab,
      to: nextTab,
      startedAt: performance.now(),
      repeatVisit
    };

    setCurrentTab(nextTab);
    if (!repeatVisit) {
      setVisitedTabs((prev) => (prev.includes(nextTab) ? prev : [...prev, nextTab]));
    }
  }, [currentTab, visitedTabs]);

  useEffect(() => {
    const scrollTarget = tabScrollPositionsRef.current[currentTab] ?? 0;
    const raf = window.requestAnimationFrame(() => {
      if (contentScrollRef.current) {
        contentScrollRef.current.scrollTop = scrollTarget;
      }
      const win = window as unknown as { __companioNavMetrics?: NavMetrics };
      if (win.__companioNavMetrics) {
        win.__companioNavMetrics.activeTab = currentTab;
        win.__companioNavMetrics.visitedTabs = visitedTabs;
        if (navSwitchStartRef.current && navSwitchStartRef.current.to === currentTab) {
          const durationMs = Math.round((performance.now() - navSwitchStartRef.current.startedAt) * 100) / 100;
          win.__companioNavMetrics.switchCount += 1;
          win.__companioNavMetrics.lastSwitchDurationMs = durationMs;
          win.__companioNavMetrics.switchHistory = [
            ...win.__companioNavMetrics.switchHistory.slice(-24),
            {
              from: navSwitchStartRef.current.from,
              to: navSwitchStartRef.current.to,
              durationMs,
              repeatVisit: navSwitchStartRef.current.repeatVisit
            }
          ];
          navSwitchStartRef.current = null;
        }
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [currentTab, visitedTabs]);

  useEffect(() => {
    let active = true;
    void dbService.init().then(() => {
      if (active) {
        const loaded = mergeSettings(dbService.loadSettings());
        settingsRef.current = loaded;
        setSettings(loaded);
        setHistoryReady(true);
      }
    }).catch((error) => {
      console.error('[Companio] History initialization failed:', error);
      if (active) setHistoryReady(true);
    });

    // Check query params for initial view
    const urlParams = new URLSearchParams(window.location.search);
    const view = urlParams.get('view');
    if (view === 'setup') {
      setViewMode('setup');
    } else if (view === 'dashboard') {
      setViewMode('dashboard');
      if (!settings.firstTimeSetupDone) {
        setIsOnboardingOpen(true);
      }
    } else {
      setViewMode('overlay');
      // On first launch from overlay, pop open the centered Control Center for roomy setup
      if (!settings.firstTimeSetupDone) {
        desktopBridge.toggleDashboard(true);
      }
    }
    // Listen for live cross-window state updates (e.g. character selection from Control Center to Overlay)
    const unbind = desktopBridge.onStateUpdate((updatedSettings) => {
      if (updatedSettings) {
        const incoming = mergeSettings({ ...settingsRef.current, ...updatedSettings });
        settingsRef.current = incoming;
        setSettings(incoming);
      }
    });

    const handleStorage = (e: StorageEvent) => {
      if ((e.key === 'companio_settings' || e.key === 'aura_settings') && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const incoming = mergeSettings({ ...settingsRef.current, ...parsed });
            settingsRef.current = incoming;
            setSettings(incoming);
          }
        } catch {}
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      active = false;
      unbind();
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  // Sync cohesive light/dark/system theme tokens onto document root
  useEffect(() => {
    const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
    const apply = () => {
      const resolved = settings.theme === 'dark' || (settings.theme === 'system' && mq?.matches)
        ? 'dark'
        : 'light';
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    };
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [settings.theme]);

  // Global shortcut/tray activation may arrive before history hydration.
  // Signal readiness only after the overlay UI and its listeners are mounted.
  useEffect(() => {
    if (!historyReady || viewMode !== 'overlay' || !isNativeDesktop()) return;
    void desktopBridge.setScreenAwarenessConfig(settingsRef.current.screenAwareness || DEFAULT_SETTINGS.screenAwareness!).catch(() => {});
    void desktopBridge.notifyOverlayReady().catch(error => {
      console.error('[Companio] Could not confirm overlay readiness:', error);
    });
  }, [historyReady, viewMode]);

  const handleUpdateSettings = (newSettings: Partial<AppSettings>) => {
    // State updater functions may be replayed by React Strict Mode. Persist
    // and broadcast *outside* the updater so one user action causes one write.
    const updated = mergeSettings({ ...settingsRef.current, ...newSettings });
    settingsRef.current = updated;
    setSettings(updated);
    dbService.saveSettings(updated);
    if (newSettings.screenAwareness && updated.screenAwareness) {
      void desktopBridge.setScreenAwarenessConfig(updated.screenAwareness).catch(() => {});
    }
    desktopBridge.sendStateUpdate(updated);
  };

  const handleLaunchOverlay = async (draft = ''): Promise<boolean> => {
    // The overlay may have been completely hidden by the dismissal shortcut.
    // Bring it back before closing the Control Center.
    try {
      await dbService.flushNativeWrites();
      if (isNativeDesktop()) {
        const shown = await desktopBridge.showOverlay(draft);
        if (!shown) return false;
      } else {
        // Browser-only development preview; no native action is authorized.
        sessionStorage.setItem('companio-preview-draft', draft);
      }
      return await desktopBridge.toggleDashboard(false);
    } catch (error) {
      console.error('[Companio] Could not show companion overlay:', error);
      return false;
    }
  };

  const handleOpenDashboard = () => {
    desktopBridge.toggleDashboard(true);
  };

  // Wait for the native history snapshot to hydrate before accepting new
  // chat/log writes. This prevents two windows from racing old cached data.
  if (!historyReady) {
    return <div data-companio-loading="true" className="w-screen h-screen bg-transparent" aria-label="Preparing Companio history" />;
  }

  // If in overlay view mode (transparent desktop companion)
  if (viewMode === 'overlay') {
    return (
      <div data-companio-ready="true" className="w-screen h-screen bg-transparent overflow-hidden">
        <DesktopCompanionOverlay
          settings={settings}
          onOpenDashboard={handleOpenDashboard}
          onUpdateSettings={handleUpdateSettings}
        />
      </div>
    );
  }

  // Setup Bootstrapper window (?view=setup)
  if (viewMode === 'setup') {
    return (
      <Suspense fallback={<div className="w-screen h-screen bg-[var(--studio-bg)] flex items-center justify-center text-xs text-[var(--studio-muted)]">Preparing setup...</div>}>
        <SetupBootstrapperView
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
        />
      </Suspense>
    );
  }

  // Main Dashboard / Control Center (persistent shell + keep-alive visited tabs)
  return (
    <DashboardLayout
      currentTab={currentTab}
      onSelectTab={handleSelectTab}
      settings={settings}
      onUpdateSettings={handleUpdateSettings}
      onLaunchOverlay={() => { void handleLaunchOverlay(); }}
      scrollContainerRef={contentScrollRef}
    >
      {visitedTabs.includes('home') && (
        <KeepAliveTabPane tab="home" active={currentTab === 'home'} label="Chat">
          <DesktopCompanionOverlay
            variant="chat"
            isActive={currentTab === 'home'}
            settings={settings}
            onOpenDashboard={() => handleSelectTab('settings')}
            onUpdateSettings={handleUpdateSettings}
          />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('workspaces') && (
        <KeepAliveTabPane tab="workspaces" active={currentTab === 'workspaces'} label="Workspaces">
          <WorkspacesPage isActive={currentTab === 'workspaces'} />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('characters') && (
        <KeepAliveTabPane tab="characters" active={currentTab === 'characters'} label="Pets">
          <CharacterStudioPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            isActive={currentTab === 'characters'}
          />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('automation') && (
        <KeepAliveTabPane tab="automation" active={currentTab === 'automation'} label="Actions">
          <AutomationPage isActive={currentTab === 'automation'} onLaunchOverlay={() => { void handleLaunchOverlay(); }} />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('ai') && (
        <KeepAliveTabPane tab="ai" active={currentTab === 'ai'} label="Intelligence">
          <AiConfigPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            isActive={currentTab === 'ai'}
          />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('voice') && (
        <KeepAliveTabPane tab="voice" active={currentTab === 'voice'} label="Voice">
          <VoiceSettingsPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            isActive={currentTab === 'voice'}
          />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('history') && (
        <KeepAliveTabPane tab="history" active={currentTab === 'history'} label="History and memory">
          <HistoryPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            isActive={currentTab === 'history'}
          />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('settings') && (
        <KeepAliveTabPane tab="settings" active={currentTab === 'settings'} label="Settings">
          <SettingsPage
            onNavigate={handleSelectTab}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            isActive={currentTab === 'settings'}
          />
        </KeepAliveTabPane>
      )}
      {visitedTabs.includes('help') && (
        <KeepAliveTabPane tab="help" active={currentTab === 'help'} label="Help & Docs">
          <HelpPage
            onStartOnboarding={() => setIsOnboardingOpen(true)}
            isActive={currentTab === 'help'}
          />
        </KeepAliveTabPane>
      )}

      {/* Setup Wizard is rendered centered and roomy inside the Control Center */}
      {isOnboardingOpen && (
        <Suspense fallback={null}>
          <SetupWizardModal
            isOpen={isOnboardingOpen}
            settings={settings}
            onUpdateLive={handleUpdateSettings}
            onComplete={(upd) => {
              handleUpdateSettings(upd);
              setIsOnboardingOpen(false);
            }}
            onClose={() => {
              if (!settingsRef.current.firstTimeSetupDone) {
                handleUpdateSettings({ firstTimeSetupDone: true });
              }
              setIsOnboardingOpen(false);
            }}
          />
        </Suspense>
      )}
    </DashboardLayout>
  );
};

export default App;
