import React, { useEffect, useState } from 'react';
import { AppSettings } from '../../types';
import { Keyboard, Bell, Monitor, RotateCcw, Activity, RefreshCw, Power, Eye, Shield } from 'lucide-react';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { DEFAULT_SETTINGS } from '../../services/defaultSettings';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';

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
  useEffect(() => {
    let alive = true;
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

  const handleOverlayOption = async (key: 'alwaysOnTop' | 'snapToEdge', enabled: boolean) => {
    const options = { alwaysOnTop: settings.overlay.alwaysOnTop, snapToEdge: settings.overlay.snapToEdge, [key]: enabled };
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
      <div className="border-b border-[var(--studio-border)] pb-4">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-[var(--studio-ink)]">Settings</h2>
        <p className="mt-1 text-sm text-[var(--studio-muted)]">
          Configure the desktop runtime, access, privacy, and theme from one place.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5" aria-label="Related settings">
        {([{tab:'characters',title:'Appearance',detail:'Character and scale'},{tab:'voice',title:'Voice & speech',detail:'Microphone and speech'},{tab:'ai',title:'AI & privacy',detail:'Model and context'},{tab:'history',title:'Storage & history',detail:'Local records and backups'}] as const).map(item=><button type="button" key={item.tab} onClick={()=>onNavigate(item.tab)} className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-3 text-left hover:border-[var(--studio-border-strong)] transition-colors cursor-pointer"><strong className="block text-xs font-semibold text-[var(--studio-ink)]">{item.title}</strong><span className="text-[11px] text-[var(--studio-muted)]">{item.detail}</span></button>)}
      </div>
      <div className="acrylic-card rounded-2xl p-6 border border-slate-200 shadow-sm space-y-6">
        {/* Global Activation Shortcut */}
        <div>
          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Keyboard className="w-4 h-4 text-zinc-800" />
            <span>Global Activation Shortcut</span>
          </label>
          <div className="flex items-center gap-3">
            <input
              type="text"
              value={shortcutDraft}
              onChange={(e) => setShortcutDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleSaveShortcut(); } }}
              className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-zinc-900 font-mono font-bold text-sm focus:outline-none focus:border-zinc-700 focus:bg-white w-64 shadow-sm"
            />
            <button type="button" onClick={handleSaveShortcut} disabled={savingShortcut}
              className="rounded-lg bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
              {savingShortcut ? 'Saving...' : 'Save shortcut'}
            </button>
            <span className="text-xs text-slate-500">Example: Ctrl+Shift+Space</span>
          </div>
          {status && <p role="status" className="mt-2 text-xs text-slate-600">{status}</p>}
        </div>

        <div className="border-t border-slate-100 pt-5 space-y-4">
          <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <Power className="w-4 h-4 text-zinc-800" />
            <span>Windows Startup</span>
          </h3>
          <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <label htmlFor="companio-launch-at-login" className="text-sm font-bold text-slate-800">Launch Companio when I sign in</label>
              <p className="text-xs text-slate-500 mt-1">Optional. Starts your floating companion and tray icon after Windows sign-in. Off until you enable it.</p>
            </div>
            <input
              id="companio-launch-at-login"
              type="checkbox"
              checked={startupStatus?.enabled === true}
              disabled={loadingStartup || savingStartup || !startupStatus?.success || !startupStatus.supported}
              onChange={event => void handleStartupToggle(event.target.checked)}
              className="w-5 h-5 shrink-0 accent-zinc-900 rounded cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
          {loadingStartup && <p className="text-xs text-slate-500" role="status">Reading Windows startup preference…</p>}
          {!loadingStartup && startupStatus?.supported === false && (
            <p className="text-xs text-slate-500">Available in the installed Windows app, not browser or development previews.</p>
          )}
          {!loadingStartup && startupStatus?.blockedByWindows && (
            <p className="text-xs text-amber-700">Windows Startup Apps has disabled this entry. Re-enable it here or in Windows Settings.</p>
          )}
          {savingStartup && <p className="text-xs text-slate-500" role="status">Applying startup preference…</p>}
          {startupError && <p className="text-xs text-rose-700" role="alert">{startupError}</p>}
        </div>

        <div className="border-t border-slate-100 pt-5 space-y-4">
          <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <Monitor className="w-4 h-4 text-zinc-800" />
            <span>Desktop Behavior</span>
          </h3>

          {/* Always on Top */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <p className="text-sm font-bold text-slate-800">Always On Top</p>
              <p className="text-xs text-slate-500">Keep companion character visible over other open windows</p>
            </div>
            <input
              type="checkbox" aria-label="Always on top"
              checked={settings.overlay.alwaysOnTop}
              onChange={(e) => void handleOverlayOption('alwaysOnTop', e.target.checked)}
              className="w-5 h-5 accent-zinc-900 rounded cursor-pointer"
            />
          </div>

          {/* Snap to Screen Edges */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <p className="text-sm font-bold text-slate-800">Snap to Screen Edges</p>
              <p className="text-xs text-slate-500">Automatically stick character near screen borders when dragged</p>
            </div>
            <input
              type="checkbox" aria-label="Snap to screen edges"
              checked={settings.overlay.snapToEdge}
              onChange={(e) => void handleOverlayOption('snapToEdge', e.target.checked)}
              className="w-5 h-5 accent-zinc-900 rounded cursor-pointer"
            />
          </div>

          {/* Sound Effects & Chimes */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-zinc-800" />
                <span>Audio Chimes & Cues</span>
              </p>
              <p className="text-xs text-slate-500">Play pleasant audio tones on task completion and activation</p>
            </div>
            <input
              type="checkbox" aria-label="Audio chimes and cues"
              checked={settings.overlay.soundEffects}
              onChange={(e) => onUpdateSettings({
                overlay: { ...settings.overlay, soundEffects: e.target.checked }
              })}
              className="w-5 h-5 accent-zinc-900 rounded cursor-pointer"
            />
          </div>

          {/* Genuine History Suggestions */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <p className="text-sm font-bold text-slate-800">Command history suggestions</p>
              <p className="text-xs text-slate-500">Show quick chips from your own recent verified commands (hidden when empty)</p>
            </div>
            <input
              type="checkbox" aria-label="Show command history suggestions"
              checked={settings.overlay.showHistorySuggestions !== false}
              onChange={(e) => onUpdateSettings({
                overlay: { ...settings.overlay, showHistorySuggestions: e.target.checked }
              })}
              className="w-5 h-5 accent-zinc-900 rounded cursor-pointer"
            />
          </div>

          <p className="text-xs text-slate-500">Automatic hiding in fullscreen games is not supported yet.</p>
        </div>

        {/* Appearance & Theme */}
        <div className="border-t border-slate-100 pt-5 space-y-3">
          <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Appearance &amp; Theme</h3>
          <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Application theme">
            {([
              { id: 'light', label: 'Neutral Light', desc: 'Crisp surface, obsidian ink & cobalt' },
              { id: 'dark', label: 'Graphite Dark', desc: 'Deep neutral surface & cobalt accents' },
              { id: 'system', label: 'Match Windows', desc: 'Follow OS preference' }
            ] as const).map((option) => {
              const selected = settings.theme === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onUpdateSettings({ theme: option.id })}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-ink)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)] hover:border-[var(--studio-border-strong)]'
                  }`}
                >
                  <strong className="block text-xs">{option.label}</strong>
                  <span className="block text-[11px] text-[var(--studio-muted)] mt-0.5">{option.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Privacy-First On-Demand Screen Awareness */}
      <section className="acrylic-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Eye className="h-4 w-4 text-zinc-800" />
              Screen Awareness &amp; Privacy
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              On-demand inspection of your foreground or chosen window using Windows UI Automation and local WinRT OCR. Zero continuous screen recording, and password managers, InPrivate/Incognito tabs, and auth dialogs are automatically excluded.
            </p>
          </div>
          <input
            type="checkbox"
            aria-label="Enable Screen Awareness"
            checked={screenCfg.enabled}
            onChange={(e) => updateScreenConfig({ enabled: e.target.checked })}
            className="mt-1 h-5 w-5 shrink-0 cursor-pointer accent-zinc-900 rounded"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <span>
              <strong className="block text-slate-800">UI Automation &amp; selected text</strong>
              <span className="text-[11px] text-slate-500">Reads focused selection and control labels without touching clipboard</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.includeAccessibilityTree}
              onChange={(e) => updateScreenConfig({ includeAccessibilityTree: e.target.checked })}
              className="h-4 w-4 accent-zinc-900 disabled:opacity-50"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <span>
              <strong className="block text-slate-800">Local WinRT OCR (on device)</strong>
              <span className="text-[11px] text-slate-500">Extracts visible text locally and deletes temporary frame immediately</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.includeOcr}
              onChange={(e) => updateScreenConfig({ includeOcr: e.target.checked })}
              className="h-4 w-4 accent-zinc-900 disabled:opacity-50"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <span>
              <strong className="block text-slate-800">Allow full-screen capture when asked</strong>
              <span className="text-[11px] text-slate-500">Default stays scoped to a single window or region</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.allowFullScreen}
              onChange={(e) => updateScreenConfig({ allowFullScreen: e.target.checked })}
              className="h-4 w-4 accent-zinc-900 disabled:opacity-50"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <span>
              <strong className="block text-slate-800">Allow sending screen text to Cloud AI</strong>
              <span className="text-[11px] text-slate-500">Off by default — keeps captured context strictly on this computer</span>
            </span>
            <input
              type="checkbox"
              disabled={!screenCfg.enabled}
              checked={screenCfg.allowCloudTransmission}
              onChange={(e) => updateScreenConfig({ allowCloudTransmission: e.target.checked })}
              className="h-4 w-4 accent-zinc-900 disabled:opacity-50"
            />
          </label>
        </div>

        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <label htmlFor="companio-excluded-apps" className="block text-xs font-bold text-slate-800">
            Excluded applications (comma-separated)
          </label>
          <div className="flex gap-2">
            <input
              id="companio-excluded-apps"
              type="text"
              value={excludedDraft}
              onChange={(e) => setExcludedDraft(e.target.value)}
              placeholder="e.g. signal, whatsapp, keepass"
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
            />
            <button
              type="button"
              onClick={handleSaveExcludedApps}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-zinc-100"
            >
              Save exclusions
            </button>
          </div>
          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 shrink-0" />
            Screen captures are never saved to long-term memory or disk history. Detected secrets/tokens are automatically redacted.
          </p>
        </div>

        {screenCfg.enabled && (
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!isNativeDesktop() || screenBusy}
                onClick={() => void handleCaptureScreenPreview('active_window')}
                className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                {screenBusy ? 'Capturing…' : 'Inspect Active Window'}
              </button>
              <button
                type="button"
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
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-50"
              >
                Select Region
              </button>
              <button
                type="button"
                disabled={!isNativeDesktop() || screenBusy}
                onClick={() => void handleRefreshWindows()}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-50"
              >
                List Open Windows
              </button>
              {visibleWindows.length > 0 && (
                <>
                  <select
                    aria-label="Select open window"
                    value={selectedWindowHandle}
                    onChange={(e) => setSelectedWindowHandle(e.target.value)}
                    className="max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="">Choose window…</option>
                    {visibleWindows.map((w) => (
                      <option key={w.hwnd} value={w.hwnd}>
                        {w.processName}: {w.windowTitle.slice(0, 48)}
                      </option>
                    ))}
                  </select>
                  {selectedWindowHandle && (
                    <button
                      type="button"
                      disabled={screenBusy}
                      onClick={() => void handleCaptureScreenPreview('window_by_id')}
                      className="rounded-lg border border-zinc-900 bg-zinc-100 px-2.5 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-zinc-200"
                    >
                      Inspect Selected
                    </button>
                  )}
                </>
              )}
              {screenPreview && (
                <button
                  type="button"
                  onClick={() => void handleClearScreenPreview()}
                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Clear Context
                </button>
              )}
            </div>
            {screenFeedback && <p role="status" className="text-xs text-slate-600">{screenFeedback}</p>}
            {screenPreview && (
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-zinc-900">{screenPreview.processName} — {screenPreview.windowTitle}</strong>
                  <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-semibold text-zinc-800">
                    {screenPreview.sourceLabel || 'Local'} · {screenPreview.redactionCount || 0} redacted
                  </span>
                </div>
                {screenPreview.ocrWarning && <p className="text-[11px] text-amber-700">{screenPreview.ocrWarning}</p>}
                {screenPreview.ocrText && (
                  <p className="max-h-24 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-slate-600">
                    {screenPreview.ocrText.slice(0, 450)}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Honest, read-only diagnostics for actual Windows installation. */}
      <section className="acrylic-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Activity className="h-4 w-4 text-zinc-800" />
              Device diagnostics
            </h3>
            <p className="mt-1 text-xs text-slate-500">Read-only checks for your installed Windows app. No microphone recording or commands.</p>
          </div>
          <button
            type="button"
            disabled={checkingDevice || !isNativeDesktop()}
            onClick={() => void handleCheckDevice()}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-zinc-100 px-3 py-2 text-xs font-bold text-zinc-900 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingDevice ? 'animate-spin' : ''}`} />
            {checkingDevice ? 'Checking…' : 'Run diagnostics'}
          </button>
        </div>
        {!isNativeDesktop() && <p className="text-xs text-amber-700">Use the installed Companio desktop app to check Windows integration.</p>}
        {diagnostics && !diagnostics.success && <p role="alert" className="text-xs text-rose-700">{diagnostics.error}</p>}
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
              <div key={item.label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center gap-1.5">
                  <span aria-hidden="true" className={`h-2 w-2 rounded-full ${item.ok ? 'bg-zinc-900' : 'bg-amber-500'}`} />
                  <span className="text-xs font-bold text-slate-800">{item.label}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600 break-words">{item.detail}</p>
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          A passed check does not prove speech recognition, browser playback or every Windows action works.
          Test the microphone separately in Voice Settings.
        </p>
      </section>

      {/* Reset */}
      <div className="pt-2 flex items-center justify-between">
        <div>
          <p className="text-xs font-bold text-slate-700">Restore Factory Defaults</p>
          <p className="text-[11px] text-slate-500">Resets local settings and character choices</p>
        </div>
        <button
          onClick={handleResetDefaults}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-bold transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset All Defaults</span>
        </button>
      </div>
    </div>
  );
};
