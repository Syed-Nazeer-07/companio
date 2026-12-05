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
  AlertCircle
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

export const SetupBootstrapperView: React.FC<Props> = ({ settings, onUpdateSettings }) => {
  const [mode, setMode] = useState<BootstrapperMode>('local_now');
  const [selectedModelId, setSelectedModelId] = useState<string>(settings.ai.managedModelId || 'qwen2.5-1.5b');
  const [managedStatus, setManagedStatus] = useState<any>(null);
  const [catalogModels, setCatalogModels] = useState<any[]>([]);
  const [progress, setProgress] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [externalLocalDetected, setExternalLocalDetected] = useState<string[]>([]);

  const [cloudProvider, setCloudProvider] = useState<CloudProviderId>('openai');
  const [cloudModel, setCloudModel] = useState<string>(CLOUD_DEFAULT_MODELS.openai);
  const [cloudCustomUrl, setCloudCustomUrl] = useState<string>(settings.ai.cloudCustomEndpoint || '');
  const [cloudApiKey, setCloudApiKey] = useState('');
  const [cloudStatus, setCloudStatus] = useState<any>(null);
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
    } catch {}

    // Non-blocking detection of existing Ollama / LM Studio runtimes
    try {
      const res = await desktopBridge.discoverLocalAi();
      if (res?.success && Array.isArray(res.models) && res.models.length > 0) {
        setExternalLocalDetected(res.models);
      }
    } catch {}
  };

  useEffect(() => {
    void refreshAll();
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
  const isDownloading = Boolean(managedStatus?.activeDownload || (progress && !['done', 'cancelled'].includes(progress.phase)));
  const isPaused = Boolean(managedStatus?.activeDownload?.paused || progress?.paused);

  const handleInstallSelectedLocalAi = async () => {
    if (!isNativeDesktop()) {
      setFeedback({ kind: 'error', text: 'Managed Local AI download requires the installed Companio Windows app.' });
      return;
    }
    setBusy(true);
    setFeedback({ kind: 'info', text: `Downloading runtime & ${selectedModelId} with SHA-256 verification...` });
    try {
      const res = await desktopBridge.installManagedAiBundle({
        modelId: selectedModelId,
        skipHealthCheck: false
      });
      await refreshAll();
      if (res?.success) {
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
          text: res.health?.healthy
            ? `Verified & ready: ${selectedModelId} passed SHA-256 verification and inference health check.`
            : `Downloaded & SHA-256 verified ${selectedModelId}.`
        });
      } else if (res?.cancelled) {
        setFeedback({ kind: 'info', text: 'Download cancelled. Partial bytes were kept so you can resume anytime.' });
      } else {
        setFeedback({ kind: 'error', text: res?.error || 'Download failed. Check connectivity and click Retry.' });
      }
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

  const handleFinish = async (skipToBuiltin = false) => {
    const resolvedMode: BootstrapperMode = skipToBuiltin ? 'builtin' : mode;
    let aiPatch: AppSettings['ai'] = { ...settings.ai };

    if (resolvedMode === 'local_now') {
      aiPatch = { ...aiPatch, provider: 'auto', managedModelId: selectedModelId };
    } else if (resolvedMode === 'later') {
      aiPatch = { ...aiPatch, provider: 'auto', managedModelId: selectedModelId };
    } else if (resolvedMode === 'cloud') {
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

  return (
    <div
      data-companio-setup-bootstrapper="true"
      className="min-h-screen bg-[#0e1013] text-zinc-100 flex flex-col justify-between p-6 md:p-8 select-none"
    >
      <div className="max-w-4xl w-full mx-auto space-y-6">
        {/* Header & Hardware Summary */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800 pb-5">
          <div className="flex items-center gap-3.5">
            <img src="./companio-icon.svg" alt="Companio mark" className="w-11 h-11 rounded-xl border border-zinc-800 bg-zinc-950 p-1" />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-zinc-50">Companio Intelligence Setup</h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Choose how Companio runs language reasoning. Desktop commands, math, timers, and notes work offline in all modes.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-2.5 text-[11px] text-zinc-300 space-y-0.5 shrink-0">
            <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
              <Cpu className="w-3.5 h-3.5 text-zinc-400" />
              <span>
                {hw.arch ? `${String(hw.arch).toUpperCase()} · ${hw.totalRamGB || '?'} GB RAM` : 'Hardware detection'}
                {typeof hw.diskFreeGB === 'number' ? ` · ${hw.diskFreeGB} GB free` : ''}
              </span>
            </div>
            <div className="text-zinc-400">
              Runtime: {hw.defaultRuntimeVariantId || 'cpu'} · Recommended: {hw.recommendedModelId || 'qwen2.5-1.5b'}
            </div>
            {externalLocalDetected.length > 0 && (
              <div className="text-zinc-300">
                External runtime detected ({externalLocalDetected.length} local model{externalLocalDetected.length === 1 ? '' : 's'})
              </div>
            )}
          </div>
        </header>

        {/* 4 Setup Modes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" role="radiogroup" aria-label="Setup mode">
          {[
            {
              id: 'local_now' as const,
              title: 'Install Local AI Now',
              badge: 'Private · Recommended',
              desc: 'Download verified GGUF weights and llama.cpp engine locally.',
              icon: HardDrive
            },
            {
              id: 'later' as const,
              title: 'Download AI Later',
              badge: 'Compact Start',
              desc: 'Install runtime anytime later inside AI Intelligence Hub.',
              icon: Download
            },
            {
              id: 'cloud' as const,
              title: 'Optional Cloud AI',
              badge: 'DPAPI Encrypted',
              desc: 'Use OpenAI, Gemini, Anthropic, Groq, or OpenRouter key.',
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
                className={`p-4 rounded-2xl border text-left transition-all ${
                  selected
                    ? 'border-zinc-100 bg-zinc-800/90 ring-1 ring-zinc-200/40'
                    : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <Icon className={`w-4 h-4 ${selected ? 'text-zinc-50' : 'text-zinc-400'}`} />
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    selected ? 'bg-zinc-100 text-zinc-950' : 'bg-zinc-800 text-zinc-300'
                  }`}>
                    {option.badge}
                  </span>
                </div>
                <div className="text-xs font-bold text-zinc-100">{option.title}</div>
                <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">{option.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Mode Details */}
        {mode === 'local_now' && (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-zinc-300" />
                  <span>Select On-Device GGUF Model &amp; Runtime</span>
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Downloads official binaries and weights with SHA-256 verification and live resume support.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy || !isNativeDesktop()}
                  onClick={() => void handleInstallSelectedLocalAi()}
                  className="inline-flex items-center gap-2 rounded-xl bg-zinc-100 hover:bg-white px-4 py-2 text-xs font-bold text-zinc-950 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{managedStatus?.ready && managedStatus?.activeModelId === selectedModelId ? 'Verify / Reinstall' : 'Download & Verify Local AI'}</span>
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
                    onClick={() => setSelectedModelId(model.id)}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 ${
                      selected
                        ? 'border-zinc-100 bg-zinc-800/90'
                        : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-zinc-100">{model.name}</span>
                        {model.recommended && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-950">
                            Recommended
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-snug">
                        {model.speedQualitySummary || model.description}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-zinc-800 text-[10px] text-zinc-400 space-y-0.5">
                      <div>
                        Model: <strong className="text-zinc-200">{model.sizeDisplay}</strong> · Runtime: <strong className="text-zinc-200">{model.runtimeSizeDisplay || '13 MB'}</strong>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Total: {model.totalRequiredDisplay || model.sizeDisplay}</span>
                        <span className={model.compatible === false ? 'text-amber-400 font-semibold' : 'text-zinc-300'}>
                          Min {model.minRamGB || 4} GB RAM {model.installed ? '· Installed' : ''}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Live Progress Bar */}
            {(isDownloading || progress) && (
              <div className="p-3.5 rounded-xl border border-zinc-700 bg-zinc-950/80 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-zinc-200">
                  <span>{progress?.message || `Preparing ${progress?.phase || 'download'}...`}</span>
                  <span>{progress?.percent != null ? `${progress.percent}%` : ''}</span>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-zinc-100 transition-all duration-200"
                    style={{ width: `${Math.max(4, Math.min(100, Number(progress?.percent || 0)))}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>
                    {progress?.receivedBytes != null
                      ? `${Math.round(progress.receivedBytes / 1048576)} / ${Math.round((progress.totalBytes || 0) / 1048576)} MB`
                      : 'Starting...'}
                    {progress?.speedMbps ? ` · ${progress.speedMbps} MB/s` : ''}
                    {etaDisplay ? ` · ${etaDisplay}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {isPaused ? (
                      <button
                        type="button"
                        onClick={() => void desktopBridge.resumeManagedAiDownload()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-950 font-semibold"
                      >
                        <Play className="w-3 h-3" /> Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void desktopBridge.pauseManagedAiDownload()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 font-semibold"
                      >
                        <Pause className="w-3 h-3" /> Pause
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void desktopBridge.cancelManagedAiDownload({ discardPartial: false })}
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-rose-300 font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            {feedback && (
              <div role="status" className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                feedback.kind === 'success'
                  ? 'border-zinc-600 bg-zinc-800/80 text-zinc-100'
                  : feedback.kind === 'error'
                    ? 'border-rose-900 bg-rose-950/60 text-rose-200'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-300'
              }`}>
                <div className="flex items-center gap-2">
                  {feedback.kind === 'success'
                    ? <CheckCircle2 className="w-4 h-4 shrink-0 text-zinc-100" />
                    : <AlertCircle className="w-4 h-4 shrink-0 text-zinc-400" />}
                  <span>{feedback.text}</span>
                </div>
                {feedback.kind === 'error' && (
                  <button
                    type="button"
                    onClick={() => void handleInstallSelectedLocalAi()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-950 font-semibold shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" /> Retry
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {mode === 'later' && (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2 text-xs text-zinc-300">
            <h2 className="text-sm font-bold text-zinc-100">Compact Install — Download Local AI Later</h2>
            <p className="text-zinc-400 leading-relaxed">
              Companio will start immediately without downloading multi-hundred-megabyte GGUF model files.
              Open <strong>Control Center → AI Intelligence</strong> anytime to download a local model with SHA-256 verification.
            </p>
          </section>
        )}

        {mode === 'cloud' && (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-zinc-300" />
                <span>Connect Optional Cloud AI (Windows DPAPI Vault)</span>
              </h2>
              <span className="text-[11px] text-zinc-400">
                {cloudStatus?.encryptionAvailable ? 'OS DPAPI encryption active' : 'Keys encrypted per Windows user'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-[11px] font-semibold text-zinc-300 space-y-1.5">
                <span className="block">Provider</span>
                <select
                  aria-label="Bootstrap cloud provider"
                  value={cloudProvider}
                  onChange={(e) => {
                    const next = e.target.value as CloudProviderId;
                    setCloudProvider(next);
                    setCloudModel(CLOUD_DEFAULT_MODELS[next]);
                    setCloudFeedback(null);
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs font-semibold"
                >
                  <option value="openai">OpenAI (api.openai.com)</option>
                  <option value="gemini">Google Gemini (generativelanguage.googleapis.com)</option>
                  <option value="anthropic">Anthropic Claude (api.anthropic.com)</option>
                  <option value="groq">Groq (api.groq.com)</option>
                  <option value="openrouter">OpenRouter (openrouter.ai)</option>
                  <option value="custom_openai">Custom OpenAI-Compatible (HTTPS)</option>
                </select>
              </label>

              <label className="text-[11px] font-semibold text-zinc-300 space-y-1.5">
                <span className="block">Model ID</span>
                <input
                  type="text"
                  aria-label="Bootstrap cloud model ID"
                  value={cloudModel}
                  onChange={(e) => setCloudModel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs font-mono"
                />
              </label>
            </div>

            {cloudProvider === 'custom_openai' && (
              <label className="block text-[11px] font-semibold text-zinc-300 space-y-1.5">
                <span className="block">Custom HTTPS Base URL</span>
                <input
                  type="url"
                  value={cloudCustomUrl}
                  onChange={(e) => setCloudCustomUrl(e.target.value)}
                  placeholder="https://api.together.xyz/v1"
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs font-mono"
                />
              </label>
            )}

            <div className="space-y-2">
              <div className="text-xs text-zinc-400">
                {cloudStatus?.providers?.[cloudProvider]?.configured
                  ? `Encrypted ${cloudProvider} key already stored (${cloudStatus.providers[cloudProvider].hint || '••••'}).`
                  : `Keys are encrypted with Windows DPAPI and never written to setup logs or manifests.`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  aria-label="Bootstrap cloud API key"
                  autoComplete="off"
                  value={cloudApiKey}
                  onChange={(e) => setCloudApiKey(e.target.value)}
                  placeholder={`Paste ${cloudProvider} API key...`}
                  className="flex-1 min-w-[220px] px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !cloudApiKey.trim()}
                  onClick={() => void handleSaveAndTestCloud(false)}
                  className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-100 text-xs font-semibold disabled:opacity-50"
                >
                  Encrypt &amp; Save
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveAndTestCloud(true)}
                  className="px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-bold disabled:opacity-50"
                >
                  Save &amp; Test Connection
                </button>
              </div>
              {cloudFeedback && (
                <p role="status" className={`text-xs font-medium ${cloudFeedback.kind === 'error' ? 'text-rose-300' : 'text-zinc-200'}`}>
                  {cloudFeedback.text}
                </p>
              )}
            </div>
          </section>
        )}

        {mode === 'builtin' && (
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-2 text-xs text-zinc-300">
            <h2 className="text-sm font-bold text-zinc-100">Built-in Instant Mode</h2>
            <p className="text-zinc-400 leading-relaxed">
              Uses Companio&apos;s deterministic command planner for app launches, volume/screenshot actions, timers, arithmetic, and local notes with zero model downloads and zero network usage.
            </p>
          </section>
        )}
      </div>

      {/* Footer Controls */}
      <footer className="max-w-4xl w-full mx-auto border-t border-zinc-800 pt-5 mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={launchDashboardAfter}
            onChange={(e) => setLaunchDashboardAfter(e.target.checked)}
            className="h-4 w-4 rounded accent-zinc-100"
          />
          <span>Also open Control Center after launch</span>
        </label>

        <div className="flex items-center gap-3 justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleFinish(true)}
            className="px-4 py-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200 disabled:opacity-50"
          >
            Skip for Now
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleFinish(false)}
            className="px-5 py-2 rounded-xl bg-zinc-100 hover:bg-white text-xs font-bold text-zinc-950 disabled:opacity-50"
          >
            Launch Companio
          </button>
        </div>
      </footer>
    </div>
  );
};
