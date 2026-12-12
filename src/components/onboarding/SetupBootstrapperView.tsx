import React, { useEffect, useState } from 'react';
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
  Sparkles,
  Zap,
  AlertCircle,
  Loader2
} from 'lucide-react';
import { AppSettings } from '../../types';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';

export type BootstrapperMode = 'local_now' | 'later' | 'cloud' | 'builtin';

type CloudProviderId = 'openai' | 'gemini' | 'anthropic' | 'groq' | 'openrouter' | 'custom_openai';

const CLOUD_DEFAULT_MODELS: Record<CloudProviderId, string> = {
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-haiku-latest',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
  custom_openai: 'gpt-4o-mini'
};

interface Props {
  settings: AppSettings;
  onUpdateSettings: (updated: Partial<AppSettings>) => void;
}

const SETUP_STEPS = [
  '1. Install Core',
  '2. Hardware Check',
  '3. Choose Mode',
  '4. Configure AI',
  '5. Verify Files',
  '6. Inference Test',
  '7. Launch Companio'
];

export const SetupBootstrapperView: React.FC<Props> = ({ settings, onUpdateSettings }) => {
  const [mode, setMode] = useState<BootstrapperMode>('local_now');
  const [selectedModelId, setSelectedModelId] = useState<string>(settings.ai.managedModelId || 'qwen2.5-1.5b');
  const [managedStatus, setManagedStatus] = useState<any>(null);
  const [catalogModels, setCatalogModels] = useState<any[]>([]);
  const [progress, setProgress] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [verifyingExisting, setVerifyingExisting] = useState(false);
  const [healthStatus, setHealthStatus] = useState<{ verified: boolean; modelId?: string; latencyMs?: number; error?: string } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [externalLocalDetected, setExternalLocalDetected] = useState<string[]>([]);

  const [cloudProvider, setCloudProvider] = useState<CloudProviderId>('openai');
  const [cloudModel, setCloudModel] = useState<string>(CLOUD_DEFAULT_MODELS.openai);
  const [cloudCustomUrl, setCloudCustomUrl] = useState<string>(settings.ai.cloudCustomEndpoint || '');
  const [cloudApiKey, setCloudApiKey] = useState('');
  const [cloudStatus, setCloudStatus] = useState<any>(null);
  const [cloudVerified, setCloudVerified] = useState(false);
  const [cloudFeedback, setCloudFeedback] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [launchDashboardAfter, setLaunchDashboardAfter] = useState<boolean>(false);

  const refreshAll = async () => {
    try {
      const [status, listRes, cStatus] = await Promise.all([
        desktopBridge.getManagedAiStatus(),
        desktopBridge.listManagedAiModels(),
        desktopBridge.getCloudAiStatus()
      ]);
      setManagedStatus(status);
      const models = Array.isArray(listRes?.models) && listRes.models.length > 0
        ? listRes.models
        : Array.isArray(status?.models) ? status.models : [];
      setCatalogModels(models);
      setCloudStatus(cStatus);

      const installerMode = status?.installerSetup?.mode;
      if (installerMode === 'later') setMode('later');
      else if (installerMode === 'cloud') setMode('cloud');
      else if (installerMode === 'local_now') setMode('local_now');

      const rec = status?.hardware?.recommendedModelId;
      if (rec && !settings.ai.managedModelId) {
        setSelectedModelId(rec);
      } else if (status?.activeModelId) {
        setSelectedModelId(status.activeModelId);
      }
      return { status, models };
    } catch {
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
      setProgress(evt);
      if (evt?.phase === 'done') {
        setBusy(false);
        void refreshAll();
      }
    });
    return () => unbind();
  }, []);

  const hw = managedStatus?.hardware || {};
  const selectedModelObj = catalogModels.find((m) => m.id === selectedModelId);
  const isRuntimeInstalled = Boolean(managedStatus?.runtimeInstalled);
  const isModelInstalled = Boolean(selectedModelObj?.installed);
  const isModelActiveAndVerified = Boolean(
    isRuntimeInstalled &&
    isModelInstalled &&
    healthStatus?.verified &&
    (!healthStatus.modelId || healthStatus.modelId === selectedModelId)
  );
  const isDownloading = Boolean(managedStatus?.activeDownload || (progress && !['done', 'cancelled'].includes(progress.phase)));
  const isPaused = Boolean(managedStatus?.activeDownload?.paused || progress?.paused);

  // Determine highest reached visual step on the 7-step progress rail
  const currentStepIndex = (() => {
    if (mode === 'builtin' || mode === 'later') return 6;
    if (mode === 'cloud') return cloudVerified ? 6 : cloudStatus?.providers?.[cloudProvider]?.configured ? 4 : 3;
    if (isModelActiveAndVerified) return 6;
    if (isRuntimeInstalled && isModelInstalled) return 5;
    if (isDownloading) return 4;
    return 3;
  })();

  const handleRunHealthVerification = async (targetModelId = selectedModelId): Promise<boolean> => {
    if (!isNativeDesktop()) return false;
    setVerifyingExisting(true);
    try {
      await desktopBridge.setActiveManagedAiModel(targetModelId);
      const check = await desktopBridge.verifyManagedAiHealth();
      await refreshAll();
      if (check?.ok && check?.verified) {
        setHealthStatus({ verified: true, modelId: targetModelId, latencyMs: check.latencyMs });
        setFeedback({
          kind: 'success',
          text: `AI Ready: ${targetModelId} passed SHA-256 verification and real inference health check (${check.latencyMs ?? '?'} ms).`
        });
        return true;
      }
      setHealthStatus({ verified: false, modelId: targetModelId, error: check?.error || 'Inference health check failed.' });
      setFeedback({
        kind: 'error',
        text: check?.error || 'Model files are present, but the live inference check did not succeed yet.'
      });
      return false;
    } finally {
      setVerifyingExisting(false);
    }
  };

  const applyInstallResult = async (res: any): Promise<boolean> => {
    await refreshAll();
    if (res?.success && res?.health?.healthy) {
      setProgress(null);
      setHealthStatus({ verified: true, modelId: selectedModelId, latencyMs: res.health.latencyMs });
      onUpdateSettings({
        firstTimeSetupDone: true,
        ai: {
          ...settings.ai,
          provider: 'auto',
          managedModelId: selectedModelId
        }
      });
      setFeedback({
        kind: 'success',
        text: `AI Ready: ${selectedModelId} passed SHA-256 verification and inference health check (${res.health.latencyMs ?? '?'} ms).`
      });
      return true;
    }
    if (res?.success) {
      setProgress(null);
      return await handleRunHealthVerification(selectedModelId);
    }
    if (res?.paused) {
      setFeedback({ kind: 'info', text: 'Download paused safely. Click Resume anytime to continue.' });
      return false;
    }
    if (res?.cancelled) {
      setProgress(null);
      setFeedback({ kind: 'info', text: 'Download cancelled. Partial bytes are saved for resume, or skip to Built-in Mode.' });
      return false;
    }
    setFeedback({ kind: 'error', text: res?.error || 'Download failed. Check connectivity and click Retry.' });
    return false;
  };

  const handleInstallSelectedLocalAi = async (): Promise<boolean> => {
    if (!isNativeDesktop()) {
      setFeedback({ kind: 'error', text: 'Managed Local AI download requires the installed Companio Windows app.' });
      return false;
    }
    setBusy(true);
    setHealthStatus(null);
    setFeedback({ kind: 'info', text: `Downloading runtime & ${selectedModelId} with pinned SHA-256 verification…` });
    try {
      const res = await desktopBridge.installManagedAiBundle({
        modelId: selectedModelId,
        skipHealthCheck: false
      });
      return await applyInstallResult(res);
    } finally {
      setBusy(false);
    }
  };

  const handleResumeLocalAi = async (): Promise<boolean> => {
    if (!isNativeDesktop() || busy) return false;
    setBusy(true);
    setFeedback({ kind: 'info', text: `Resuming runtime & ${selectedModelId} download…` });
    try {
      const res = await desktopBridge.resumeManagedAiDownload();
      return await applyInstallResult(res);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndTestCloud = async (runTest: boolean) => {
    if (!isNativeDesktop()) {
      setCloudFeedback({ kind: 'error', text: 'Windows DPAPI credential vault requires the installed desktop app.' });
      return;
    }
    setBusy(true);
    setCloudFeedback(null);
    try {
      if (cloudApiKey.trim()) {
        const saved = await desktopBridge.setCloudAiKey(cloudProvider, cloudApiKey.trim());
        if (!saved?.success) {
          setCloudFeedback({ kind: 'error', text: saved?.error || 'Could not encrypt key with Windows DPAPI.' });
          return;
        }
        setCloudApiKey('');
        const cStatus = await desktopBridge.getCloudAiStatus();
        setCloudStatus(cStatus);
      }

      onUpdateSettings({
        ai: {
          ...settings.ai,
          provider: cloudProvider,
          model: cloudModel.trim() || CLOUD_DEFAULT_MODELS[cloudProvider],
          cloudCustomEndpoint: cloudProvider === 'custom_openai' ? cloudCustomUrl.trim() : settings.ai.cloudCustomEndpoint,
          apiKey: ''
        }
      });

      if (runTest) {
        const testRes = await desktopBridge.testCloudAi({
          provider: cloudProvider,
          model: cloudModel.trim() || CLOUD_DEFAULT_MODELS[cloudProvider],
          customEndpoint: cloudProvider === 'custom_openai' ? cloudCustomUrl.trim() : undefined
        });
        setCloudVerified(Boolean(testRes?.success));
        setCloudFeedback(
          testRes?.success
            ? { kind: 'success', text: `Connected to ${cloudProvider} (${testRes.model}) in ${testRes.latencyMs ?? '?'} ms.` }
            : { kind: 'error', text: testRes?.error || 'Cloud connection verification failed.' }
        );
      } else {
        setCloudFeedback({ kind: 'success', text: 'Encrypted key saved in Windows DPAPI vault.' });
      }
    } finally {
      setBusy(false);
    }
  };

  // Hard readiness gate: Install Local AI Now NEVER exits or reports Ready without verified runtime + model + inference check
  const handlePrimaryAction = async (skipToBuiltin = false) => {
    const resolvedMode: BootstrapperMode = skipToBuiltin ? 'builtin' : mode;

    if (resolvedMode === 'local_now') {
      if (isPaused) {
        await handleResumeLocalAi();
        return;
      }
      if (!isRuntimeInstalled || !isModelInstalled) {
        await handleInstallSelectedLocalAi();
        return;
      }
      if (!isModelActiveAndVerified) {
        const ok = await handleRunHealthVerification(selectedModelId);
        if (!ok) return;
      }
    }

    let aiPatch: AppSettings['ai'] = { ...settings.ai };
    if (resolvedMode === 'local_now' || resolvedMode === 'later') {
      aiPatch = { ...aiPatch, provider: resolvedMode === 'local_now' ? 'auto' : 'mock', managedModelId: selectedModelId };
    } else if (resolvedMode === 'cloud') {
      if (!cloudStatus?.providers?.[cloudProvider]?.configured) {
        setCloudFeedback({ kind: 'error', text: 'Save a DPAPI-encrypted API key before launching Cloud AI mode, or choose Skip AI Download.' });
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

    onUpdateSettings({
      firstTimeSetupDone: true,
      ai: aiPatch
    });

    await desktopBridge.consumeInstallerAiSetup().catch(() => {});
    await desktopBridge.completeSetupBootstrapper({
      launchDashboard: launchDashboardAfter,
      launchOverlay: true
    });
  };

  const etaDisplay = typeof progress?.etaSeconds === 'number' && Number.isFinite(progress.etaSeconds)
    ? (progress.etaSeconds >= 60
      ? `${Math.floor(progress.etaSeconds / 60)}m ${progress.etaSeconds % 60}s remaining`
      : `${progress.etaSeconds}s remaining`)
    : '';

  const primaryButtonLabel = (() => {
    if (mode === 'local_now') {
      if (isPaused) return 'Resume AI Download';
      if (busy) return 'Installing & Verifying AI…';
      if (!isRuntimeInstalled || !isModelInstalled) return 'Download & Verify Local AI';
      if (!isModelActiveAndVerified) return verifyingExisting ? 'Running Inference Check…' : 'Verify & Launch Companio';
      return 'Launch Companio (AI Ready)';
    }
    if (mode === 'later') return 'Launch Companio (Built-in Mode Now)';
    if (mode === 'cloud') return 'Verify & Launch with Cloud AI';
    return 'Launch Companio';
  })();

  return (
    <div
      data-companio-setup-bootstrapper="true"
      data-theme={settings.theme}
      className="setup-bootstrapper min-h-screen flex flex-col justify-between p-6 md:p-8 select-none"
    >
      <div className="max-w-4xl w-full mx-auto space-y-5">
        {/* Header & Hardware Summary */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--studio-border)] pb-4">
          <div className="flex items-center gap-3.5">
            <img
              src="./companio-icon.svg"
              alt="Companio mark"
              className="w-10 h-10 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-1.5"
            />
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight text-[var(--studio-ink)]">
                Companio Intelligence Setup
              </h1>
              <p className="text-xs text-[var(--studio-muted)] mt-0.5">
                Install private on-device AI with real verification, connect an optional cloud key, or start with built-in offline commands.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3.5 py-2.5 text-[11px] space-y-0.5 shrink-0">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
              <Cpu className="w-3.5 h-3.5 text-[var(--studio-accent)]" />
              <span>
                {hw.arch ? `${String(hw.arch).toUpperCase()} · ${hw.totalRamGB || '?'} GB RAM` : 'Hardware detection'}
                {typeof hw.diskFreeGB === 'number' ? ` · ${hw.diskFreeGB} GB free` : ''}
              </span>
            </div>
            <div className="text-[var(--studio-muted)]">
              Runtime: {hw.defaultRuntimeVariantId || 'cpu'} · Recommended: {hw.recommendedModelId || 'qwen2.5-1.5b'}
            </div>
            {externalLocalDetected.length > 0 && (
              <div className="font-medium text-[var(--studio-accent)]">
                External runtime detected ({externalLocalDetected.length} local model{externalLocalDetected.length === 1 ? '' : 's'})
              </div>
            )}
          </div>
        </header>

        {/* 7-Step Unified Progress Rail */}
        <ol className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5" aria-label="Setup steps">
          {SETUP_STEPS.map((label, idx) => {
            const reached = idx <= currentStepIndex;
            const current = idx === currentStepIndex;
            return (
              <li
                key={label}
                className={`rounded-lg border px-2 py-1.5 text-[10px] font-medium truncate ${
                  current
                    ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] text-[var(--studio-accent)] font-semibold'
                    : reached
                      ? 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-ink)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted-2)]'
                }`}
              >
                {label}
              </li>
            );
          })}
        </ol>

        {/* 4 Setup Modes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" role="radiogroup" aria-label="Setup mode">
          {[
            {
              id: 'local_now' as const,
              title: 'Install Local AI Now',
              badge: isModelActiveAndVerified ? 'AI Ready' : 'Recommended',
              desc: 'Download verified GGUF weights and llama.cpp engine locally.',
              icon: HardDrive
            },
            {
              id: 'later' as const,
              title: 'Download AI Later',
              badge: 'Compact Start',
              desc: 'Use built-in offline mode now and install Local AI later in Settings.',
              icon: Download
            },
            {
              id: 'cloud' as const,
              title: 'Optional Cloud AI',
              badge: 'DPAPI Vault',
              desc: 'Use OpenAI, Gemini, Anthropic, Groq, OpenRouter, or custom HTTPS.',
              icon: KeyRound
            },
            {
              id: 'builtin' as const,
              title: 'Built-in Instant Mode',
              badge: 'Zero Download',
              desc: 'Deterministic desktop commands, arithmetic, notes, and timers.',
              icon: Zap
            }
          ].map((option) => {
            const Icon = option.icon;
            const selected = mode === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setMode(option.id)}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  selected
                    ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)] shadow-sm'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-[var(--studio-border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <Icon className={`w-4 h-4 ${selected ? 'text-[var(--studio-accent)]' : 'text-[var(--studio-muted)]'}`} />
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                    selected
                      ? 'bg-[var(--studio-accent)] text-[var(--studio-accent-ink)]'
                      : 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                  }`}>
                    {option.badge}
                  </span>
                </div>
                <div className="text-xs font-semibold text-[var(--studio-ink)]">{option.title}</div>
                <p className="text-[11px] text-[var(--studio-muted)] mt-1 leading-relaxed">{option.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Mode Details */}
        {mode === 'local_now' && (
          <section className="setup-card rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--studio-ink)] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[var(--studio-accent)]" />
                  <span>Select On-Device GGUF Model &amp; Runtime</span>
                </h2>
                <p className="text-xs text-[var(--studio-muted)] mt-1">
                  Must complete runtime setup, SHA-256 verification, and a live inference check before marking Local AI Ready.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy || verifyingExisting || !isNativeDesktop()}
                  onClick={() => void handleInstallSelectedLocalAi()}
                  className="desktop-btn-primary"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>{isRuntimeInstalled && isModelInstalled ? 'Verify / Reinstall' : 'Download & Verify AI'}</span>
                </button>
              </div>
            </div>

            {/* 5 Model Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {catalogModels.map((model: any) => {
                const selected = selectedModelId === model.id;
                return (
                  <button
                    key={model.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setSelectedModelId(model.id);
                      setHealthStatus(null);
                    }}
                    className={`p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between gap-2 cursor-pointer ${
                      selected
                        ? 'border-[var(--studio-accent)] bg-[var(--studio-accent-soft)]'
                        : 'bg-[var(--studio-surface-2)] border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--studio-ink)]">{model.name}</span>
                        {model.recommended && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[var(--studio-accent)] text-[var(--studio-accent-ink)]">
                            Recommended
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--studio-muted)] leading-snug">
                        {model.speedQualitySummary || model.description}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-[var(--studio-border)] text-[10px] text-[var(--studio-muted)] space-y-0.5">
                      <div>
                        Model: <strong className="text-[var(--studio-ink)]">{model.sizeDisplay}</strong> · Runtime: <strong className="text-[var(--studio-ink)]">{model.runtimeSizeDisplay || '13 MB'}</strong>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Total: {model.totalRequiredDisplay || model.sizeDisplay}</span>
                        <span className={model.compatible === false ? 'text-[var(--studio-warning)] font-semibold' : 'text-[var(--studio-ink)]'}>
                          Min {model.minRamGB || 4} GB RAM {model.installed ? '· Installed' : ''}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Readiness Gate Status Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-2 flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">Inference Runtime</span>
                <span className={`font-semibold ${isRuntimeInstalled ? 'text-[var(--studio-success)]' : 'text-[var(--studio-ink)]'}`}>
                  {isRuntimeInstalled ? 'Installed' : 'Pending'}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-2 flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">Model Checksum</span>
                <span className={`font-semibold ${isModelInstalled ? 'text-[var(--studio-success)]' : 'text-[var(--studio-ink)]'}`}>
                  {isModelInstalled ? 'SHA-256 Verified' : 'Not Downloaded'}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-2 flex items-center justify-between">
                <span className="text-[var(--studio-muted)]">Live Inference Test</span>
                <span className={`font-semibold ${isModelActiveAndVerified ? 'text-[var(--studio-success)]' : 'text-[var(--studio-ink)]'}`}>
                  {isModelActiveAndVerified ? `Ready (${healthStatus?.latencyMs ?? '?'} ms)` : 'Required'}
                </span>
              </div>
            </div>

            {/* Live Progress Bar */}
            {(isDownloading || progress) && (
              <div className="p-3.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--studio-ink)]">
                  <span>
                    {progress?.message || (
                      progress?.stage === 'verifying_inference'
                        ? 'Running live inference health check…'
                        : progress?.stage === 'verifying'
                          ? 'Verifying pinned SHA-256 checksum…'
                          : progress?.stage === 'extracting'
                            ? 'Extracting inference engine binaries…'
                            : progress?.kind === 'runtime'
                              ? 'Downloading llama.cpp inference engine…'
                              : progress?.kind === 'model'
                                ? `Downloading ${selectedModelId} weights…`
                                : `Preparing ${progress?.phase || 'download'}…`
                    )}
                  </span>
                  <span className="font-mono">{progress?.percent != null ? `${progress.percent}%` : ''}</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--studio-surface-3)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--studio-accent)] transition-all duration-200"
                    style={{ width: `${Math.max(4, Math.min(100, Number(progress?.percent || 0)))}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--studio-muted)]">
                  <span>
                    {progress?.receivedBytes != null
                      ? `${Math.round(progress.receivedBytes / 1048576)} / ${Math.round((progress.totalBytes || 0) / 1048576)} MB`
                      : 'Starting…'}
                    {progress?.speedMbps ? ` · ${progress.speedMbps} MB/s` : ''}
                    {etaDisplay ? ` · ${etaDisplay}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {isPaused ? (
                      <button
                        type="button"
                        onClick={() => void handleResumeLocalAi()}
                        className="desktop-btn-primary !py-1 !px-2.5 text-[11px]"
                      >
                        <Play className="w-3 h-3" /> Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void desktopBridge.pauseManagedAiDownload()}
                        className="desktop-btn-secondary !py-1 !px-2.5 text-[11px]"
                      >
                        <Pause className="w-3 h-3" /> Pause
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void desktopBridge.cancelManagedAiDownload({ discardPartial: false })}
                      className="desktop-btn-secondary !py-1 !px-2.5 text-[11px] text-[var(--studio-vermilion)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            {feedback && (
              <div
                role="status"
                className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  feedback.kind === 'error'
                    ? 'border-[var(--studio-vermilion-border)] bg-[var(--studio-vermilion-soft)] text-[var(--studio-vermilion)]'
                    : feedback.kind === 'success'
                      ? 'border-[var(--studio-accent-border)] bg-[var(--studio-accent-soft)] text-[var(--studio-ink)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  {feedback.kind === 'success'
                    ? <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--studio-success)]" />
                    : <AlertCircle className="w-4 h-4 shrink-0 text-[var(--studio-accent)]" />}
                  <span>{feedback.text}</span>
                </div>
                {feedback.kind === 'error' && (
                  <button
                    type="button"
                    onClick={() => void handleInstallSelectedLocalAi()}
                    className="desktop-btn-primary !py-1 !px-2.5 text-[11px] shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" /> Retry
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {mode === 'later' && (
          <section className="setup-card rounded-xl p-5 space-y-2 text-xs">
            <h2 className="text-sm font-semibold text-[var(--studio-ink)]">Compact Install — Built-in Mode First, Download Local AI Later</h2>
            <p className="text-[var(--studio-muted)] leading-relaxed">
              Companio will start immediately in deterministic Built-in Mode without downloading GGUF weights.
              Open <strong className="text-[var(--studio-ink)]">Control Center → AI Intelligence</strong> anytime to download a local model with SHA-256 verification.
            </p>
          </section>
        )}

        {mode === 'cloud' && (
          <section className="setup-card rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--studio-ink)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--studio-accent)]" />
                <span>Connect Optional Cloud AI (Windows DPAPI Vault)</span>
              </h2>
              <span className="text-[11px] text-[var(--studio-muted)]">
                {cloudStatus?.encryptionAvailable ? 'OS DPAPI encryption active' : 'Keys encrypted per Windows user'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-[11px] font-semibold text-[var(--studio-muted)] space-y-1.5">
                <span className="block">Provider</span>
                <select
                  aria-label="Bootstrap cloud provider"
                  value={cloudProvider}
                  onChange={(e) => {
                    const next = e.target.value as CloudProviderId;
                    setCloudProvider(next);
                    setCloudModel(CLOUD_DEFAULT_MODELS[next]);
                    setCloudFeedback(null);
                    setCloudVerified(false);
                  }}
                  className="w-full px-3 py-2 rounded-lg border text-xs font-medium"
                >
                  <option value="openai">OpenAI (api.openai.com)</option>
                  <option value="gemini">Google Gemini (generativelanguage.googleapis.com)</option>
                  <option value="anthropic">Anthropic Claude (api.anthropic.com)</option>
                  <option value="groq">Groq (api.groq.com)</option>
                  <option value="openrouter">OpenRouter (openrouter.ai)</option>
                  <option value="custom_openai">Custom OpenAI-Compatible (HTTPS)</option>
                </select>
              </label>

              <label className="text-[11px] font-semibold text-[var(--studio-muted)] space-y-1.5">
                <span className="block">Model ID</span>
                <input
                  type="text"
                  aria-label="Bootstrap cloud model ID"
                  value={cloudModel}
                  onChange={(e) => setCloudModel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border text-xs font-mono"
                />
              </label>
            </div>

            {cloudProvider === 'custom_openai' && (
              <label className="block text-[11px] font-semibold text-[var(--studio-muted)] space-y-1.5">
                <span className="block">Custom HTTPS Base URL</span>
                <input
                  type="url"
                  value={cloudCustomUrl}
                  onChange={(e) => setCloudCustomUrl(e.target.value)}
                  placeholder="https://api.together.xyz/v1"
                  className="w-full px-3 py-2 rounded-lg border text-xs font-mono"
                />
              </label>
            )}

            <div className="space-y-2">
              <div className="text-xs text-[var(--studio-muted)]">
                {cloudStatus?.providers?.[cloudProvider]?.configured
                  ? `Encrypted ${cloudProvider} key already stored (${cloudStatus.providers[cloudProvider].hint || '••••'}).`
                  : 'Keys are encrypted with Windows DPAPI and never written to setup logs or manifests.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  aria-label="Bootstrap cloud API key"
                  autoComplete="off"
                  value={cloudApiKey}
                  onChange={(e) => setCloudApiKey(e.target.value)}
                  placeholder={`Paste ${cloudProvider} API key…`}
                  className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !cloudApiKey.trim()}
                  onClick={() => void handleSaveAndTestCloud(false)}
                  className="desktop-btn-secondary"
                >
                  Encrypt &amp; Save
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveAndTestCloud(true)}
                  className="desktop-btn-primary"
                >
                  Save &amp; Test Connection
                </button>
              </div>
              {cloudFeedback && (
                <p role="status" className={`text-xs font-medium ${cloudFeedback.kind === 'error' ? 'text-[var(--studio-vermilion)]' : 'text-[var(--studio-success)]'}`}>
                  {cloudFeedback.text}
                </p>
              )}
            </div>
          </section>
        )}

        {mode === 'builtin' && (
          <section className="setup-card rounded-xl p-5 space-y-2 text-xs">
            <h2 className="text-sm font-semibold text-[var(--studio-ink)]">Built-in Instant Mode</h2>
            <p className="text-[var(--studio-muted)] leading-relaxed">
              Uses Companio&apos;s deterministic command planner for app launches, volume/screenshot actions, timers, arithmetic, and local notes with zero model downloads and zero network usage.
            </p>
          </section>
        )}
      </div>

      {/* Footer Controls */}
      <footer className="max-w-4xl w-full mx-auto border-t border-[var(--studio-border)] pt-4 mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <label className="inline-flex items-center gap-2 text-xs text-[var(--studio-muted)] cursor-pointer">
          <input
            type="checkbox"
            checked={launchDashboardAfter}
            onChange={(e) => setLaunchDashboardAfter(e.target.checked)}
            className="h-4 w-4 rounded accent-[var(--studio-accent)]"
          />
          <span>Also open Control Center after launch</span>
        </label>

        <div className="flex flex-wrap items-center gap-3 justify-end">
          <button
            type="button"
            disabled={busy || verifyingExisting}
            onClick={() => void handlePrimaryAction(true)}
            className="desktop-btn-secondary"
          >
            Skip AI Download (Use Built-in Mode)
          </button>
          <button
            type="button"
            disabled={busy || verifyingExisting}
            onClick={() => void handlePrimaryAction(false)}
            className="desktop-btn-primary"
          >
            {primaryButtonLabel}
          </button>
        </div>
      </footer>
    </div>
  );
};
