import React, { useEffect, useState } from 'react';
import { AppSettings } from '../../types';
import { Keyboard, Monitor, RotateCcw, Activity, RefreshCw, Power, Eye, Shield } from 'lucide-react';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { DEFAULT_SETTINGS } from '../../services/defaultSettings';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';
import { PageHeader, SectionCard, ActionButton } from '../ui/DesktopPrimitives';
import { ReleaseUpdateCard } from './ReleaseUpdateCard';
import { BrowserConnectCard } from './BrowserConnectCard';
import { McpServersCard } from './McpServersCard';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  onNavigate: (tab: 'characters'|'voice'|'ai'|'history') => void;
  isActive?: boolean;
}

export const SettingsPage: React.FC<Props> = ({ settings, onUpdateSettings, onNavigate }) => {
  const [shortcutDraft, setShortcutDraft] = useState(settings.activationShortcut);
  const [status, setStatus] = useState('');
  const [savingShortcut, setSavingShortcut] = useState(false);
  const [checkingDevice, setCheckingDevice] = useState(false);
  const [startupStatus, setStartupStatus] = useState<Awaited<ReturnType<typeof desktopBridge.getStartupStatus>> | null>(null);
  const [loadingStartup, setLoadingStartup] = useState(true);
  const [savingStartup, setSavingStartup] = useState(false);
  const [startupError, setStartupError] = useState('');
  const [diagnostics, setDiagnostics] = useState<
    Awaited<ReturnType<typeof desktopBridge.getDesktopDiagnostics>> | null
  >(null);

  const screenCfg = settings.screenAwareness || DEFAULT_SETTINGS.screenAwareness!;
  const [excludedDraft, setExcludedDraft] = useState(() => (screenCfg.excludedApps || []).join(', '));
  const [visibleWindows, setVisibleWindows] = useState<Array<{ hwnd: string; processName: string; windowTitle: string; isForeground: boolean }>>([]);
  const [selectedWindowHandle, setSelectedWindowHandle] = useState<string>('');
  const [screenPreview, setScreenPreview] = useState<any>(null);
  const [screenBusy, setScreenBusy] = useState(false);
  const [screenFeedback, setScreenFeedback] = useState<string>('');

  useEffect(() => {
    setExcludedDraft((settings.screenAwareness?.excludedApps || []).join(', '));
  }, [settings.screenAwareness?.excludedApps]);

  const updateScreenConfig = (patch: Partial<typeof screenCfg>) => {
    const next = { ...screenCfg, ...patch };
    onUpdateSettings({ screenAwareness: next });
    if (!next.enabled) {
      setScreenPreview(null);
      setVisibleWindows([]);
    }
  };

  const handleSaveExcludedApps = () => {
    const parsed = excludedDraft
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/\.exe$/i, ''))
      .filter(Boolean)
      .slice(0, 30);
    updateScreenConfig({ excludedApps: [...new Set(parsed)] });
    setScreenFeedback('Application exclusion list saved.');
  };

  const handleRefreshWindows = async () => {
    if (!isNativeDesktop() || !screenCfg.enabled) return;
    setScreenFeedback('');
    const res = await desktopBridge.listVisibleWindows();
    if (res.success) {
      setVisibleWindows(res.windows);
      setScreenFeedback(`Found ${res.windows.length} non-sensitive window(s).`);
    } else {
      setScreenFeedback(res.error || 'Could not list visible windows.');
    }
  };

  const handleCaptureScreenPreview = async (mode: 'active_window' | 'window_by_id' | 'fullscreen') => {
    if (!isNativeDesktop() || screenBusy) return;
    setScreenBusy(true);
    setScreenFeedback('');
    try {
      const res = await desktopBridge.captureScreenContext({
        mode,
        windowHandle: mode === 'window_by_id' && selectedWindowHandle ? selectedWindowHandle : undefined
      });
      if (res.success && res.context) {
        setScreenPreview(res.context);
        setScreenFeedback(`Captured locally in ${res.context.captureLatencyMs || 0} ms (${res.context.redactionCount || 0} redaction(s)).`);
      } else {
        setScreenFeedback(res.error || 'Screen capture did not return readable context.');
      }
    } catch (error) {
      setScreenFeedback(error instanceof Error ? error.message : 'Screen capture failed.');
    } finally {
      setScreenBusy(false);
    }
  };

  const handleClearScreenPreview = async () => {
    await desktopBridge.clearScreenContext();
    setScreenPreview(null);
    setScreenFeedback('In-memory screen context cleared.');
  };
  useEffect(() => setShortcutDraft(settings.activationShortcut), [settings.activationShortcut]);
  const [clipHistoryEnabled, setClipHistoryEnabled] = useState(false);

  useEffect(() => {
    let alive = true;
    if (isNativeDesktop()) {
      void desktopBridge.getClipboardHistoryStatus().then(st => { if (alive) setClipHistoryEnabled(st.enabled); }).catch(() => {});
    }
    void dashboardRuntimeCache.getStartupStatus(false)
      .then(result => {
        if (!alive) return;
        setStartupStatus(result);
        if (!result.success) setStartupError(result.error || 'Could not read Windows startup settings.');
      })
      .catch(error => {
        if (alive) setStartupError(error instanceof Error ? error.message : 'Could not read Windows startup settings.');
      })
      .finally(() => { if (alive) setLoadingStartup(false); });
    return () => { alive = false; };
  }, []);

  const handleStartupToggle = async (enabled: boolean) => {
    if (!startupStatus?.supported || savingStartup) return;
    setSavingStartup(true);
    setStartupError('');
    try {
      const result = await desktopBridge.setStartupEnabled(enabled);
      setStartupStatus(result);
      if (!result.success) setStartupError(result.error || 'Windows startup setting could not be changed.');
    } catch (error) {
      setStartupError(error instanceof Error ? error.message : 'Could not update startup setting.');
      try { setStartupStatus(await desktopBridge.getStartupStatus()); } catch {}
    } finally {
      setSavingStartup(false);
    }
  };

  const handleSaveShortcut = async () => {
    setSavingShortcut(true);
    try {
      const result = await desktopBridge.setActivationShortcut(shortcutDraft);
      if (result.success && result.shortcut) {
        onUpdateSettings({ activationShortcut: result.shortcut.replace('CommandOrControl', 'Ctrl') });
        setStatus('Global shortcut updated.');
      } else setStatus(result.error || 'Shortcut could not be registered.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Shortcut update failed.');
    } finally { setSavingShortcut(false); }
  };

  const handleOverlayOption = async (key: 'alwaysOnTop' | 'snapToEdge' | 'autoHideInFullscreen', enabled: boolean) => {
    const options = {
      alwaysOnTop: settings.overlay.alwaysOnTop,
      snapToEdge: settings.overlay.snapToEdge,
      autoHideInFullscreen: Boolean(settings.overlay.autoHideInFullscreen),
      [key]: enabled
    };
    try {
      const result = await desktopBridge.setOverlayPreferences(options);
      if (result.success) {
        onUpdateSettings({ overlay: { ...settings.overlay, ...options } });
        setStatus('Desktop behavior updated.');
      } else setStatus(result.error || 'Could not apply the native setting.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not change desktop setting.'); }
  };

  const handleCheckDevice = async () => {
    setCheckingDevice(true);
    setDiagnostics(null);
    try {
      setDiagnostics(await desktopBridge.getDesktopDiagnostics());
    } catch (error) {
      setDiagnostics({
        success: false,
        error: error instanceof Error ? error.message : 'Device check failed.'
      });
    } finally {
      setCheckingDevice(false);
    }
  };

  const handleResetDefaults = async () => {
    if (!confirm('Reset Companio preferences? Your notes and history will be kept.')) return;
    if (isNativeDesktop()) {
      const shortcut = await desktopBridge.setActivationShortcut('Ctrl+Shift+Space');
      const overlay = await desktopBridge.setOverlayPreferences({ alwaysOnTop: true, snapToEdge: true });
      const startup = await desktopBridge.setStartupEnabled(false);
      if (!shortcut.success || !overlay.success || (startup.supported !== false && !startup.success)) {
        setStatus(shortcut.error || overlay.error || startup.error || 'Could not reset native settings.');
        return;
      }
    }
    localStorage.removeItem('companio_settings');
    localStorage.removeItem('aura_settings');
    desktopBridge.sendStateUpdate(DEFAULT_SETTINGS);
    window.location.reload();
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="Settings"
        description="Manage updates, keyboard activation, desktop behavior, and privacy."
      />

      <ReleaseUpdateCard />

      <SectionCard bodyClassName="divide-y divide-[var(--studio-border)] !p-0">
        {/* Global Activation Shortcut */}
        <div className="p-5 space-y-2">
          <label htmlFor="companio-activation-shortcut" className="text-xs font-semibold text-[var(--studio-ink)] flex items-center gap-1.5">
            <Keyboard className="w-4 h-4 text-[var(--studio-accent)]" />
            <span>Global Activation Shortcut</span>
          </label>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              id="companio-activation-shortcut"
              type="text"
              value={shortcutDraft}
              onChange={(e) => setShortcutDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleSaveShortcut(); } }}
              className="w-56 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-1.5 font-mono text-xs font-semibold text-[var(--studio-ink)] focus:outline-none focus:border-[var(--studio-accent)]"
            />
            <ActionButton variant="primary" size="sm" onClick={handleSaveShortcut} disabled={savingShortcut}>
              {savingShortcut ? 'Saving...' : 'Save shortcut'}
            </ActionButton>
            <span className="text-xs text-[var(--studio-muted-2)]">Example: Ctrl+Shift+Space</span>
          </div>
          {status && <p role="status" className="text-xs text-[var(--studio-muted)]">{status}</p>}
        </div>

        {/* Windows Startup */}
        <div className="p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <label htmlFor="companio-launch-at-login" className="text-sm font-medium text-[var(--studio-ink)] flex items-center gap-1.5">
                <Power className="w-3.5 h-3.5 text-[var(--studio-muted)]" />
                <span>Launch Companio when I sign in</span>
              </label>
              <p className="text-xs text-[var(--studio-muted)] mt-0.5">Optional. Starts the companion and tray icon after Windows sign-in.</p>
            </div>
            <input
              id="companio-launch-at-login"
              type="checkbox"
              checked={startupStatus?.enabled === true}
              disabled={loadingStartup || savingStartup || !startupStatus?.success || !startupStatus.supported}
              onChange={event => void handleStartupToggle(event.target.checked)}
              className="w-4 h-4 shrink-0 accent-[var(--studio-accent)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
          {loadingStartup && <p className="text-xs text-[var(--studio-muted)]" role="status">Reading Windows startup preference…</p>}
          {!loadingStartup && startupStatus?.supported === false && (
            <p className="text-xs text-[var(--studio-muted-2)]">Available in the installed Windows app.</p>
          )}
          {!loadingStartup && startupStatus?.blockedByWindows && (
            <p className="text-xs text-[var(--studio-warning)]">Windows Startup Apps disabled this entry. Re-enable it in Windows Settings.</p>
          )}
          {savingStartup && <p className="text-xs text-[var(--studio-muted)]" role="status">Applying startup preference…</p>}
          {startupError && <p className="text-xs text-[var(--studio-vermilion)]" role="alert">{startupError}</p>}
        </div>

        {/* Desktop Behavior */}
        <div className="p-5 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--studio-muted)] flex items-center gap-1.5">
            <Monitor className="w-3.5 h-3.5" />
            <span>Desktop Behavior</span>
          </h3>

          <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)]">
            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Always On Top</span>
                <span className="block text-xs text-[var(--studio-muted)]">Keep companion visible above other open windows</span>
              </span>
              <input
                type="checkbox" aria-label="Always on top"
                checked={settings.overlay.alwaysOnTop}
                onChange={(e) => void handleOverlayOption('alwaysOnTop', e.target.checked)}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Snap to Screen Edges</span>
                <span className="block text-xs text-[var(--studio-muted)]">Align companion cleanly near monitor borders when dragged</span>
              </span>
              <input
                type="checkbox" aria-label="Snap to screen edges"
                checked={settings.overlay.snapToEdge}
                onChange={(e) => void handleOverlayOption('snapToEdge', e.target.checked)}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Audio Chimes &amp; Cues</span>
                <span className="block text-xs text-[var(--studio-muted)]">Play soft tones on completion and activation</span>
              </span>
              <input
                type="checkbox" aria-label="Audio chimes and cues"
                checked={settings.overlay.soundEffects}
                onChange={(e) => onUpdateSettings({
                  overlay: { ...settings.overlay, soundEffects: e.target.checked }
                })}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Command history suggestions</span>
                <span className="block text-xs text-[var(--studio-muted)]">Show quick chips from recent verified commands</span>
              </span>
              <input
                type="checkbox" aria-label="Show command history suggestions"
                checked={settings.overlay.showHistorySuggestions !== false}
                onChange={(e) => onUpdateSettings({
                  overlay: { ...settings.overlay, showHistorySuggestions: e.target.checked }
                })}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Auto-hide in fullscreen</span>
                <span className="block text-xs text-[var(--studio-muted)]">Hide the floating companion while games or presentations are fullscreen</span>
              </span>
              <input
                type="checkbox" aria-label="Auto-hide in fullscreen"
                checked={Boolean(settings.overlay.autoHideInFullscreen)}
                onChange={(e) => void handleOverlayOption('autoHideInFullscreen', e.target.checked)}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Clipboard history (local, opt-in)</span>
                <span className="block text-xs text-[var(--studio-muted)]">Keep recent copied text in memory on this PC with secret redaction</span>
              </span>
              <input
                type="checkbox" aria-label="Enable local clipboard history"
                checked={clipHistoryEnabled}
                disabled={!isNativeDesktop()}
                onChange={(e) => {
                  const next = e.target.checked;
                  void desktopBridge.setClipboardHistoryEnabled(next).then(st => setClipHistoryEnabled(st.enabled));
                }}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer disabled:opacity-50"
              />
            </label>
          </div>
        </div>

      </SectionCard>

      {/* Privacy-First On-Demand Screen Awareness */}
      <SectionCard
        title="Screen Awareness & Privacy"
        description="On-demand inspection of your active window using Windows UI Automation and local WinRT OCR. Password managers, InPrivate tabs, and auth dialogs are automatically excluded."
        icon={<Eye className="w-4 h-4" />}
        action={
          <input
            type="checkbox"
            aria-label="Enable Screen Awareness"
            checked={screenCfg.enabled}
            onChange={(e) => updateScreenConfig({ enabled: e.target.checked })}
            className="h-4 w-4 cursor-pointer accent-[var(--studio-accent)]"
          />
        }
        bodyClassName="space-y-3"
      >
        <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)]">
          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer">
            <span>
              <strong className="block text-[var(--studio-ink)] font-medium">UI Automation &amp; selected text</strong>
              <span className="text-[11px] text-[var(--studio-muted)]">Reads focused selection and control labels without touching clipboard</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.includeAccessibilityTree}
              onChange={(e) => updateScreenConfig({ includeAccessibilityTree: e.target.checked })}
              className="h-4 w-4 accent-[var(--studio-accent)] disabled:opacity-50"
            />
          </label>
          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer">
            <span>
              <strong className="block text-[var(--studio-ink)] font-medium">Local WinRT OCR (on device)</strong>
              <span className="text-[11px] text-[var(--studio-muted)]">Extracts visible text locally and deletes temporary frame immediately</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.includeOcr}
              onChange={(e) => updateScreenConfig({ includeOcr: e.target.checked })}
              className="h-4 w-4 accent-[var(--studio-accent)] disabled:opacity-50"
            />
          </label>
          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer">
            <span>
              <strong className="block text-[var(--studio-ink)] font-medium">Allow full-screen capture when asked</strong>
              <span className="text-[11px] text-[var(--studio-muted)]">Default stays scoped to a single window or region</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.allowFullScreen}
              onChange={(e) => updateScreenConfig({ allowFullScreen: e.target.checked })}
              className="h-4 w-4 accent-[var(--studio-accent)] disabled:opacity-50"
            />
          </label>
          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer">
            <span>
              <strong className="block text-[var(--studio-ink)] font-medium">Allow sending screen text to Cloud AI</strong>
              <span className="text-[11px] text-[var(--studio-muted)]">Off by default — keeps captured context strictly on this computer</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.allowCloudTransmission}
              onChange={(e) => updateScreenConfig({ allowCloudTransmission: e.target.checked })}
              className="h-4 w-4 accent-[var(--studio-accent)] disabled:opacity-50"
            />
          </label>
        </div>

        <details className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3.5 py-2.5">
          <summary className="cursor-pointer text-xs font-medium text-[var(--studio-ink)]">
            Advanced: App exclusions &amp; inspection preview
          </summary>
          <div className="mt-3 space-y-3 border-t border-[var(--studio-border)] pt-3">
            <div className="space-y-1.5">
              <label htmlFor="companio-excluded-apps" className="block text-xs font-medium text-[var(--studio-ink)]">
                Excluded applications (comma-separated)
              </label>
              <div className="flex gap-2">
                <input
                  id="companio-excluded-apps"
                  type="text"
                  value={excludedDraft}
                  onChange={(e) => setExcludedDraft(e.target.value)}
                  placeholder="e.g. signal, whatsapp, keepass"
                  className="flex-1 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-1.5 text-xs text-[var(--studio-ink)]"
                />
                <ActionButton variant="secondary" size="sm" onClick={handleSaveExcludedApps}>
                  Save exclusions
                </ActionButton>
              </div>
              <p className="text-[11px] text-[var(--studio-muted)] flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 shrink-0" />
                Screen captures are never saved to memory or history. Detected secrets are redacted.
              </p>
            </div>

            {screenCfg.enabled && (
              <div className="space-y-2.5 border-t border-[var(--studio-border)] pt-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <ActionButton variant="primary" size="sm" disabled={!isNativeDesktop() || screenBusy} onClick={() => void handleCaptureScreenPreview('active_window')}>
                    {screenBusy ? 'Capturing…' : 'Inspect Active Window'}
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={!isNativeDesktop() || screenBusy}
                    onClick={() => void (async () => {
                      setScreenBusy(true);
                      setScreenFeedback('');
                      try {
                        const res = await desktopBridge.pickScreenRegion();
                        if (res.success && res.context) {
                          setScreenPreview(res.context);
                          setScreenFeedback(`Captured selected region in ${res.context.captureLatencyMs || 0} ms.`);
                        } else if (!res.cancelled) {
                          setScreenFeedback(res.error || 'Region selection failed.');
                        }
                      } finally {
                        setScreenBusy(false);
                      }
                    })()}
                  >
                    Select Region
                  </ActionButton>
                  <ActionButton variant="secondary" size="sm" disabled={!isNativeDesktop() || screenBusy} onClick={() => void handleRefreshWindows()}>
                    List Open Windows
                  </ActionButton>
                  {visibleWindows.length > 0 && (
                    <>
                      <select
                        aria-label="Select open window"
                        value={selectedWindowHandle}
                        onChange={(e) => setSelectedWindowHandle(e.target.value)}
                        className="max-w-xs rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2.5 py-1.5 text-xs text-[var(--studio-ink)]"
                      >
                        <option value="">Choose window…</option>
                        {visibleWindows.map((w) => (
                          <option key={w.hwnd} value={w.hwnd}>
                            {w.processName}: {w.windowTitle.slice(0, 48)}
                          </option>
                        ))}
                      </select>
                      {selectedWindowHandle && (
                        <ActionButton variant="secondary" size="sm" disabled={screenBusy} onClick={() => void handleCaptureScreenPreview('window_by_id')}>
                          Inspect Selected
                        </ActionButton>
                      )}
                    </>
                  )}
                  {screenPreview && (
                    <ActionButton variant="danger" size="sm" onClick={() => void handleClearScreenPreview()}>
                      Clear Context
                    </ActionButton>
                  )}
                </div>
                {screenFeedback && <p role="status" className="text-xs text-[var(--studio-muted)]">{screenFeedback}</p>}
                {screenPreview && (
                  <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-[var(--studio-ink)]">{screenPreview.processName} — {screenPreview.windowTitle}</strong>
                      <span className="text-[11px] text-[var(--studio-muted)]">
                        {screenPreview.sourceLabel || 'Local'} · {screenPreview.redactionCount || 0} redacted
                      </span>
                    </div>
                    {screenPreview.ocrWarning && <p className="text-[11px] text-[var(--studio-warning)]">{screenPreview.ocrWarning}</p>}
                    {screenPreview.ocrText && (
                      <p className="max-h-24 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-[var(--studio-muted)]">
                        {screenPreview.ocrText.slice(0, 450)}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </details>
      </SectionCard>

      {/* Read-only diagnostics */}
      <BrowserConnectCard />

      <McpServersCard />

      <SectionCard
        title="Device Diagnostics"
        description="Read-only checks for your installed Windows app."
        icon={<Activity className="w-4 h-4" />}
        action={
          <ActionButton
            variant="secondary"
            size="sm"
            disabled={checkingDevice || !isNativeDesktop()}
            onClick={() => void handleCheckDevice()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingDevice ? 'animate-spin' : ''}`} />
            <span>{checkingDevice ? 'Checking…' : 'Run diagnostics'}</span>
          </ActionButton>
        }
        bodyClassName="space-y-3"
      >
        {!isNativeDesktop() && <p className="text-xs text-[var(--studio-warning)]">Use the installed Companio desktop app to check Windows integration.</p>}
        {diagnostics && !diagnostics.success && <p role="alert" className="text-xs text-[var(--studio-vermilion)]">{diagnostics.error}</p>}
        {diagnostics?.success && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2" role="status">
            {[
              {
                label: 'Desktop runtime',
                ok: diagnostics.platform === 'win32',
                detail: `Windows ${diagnostics.architecture || 'unknown'} · v${diagnostics.appVersion || '?'}`
              },
              {
                label: 'Global shortcut',
                ok: diagnostics.shortcutRegistered === true,
                detail: diagnostics.shortcutRegistered ? diagnostics.shortcut || 'Registered' : 'Not registered'
              },
              {
                label: 'History on disk',
                ok: diagnostics.history?.available === true,
                detail: diagnostics.history?.available ? 'Native snapshot readable' : diagnostics.history?.error || 'Not available'
              },
              {
                label: 'Windows audio',
                ok: diagnostics.audio?.available === true,
                detail: diagnostics.audio?.available ? 'Volume state readable' : diagnostics.audio?.error || 'Not available'
              }
            ].map(item => (
              <div key={item.label} className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3">
                <div className="flex items-center gap-1.5">
                  <span aria-hidden="true" className={`h-2 w-2 rounded-full ${item.ok ? 'bg-[var(--studio-success)]' : 'bg-[var(--studio-warning)]'}`} />
                  <span className="text-xs font-semibold text-[var(--studio-ink)]">{item.label}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[var(--studio-muted)] break-words">{item.detail}</p>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-[var(--studio-border)] pt-3">
          <div>
            <p className="text-xs font-medium text-[var(--studio-ink)]">Restore Factory Defaults</p>
            <p className="text-[11px] text-[var(--studio-muted)]">Resets local settings and character choices</p>
          </div>
          <ActionButton variant="danger" size="sm" onClick={handleResetDefaults}>
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset All Defaults</span>
          </ActionButton>
        </div>
      </SectionCard>
    </div>
  );
};
