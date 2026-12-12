import React, { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { AppSettings, CharacterId } from './types';
import { dbService } from './services/dbService';
import { desktopBridge, isNativeDesktop } from './services/desktopBridge';
import { DesktopCompanionOverlay } from './components/overlay/DesktopCompanionOverlay';
import type { DashboardTab } from './components/dashboard/DashboardLayout';
import { migrateVoicePreferences } from './services/voicePreferences';
import { DEFAULT_SETTINGS } from './services/defaultSettings';

const DashboardLayout = lazy(() => import('./components/dashboard/DashboardLayout').then(m => ({ default: m.DashboardLayout })));
const HomePage = lazy(() => import('./components/dashboard/HomePage').then(m => ({ default: m.HomePage })));
const CharacterStudioPage = lazy(() => import('./components/dashboard/CharacterStudioPage').then(m => ({ default: m.CharacterStudioPage })));
const AutomationPage = lazy(() => import('./components/dashboard/AutomationPage').then(m => ({ default: m.AutomationPage })));
const AiConfigPage = lazy(() => import('./components/dashboard/AiConfigPage').then(m => ({ default: m.AiConfigPage })));
const VoiceSettingsPage = lazy(() => import('./components/dashboard/VoiceSettingsPage').then(m => ({ default: m.VoiceSettingsPage })));
const HistoryPage = lazy(() => import('./components/dashboard/HistoryPage').then(m => ({ default: m.HistoryPage })));
const SettingsPage = lazy(() => import('./components/dashboard/SettingsPage').then(m => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => import('./components/dashboard/HelpPage').then(m => ({ default: m.HelpPage })));
const SetupWizardModal = lazy(() => import('./components/onboarding/SetupWizardModal').then(m => ({ default: m.SetupWizardModal })));
const SetupBootstrapperView = lazy(() => import('./components/onboarding/SetupBootstrapperView').then(m => ({ default: m.SetupBootstrapperView })));

// Merge nested preferences so older, partial, or malformed saved settings
// cannot replace an entire settings section with null or missing fields.
const mergeSettings = (saved: Partial<AppSettings> = {}): AppSettings => {
  const validSection = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : {};

  const savedVoice = validSection(saved.voice);
  const migratedVoice = migrateVoicePreferences(savedVoice);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    character: { ...DEFAULT_SETTINGS.character, ...validSection(saved.character) },
    ai: { ...DEFAULT_SETTINGS.ai, ...validSection(saved.ai) },
    voice: { ...DEFAULT_SETTINGS.voice, ...migratedVoice },
    overlay: { ...DEFAULT_SETTINGS.overlay, ...validSection(saved.overlay) },
    screenAwareness: { ...DEFAULT_SETTINGS.screenAwareness!, ...validSection(saved.screenAwareness) }
  };
};

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => mergeSettings(dbService.loadSettings()));
  const settingsRef = useRef(settings);
  const [historyReady, setHistoryReady] = useState(false);

  const [currentTab, setCurrentTab] = useState<DashboardTab>('home');
  const [viewMode, setViewMode] = useState<'overlay' | 'dashboard' | 'setup'>('overlay');
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);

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

  const handleLaunchOverlay = () => {
    // The overlay may have been completely hidden by the dismissal shortcut.
    // Bring it back before closing the Control Center.
    void (async () => {
      try {
        if (isNativeDesktop()) {
          const shown = await desktopBridge.showOverlay();
          if (!shown) return;
        }
        await dbService.flushNativeWrites();
        await desktopBridge.toggleDashboard(false);
      } catch (error) {
        console.error('[Companio] Could not show companion overlay:', error);
      }
    })();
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

  // Main Dashboard / Control Center (roomy 1140x760 centered window)
  return (
    <Suspense fallback={<div className="w-screen h-screen bg-[var(--studio-bg)] flex items-center justify-center text-xs text-[var(--studio-muted)]">Loading Control Center...</div>}>
      <DashboardLayout
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        settings={settings}
        onLaunchOverlay={handleLaunchOverlay}
      >
        {currentTab === 'home' && (
          <HomePage
            settings={settings}
            onNavigate={(tab) => setCurrentTab(tab)}
            onLaunchOverlay={handleLaunchOverlay}
          />
        )}
        {currentTab === 'characters' && (
          <CharacterStudioPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}
        {currentTab === 'automation' && <AutomationPage />}
        {currentTab === 'ai' && (
          <AiConfigPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}
        {currentTab === 'voice' && (
          <VoiceSettingsPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}
        {currentTab === 'history' && (
          <HistoryPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}
        {currentTab === 'settings' && (
          <SettingsPage
            onNavigate={setCurrentTab}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}
        {currentTab === 'help' && (
          <HelpPage
            onStartOnboarding={() => setIsOnboardingOpen(true)}
          />
        )}

        {/* Setup Wizard is rendered centered and roomy inside the Control Center */}
        <SetupWizardModal
          isOpen={isOnboardingOpen}
          settings={settings}
          onUpdateLive={handleUpdateSettings}
          onComplete={(upd) => {
            handleUpdateSettings(upd);
            setIsOnboardingOpen(false);
          }}
          onClose={() => {
            // Skipping character selection should still leave a usable default
            // assistant and avoid repeating setup on every restart.
            if (!settingsRef.current.firstTimeSetupDone) {
              handleUpdateSettings({ firstTimeSetupDone: true });
            }
            setIsOnboardingOpen(false);
          }}
        />
      </DashboardLayout>
    </Suspense>
  );
};

export default App;
