import React, { useState, useEffect, useRef } from 'react';
import { AppSettings } from '../../types';
import {
  Cpu,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Zap,
  Server,
  Send,
  ShieldCheck,
  KeyRound,
  Trash2,
  Download,
  Pause,
  Play,
  Square,
  HardDrive,
  FolderOpen,
  BatteryCharging,
  Wrench,
  ExternalLink
} from 'lucide-react';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';
import { PageHeader, SectionCard, ActionButton } from '../ui/DesktopPrimitives';
import { CLOUD_DEFAULT_MODELS } from '../../services/cloudDefaults';

const CLOUD_KEY_PAGES: Partial<Record<string, string>> = {
  openai: 'https://platform.openai.com/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
  anthropic: 'https://platform.claude.com/keys/api-keys',
  groq: 'https://console.groq.com/keys',
  openrouter: 'https://openrouter.ai/settings/keys'
};

const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:11434/v1';

type CloudProviderId = 'openai' | 'gemini' | 'anthropic' | 'groq' | 'openrouter' | 'custom_openai';

const CLOUD_PROVIDER_LIST: CloudProviderId[] = [
  'openai',
  'gemini',
  'anthropic',
  'groq',
  'openrouter',
  'custom_openai'
];



interface Props {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  isActive?: boolean;
}

export const AiConfigPage: React.FC<Props> = ({ settings, onUpdateSettings }) => {
  const [testingConnection, setTestingConnection] = useState<boolean>(false);
  const [detectedLocalModels, setDetectedLocalModels] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<{ success?: boolean; message?: string } | null>(null);

  // Managed Local AI state
  const [managedStatus, setManagedStatus] = useState<any>(null);
  const [managedProgress, setManagedProgress] = useState<any>(null);
  const [managedFeedback, setManagedFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [managedBusy, setManagedBusy] = useState<boolean>(false);

  // Live test chat
  const [testPrompt, setTestPrompt] = useState<string>('Give me one short productivity tip.');
  const [testReply, setTestReply] = useState<string | null>(null);
  const [testedModel, setTestedModel] = useState<string | null>(null);
  const [isTestingPrompt, setIsTestingPrompt] = useState<boolean>(false);
  const activeStreamIdRef = useRef<string | null>(null);

  // Cloud DPAPI credentials (write-only; decrypted strictly in Electron main process)
  const [cloudStatus, setCloudStatus] = useState<Awaited<ReturnType<typeof desktopBridge.getCloudAiStatus>> | null>(null);
  const [cloudKeyDraft, setCloudKeyDraft] = useState('');
  const [cloudKeyFeedback, setCloudKeyFeedback] = useState('');
  const [cloudDiagFeedback, setCloudDiagFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingCloudKey, setSavingCloudKey] = useState(false);
  const [testingCloudConn, setTestingCloudConn] = useState(false);

  const isCloudProvider = CLOUD_PROVIDER_LIST.includes(settings.ai.provider as CloudProviderId);
  const activeCloudProvider: CloudProviderId = isCloudProvider
    ? (settings.ai.provider as CloudProviderId)
    : 'openai';

  const isManagedMode = settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local';

  const refreshManagedStatus = async (force = true) => {
    try {
      const res = await dashboardRuntimeCache.getManagedAiStatus(force);
      if (res && typeof res === 'object') {
        setManagedStatus(res);
      }
    } catch {}
  };

  const refreshCloudStatus = async (force = true) => {
    try {
      const status = await dashboardRuntimeCache.getCloudAiStatus(force);
      setCloudStatus(status);
    } catch {}
  };

  useEffect(() => {
    if (settings.ai.provider === 'local') {
      void autoDetectOllama();
    }
    void refreshManagedStatus(false);
    void refreshCloudStatus(false);

    const unbindProgress = dashboardRuntimeCache.subscribeManagedAiProgress((progress) => {
      setManagedProgress(progress);
      if (progress?.phase === 'done' || progress?.status === 'completed') {
        void refreshManagedStatus(true);
      }
    });
    const unbindToken = desktopBridge.onManagedAiToken((chunk) => {
      if (activeStreamIdRef.current && chunk?.requestId === activeStreamIdRef.current && chunk.full) {
        setTestReply(chunk.full);
      }
    });
    return () => {
      unbindProgress();
      unbindToken();
    };
  }, []);

  const autoDetectOllama = async () => {
    const endpoint = settings.ai.localEndpoint || DEFAULT_LOCAL_ENDPOINT;
    const result = await desktopBridge.listLocalAiModels(endpoint);
    setDetectedLocalModels(result.success ? result.models : []);
    if (result.success) {
      setTestResult({
        success: result.models.length > 0,
        message: result.models.length > 0
          ? 'Local server connected. Select a model and try a prompt.'
          : 'Local server is running, but no models are available. Load a model in Ollama or LM Studio.'
      });
    } else {
      setTestResult({ success: false, message: result.error || 'Local server is not available.' });
    }
  };

  const handleManualCheck = async () => {
    setTestingConnection(true);
    setTestResult(null);
    try {
      await autoDetectOllama();
    } catch {
      setTestResult({ success: false, message: 'Could not check the local model server.' });
    } finally {
      setTestingConnection(false);
    }
  };

  const handleFindLocalAi = async () => {
    setTestingConnection(true);
    setTestResult(null);
    setTestReply(null);
    try {
      const result = await desktopBridge.discoverLocalAi(settings.ai.localEndpoint || DEFAULT_LOCAL_ENDPOINT);
      if (!result.success || !result.endpoint) {
        setDetectedLocalModels([]);
        setTestResult({ success: false, message: result.error || 'No local AI server was found.' });
        return;
      }
      setDetectedLocalModels(result.models);
      const model = result.models.includes(settings.ai.model)
        ? settings.ai.model
        : (result.models[0] || '');
      onUpdateSettings({
        ai: { ...settings.ai, provider: 'local', localEndpoint: result.endpoint, model }
      });
      setTestResult({
        success: result.models.length > 0,
        message: result.models.length > 0
          ? `Found ${result.models.length} available model(s) at ${result.endpoint}. Selected ${model}.`
          : `Found a running local server at ${result.endpoint}, but no models are loaded.`
      });
    } catch (error) {
      setTestResult({
        success: false,
        message: error instanceof Error ? error.message : 'Could not discover local model servers.'
      });
    } finally {
      setTestingConnection(false);
    }
  };

  const handleInstallBundle = async (modelId?: string) => {
    if (managedBusy) return;
    setManagedBusy(true);
    setManagedFeedback({ kind: 'info', text: 'Downloading and verifying private Local AI runtime & model...' });
    try {
      const targetId = modelId || managedStatus?.recommendedModelId || 'qwen2.5-1.5b';
      const res = await desktopBridge.installManagedAiBundle({ modelId: targetId });
      setManagedProgress(null);
      await refreshManagedStatus();
      if (res?.success) {
        if (targetId !== 'smolvlm-500m') onUpdateSettings({ ai: { ...settings.ai, managedModelId: targetId } });
        setManagedFeedback({ kind: 'success', text: `Local AI ready (${targetId}). Inference works completely offline.` });
      } else if (res?.paused) {
        setManagedFeedback({ kind: 'info', text: 'Download paused safely. Click Resume anytime to continue.' });
      } else {
        setManagedFeedback({ kind: 'error', text: res?.error || 'Could not install Local AI bundle.' });
      }
    } catch (err) {
      setManagedFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Installation failed.' });
    } finally {
      setManagedBusy(false);
    }
  };

  const handleInstallModelOnly = async (modelId: string) => {
    if (managedBusy) return;
    setManagedBusy(true);
    setManagedFeedback({ kind: 'info', text: `Installing model ${modelId}...` });
    try {
      const res = !managedStatus?.runtimeInstalled
        ? await desktopBridge.installManagedAiBundle({ modelId })
        : await desktopBridge.installManagedAiModel(modelId);
      setManagedProgress(null);
      await refreshManagedStatus();
      if (res?.success) {
        if (modelId !== 'smolvlm-500m') onUpdateSettings({ ai: { ...settings.ai, managedModelId: modelId } });
        setManagedFeedback({ kind: 'success', text: `Model ${modelId} verified and ready.` });
      } else if (res?.paused) {
        setManagedFeedback({ kind: 'info', text: 'Download paused safely.' });
      } else {
        setManagedFeedback({ kind: 'error', text: res?.error || `Failed to install ${modelId}.` });
      }
    } finally {
      setManagedBusy(false);
    }
  };

  const handleSelectActiveModel = async (modelId: string) => {
    const res = await desktopBridge.setActiveManagedAiModel(modelId);
    await refreshManagedStatus();
    if (res?.success) {
      onUpdateSettings({ ai: { ...settings.ai, managedModelId: modelId } });
      setManagedFeedback({ kind: 'success', text: `Switched active local model to ${modelId}.` });
    } else {
      setManagedFeedback({ kind: 'error', text: res?.error || 'Could not switch active model.' });
    }
  };

  const handleRepairModel = async (modelId: string) => {
    setManagedBusy(true);
    setManagedFeedback({ kind: 'info', text: `Verifying and repairing ${modelId}...` });
    try {
      const res = await desktopBridge.repairManagedAiModel(modelId);
      setManagedProgress(null);
      await refreshManagedStatus();
      setManagedFeedback(res?.success
        ? { kind: 'success', text: `${modelId} checksum verified cleanly.` }
        : { kind: 'error', text: res?.error || `Could not repair ${modelId}.` });
    } finally {
      setManagedBusy(false);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    const res = await desktopBridge.deleteManagedAiModel(modelId);
    await refreshManagedStatus();
    setManagedFeedback(res?.success
      ? { kind: 'info', text: `Removed local weights for ${modelId}.` }
      : { kind: 'error', text: res?.error || `Could not remove ${modelId}.` });
  };

  const handleImportGguf = async () => {
    const res = await desktopBridge.importManagedAiModel();
    await refreshManagedStatus();
    if (res?.cancelled) return;
    setManagedFeedback(res?.success
      ? { kind: 'success', text: 'Imported custom local GGUF model.' }
      : { kind: 'error', text: res?.error || 'Could not import GGUF file.' });
  };

  const handleToggleRuntime = async () => {
    setManagedBusy(true);
    try {
      const isRunning = Boolean(managedStatus?.runtimeProcess?.running);
      const res = isRunning ? await desktopBridge.stopManagedAi() : await desktopBridge.startManagedAi();
      await refreshManagedStatus();
      setManagedFeedback(res?.success
        ? { kind: 'success', text: isRunning ? 'Local AI worker unloaded from RAM.' : 'Local AI runtime started and warm.' }
        : { kind: 'error', text: res?.error || 'Could not change Local AI runtime state.' });
    } finally {
      setManagedBusy(false);
    }
  };

  const handleHealthCheck = async () => {
    setManagedBusy(true);
    try {
      const res = await desktopBridge.verifyManagedAiHealth();
      await refreshManagedStatus();
      setManagedFeedback(res?.ok && res?.verified
        ? { kind: 'success', text: `Health check verified cleanly (${res.latencyMs ?? '?'} ms).` }
        : { kind: 'error', text: res?.error || 'Local AI health check did not complete.' });
    } finally {
      setManagedBusy(false);
    }
  };

  const handlePerformanceMode = async (mode: 'battery_saver' | 'balanced' | 'performance') => {
    onUpdateSettings({ ai: { ...settings.ai, performanceMode: mode } });
    await desktopBridge.setManagedAiPerformanceMode({
      mode,
      inactivityUnloadMinutes: settings.ai.inactivityUnloadMinutes ?? null
    });
    await refreshManagedStatus();
  };

  const handleInactivityUnloadChange = async (value: string) => {
    const minutes = value === 'auto' ? null : Number(value);
    onUpdateSettings({ ai: { ...settings.ai, inactivityUnloadMinutes: minutes } });
    await desktopBridge.setManagedAiPerformanceMode({
      mode: settings.ai.performanceMode || 'balanced',
      inactivityUnloadMinutes: minutes
    });
    await refreshManagedStatus();
  };

  const handleRunLiveTest = async () => {
    if (!testPrompt.trim() || isTestingPrompt) return;
    if (settings.ai.provider === 'local' && (!settings.ai.model || settings.ai.model === 'companio-deterministic-v1')) {
      setTestReply('Choose a loaded external local model before testing.');
      return;
    }
    setIsTestingPrompt(true);
    setTestReply(null);
    setTestedModel(null);
    const reqId = 'test_' + Date.now();
    activeStreamIdRef.current = reqId;
    try {
      const result = isManagedMode
        ? await desktopBridge.chatManagedAi({
            prompt: testPrompt,
            temperature: settings.ai.temperature,
            systemPrompt: settings.ai.systemPrompt,
            stream: true,
            requestId: reqId
          })
        : isCloudProvider
          ? await desktopBridge.chatCloudAi({
              provider: activeCloudProvider,
              model: settings.ai.model || CLOUD_DEFAULT_MODELS[activeCloudProvider],
              customEndpoint: settings.ai.cloudCustomEndpoint,
              prompt: testPrompt,
              temperature: settings.ai.temperature,
              systemPrompt: settings.ai.systemPrompt
            })
          : await desktopBridge.chatLocalAi({
              endpoint: settings.ai.localEndpoint || DEFAULT_LOCAL_ENDPOINT,
              model: settings.ai.model || detectedLocalModels[0] || 'llama3.2:1b',
              prompt: testPrompt,
              temperature: settings.ai.temperature,
              systemPrompt: settings.ai.systemPrompt
            });
      if (isManagedMode && 'modelId' in result && typeof result.modelId === 'string') setTestedModel(result.modelId);
      setTestReply(result.success && result.reply
        ? result.reply
        : 'AI status: ' + (result.error || 'No reply received.'));
    } catch (error) {
      setTestReply('AI test request failed: ' + (error instanceof Error ? error.message : 'Unknown error'));
    } finally {
      activeStreamIdRef.current = null;
      setIsTestingPrompt(false);
    }
  };

  const handleSaveCloudKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudKeyDraft.trim() || savingCloudKey) return;
    setSavingCloudKey(true);
    setCloudKeyFeedback('');
    try {
      const res = await desktopBridge.setCloudAiKey(activeCloudProvider, cloudKeyDraft.trim());
      if (res.success) {
        setCloudKeyDraft('');
        setCloudKeyFeedback(`API key encrypted and stored via Windows DPAPI (${res.hint || '••••'}).`);
        await refreshCloudStatus();
      } else {
        setCloudKeyFeedback(res.error || 'Could not save encrypted API key.');
      }
    } finally {
      setSavingCloudKey(false);
    }
  };

  const handleClearCloudKey = async () => {
    setCloudKeyFeedback('');
    setCloudDiagFeedback(null);
    const res = await desktopBridge.clearCloudAiKey(activeCloudProvider);
    if (res.success) {
      setCloudKeyFeedback('Stored API key removed.');
      await refreshCloudStatus();
    } else {
      setCloudKeyFeedback(res.error || 'Could not remove stored API key.');
    }
  };

  const handleTestCloudConnection = async () => {
    if (testingCloudConn) return;
    setTestingCloudConn(true);
    setCloudDiagFeedback(null);
    try {
      const res = await desktopBridge.testCloudAi({
        provider: activeCloudProvider,
        model: settings.ai.model || CLOUD_DEFAULT_MODELS[activeCloudProvider],
        customEndpoint: settings.ai.cloudCustomEndpoint
      });
      setCloudDiagFeedback(res.success
        ? { ok: true, text: `Connected to ${activeCloudProvider} (${res.model}) in ${res.latencyMs ?? '?'} ms.` }
        : { ok: false, text: res.error || 'Could not verify cloud provider connection.' });
    } finally {
      setTestingCloudConn(false);
    }
  };

  const catalogModels: any[] = Array.isArray(managedStatus?.models) && managedStatus.models.length > 0
    ? managedStatus.models
    : [
        { id: 'qwen3-0.6b', name: 'Qwen 3 0.6B', sizeDisplay: '378 MB', minRamGB: 4, tier: 'Fast', recommended: false, installed: false, license: 'Apache-2.0' },
        { id: 'qwen2.5-1.5b', name: 'Qwen 2.5 1.5B Instruct', sizeDisplay: '1.04 GB', minRamGB: 8, tier: 'Balanced', recommended: true, installed: false, license: 'Apache-2.0' },
        { id: 'qwen3-1.7b', name: 'Qwen 3 1.7B', sizeDisplay: '1.03 GB', minRamGB: 8, tier: 'Rich Reasoning', recommended: false, installed: false, license: 'Apache-2.0' },
        { id: 'qwen3-4b', name: 'Qwen 3 4B', sizeDisplay: '2.33 GB', minRamGB: 16, tier: 'Advanced', recommended: false, installed: false, license: 'Apache-2.0' }
      ];

  const hw = managedStatus?.hardware || {};
  // The status is a snapshot; live progress is newer. Show whichever was updated last.
  const reported = [managedProgress?.operation, managedStatus?.operation].filter(Boolean)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  const operation = reported || {
    active: false,
    status: 'idle',
    pausable: false,
    cancellable: false
  };
  const isOpActive = Boolean(
    operation.active ||
    operation.status === 'paused' ||
    managedStatus?.activeDownload ||
    managedBusy
  );
  const showDownloadPanel = Boolean(operation.active || operation.status === 'paused');
  const isPaused = operation.status === 'paused' || Boolean(operation.paused);

  const conversationalModels = catalogModels.filter((m: any) => !m.multimodal);
  const visionModels = catalogModels.filter((m: any) => Boolean(m.multimodal));
  const recommendedIds = ['qwen3-0.6b', 'qwen2.5-1.5b', 'qwen3-4b'];
  const primaryModels = conversationalModels.filter((m: any) => recommendedIds.includes(m.id));
  const extraChatModels = conversationalModels.filter((m: any) => !recommendedIds.includes(m.id));
  const tierLabelFor = (id: string, fallback?: string) => (
    id === 'qwen3-0.6b' ? 'Fast' : id === 'qwen2.5-1.5b' ? 'Balanced' : id === 'qwen3-4b' ? 'Advanced' : (fallback || 'Local GGUF')
  );

  const renderModelRow = (model: any) => {
    const isActive = !model.multimodal && (managedStatus?.activeModelId || settings.ai.managedModelId) === model.id;
    return (
      <div
        key={model.id}
        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 ${
          isActive && model.installed ? 'bg-[var(--studio-accent-soft)]' : ''
        }`}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[var(--studio-ink)]">{model.name}</span>
            {!model.multimodal && (
              <span className="text-[11px] font-medium text-[var(--studio-accent)]">
                {tierLabelFor(model.id, model.tier)}
              </span>
            )}
            {model.installed && isActive && (
              <span className="text-[11px] font-semibold text-[var(--studio-success)]">Active</span>
            )}
          </div>
          <p className="text-[11px] text-[var(--studio-muted)] mt-0.5">
            {model.sizeDisplay} · Min {model.minRamGB || 4} GB RAM · {model.license || 'Apache-2.0'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {!model.installed ? (
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={isOpActive || !isNativeDesktop()}
              onClick={() => void handleInstallModelOnly(model.id)}
            >
              <Download className="w-3 h-3" />
              <span>Install</span>
            </ActionButton>
          ) : (
            <>
              {!isActive && !model.multimodal && (
                <ActionButton
                  variant="primary"
                  size="sm"
                  disabled={isOpActive}
                  onClick={() => void handleSelectActiveModel(model.id)}
                >
                  Use Active
                </ActionButton>
              )}
              <ActionButton
                variant="ghost"
                size="sm"
                disabled={isOpActive}
                onClick={() => void handleRepairModel(model.id)}
              >
                <Wrench className="w-3 h-3" />
                <span>Repair</span>
              </ActionButton>
              <ActionButton
                variant="danger"
                size="sm"
                disabled={isOpActive}
                onClick={() => void handleDeleteModel(model.id)}
              >
                <Trash2 className="w-3 h-3" />
                <span>Remove</span>
              </ActionButton>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="AI"
        description="Choose how Companio thinks — fast built-in commands, private on-device AI, or optional cloud API."
      />

      {/* 4-Way Mode Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => onUpdateSettings({ ai: { ...settings.ai, provider: 'auto' } })}
          className={`p-3.5 rounded-xl border cursor-pointer transition-colors text-left ${
            settings.ai.provider === 'auto'
              ? 'bg-[var(--studio-accent-soft)] border-[var(--studio-accent)]'
              : 'bg-[var(--studio-surface)] border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-semibold text-[var(--studio-ink)]">Automatic</span>
          </div>
          <p className="text-[11px] text-[var(--studio-muted)] leading-snug">
            Fast built-in commands + on-device AI when ready.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onUpdateSettings({ ai: { ...settings.ai, provider: 'managed_local' } })}
          className={`p-3.5 rounded-xl border cursor-pointer transition-colors text-left ${
            settings.ai.provider === 'managed_local'
              ? 'bg-[var(--studio-accent-soft)] border-[var(--studio-accent)]'
              : 'bg-[var(--studio-surface)] border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <HardDrive className="w-4 h-4 text-[var(--studio-ink)] shrink-0" />
            <span className="text-xs font-semibold text-[var(--studio-ink)]">On-device AI</span>
          </div>
          <p className="text-[11px] text-[var(--studio-muted)] leading-snug">
            Private local models with no API keys or fees.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onUpdateSettings({ ai: { ...settings.ai, provider: 'mock' } })}
          className={`p-3.5 rounded-xl border cursor-pointer transition-colors text-left ${
            settings.ai.provider === 'mock'
              ? 'bg-[var(--studio-accent-soft)] border-[var(--studio-accent)]'
              : 'bg-[var(--studio-surface)] border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <Zap className="w-4 h-4 text-[var(--studio-ink)] shrink-0" />
            <span className="text-xs font-semibold text-[var(--studio-ink)]">Basic</span>
          </div>
          <p className="text-[11px] text-[var(--studio-muted)] leading-snug">
            Instant offline commands, math, notes, and replies.
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            // Land on a provider whose key is saved, not on one that cannot work.
            const hasKey = (p: CloudProviderId) => Boolean(cloudStatus?.providers?.[p]?.configured);
            const target = hasKey(activeCloudProvider) && isCloudProvider
              ? activeCloudProvider
              : CLOUD_PROVIDER_LIST.find(hasKey) ?? activeCloudProvider;
            onUpdateSettings({
              ai: {
                ...settings.ai,
                provider: target,
                model: isCloudProvider && target === activeCloudProvider ? settings.ai.model : CLOUD_DEFAULT_MODELS[target],
                apiKey: ''
              }
            });
          }}
          className={`p-3.5 rounded-xl border cursor-pointer transition-colors text-left ${
            isCloudProvider
              ? 'bg-[var(--studio-accent-soft)] border-[var(--studio-accent)]'
              : 'bg-[var(--studio-surface)] border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <Cpu className="w-4 h-4 text-[var(--studio-ink)] shrink-0" />
            <span className="text-xs font-semibold text-[var(--studio-ink)]">Cloud API</span>
          </div>
          <p className="text-[11px] text-[var(--studio-muted)] leading-snug">
            Optional external provider via Windows DPAPI vault.
          </p>
        </button>
      </div>

      {/* Managed On-device AI Hub */}
      {isManagedMode && (
        <SectionCard
          title="On-device AI"
          description={
            hw.arch
              ? `${String(hw.arch).toUpperCase()} · ${hw.totalRamGB || '?'} GB RAM · ${typeof hw.diskFreeGB === 'number' ? `${hw.diskFreeGB} GB free` : ''}${managedStatus?.onBatteryPower ? ' · Battery saver' : ''}`
              : 'Private local GGUF runtime managed directly by Companio.'
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              {!managedStatus?.ready ? (
                <ActionButton
                  variant="primary"
                  size="sm"
                  disabled={isOpActive || !isNativeDesktop()}
                  onClick={() => void handleInstallBundle()}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Install Recommended AI</span>
                </ActionButton>
              ) : (
                <>
                  <ActionButton
                    variant="primary"
                    size="sm"
                    disabled={isOpActive}
                    onClick={() => void handleToggleRuntime()}
                  >
                    {managedStatus?.runtimeProcess?.running ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{managedStatus?.runtimeProcess?.running ? 'Free up memory' : 'Warm Up'}</span>
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={isOpActive}
                    onClick={() => void handleHealthCheck()}
                  >
                    <RefreshCw className={`w-3 h-3 ${managedBusy ? 'animate-spin' : ''}`} />
                    <span>Test AI</span>
                  </ActionButton>
                </>
              )}
            </div>
          }
          bodyClassName="space-y-4"
        >
          {/* Single Authoritative Progress Panel */}
          {showDownloadPanel && (
            <div className="p-3.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--studio-ink)]">
                <span>
                  {operation.message || managedProgress?.message || `Working (${operation.status})…`}
                </span>
                <span className="font-mono">{operation.percent ?? managedProgress?.percent ?? 0}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[var(--studio-surface-3)] overflow-hidden">
                <div
                  className="h-full bg-[var(--studio-accent)] transition-all duration-200"
                  style={{ width: `${Math.max(3, Math.min(100, Number(operation.percent ?? managedProgress?.percent ?? 0)))}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--studio-muted)]">
                <span>
                  {(operation.receivedBytes ?? managedProgress?.receivedBytes) != null
                    ? `${Math.round((operation.receivedBytes ?? managedProgress?.receivedBytes ?? 0) / 1048576)} / ${Math.round(((operation.totalBytes ?? managedProgress?.totalBytes) || 0) / 1048576)} MB`
                    : 'Working…'}
                  {(operation.speedMbps ?? managedProgress?.speedMbps) ? ` · ${operation.speedMbps ?? managedProgress?.speedMbps} MB/s` : ''}
                </span>
                <div className="flex items-center gap-2">
                  {isPaused && (
                    <ActionButton
                      variant="primary"
                      size="sm"
                      onClick={() => void desktopBridge.resumeManagedAiDownload().then(() => void refreshManagedStatus(true))}
                    >
                      <Play className="w-3 h-3" /> Resume
                    </ActionButton>
                  )}
                  {!isPaused && operation.pausable && (
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      onClick={() => void desktopBridge.pauseManagedAiDownload().then(() => void refreshManagedStatus(true))}
                    >
                      <Pause className="w-3 h-3" /> Pause
                    </ActionButton>
                  )}
                  {operation.cancellable && (
                    <ActionButton
                      variant="danger"
                      size="sm"
                      onClick={() => void desktopBridge.cancelManagedAiDownload({ discardPartial: false }).then(() => { setManagedProgress(null); void refreshManagedStatus(true); })}
                    >
                      Cancel
                    </ActionButton>
                  )}
                </div>
              </div>
            </div>
          )}

          {managedFeedback && (
            <div role="status" className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              managedFeedback.kind === 'success'
                ? 'bg-[var(--studio-accent-soft)] border-[var(--studio-accent-border)] text-[var(--studio-ink)]'
                : managedFeedback.kind === 'error'
                  ? 'bg-[var(--studio-vermilion-soft)] border-[var(--studio-vermilion-border)] text-[var(--studio-vermilion)]'
                  : 'bg-[var(--studio-surface-2)] border-[var(--studio-border)] text-[var(--studio-muted)]'
            }`}>
              {managedFeedback.kind === 'success'
                ? <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--studio-accent)]" />
                : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{managedFeedback.text}</span>
            </div>
          )}

          {/* Primary Recommended Conversational Tiers (Fast / Balanced / Advanced) */}
          <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] overflow-hidden">
            {primaryModels.map(renderModelRow)}
          </div>

          {/* Collapsible Advanced Controls */}
          <details className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-4 py-2.5">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--studio-ink)]">
              Advanced: Additional models, vision helper, memory budget &amp; live test
            </summary>
            <div className="mt-3 space-y-4 border-t border-[var(--studio-border)] pt-3">
              {extraChatModels.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[var(--studio-muted)]">
                      Additional Conversational Models
                    </span>
                    <ActionButton variant="ghost" size="sm" disabled={!isNativeDesktop() || isOpActive} onClick={() => void handleImportGguf()}>
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Import .gguf</span>
                    </ActionButton>
                  </div>
                  <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] overflow-hidden">
                    {extraChatModels.map(renderModelRow)}
                  </div>
                </div>
              )}

              {visionModels.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-[var(--studio-muted)]">
                    Optional Screen Vision Model (image understanding helper)
                  </span>
                  <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] overflow-hidden">
                    {visionModels.map(renderModelRow)}
                  </div>
                </div>
              )}

              {/* Battery & CPU Performance Mode */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-[var(--studio-border)]">
                <div className="flex items-center gap-2">
                  <BatteryCharging className="w-4 h-4 text-[var(--studio-muted)]" />
                  <span className="text-xs font-medium text-[var(--studio-ink)]">Memory &amp; Performance</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Local AI performance mode">
                  {([
                    { id: 'battery_saver', label: 'Battery Saver' },
                    { id: 'balanced', label: 'Balanced' },
                    { id: 'performance', label: 'Performance' }
                  ] as const).map((item) => {
                    const active = (settings.ai.performanceMode || 'balanced') === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void handlePerformanceMode(item.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                          active
                            ? 'bg-[var(--studio-accent)] text-white border-[var(--studio-accent)]'
                            : 'bg-[var(--studio-surface)] text-[var(--studio-muted)] border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                  <select
                    aria-label="Inactivity model unload timeout"
                    value={settings.ai.inactivityUnloadMinutes == null ? 'auto' : String(settings.ai.inactivityUnloadMinutes)}
                    onChange={(e) => void handleInactivityUnloadChange(e.target.value)}
                    className="px-2 py-1 rounded-md text-[11px] font-medium border bg-[var(--studio-surface)] text-[var(--studio-ink)] border-[var(--studio-border)]"
                  >
                    <option value="auto">Unload: Auto ({managedStatus?.effectivePerformanceMode === 'battery_saver' ? '5m' : managedStatus?.effectivePerformanceMode === 'performance' ? '20m' : '10m'})</option>
                    <option value="2">Unload: 2 min</option>
                    <option value="5">Unload: 5 min</option>
                    <option value="10">Unload: 10 min</option>
                    <option value="20">Unload: 20 min</option>
                    <option value="0">Unload: Manual</option>
                  </select>
                </div>
              </div>

              {/* Live Test Prompt */}
              <div className="pt-2 border-t border-[var(--studio-border)] space-y-2">
                <label className="block text-[11px] font-semibold text-[var(--studio-muted)]">
                  Test On-device AI Prompt
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={testPrompt}
                    onChange={(e) => setTestPrompt(e.target.value)}
                    placeholder="Ask your on-device model anything..."
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--studio-surface)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs focus:outline-none focus:border-[var(--studio-accent)]"
                    onKeyDown={(e) => e.key === 'Enter' && void handleRunLiveTest()}
                  />
                  <ActionButton variant="primary" size="sm" onClick={() => void handleRunLiveTest()} disabled={isTestingPrompt || !testPrompt.trim()}>
                    <Send className="w-3.5 h-3.5" />
                    <span>{isTestingPrompt ? 'Generating...' : 'Test'}</span>
                  </ActionButton>
                  {isTestingPrompt && (
                    <ActionButton variant="danger" size="sm" onClick={() => void desktopBridge.cancelManagedAiChat()}>
                      Stop
                    </ActionButton>
                  )}
                </div>
                {testReply && (
                  <div className="p-3 rounded-lg bg-[var(--studio-surface)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)]">
                    <span className="font-semibold block mb-1">
                      Companio ({testedModel || 'model not reported'}):
                    </span>
                    <p className="leading-relaxed whitespace-pre-wrap text-[var(--studio-muted)]">{testReply}</p>
                  </div>
                )}
              </div>
            </div>
          </details>
        </SectionCard>
      )}

      {/* Cloud API Config + DPAPI Vault */}
      {isCloudProvider && (
        <SectionCard
          title="Cloud API & Windows DPAPI Vault"
          icon={<ShieldCheck className="w-4 h-4" />}
          action={
            <span className="text-[11px] text-[var(--studio-muted)]">
              {cloudStatus?.encryptionAvailable
                ? 'DPAPI encryption active'
                : isNativeDesktop()
                  ? 'DPAPI unavailable'
                  : 'Requires Windows desktop app'}
            </span>
          }
          bodyClassName="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-[var(--studio-muted)] space-y-1">
              <span className="block">Provider</span>
              <select
                aria-label="Cloud AI provider"
                value={activeCloudProvider}
                onChange={(e) => {
                  const nextProvider = e.target.value as CloudProviderId;
                  setCloudKeyFeedback('');
                  setCloudDiagFeedback(null);
                  onUpdateSettings({
                    ai: { ...settings.ai, provider: nextProvider, model: CLOUD_DEFAULT_MODELS[nextProvider], apiKey: '' }
                  });
                }}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs"
              >
                <option value="openai">OpenAI (api.openai.com)</option>
                <option value="gemini">Google Gemini (generativelanguage.googleapis.com)</option>
                <option value="anthropic">Anthropic Claude (api.anthropic.com)</option>
                <option value="groq">Groq (api.groq.com)</option>
                <option value="openrouter">OpenRouter (openrouter.ai)</option>
                <option value="custom_openai">Custom OpenAI-Compatible (HTTPS)</option>
              </select>
            </label>
            <label className="text-[11px] font-semibold text-[var(--studio-muted)] space-y-1">
              <span className="block">Cloud model ID</span>
              <input
                type="text"
                aria-label="Cloud model ID"
                value={settings.ai.model || CLOUD_DEFAULT_MODELS[activeCloudProvider]}
                onChange={(e) => onUpdateSettings({ ai: { ...settings.ai, model: e.target.value } })}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs font-mono"
              />
            </label>
          </div>

          {activeCloudProvider === 'custom_openai' && (
            <label className="block text-[11px] font-semibold text-[var(--studio-muted)] space-y-1">
              <span className="block">Custom HTTPS Base URL</span>
              <input
                type="url"
                aria-label="Custom cloud endpoint"
                value={settings.ai.cloudCustomEndpoint || ''}
                onChange={(e) => onUpdateSettings({ ai: { ...settings.ai, cloudCustomEndpoint: e.target.value } })}
                placeholder="https://api.together.xyz/v1"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs font-mono"
              />
            </label>
          )}

          {CLOUD_KEY_PAGES[activeCloudProvider] && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--studio-border)] text-xs text-[var(--studio-muted)]">
              <span>1. Create a key on the provider's site. 2. Paste it below and save. 3. Press Test AI.</span>
              <a href={CLOUD_KEY_PAGES[activeCloudProvider]} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--studio-accent)] underline">
                Get your key <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveCloudKey(e)} className="space-y-2 pt-3 border-t border-[var(--studio-border)]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--studio-ink)] flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[var(--studio-muted)]" />
                <span>
                  {cloudStatus?.providers?.[activeCloudProvider]?.configured
                    ? `Encrypted key stored (${cloudStatus.providers[activeCloudProvider].hint || '••••'})`
                    : `No encrypted ${activeCloudProvider} key stored`}
                </span>
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={testingCloudConn || !isNativeDesktop()}
                  onClick={() => void handleTestCloudConnection()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--studio-accent)] hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${testingCloudConn ? 'animate-spin' : ''}`} />
                  <span>{testingCloudConn ? 'Testing...' : 'Test AI'}</span>
                </button>
                {cloudStatus?.providers?.[activeCloudProvider]?.configured && (
                  <button
                    type="button"
                    onClick={() => void handleClearCloudKey()}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--studio-vermilion)] hover:underline"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear stored key</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="password"
                value={cloudKeyDraft}
                onChange={(e) => setCloudKeyDraft(e.target.value)}
                placeholder={`Paste ${activeCloudProvider} API key (DPAPI encrypted)...`}
                aria-label="Cloud API key"
                autoComplete="off"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs font-mono"
              />
              <ActionButton variant="primary" size="sm" type="submit" disabled={savingCloudKey || !cloudKeyDraft.trim() || !isNativeDesktop()}>
                {savingCloudKey ? 'Encrypting...' : 'Save Key'}
              </ActionButton>
            </div>
            {cloudKeyFeedback && <p role="status" className="text-xs text-[var(--studio-muted)]">{cloudKeyFeedback}</p>}
            {cloudDiagFeedback && (
              <p role="status" className={`text-xs font-medium ${cloudDiagFeedback.ok ? 'text-[var(--studio-success)]' : 'text-[var(--studio-vermilion)]'}`}>
                {cloudDiagFeedback.text}
              </p>
            )}
          </form>

          <div className="pt-3 border-t border-[var(--studio-border)] space-y-2">
            <label className="block text-[11px] font-semibold text-[var(--studio-muted)]">
              Test Cloud Prompt
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={testPrompt}
                onChange={(e) => setTestPrompt(e.target.value)}
                placeholder="Ask your configured cloud model..."
                className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs"
                onKeyDown={(e) => e.key === 'Enter' && void handleRunLiveTest()}
              />
              <ActionButton variant="primary" size="sm" onClick={() => void handleRunLiveTest()} disabled={isTestingPrompt || !testPrompt.trim()}>
                <Send className="w-3.5 h-3.5" />
                <span>{isTestingPrompt ? 'Thinking...' : 'Test'}</span>
              </ActionButton>
            </div>
            {testReply && (
              <div className="p-3 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)]">
                <span className="font-semibold block mb-1">Companio ({activeCloudProvider}):</span>
                <p className="leading-relaxed text-[var(--studio-muted)]">{testReply}</p>
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {/* Context & Memory Toggles */}
      {settings.ai.provider !== 'mock' && (
        <SectionCard bodyClassName="divide-y divide-[var(--studio-border)] !p-0">
          <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer">
            <span>
              <strong className="text-xs font-semibold text-[var(--studio-ink)]">Keep the AI ready</strong>
              <span className="block mt-0.5 text-xs text-[var(--studio-muted)]">Load the on-device model when you open the assistant, so the first request is quick. Uses a few GB of memory until it unloads. Needs 16 GB of RAM.</span>
            </span>
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--studio-accent)]" checked={settings.ai.preloadModel !== false} onChange={e => onUpdateSettings({ ai: { ...settings.ai, preloadModel: e.target.checked } })} />
          </label>
          <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer">
            <span>
              <strong className="text-xs font-semibold text-[var(--studio-ink)]">Conversation continuity</strong>
              <span className="block mt-0.5 text-xs text-[var(--studio-muted)]">Include up to 2 recent question-and-answer pairs for follow-up understanding. Cloud and external providers use history only when enabled.</span>
            </span>
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--studio-accent)]" checked={settings.ai.useConversationContext ?? (settings.ai.provider === 'auto' || settings.ai.provider === 'managed_local')} onChange={e => onUpdateSettings({ ai: { ...settings.ai, useConversationContext: e.target.checked } })} />
          </label>
          <label className="flex items-start justify-between gap-4 px-5 py-3.5 cursor-pointer">
            <span>
              <strong className="text-xs font-semibold text-[var(--studio-ink)]">Relevant long-term memory</strong>
              <span className="block mt-0.5 text-xs text-[var(--studio-muted)]">Include saved user facts in AI chat context. Manage memories in History &amp; Logs.</span>
            </span>
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--studio-accent)]" checked={settings.ai.useLongTermMemory !== false} onChange={e => onUpdateSettings({ ai: { ...settings.ai, useLongTermMemory: e.target.checked } })} />
          </label>
        </SectionCard>
      )}

      {/* Advanced External Local Server (Ollama / LM Studio) */}
      <details open={settings.ai.provider === 'local'} className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-5 py-3.5 space-y-3">
        <summary className="cursor-pointer text-xs font-semibold text-[var(--studio-ink)] flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[var(--studio-muted)]" />
            <span>Advanced: External Local Server (Ollama / LM Studio)</span>
          </span>
          <span className="text-[11px] font-normal text-[var(--studio-muted-2)]">Optional developer mode</span>
        </summary>
        <div className="pt-3 border-t border-[var(--studio-border)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--studio-muted)]">
              {settings.ai.provider === 'local'
                ? `Active external model: ${settings.ai.model || 'none'}`
                : 'Keep Automatic selected above unless you already run an Ollama or LM Studio server.'}
            </span>
            <div className="flex items-center gap-2">
              <ActionButton variant="primary" size="sm" onClick={() => void handleFindLocalAi()} disabled={testingConnection}>
                <Server className="w-3.5 h-3.5" />
                <span>{testingConnection ? 'Checking...' : 'Find Local AI'}</span>
              </ActionButton>
              <ActionButton variant="secondary" size="sm" onClick={() => void handleManualCheck()} disabled={testingConnection}>
                <RefreshCw className={`w-3 h-3 ${testingConnection ? 'animate-spin' : ''}`} />
                <span>Check Connection</span>
              </ActionButton>
            </div>
          </div>

          {testResult && (
            <div className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              testResult.success
                ? 'bg-[var(--studio-accent-soft)] border-[var(--studio-accent-border)] text-[var(--studio-ink)]'
                : 'bg-[var(--studio-warning-soft)] border-[var(--studio-border)] text-[var(--studio-warning)]'
            }`}>
              {testResult.success ? <CheckCircle2 className="w-4 h-4 text-[var(--studio-accent)] shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold text-[var(--studio-muted)] space-y-1">
              <span className="block">Local server URL</span>
              <input
                type="text"
                value={settings.ai.localEndpoint || DEFAULT_LOCAL_ENDPOINT}
                onChange={(e) => onUpdateSettings({ ai: { ...settings.ai, localEndpoint: e.target.value } })}
                placeholder="http://127.0.0.1:11434/v1"
                spellCheck={false}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs font-mono"
              />
            </label>
            <label className="text-[11px] font-semibold text-[var(--studio-muted)] space-y-1">
              <span className="block">Model name</span>
              <input
                type="text"
                list="companio-local-models"
                value={settings.ai.model || ''}
                onChange={(e) => onUpdateSettings({ ai: { ...settings.ai, provider: 'local', model: e.target.value } })}
                placeholder="Choose a model or enter its ID"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs font-mono"
              />
              <datalist id="companio-local-models">
                {detectedLocalModels.map((model) => <option key={model} value={model} />)}
              </datalist>
            </label>
          </div>
        </div>
      </details>

      {!!settings.ai.apiKey && (
        <div className="p-4 rounded-xl bg-[var(--studio-warning-soft)] border border-[var(--studio-border)] space-y-2">
          <p className="text-xs text-[var(--studio-ink)]">
            A legacy plaintext API key was found in local browser settings. Remove it and use the encrypted DPAPI vault instead.
          </p>
          <button
            type="button"
            onClick={() => onUpdateSettings({ ai: { ...settings.ai, apiKey: '' } })}
            className="text-xs font-semibold text-[var(--studio-vermilion)] underline underline-offset-2"
          >
            Remove legacy plaintext key from settings
          </button>
        </div>
      )}
    </div>
  );
};
