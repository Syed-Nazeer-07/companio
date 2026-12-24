import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Loader2, Pause } from 'lucide-react';
import { AppSettings, CharacterId } from '../../types';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { SetupMicrophoneCheck } from './SetupMicrophoneCheck';
import { AppearancePicker } from '../ui/AppearancePicker';
import { characterCollection, getCompanionProfile } from '../characters/characterCollection';
import { PixelPet } from '../characters/PixelPet';
import { CLOUD_DEFAULT_MODELS } from '../../services/cloudDefaults';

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



interface Props {
  settings: AppSettings;
  onUpdateSettings: (updated: Partial<AppSettings>) => void;
}

export const SetupBootstrapperView: React.FC<Props> = ({ settings, onUpdateSettings }) => {
  const [selectedModelId, setSelectedModelId] = useState<string>(settings.ai.managedModelId || 'qwen2.5-1.5b');
  const [openSection, setOpenSection] = useState<'models' | 'cloud' | 'personalise' | null>(null);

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
        if (status?.installerSetup?.mode === 'cloud') setOpenSection('cloud');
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

  const finishSetup = async (finalMode: SetupMode) => {
    if (completing.current || operation.active) return;
    if (finalMode === 'local' && !isLocalReady) { setActionError('Test the selected local model successfully before launch.'); return; }
    let aiPatch: AppSettings['ai'] = { ...settings.ai };
    if (finalMode === 'local') {
      aiPatch = { ...aiPatch, provider: 'auto', managedModelId: selectedModelId };
    } else if (finalMode === 'cloud') {
      if (!cloudStatus?.providers?.[cloudProvider]?.configured) {
        setCloudFeedback({ kind: 'error', text: 'Save your API key first, or skip for now.' });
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

  const paused = operation.status === 'paused';
  const busy = operation.active || paused;
  const configured = Boolean(cloudStatus?.providers?.[cloudProvider]?.configured);
  const isRecommended = selectedModelId === hw.recommendedModelId;
  const hardwareLine = [
    selectedModelObj?.sizeDisplay,
    hw.totalRamGB ? `${hw.totalRamGB} GB RAM` : '',
    typeof hw.diskFreeGB === 'number' ? `${hw.diskFreeGB} GB free` : ''
  ].filter(Boolean).join(' · ');
  const toggle = (section: 'models' | 'cloud' | 'personalise') => setOpenSection((current) => (current === section ? null : section));

  const modelAction = launching
    ? { label: 'Starting…', disabled: true, run: () => {} }
    : paused
      ? { label: 'Resume', disabled: false, run: () => void handleResumeLocalDownload() }
      : operation.active
        ? { label: 'Installing…', disabled: true, run: () => {} }
        : isLocalReady
          ? { label: 'Start using Companio', disabled: false, run: () => void finishSetup('local') }
          : isModelInstalled && isRuntimeInstalled
            ? { label: 'Test and use', disabled: !isNativeDesktop(), run: () => void handleVerifyInstalledLocalAi() }
            : { label: 'Install', disabled: !isNativeDesktop() || !selectedModelObj || selectedModelObj.compatible === false, run: () => void handleStartLocalDownload() };

  const row = (id: 'models' | 'cloud' | 'personalise', title: string, note: string) => (
    <button type="button" className="setup-row" aria-expanded={openSection === id} onClick={() => toggle(id)}>
      <span><b>{title}</b><small>{note}</small></span>
      <ChevronDown aria-hidden="true" className="w-4 h-4" />
    </button>
  );

  return (
    <div
      data-companio-setup-bootstrapper="true"
      data-theme={settings.theme}
      className="setup-bootstrapper h-screen w-screen flex flex-col overflow-hidden select-none"
    >
      <main className="flex-1 min-h-0 overflow-y-auto" data-setup-scroll-body="true">
        <div className="setup-column">
          <header>
            <img src="./companio-icon.svg" alt="" />
            <h1>Set up Companio</h1>
            <p>Commands work right away. A model on your PC adds conversation.</p>
          </header>

          <section className="setup-pick" aria-label="Local AI">
            <div className="setup-pick-top">
              <div>
                <b>{isRecommended ? 'Recommended for this PC' : 'Selected model'}</b>
                <small>{selectedModelObj ? selectedModelObj.name || selectedModelObj.id : 'Checking this PC…'}</small>
                <small>{hardwareLine}</small>
              </div>
              <button type="button" className="desktop-btn-primary" disabled={modelAction.disabled} onClick={modelAction.run}>
                {operation.active && <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />}
                {modelAction.label}
              </button>
            </div>
            {busy && (
              <div className="setup-progress" role="status">
                <div className="setup-bar" role="progressbar" aria-valuenow={Math.round(operation.percent)} aria-valuemin={0} aria-valuemax={100}>
                  <i style={{ width: `${Math.min(100, operation.percent)}%` }} />
                </div>
                <span>
                  {paused ? 'Paused. ' : ''}{operation.message} {Math.round(operation.percent)}%
                  {speedMbps > 0 ? ` · ${speedMbps} MB/s` : ''}{etaDisplay ? ` · ${etaDisplay}` : ''}
                </span>
                {operation.pausable && (
                  <button type="button" className="desktop-btn-secondary" onClick={() => void handlePauseLocalDownload()}>
                    <Pause aria-hidden="true" className="w-3 h-3" /> Pause
                  </button>
                )}
                {(operation.cancellable || paused) && (
                  <button type="button" className="desktop-btn-secondary" onClick={() => void handleCancelLocalDownload()}>Cancel</button>
                )}
              </div>
            )}
            {isLocalReady && (
              <p className="setup-ok" role="status">
                <CheckCircle2 aria-hidden="true" className="w-4 h-4" />
                Test reply passed{healthLatencyMs ? ` in ${healthLatencyMs} ms` : ''}.
              </p>
            )}
            {selectedModelObj?.compatible === false && <p className="setup-bad">This model needs more memory or disk space than is free.</p>}
          </section>

          <section>
            {row('models', 'Other models', 'Smaller and faster, or larger and smarter')}
            {openSection === 'models' && (
              <div className="setup-panel" role="radiogroup" aria-label="Local models">
                {catalogModels.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    role="radio"
                    aria-checked={model.id === selectedModelId}
                    className="setup-model"
                    disabled={busy || model.compatible === false}
                    onClick={() => { modelTouched.current = true; setSelectedModelId(model.id); setActionError(''); }}
                  >
                    <b>{model.name || model.id}</b>
                    <small>{model.sizeDisplay} · {model.speedQualitySummary}</small>
                    <small>{model.installed ? 'Installed' : model.compatible === false ? 'Not enough memory or disk' : model.id === hw.recommendedModelId ? 'Recommended' : ''}</small>
                  </button>
                ))}
                {externalLocalDetected.length > 0 && (
                  <p>Ollama or LM Studio is also running with {externalLocalDetected.length} model(s). You can pick it later in Settings.</p>
                )}
              </div>
            )}
          </section>

          <section>
            {row('cloud', 'Cloud AI for harder tasks', 'Optional, with your own key. May cost money.')}
            {openSection === 'cloud' && (
              <div className="setup-panel">
                <p>Your messages go to the provider you choose. The key is encrypted by Windows and stays on this PC.</p>
                <select
                  aria-label="Cloud provider"
                  value={cloudProvider}
                  onChange={(e) => {
                    const next = e.target.value as CloudProviderId;
                    setCloudProvider(next);
                    setCloudModel(CLOUD_DEFAULT_MODELS[next]);
                    setCloudFeedback(null);
                  }}
                >
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="groq">Groq</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="custom_openai">Custom HTTPS</option>
                </select>
                <input type="text" aria-label="Cloud model" value={cloudModel} onChange={(e) => setCloudModel(e.target.value)} />
                {cloudProvider === 'custom_openai' && (
                  <input type="url" aria-label="Cloud endpoint" value={cloudCustomUrl} onChange={(e) => setCloudCustomUrl(e.target.value)} placeholder="https://api.example.com/v1" />
                )}
                <input
                  type="password"
                  aria-label="Cloud API key"
                  value={cloudApiKey}
                  onChange={(e) => setCloudApiKey(e.target.value)}
                  placeholder={configured ? 'Key saved. Paste a new one to replace it.' : 'Paste your API key'}
                />
                <div className="setup-buttons">
                  <button type="button" className="desktop-btn-secondary" disabled={cloudBusy || (!cloudApiKey.trim() && !configured)} onClick={() => void handleSaveAndTestCloud(true)}>
                    {cloudBusy ? 'Testing…' : 'Test'}
                  </button>
                  <button type="button" className="desktop-btn-primary" disabled={!configured || cloudBusy || busy || launching} onClick={() => void finishSetup('cloud')}>
                    Use cloud AI
                  </button>
                </div>
                {cloudFeedback && <p className={cloudFeedback.kind === 'error' ? 'setup-bad' : 'setup-ok'} role="status">{cloudFeedback.text}</p>}
              </div>
            )}
          </section>

          <section>
            {row('personalise', 'Personalise', 'Theme, pet and microphone check')}
            {openSection === 'personalise' && (
              <div className="setup-panel">
                <AppearancePicker value={settings.overlay.appearance} onChange={(appearance) => onUpdateSettings({ overlay: { ...settings.overlay, appearance } })} />
                {settings.overlay.appearance === 'character' && (
                  <div className="setup-pets" role="radiogroup" aria-label="Pet">
                    {characterCollection.map((pet) => (
                      <button key={pet.id} type="button" role="radio" aria-checked={settings.characterId === pet.id} onClick={() => handleSelectCharacter(pet.id)}>
                        <PixelPet characterId={pet.id} state="idle" scale={0.4} />
                        <b>{pet.name}</b>
                      </button>
                    ))}
                  </div>
                )}
                <div className="setup-buttons" role="radiogroup" aria-label="Theme appearance">
                  {([['light', 'Light'], ['dark', 'Dark'], ['system', 'Match Windows']] as const).map(([id, label]) => (
                    <button key={id} type="button" role="radio" aria-checked={settings.theme === id} className={settings.theme === id ? 'desktop-btn-primary' : 'desktop-btn-secondary'} onClick={() => onUpdateSettings({ theme: id })}>
                      {label}
                    </button>
                  ))}
                </div>
                <SetupMicrophoneCheck settings={settings} onUpdateSettings={onUpdateSettings} />
              </div>
            )}
          </section>

          {actionError && <p className="setup-bad" role="alert">{actionError}</p>}
        </div>
      </main>

      <footer className="setup-footer">
        <label>
          <input type="checkbox" checked={launchDashboardAfter} onChange={(e) => setLaunchDashboardAfter(e.target.checked)} />
          Open Companio after setup
        </label>
        <button type="button" className="desktop-btn-secondary" disabled={operation.active || launching || cloudBusy} onClick={() => void finishSetup('builtin')}>
          Skip for now
        </button>
      </footer>
    </div>
  );
};
