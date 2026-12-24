import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Zap,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronRight,
  ArrowLeft
} from 'lucide-react';
import { AppSettings, CharacterId } from '../../types';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { SetupMicrophoneCheck } from './SetupMicrophoneCheck';
import { AppearancePicker } from '../ui/AppearancePicker';
import { characterCollection, getCompanionProfile } from '../characters/characterCollection';
import { StudioCharacter } from '../characters/StudioCharacter';

export type SetupMode = 'local' | 'cloud' | 'builtin';

type CloudProviderId = 'openai' | 'gemini' | 'anthropic' | 'groq' | 'openrouter' | 'custom_openai';

type OperationStatus =
  | 'idle'
  | 'downloading_runtime'
  | 'extracting_runtime'
  | 'downloading_model'
  | 'paused'
  | 'verifying_checksum'
  | 'testing_inference'
  | 'ready'
  | 'error'
  | 'cancelled';

interface AuthoritativeOperation {
  status: OperationStatus;
  pausable: boolean;
  cancellable: boolean;
  active: boolean;
  modelId: string | null;
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  message: string;
  error: string | null;
}

const DEFAULT_OP: AuthoritativeOperation = {
  status: 'idle',
  pausable: false,
  cancellable: false,
  active: false,
  modelId: null,
  percent: 0,
  receivedBytes: 0,
  totalBytes: 0,
  speedBytesPerSec: 0,
  etaSeconds: null,
  message: '',
  error: null
};

const CLOUD_DEFAULT_MODELS: Record<CloudProviderId, string> = {
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-haiku-latest',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
  custom_openai: 'gpt-4o-mini'
};

const WIZARD_STEPS = [
  'Welcome',
  'Choose intelligence',
  'Appearance',
  'Install and launch'
] as const;

const PRIMARY_TIER_IDS = ['qwen3-0.6b', 'qwen2.5-1.5b', 'qwen3-4b'] as const;
const TIER_LABELS: Record<string, string> = {
  'qwen3-0.6b': 'Fast',
  'qwen2.5-1.5b': 'Balanced',
  'qwen3-4b': 'Advanced'
};

interface Props {
  settings: AppSettings;
  onUpdateSettings: (updated: Partial<AppSettings>) => void;
}

export const SetupBootstrapperView: React.FC<Props> = ({ settings, onUpdateSettings }) => {
  const [step, setStep] = useState<number>(0);
  const [mode, setMode] = useState<SetupMode>('local');
  const [selectedModelId, setSelectedModelId] = useState<string>(settings.ai.managedModelId || 'qwen2.5-1.5b');
  const [showMoreModels, setShowMoreModels] = useState<boolean>(false);

  const [managedStatus, setManagedStatus] = useState<any>(null);
  const [catalogModels, setCatalogModels] = useState<any[]>([]);
  const [operation, setOperation] = useState<AuthoritativeOperation>(DEFAULT_OP);
  const [healthVerifiedModelId, setHealthVerifiedModelId] = useState<string | null>(null);
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);
  const [externalLocalDetected, setExternalLocalDetected] = useState<string[]>([]);

  const [cloudProvider, setCloudProvider] = useState<CloudProviderId>('openai');
  const [cloudModel, setCloudModel] = useState<string>(CLOUD_DEFAULT_MODELS.openai);
  const [cloudCustomUrl, setCloudCustomUrl] = useState<string>(settings.ai.cloudCustomEndpoint || '');
  const [cloudApiKey, setCloudApiKey] = useState('');
  const [cloudStatus, setCloudStatus] = useState<any>(null);
  const [cloudFeedback, setCloudFeedback] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);

  const [launchDashboardAfter, setLaunchDashboardAfter] = useState<boolean>(true);
  const [actionError, setActionError] = useState('');
  const [launching, setLaunching] = useState(false);
  const initialized = useRef(false);
  const modeTouched = useRef(false);
  const modelTouched = useRef(false);
  const lastOperationAt = useRef(0);
  const starting = useRef(false);
  const completing = useRef(false);

  const syncOperationFrom = (rawOp: any) => {
    if (!rawOp || typeof rawOp !== 'object') return;
    const stamp = Number(rawOp.updatedAt || 0);
    if (stamp && stamp < lastOperationAt.current) return;
    if (stamp) lastOperationAt.current = stamp;
    setOperation({
      status: (rawOp.status || 'idle') as OperationStatus,
      pausable: Boolean(rawOp.pausable),
      cancellable: Boolean(rawOp.cancellable),
      active: Boolean(rawOp.active),
      modelId: rawOp.modelId || null,
      percent: Number(rawOp.percent || 0),
      receivedBytes: Number(rawOp.receivedBytes || 0),
      totalBytes: Number(rawOp.totalBytes || 0),
      speedBytesPerSec: Number(rawOp.speedBytesPerSec || 0),
      etaSeconds: typeof rawOp.etaSeconds === 'number' ? rawOp.etaSeconds : null,
      message: String(rawOp.message || ''),
      error: rawOp.error ? String(rawOp.error) : null
    });
  };

  const refreshAll = async () => {
    try {
      const [status, listRes, cStatus] = await Promise.all([
        desktopBridge.getManagedAiStatus(),
        desktopBridge.listManagedAiModels(),
        desktopBridge.getCloudAiStatus()
      ]);
      setManagedStatus(status);
      if (status?.operation) syncOperationFrom(status.operation);

      const rawModels = Array.isArray(listRes?.models) && listRes.models.length > 0
        ? listRes.models
        : Array.isArray(status?.models) ? status.models : [];
      // Exclude multimodal vision models from conversational setup choices
      const textModels = rawModels.filter((m: any) => !m.multimodal);
      setCatalogModels(textModels);
      setCloudStatus(cStatus);

      if (!initialized.current && status) {
        initialized.current = true;
        const installerMode = status?.installerSetup?.mode;
        if (!modeTouched.current) {
          if (installerMode === 'later') setMode('builtin');
          else if (installerMode === 'cloud') setMode('cloud');
          else if (installerMode === 'local_now') setMode('local');
        }
        const pending = textModels.find((m: any) => m.partialBytes > 0 && !m.installed);
        const preferred = status?.operation?.modelId || pending?.id || status?.activeModelId || status?.hardware?.recommendedModelId;
        if (!modelTouched.current && preferred && textModels.some((m: any) => m.id === preferred)) setSelectedModelId(preferred);
      }
      if (status?.lastHealthCheck?.ok && status?.lastHealthCheck?.verified && status.lastHealthCheck.modelId === status.activeModelId) {
        setHealthVerifiedModelId(status.activeModelId);
        setHealthLatencyMs(status.lastHealthCheck.latencyMs ?? null);
      }
      return status;
    } catch {
      setActionError('Could not read device or AI status. Retry or continue with basic commands.');
      return null;
    }
  };

  useEffect(() => {
    void (async () => {
      await refreshAll();
      try {
        const res = await desktopBridge.discoverLocalAi();
        if (res?.success && Array.isArray(res.models) && res.models.length > 0) {
          setExternalLocalDetected(res.models);
        }
      } catch {}
    })();

    const unbind = desktopBridge.onManagedAiProgress((evt) => {
      if (evt?.operation) {
        syncOperationFrom(evt.operation);
      }
      if (evt?.operation?.status === 'ready') {
        void refreshAll();
      }
    });
    return () => unbind();
  }, []);

  const hw = managedStatus?.hardware || {};
  const primaryModels = PRIMARY_TIER_IDS
    .map((id) => catalogModels.find((m) => m.id === id))
    .filter(Boolean);
  const extraTextModels = catalogModels.filter((m) => !PRIMARY_TIER_IDS.includes(m.id as any));

  const selectedModelObj = catalogModels.find((m) => m.id === selectedModelId);
  const isRuntimeInstalled = Boolean(managedStatus?.runtimeInstalled);
  const isModelInstalled = Boolean(selectedModelObj?.installed);
  const isLocalReady = Boolean(
    isRuntimeInstalled &&
    isModelInstalled &&
    healthVerifiedModelId === selectedModelId && managedStatus?.activeModelId === selectedModelId && !operation.active
  );

  const handleInstallResult = async (res: any) => {
    if (res?.operation) syncOperationFrom(res.operation);
    await refreshAll();
    if (res?.success && res?.health?.ok && res?.health?.verified && res.health.modelId === selectedModelId) {
      setHealthVerifiedModelId(selectedModelId);
      setHealthLatencyMs(res.health.latencyMs ?? null);
    } else if (!res?.success && !res?.paused && !res?.cancelled) {
      setActionError(res?.error || 'Could not complete local AI setup. Try again.');
    }
  };

  const handleStartLocalDownload = async () => {
    if (!isNativeDesktop() || operation.active || starting.current) return;
    starting.current = true; setActionError(''); setHealthVerifiedModelId(null);
    try {
      const res = await desktopBridge.installManagedAiBundle({ modelId: selectedModelId, skipHealthCheck: false });
      await handleInstallResult(res);
    } catch (error) { setActionError(error instanceof Error ? error.message : 'Could not start model download.'); await refreshAll(); }
    finally { starting.current = false; }
  };

  const handleResumeLocalDownload = async () => {
    if (!isNativeDesktop() || operation.status !== 'paused') return;
    setActionError('');
    try { await handleInstallResult(await desktopBridge.resumeManagedAiDownload()); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Could not resume download.'); await refreshAll(); }
  };

  const handlePauseLocalDownload = async () => {
    if (!isNativeDesktop() || !operation.pausable) return;
    try {
      const res = await desktopBridge.pauseManagedAiDownload();
      if (res?.operation) syncOperationFrom(res.operation);
      if (!res?.success) setActionError(res?.error || 'Could not pause download.');
    } catch { setActionError('Could not pause download.'); }
  };

  const handleCancelLocalDownload = async () => {
    if (!isNativeDesktop() || (!operation.cancellable && operation.status !== 'paused')) return;
    try {
      const res = await desktopBridge.cancelManagedAiDownload({ discardPartial: false });
      if (res?.operation) syncOperationFrom(res.operation);
      if (!res?.success) setActionError(res?.error || 'Could not cancel download.');
    } catch { setActionError('Could not cancel download.'); }
  };

  const handleVerifyInstalledLocalAi = async () => {
    if (!isNativeDesktop() || operation.active || starting.current) return;
    starting.current = true; setActionError(''); setHealthVerifiedModelId(null);
    syncOperationFrom({ ...DEFAULT_OP, status: 'testing_inference', active: true, modelId: selectedModelId, percent: 100, message: 'Testing local AI response…' });
    try {
      const activated = await desktopBridge.setActiveManagedAiModel(selectedModelId);
      if (!activated?.success) throw Error(activated?.error || 'Could not select model.');
      const check = await desktopBridge.verifyManagedAiHealth();
      await refreshAll();
      if (!check?.ok || !check?.verified || check.modelId !== selectedModelId) throw Error(check?.error || 'Selected model did not pass inference test.');
      setHealthVerifiedModelId(selectedModelId);
      setHealthLatencyMs(check.latencyMs ?? null);
      syncOperationFrom({ ...DEFAULT_OP, status: 'ready', modelId: selectedModelId, percent: 100, message: 'Selected model passed inference test.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Local AI inference test failed.';
      syncOperationFrom({ ...DEFAULT_OP, status: 'error', modelId: selectedModelId, error: message, message });
      setActionError(message);
    } finally { starting.current = false; }
  };

  const handleSaveAndTestCloud = async (runTest: boolean) => {
    if (!isNativeDesktop() || cloudBusy) return;
    setCloudBusy(true);
    setCloudFeedback(null);
    try {
      if (cloudApiKey.trim()) {
        const saved = await desktopBridge.setCloudAiKey(cloudProvider, cloudApiKey.trim());
        if (!saved?.success) {
          setCloudFeedback({ kind: 'error', text: saved?.error || 'Could not encrypt API key.' });
          return;
        }
        setCloudApiKey('');
        setCloudStatus(await desktopBridge.getCloudAiStatus());
      }
      if (runTest) {
        const testRes = await desktopBridge.testCloudAi({
          provider: cloudProvider,
          model: cloudModel.trim() || CLOUD_DEFAULT_MODELS[cloudProvider],
          customEndpoint: cloudProvider === 'custom_openai' ? cloudCustomUrl.trim() : undefined
        });
        setCloudFeedback(
          testRes?.success
            ? { kind: 'success', text: `Connected to ${cloudProvider} (${testRes.model}) in ${testRes.latencyMs ?? '?'} ms.` }
            : { kind: 'error', text: testRes?.error || 'Cloud connection test failed.' }
        );
      } else {
        setCloudFeedback({ kind: 'success', text: 'Encrypted key saved in Windows Credential Vault.' });
      }
    } catch (error) {
      setCloudFeedback({ kind: 'error', text: error instanceof Error ? error.message : 'Cloud connection failed.' });
    } finally {
      setCloudBusy(false);
    }
  };

  const finishSetup = async (overrideMode?: SetupMode) => {
    if (completing.current || operation.active) return;
    const finalMode = overrideMode || mode;
    if (finalMode === 'local' && !isLocalReady) { setActionError('Test the selected local model successfully before launch.'); return; }
    let aiPatch: AppSettings['ai'] = { ...settings.ai };
    if (finalMode === 'local') {
      aiPatch = { ...aiPatch, provider: 'auto', managedModelId: selectedModelId };
    } else if (finalMode === 'cloud') {
      if (!cloudStatus?.providers?.[cloudProvider]?.configured) {
        setCloudFeedback({ kind: 'error', text: 'Save a Cloud API key before launching Cloud AI mode, or choose Continue without AI.' });
        return;
      }
      aiPatch = {
        ...aiPatch,
        provider: cloudProvider,
        model: cloudModel.trim() || CLOUD_DEFAULT_MODELS[cloudProvider],
        cloudCustomEndpoint: cloudProvider === 'custom_openai' ? cloudCustomUrl.trim() : aiPatch.cloudCustomEndpoint,
        apiKey: ''
      };
    } else {
      aiPatch = { ...aiPatch, provider: 'mock' };
    }

    completing.current = true; setLaunching(true); setActionError('');
    try {
      if (operation.status === 'paused') {
        const cancelled = await desktopBridge.cancelManagedAiDownload({ discardPartial: false });
        if (!cancelled?.success) throw Error(cancelled?.error || 'Could not safely stop the paused download.');
      }
      onUpdateSettings({ firstTimeSetupDone: true, ai: aiPatch });
      if (!await desktopBridge.completeSetupBootstrapper({ launchDashboard: launchDashboardAfter, launchOverlay: true })) {
        onUpdateSettings({ firstTimeSetupDone: false });
        throw Error('Could not finish setup. Your files are kept. Retry Launch.');
      }
    } catch (error) {
      onUpdateSettings({ firstTimeSetupDone: false });
      setActionError(error instanceof Error ? error.message : 'Could not finish setup.');
    } finally { completing.current = false; setLaunching(false); }

  };

  const handleSelectCharacter = (id: CharacterId) => {
    const profile = getCompanionProfile(id);
    onUpdateSettings({
      characterId: id,
      characterName: profile.name,
      character: {
        ...settings.character,
        id,
        name: profile.name,
        tagline: profile.tagline,
        description: profile.description,
        accentColor: profile.palette.primary,
        glowColor: profile.palette.accent,
        badge: profile.role
      }
    });
  };

  const speedMbps = operation.speedBytesPerSec > 0 ? Math.round((operation.speedBytesPerSec / 1048576) * 10) / 10 : 0;
  const etaDisplay = typeof operation.etaSeconds === 'number' && Number.isFinite(operation.etaSeconds)
    ? (operation.etaSeconds >= 60
      ? `${Math.floor(operation.etaSeconds / 60)}m ${operation.etaSeconds % 60}s remaining`
      : `${operation.etaSeconds}s remaining`)
    : '';

  const renderPrimaryFooterAction = () => {
    if (launching) return <button type="button" disabled className="desktop-btn-primary">Launching…</button>;
    if (step < 3) {
      return (
        <button
          type="button"
          disabled={step === 1 && mode === 'local' && (!selectedModelObj || selectedModelObj.compatible === false)}
          onClick={() => setStep((s) => Math.min(3, s + 1))}
          className="desktop-btn-primary"
        >
          Continue
        </button>
      );
    }

    if (mode === 'builtin') {
      return (
        <button type="button" onClick={() => void finishSetup('builtin')} className="desktop-btn-primary">
          Launch Companio
        </button>
      );
    }

    if (mode === 'cloud') {
      const configured = Boolean(cloudStatus?.providers?.[cloudProvider]?.configured);
      return (
        <button
          type="button"
          disabled={!configured || cloudBusy}
          onClick={() => void finishSetup('cloud')}
          className="desktop-btn-primary"
        >
          Launch with Cloud AI
        </button>
      );
    }

    // Step 4 in Local AI mode: strictly follow single authoritative operation state
    if (isLocalReady) {
      return (
        <button type="button" onClick={() => void finishSetup('local')} className="desktop-btn-primary">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Launch Companio</span>
        </button>
      );
    }
    if (operation.status === 'paused') {
      return (
        <button type="button" onClick={() => void handleResumeLocalDownload()} className="desktop-btn-primary">
          <Play className="w-3.5 h-3.5" />
          <span>Resume</span>
        </button>
      );
    }
    if (operation.active) {
      return (
        <button type="button" disabled className="desktop-btn-primary">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>
            {operation.status === 'verifying_checksum'
              ? 'Verifying checksum…'
              : operation.status === 'testing_inference'
                ? 'Testing AI…'
                : 'Installing…'}
          </span>
        </button>
      );
    }
    if (isRuntimeInstalled && isModelInstalled) {
      return (
        <button
          type="button"
          disabled={!isNativeDesktop()}
          onClick={() => void handleVerifyInstalledLocalAi()}
          className="desktop-btn-primary"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Test AI</span>
        </button>
      );
    }
    return (
      <button
        type="button"
        disabled={!isNativeDesktop() || !selectedModelObj || selectedModelObj.compatible === false}
        onClick={() => void handleStartLocalDownload()}
        className="desktop-btn-primary"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Download &amp; Verify Local AI</span>
      </button>
    );
  };

  return (
    <div
      data-companio-setup-bootstrapper="true"
      data-theme={settings.theme}
      className="setup-bootstrapper h-screen w-screen flex flex-col overflow-hidden select-none"
    >
      {/* Fixed Header with Stepper */}
      <header className="shrink-0 border-b border-[var(--studio-border)] bg-[var(--studio-surface)] px-6 py-4">
        <div className="max-w-3xl mx-auto flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <img
                src="./companio-icon.svg"
                alt="Companio"
                className="w-8 h-8 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-1"
              />
              <div>
                <h1 className="font-display text-base font-semibold text-[var(--studio-ink)] leading-tight">
                  Companio Setup
                </h1>
                <p className="text-xs text-[var(--studio-muted)]">
                  Step {step + 1} of {WIZARD_STEPS.length} — {WIZARD_STEPS[step]}
                </p>
              </div>
            </div>

            <div className="text-[11px] text-[var(--studio-muted)] text-right">
              {hw.arch ? `${String(hw.arch).toUpperCase()} · ${hw.totalRamGB || '?'} GB RAM` : 'Windows Desktop'}
              {typeof hw.diskFreeGB === 'number' ? ` · ${hw.diskFreeGB} GB free` : ''}
            </div>
          </div>

          <ol className="grid grid-cols-4 gap-2" aria-label="Setup steps">
            {WIZARD_STEPS.map((label, idx) => {
              const current = idx === step;
              const done = idx < step;
              return (
                <li
                  key={label}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium truncate ${
                    current
                      ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)] font-semibold'
                      : done
                        ? 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-ink)]'
                        : 'border-[var(--studio-border)] text-[var(--studio-muted-2)]'
                  }`}
                >
                  {idx + 1}. {label}
                </li>
              );
            })}
          </ol>
        </div>
      </header>

      {/* Independent Scrollable Step Viewport (permanently clears sticky footer) */}
      <main className="flex-1 min-h-0 overflow-y-auto px-6 py-6" data-setup-scroll-body="true">
        <div className="max-w-3xl mx-auto">
          {step === 0 && (
            <section className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--studio-ink)]">
                  Welcome to Companio
                </h2>
                <p className="mt-1.5 text-sm text-[var(--studio-muted)] leading-relaxed">
                  Companio is a lightweight Windows desktop companion for everyday commands, voice input, quick notes, and optional AI conversations.
                </p>
              </div>

              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] divide-y divide-[var(--studio-border)]">
                <div className="px-4 py-3 flex items-center justify-between text-xs">
                  <span className="text-[var(--studio-muted)] flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[var(--studio-accent)]" /> Device Hardware
                  </span>
                  <span className="font-medium text-[var(--studio-ink)]">
                    {hw.arch ? `${String(hw.arch).toUpperCase()} · ${hw.totalRamGB || '?'} GB RAM` : 'Detecting…'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between text-xs">
                  <span className="text-[var(--studio-muted)]">Available Storage</span>
                  <span className="font-medium text-[var(--studio-ink)]">
                    {typeof hw.diskFreeGB === 'number' ? `${hw.diskFreeGB} GB free` : 'Detecting…'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between text-xs">
                  <span className="text-[var(--studio-muted)]">Recommended AI Runtime</span>
                  <span className="font-medium text-[var(--studio-ink)]">
                    {hw.defaultRuntimeVariantId || 'cpu'} · {hw.recommendedModelId || 'qwen2.5-1.5b'}
                  </span>
                </div>
                {externalLocalDetected.length > 0 && (
                  <div className="px-4 py-3 flex items-center justify-between text-xs">
                    <span className="text-[var(--studio-muted)]">External Local Server</span>
                    <span className="font-medium text-[var(--studio-accent)]">
                      {externalLocalDetected.length} model(s) detected
                    </span>
                  </div>
                )}
              </div>
            </section>
          )}

          {step === 1 && (
            <section className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--studio-ink)]">
                  Choose intelligence mode
                </h2>
                <p className="mt-1 text-xs text-[var(--studio-muted)]">
                  Desktop commands, math, timers, and notes work offline in every mode. You can switch anytime later in Settings → AI.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Setup mode">
                {[
                  { id: 'local' as const, title: 'Local AI', desc: 'Private on-device model. Runs offline with no API fees.', icon: HardDrive },
                  { id: 'cloud' as const, title: 'Cloud AI', desc: 'Use OpenAI, Gemini, Claude, Groq, or OpenRouter with your API key.', icon: KeyRound },
                  { id: 'builtin' as const, title: 'Continue without AI', desc: 'Built-in desktop commands, math, timers, and notes only.', icon: Zap }
                ].map((item) => {
                  const Icon = item.icon;
                  const selected = mode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={operation.active || operation.status === 'paused'}
                      onClick={() => { modeTouched.current = true; setMode(item.id); }}
                      className={`p-4 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60 ${
                        selected
                          ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-[var(--studio-border-strong)]'
                      }`}
                    >
                      <Icon className={`w-4 h-4 mb-2 ${selected ? 'text-[var(--studio-accent)]' : 'text-[var(--studio-muted)]'}`} />
                      <div className="text-xs font-semibold text-[var(--studio-ink)]">{item.title}</div>
                      <p className="text-[11px] text-[var(--studio-muted)] mt-1 leading-relaxed">{item.desc}</p>
                    </button>
                  );
                })}
              </div>

              {mode === 'local' && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {primaryModels.map((model: any) => {
                      const selected = selectedModelId === model.id;
                      const tier = TIER_LABELS[model.id] || 'Model';
                      return (
                        <button
                          key={model.id}
                          type="button"
                          aria-pressed={selected}
                          disabled={operation.active || operation.status === 'paused' || model.compatible === false}
                          onClick={() => {
                            modelTouched.current = true;
                            setSelectedModelId(model.id);
                            setHealthVerifiedModelId(null);
                          }}
                          className={`p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between gap-2 cursor-pointer disabled:opacity-60 ${
                            selected
                              ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                              : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-[var(--studio-border-strong)]'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-accent)]">
                                {tier}
                              </span>
                              {model.id === hw.recommendedModelId && (
                                <span className="text-[10px] font-medium text-[var(--studio-muted)]">Recommended</span>
                              )}
                            </div>
                            <div className="text-xs font-semibold text-[var(--studio-ink)] mt-1">{model.name}</div>
                            <p className="text-[11px] text-[var(--studio-muted)] mt-1 leading-snug">
                              {model.speedQualitySummary || model.description}
                            </p>
                          </div>
                          <div className="text-[11px] text-[var(--studio-muted)] pt-2 border-t border-[var(--studio-border)]">
                            Download {model.totalRequiredDisplay || model.sizeDisplay} · Min {model.minRamGB || 4} GB RAM
                            {model.installed ? ' · Installed' : model.partialBytes > 0 ? ' · ' + Math.round(model.partialBytes / 1048576) + ' MB saved' : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {extraTextModels.length > 0 && (
                    <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)]">
                      <button
                        type="button"
                        onClick={() => setShowMoreModels((v) => !v)}
                        className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-[var(--studio-ink)] cursor-pointer"
                      >
                        <span>More models (Advanced)</span>
                        {showMoreModels ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </button>
                      {showMoreModels && (
                        <div className="border-t border-[var(--studio-border)] p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {extraTextModels.map((model: any) => {
                            const selected = selectedModelId === model.id;
                            return (
                              <button
                                key={model.id}
                                type="button"
                                aria-pressed={selected}
                                disabled={operation.active || operation.status === 'paused' || model.compatible === false}
                                onClick={() => {
                                  modelTouched.current = true;
                                  setSelectedModelId(model.id);
                                  setHealthVerifiedModelId(null);
                                }}
                                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-60 ${
                                  selected
                                    ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)]'
                                }`}
                              >
                                <div className="text-xs font-semibold text-[var(--studio-ink)]">{model.name}</div>
                                <div className="text-[11px] text-[var(--studio-muted)] mt-0.5">
                                  {model.sizeDisplay} · Min {model.minRamGB || 4} GB RAM {model.installed ? '· Installed' : ''}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {mode === 'cloud' && (
                <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--studio-ink)] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[var(--studio-accent)]" /> Windows DPAPI Credential Vault
                    </span>
                    <span className="text-[var(--studio-muted)]">
                      {cloudStatus?.providers?.[cloudProvider]?.configured ? 'Key stored' : 'Encrypted locally'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <select
                      aria-label="Bootstrap cloud provider"
                      value={cloudProvider}
                      onChange={(e) => {
                        const next = e.target.value as CloudProviderId;
                        setCloudProvider(next);
                        setCloudModel(CLOUD_DEFAULT_MODELS[next]);
                        setCloudFeedback(null);
                      }}
                      className="rounded-lg border px-3 py-2 text-xs"
                    >
                      <option value="openai">OpenAI</option>
                      <option value="gemini">Google Gemini</option>
                      <option value="anthropic">Anthropic Claude</option>
                      <option value="groq">Groq</option>
                      <option value="openrouter">OpenRouter</option>
                      <option value="custom_openai">Custom HTTPS</option>
                    </select>
                    <input
                      type="text"
                      aria-label="Bootstrap cloud model ID"
                      value={cloudModel}
                      onChange={(e) => setCloudModel(e.target.value)}
                      className="rounded-lg border px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  {cloudProvider === 'custom_openai' && (
                    <input
                      type="url"
                      value={cloudCustomUrl}
                      onChange={(e) => setCloudCustomUrl(e.target.value)}
                      placeholder="https://api.together.xyz/v1"
                      className="w-full rounded-lg border px-3 py-2 text-xs font-mono"
                    />
                  )}
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="password"
                      aria-label="Bootstrap cloud API key"
                      value={cloudApiKey}
                      onChange={(e) => setCloudApiKey(e.target.value)}
                      placeholder={`Paste ${cloudProvider} API key…`}
                      className="flex-1 min-w-[200px] rounded-lg border px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={cloudBusy || !cloudApiKey.trim()}
                      onClick={() => void handleSaveAndTestCloud(true)}
                      className="desktop-btn-secondary"
                    >
                      Save &amp; Test Connection
                    </button>
                  </div>
                  {cloudFeedback && (
                    <p className={`text-xs ${cloudFeedback.kind === 'error' ? 'text-[var(--studio-vermilion)]' : 'text-[var(--studio-success)]'}`}>
                      {cloudFeedback.text}
                    </p>
                  )}
                </div>
              )}
            </section>
          )}

          {step === 2 && (
            <section className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--studio-ink)]">
                  Choose your appearance
                </h2>
                <p className="mt-1 text-xs text-[var(--studio-muted)]">
                  Choose a compact assistant or an animated companion, then select a theme.
                </p>
              </div>

              <AppearancePicker value={settings.overlay.appearance} onChange={appearance => onUpdateSettings({ overlay: { ...settings.overlay, appearance } })} />
              {settings.overlay.appearance === 'character' && <div className="grid grid-cols-2 sm:grid-cols-3 gap-3" role="listbox" aria-label="Companion character">
                {characterCollection.map((char) => {
                  const selected = (settings.characterId || 'sparky') === char.id;
                  return (
                    <button
                      key={char.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => handleSelectCharacter(char.id)}
                      className={`p-3 rounded-xl border text-center transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-[var(--studio-border-strong)]'
                      }`}
                    >
                      <div className="flex h-20 items-center justify-center">
                        <StudioCharacter characterId={char.id} state={selected ? 'waking' : 'idle'} scale={0.48} paused={!selected} />
                      </div>
                      <div className="text-xs font-semibold text-[var(--studio-ink)] mt-1">{char.name}</div>
                      <div className="text-[11px] text-[var(--studio-muted)]">{char.species}</div>
                    </button>
                  );
                })}
              </div>}

              <div className="grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Theme appearance">
                {([
                  { id: 'light', label: 'Light' },
                  { id: 'dark', label: 'Dark' },
                  { id: 'system', label: 'Match Windows' }
                ] as const).map((t) => {
                  const selected = settings.theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => onUpdateSettings({ theme: t.id })}
                      className={`rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                        selected
                          ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)] font-semibold'
                          : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <SetupMicrophoneCheck settings={settings} onUpdateSettings={onUpdateSettings} />
            </section>
          )}

          {step === 3 && (
            <section className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[var(--studio-ink)]">
                  Install and launch
                </h2>
                <p className="mt-1 text-xs text-[var(--studio-muted)]">
                  Review your configuration and complete setup below.
                </p>
              </div>

              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] divide-y divide-[var(--studio-border)] text-xs">
                <div className="px-4 py-3 flex items-center justify-between">
                  <span className="text-[var(--studio-muted)]">Companion</span>
                  <span className="font-semibold text-[var(--studio-ink)]">
                    {settings.overlay.appearance === 'character' ? getCompanionProfile(settings.characterId).name : 'Minimal assistant'} ({settings.theme === 'dark' ? 'Dark' : settings.theme === 'light' ? 'Light' : 'Auto theme'})
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between">
                  <span className="text-[var(--studio-muted)]">Intelligence</span>
                  <span className="font-semibold text-[var(--studio-ink)]">
                    {mode === 'local'
                      ? `Local AI · ${selectedModelObj?.name || selectedModelId}`
                      : mode === 'cloud'
                        ? `Cloud AI · ${cloudProvider} (${cloudModel})`
                        : 'Basic Mode (Built-in offline commands)'}
                  </span>
                </div>
              </div>

              {mode === 'local' && (
                <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-4 space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-lg bg-[var(--studio-surface-2)] px-3 py-2 flex items-center justify-between">
                      <span className="text-[var(--studio-muted)]">Runtime</span>
                      <span className={`font-semibold ${isRuntimeInstalled ? 'text-[var(--studio-success)]' : 'text-[var(--studio-ink)]'}`}>
                        {isRuntimeInstalled ? 'Installed' : 'Pending'}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[var(--studio-surface-2)] px-3 py-2 flex items-center justify-between">
                      <span className="text-[var(--studio-muted)]">Checksum</span>
                      <span className={`font-semibold ${isModelInstalled ? 'text-[var(--studio-success)]' : 'text-[var(--studio-ink)]'}`}>
                        {operation.status === 'verifying_checksum' ? 'Verifying…' : isModelInstalled ? 'Verified' : 'Pending'}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[var(--studio-surface-2)] px-3 py-2 flex items-center justify-between">
                      <span className="text-[var(--studio-muted)]">Test AI</span>
                      <span className={`font-semibold ${isLocalReady ? 'text-[var(--studio-success)]' : 'text-[var(--studio-ink)]'}`}>
                        {operation.status === 'testing_inference'
                          ? 'Testing…'
                          : isLocalReady
                            ? `Ready${healthLatencyMs ? ` (${healthLatencyMs} ms)` : ''}`
                            : 'Required'}
                      </span>
                    </div>
                  </div>

                  {(operation.active || operation.status === 'paused' || operation.status === 'ready' || operation.status === 'error' || operation.status === 'cancelled') && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between text-xs font-medium text-[var(--studio-ink)]">
                        <span>{operation.message || 'Working…'}</span>
                        {operation.totalBytes > 0 && <span className="font-mono">{operation.percent}%</span>}
                      </div>
                      {(operation.active || operation.status === 'paused') && (
                        <div className="w-full h-2 rounded-full bg-[var(--studio-surface-3)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--studio-accent)] transition-all duration-200"
                            style={{ width: `${Math.max(0, Math.min(100, operation.percent))}%` }}
                          />
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--studio-muted)]">
                        <span>
                          {operation.totalBytes > 0
                            ? `${Math.round(operation.receivedBytes / 1048576)} / ${Math.round(operation.totalBytes / 1048576)} MB`
                            : ''}
                          {speedMbps > 0 ? ` · ${speedMbps} MB/s` : ''}
                          {etaDisplay ? ` · ${etaDisplay}` : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          {operation.pausable && (
                            <button
                              type="button"
                              onClick={() => void handlePauseLocalDownload()}
                              className="desktop-btn-secondary !py-1 !px-2.5 text-[11px]"
                            >
                              <Pause className="w-3 h-3" /> Pause
                            </button>
                          )}
                          {(operation.cancellable || operation.status === 'paused') && (
                            <button
                              type="button"
                              onClick={() => void handleCancelLocalDownload()}
                              className="desktop-btn-secondary !py-1 !px-2.5 text-[11px] text-[var(--studio-vermilion)]"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                      {operation.status === 'error' && operation.error && (
                        <div className="flex items-center gap-2 text-xs text-[var(--studio-vermilion)] pt-1">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{operation.error}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-[var(--studio-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={launchDashboardAfter}
                  onChange={(e) => setLaunchDashboardAfter(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--studio-accent)]"
                />
                <span>Open Control Center after launch</span>
              </label>
            </section>
          )}
        </div>
      </main>

      {actionError && <div className="shrink-0 px-6 py-2 text-xs bg-[var(--studio-vermilion-soft)] text-[var(--studio-vermilion)]" role="alert">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3"><span>{actionError}</span><button type="button" onClick={() => { setActionError(''); void refreshAll(); }} className="underline shrink-0">Refresh status</button></div>
      </div>}
      {/* Permanently Visible Sticky Footer */}
      <footer className="shrink-0 border-t border-[var(--studio-border)] bg-[var(--studio-surface)] px-6 py-3.5">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div>
            {step > 0 && (
              <button
                type="button"
                disabled={operation.active || launching || cloudBusy}
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="desktop-btn-secondary"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {mode !== 'builtin' && step === 3 && !isLocalReady && (
              <button
                type="button"
                disabled={operation.active || launching || cloudBusy}
                onClick={() => void finishSetup('builtin')}
                className="desktop-btn-secondary"
              >
                Continue without AI
              </button>
            )}
            {renderPrimaryFooterAction()}
          </div>
        </div>
      </footer>
    </div>
  );
};
