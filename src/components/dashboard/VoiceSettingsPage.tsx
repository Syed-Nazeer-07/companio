import React, { useState, useEffect } from 'react';
import { AppSettings } from '../../types';
import { speechService } from '../../services/speechService';
import { desktopBridge, isNativeDesktop } from '../../services/desktopBridge';
import { dashboardRuntimeCache } from '../../services/dashboardRuntimeCache';
import {
  RECOGNITION_LANGUAGE_OPTIONS,
  describeInstalledTtsCoverage,
  CHARACTER_VOICE_PREVIEWS,
  SupportedRecognitionLocale
} from '../../services/languageSupport';
import { Mic, Volume2, Play } from 'lucide-react';
import { PageHeader, SectionCard, ActionButton } from '../ui/DesktopPrimitives';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  isActive?: boolean;
}

export const VoiceSettingsPage: React.FC<Props> = ({ settings, onUpdateSettings, isActive = true }) => {
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [microphones, setMicrophones] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [testingVoice, setTestingVoice] = useState<boolean>(false);
  const [previewCharId, setPreviewCharId] = useState<string | null>(null);
  const [testingMic, setTestingMic] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const micIntervalRef = React.useRef<any>(null);
  const micStreamRef = React.useRef<MediaStream | null>(null);
  const micAudioCtxRef = React.useRef<AudioContext | null>(null);
  const micRequestRef = React.useRef(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [testingRecognition, setTestingRecognition] = useState(false);
  const [recognitionFeedback, setRecognitionFeedback] = useState('');
  const [recognitionAlternatives, setRecognitionAlternatives] = useState<string[]>([]);
  const [whisperStatus, setWhisperStatus] = useState<Awaited<ReturnType<typeof desktopBridge.getWhisperStatus>> | null>(null);
  const [whisperSetupError, setWhisperSetupError] = useState('');
  const [choosingWhisper, setChoosingWhisper] = useState(false);
  const [downloadingWhisper, setDownloadingWhisper] = useState(false);
  const [whisperDownloadPercent, setWhisperDownloadPercent] = useState<number | null>(null);
  const [installingOfflineWhisper, setInstallingOfflineWhisper] = useState(false);
  const [whisperBinaryPercent, setWhisperBinaryPercent] = useState<number | null>(null);
  const [whisperProgressBytes, setWhisperProgressBytes] = useState<{received:number;total:number}|null>(null);
  const [whisperSetupStage, setWhisperSetupStage] = useState('');
  const [whisperCorrupted, setWhisperCorrupted] = useState(false);
  const [verifyingWhisperRuntime, setVerifyingWhisperRuntime] = useState(false);
  const [whisperRuntimeCheck, setWhisperRuntimeCheck] = useState<{verified:boolean;message:string}|null>(null);
  const setupRequestRef = React.useRef(0);

  useEffect(() => desktopBridge.onWhisperModelProgress(progress => {
    setWhisperDownloadPercent(progress.percent);
    setWhisperProgressBytes({received: progress.received, total: progress.total});
    setWhisperSetupStage('Downloading and checking English model…');
  }), []);
  useEffect(() => desktopBridge.onWhisperBinaryProgress(progress => {
    setWhisperBinaryPercent(progress.percent);
    setWhisperProgressBytes({received: progress.received, total: progress.total});
    setWhisperSetupStage(progress.stage === 'extract'
      ? 'Verifying and unpacking the CPU speech engine…'
      : 'Downloading official whisper.cpp CPU engine…');
  }), []);

  const verifyOfflineWhisperRuntime = async () => {
    if (verifyingWhisperRuntime || !isNativeDesktop()) return;
    setVerifyingWhisperRuntime(true);
    try {
      const check = await desktopBridge.verifyWhisperRuntime();
      if (check.verified) {
        setWhisperRuntimeCheck({
          verified: true,
          message: `Verified ${check.arch || 'CPU'} runtime (${check.executable || 'whisper-cli.exe'}) with ${check.model || 'GGML model'}.`
        });
      } else {
        setWhisperRuntimeCheck({
          verified: false,
          message: check.error || 'Whisper executable could not be started.'
        });
      }
      return check;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Whisper runtime check failed.';
      setWhisperRuntimeCheck({ verified: false, message });
      return { success: false, verified: false, error: message };
    } finally {
      setVerifyingWhisperRuntime(false);
    }
  };

  // Opt-in only: no background downloads, admin elevation or automatic native
  // binary execution. Both archives are pinned to verified upstream hashes.
  const installOfflineWhisper = async (forceReinstall = false) => {
    if (installingOfflineWhisper || choosingWhisper || downloadingWhisper || !isNativeDesktop()) return;
    const request = ++setupRequestRef.current;
    setInstallingOfflineWhisper(true);
    setWhisperSetupError('');
    setWhisperCorrupted(false);
    setWhisperRuntimeCheck(null);
    setWhisperBinaryPercent(null);
    setWhisperDownloadPercent(null);
    setWhisperProgressBytes(null);
    try {
      let state = await desktopBridge.getWhisperStatus();
      if (!state.executable || forceReinstall) {
        setWhisperSetupStage(forceReinstall ? 'Repairing official CPU speech engine…' : 'Downloading official CPU speech engine…');
        const binary = forceReinstall
          ? await desktopBridge.installWhisperBinary({ forceReinstall: true })
          : await desktopBridge.installWhisperBinary();
        if (request !== setupRequestRef.current) return;
        if (!binary.success) {
          if (binary.corrupted) setWhisperCorrupted(true);
          throw Error(binary.error || 'The speech engine could not be installed.');
        }
        state = await desktopBridge.getWhisperStatus();
      }
      if (request !== setupRequestRef.current) return;
      if (!state.model || forceReinstall) {
        setWhisperSetupStage(forceReinstall ? 'Re-verifying English speech model…' : 'Downloading and verifying the English speech model…');
        const model = forceReinstall
          ? await desktopBridge.downloadWhisperModel({ forceReinstall: true })
          : await desktopBridge.downloadWhisperModel();
        if (request !== setupRequestRef.current) return;
        if (!model.success) {
          if (model.corrupted) setWhisperCorrupted(true);
          throw Error(model.error || 'The speech model could not be installed.');
        }
      }
      if (request !== setupRequestRef.current) return;
      const installed = await desktopBridge.getWhisperStatus();
      setWhisperStatus(installed);
      if (!installed.configured) throw Error('Both Whisper components were installed, but local speech is not ready.');
      setWhisperSetupStage('Verifying Whisper runtime…');
      const runtime = await desktopBridge.verifyWhisperRuntime();
      if (request !== setupRequestRef.current) return;
      if (!runtime.verified) {
        setWhisperCorrupted(true);
        setWhisperRuntimeCheck({ verified: false, message: runtime.error || 'Whisper runtime check failed.' });
        throw Error(runtime.error || 'Whisper components installed cleanly, but whisper-cli.exe failed runtime verification.');
      }
      setWhisperRuntimeCheck({
        verified: true,
        message: `Verified ${runtime.arch || 'CPU'} runtime (${runtime.executable || 'whisper-cli.exe'}).`
      });
      setWhisperSetupStage('Offline Whisper is verified and ready.');
      onUpdateSettings({voice:{...settings.voice,recognitionEngine:'whisper'}});
    } catch (error) {
      if (request === setupRequestRef.current) {
        const message = error instanceof Error ? error.message : 'Offline Whisper setup could not be completed.';
        if (/verification|checksum|corrupt|invalid/i.test(message)) setWhisperCorrupted(true);
        setWhisperSetupError(message);
        setWhisperStatus(await desktopBridge.getWhisperStatus().catch(() => null));
      }
    } finally {
      if (request === setupRequestRef.current) setInstallingOfflineWhisper(false);
    }
  };

  const cancelOfflineWhisperSetup = async () => {
    ++setupRequestRef.current;
    setWhisperSetupStage('Setup cancelled. Partial downloads will be discarded.');
    await Promise.all([
      desktopBridge.cancelWhisperBinaryInstall(),
      desktopBridge.cancelWhisperModelDownload()
    ]);
    setInstallingOfflineWhisper(false);
    setWhisperStatus(await desktopBridge.getWhisperStatus().catch(() => null));
  };

  const downloadRecommendedSpeechModel = async (modelId?: 'base.en-q5_1' | 'base-q5_1' | 'small-q5_1') => {
    if (downloadingWhisper || installingOfflineWhisper) return;
    setDownloadingWhisper(true);
    setWhisperSetupError('');
    setWhisperDownloadPercent(0);
    try {
      const result = await desktopBridge.downloadWhisperModel(modelId ? { modelId } : undefined);
      if (!result.success) setWhisperSetupError(result.error || 'Speech model could not be downloaded.');
      setWhisperStatus(await desktopBridge.getWhisperStatus());
    } catch(error) {
      setWhisperSetupError(error instanceof Error ? error.message : 'Speech model download failed.');
    } finally {
      setDownloadingWhisper(false);
    }
  };

  const selectWhisperSpeechModel = async (modelId: 'base.en-q5_1' | 'base-q5_1' | 'small-q5_1') => {
    if (downloadingWhisper || installingOfflineWhisper) return;
    setWhisperSetupError('');
    const result = await desktopBridge.selectWhisperModel(modelId);
    if (!result.success) {
      setWhisperSetupError(result.error || 'Could not switch Whisper model.');
    }
    setWhisperStatus(await desktopBridge.getWhisperStatus().catch(() => null));
  };

  const cancelRecommendedSpeechModel = async () => {
    const result=await desktopBridge.cancelWhisperModelDownload();
    if (!result.success) setWhisperSetupError('Could not cancel the speech model download.');
  };

  useEffect(() => {
    let mounted = true;
    void dashboardRuntimeCache.getWhisperStatus(false).then(status => {
      if (mounted) setWhisperStatus(status);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (isActive) return;
    micRequestRef.current++;
    if (micIntervalRef.current) clearInterval(micIntervalRef.current);
    micIntervalRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    if (micAudioCtxRef.current) void micAudioCtxRef.current.close().catch(() => {});
    micAudioCtxRef.current = null;
    setTestingMic(false);
    setMicLevel(0);
    setTestingVoice(false);
    speechService.stopSpeaking();
  }, [isActive]);

  const chooseWhisperFile = async (kind: 'binary' | 'model') => {
    if (choosingWhisper) return;
    setChoosingWhisper(true);
    setWhisperSetupError('');
    try {
      const result = await desktopBridge.chooseWhisperFile(kind);
      if (!result.success && !result.cancelled) setWhisperSetupError(result.error || 'Could not select this speech file.');
      setWhisperStatus(await desktopBridge.getWhisperStatus());
    } catch (error) {
      setWhisperSetupError(error instanceof Error ? error.message : 'Whisper file setup failed.');
    } finally {
      setChoosingWhisper(false);
    }
  };

  useEffect(() => {
    const loadVoices = () => {
      const v = speechService.getAvailableVoices();
      setAvailableVoices(v);
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }
    void dashboardRuntimeCache.getMicrophones(false).then((audioInputs) => {
      setMicrophones(audioInputs.map((d, idx) => ({
        deviceId: d.deviceId || 'default',
        label: d.label || `Microphone ${idx + 1}`
      })));
    }).catch(() => {});

    return () => {
      micRequestRef.current++;
      if (micIntervalRef.current) clearInterval(micIntervalRef.current);
      if (micStreamRef.current) micStreamRef.current.getTracks().forEach((t) => t.stop());
      if (micAudioCtxRef.current) void micAudioCtxRef.current.close().catch(() => {});
      if ('speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      }
      speechService.stopSpeaking();
      speechService.stopListening();
    };
  }, []);

  const handleToggleTestMic = async () => {
    const request = ++micRequestRef.current;
    if (testingMic) {
      if (micIntervalRef.current) clearInterval(micIntervalRef.current);
      micIntervalRef.current = null;
      micStreamRef.current?.getTracks().forEach(track => track.stop());
      micStreamRef.current = null;
      if (micAudioCtxRef.current) void micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
      setTestingMic(false);
      setMicLevel(0);
      return;
    }

    setMicError(null);
    setTestingMic(true); // Permit cancellation while the browser asks permission.
    let stream: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not provide microphone access.');
      }
      stream = await navigator.mediaDevices.getUserMedia({audio:true});
      if (request !== micRequestRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      micStreamRef.current = stream;
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) throw new Error('Audio level monitoring is unavailable in this browser.');
      const audioCtx = new Ctx() as AudioContext;
      micAudioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      micIntervalRef.current = setInterval(() => {
        if (request !== micRequestRef.current) return;
        analyser.getByteFrequencyData(data);
        const average = data.reduce((sum,value)=>sum+value,0)/data.length;
        setMicLevel(Math.min(100, Math.max(0, Math.round(average * 1.2))));
      },80);
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      if (request === micRequestRef.current) {
        setTestingMic(false);
        setMicLevel(0);
        setMicError(error instanceof Error ? error.message : 'Could not access your microphone.');
      }
      if (micAudioCtxRef.current) void micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
      micStreamRef.current = null;
    }
  };

  const handleRecognitionTest = () => {
    if (testingRecognition) {
      speechService.stopListening();
      setTestingRecognition(false);
      setRecognitionFeedback('Recognition test stopped.');
      return;
    }
    setTestingRecognition(true);
    setRecognitionAlternatives([]);
    setRecognitionFeedback('Listening for a short phrase…');
    void speechService.startListening(
      interim => setRecognitionFeedback(interim),
      (text, details) => {
        setTestingRecognition(false);
        const language = details?.language ? ' (' + details.language + ')' : '';
        const confidence = typeof details?.confidence === 'number'
          ? ' · confidence ' + Math.round(details.confidence * 100) + '%'
          : '';
        setRecognitionFeedback('Recognized' + language + ': "' + text + '"' + confidence);
        setRecognitionAlternatives(details?.alternatives?.slice(0, 3) || []);
      },
      error => {
        setTestingRecognition(false);
        setRecognitionFeedback(error);
      },
      undefined,
      () => {
        setTestingRecognition(false);
        setRecognitionFeedback('No words recognized. Check your microphone or Windows speech language pack.');
      },
      settings.voice.recognitionLanguage || 'en-IN',
      settings.overlay.soundEffects,
      settings.voice.recognitionEngine === 'whisper' ? 'whisper' : settings.voice.recognitionEngine === 'windows' ? 'windows' : 'auto',
      { deviceId: settings.voice.microphoneDeviceId, pauseToleranceMs: settings.voice.naturalPauseToleranceMs }
    );
  };

  const handleTestVoice = () => {
    setTestingVoice(true);
    speechService.speak(
      `Hello! I am ${settings.characterName}, your personal Windows 11 AI desktop companion. My voice is ready and sounding great!`,
      {
        voiceName: settings.voice.ttsVoice,
        rate: settings.voice.ttsRate,
        pitch: settings.voice.ttsPitch,
        volume: settings.voice.ttsVolume,
        muted: false,
        characterId: settings.characterId,
        onEnd: () => setTestingVoice(false)
      }
    );
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="Voice Settings"
        description="Configure offline speech recognition, microphone preferences, and spoken replies."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Input: Speech-to-Text */}
        <SectionCard title="Speech Input" icon={<Mic className="w-4 h-4" />} bodyClassName="space-y-4">
          <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)]">
            <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Better hearing with Gemini</span>
                <span className="block text-xs text-[var(--studio-muted)]">Sends each mic recording to Google using your saved Gemini key (add it in Intelligence). Free-tier audio may be used by Google; charges may apply. Falls back to this PC if it fails.</span>
              </span>
              <input
                type="checkbox"
                aria-label="Better hearing with Gemini"
                checked={settings.voice.cloudTranscription === true}
                onChange={(e) => onUpdateSettings({ voice: { ...settings.voice, cloudTranscription: e.target.checked } })}
                className="h-4 w-4 accent-[var(--studio-accent)]"
              />
            </label>
            <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Listen for "Hey Companio"</span>
                <span className="block text-xs text-[var(--studio-muted)]">Keeps the microphone on. Speech is checked on this PC with offline Whisper and not saved.</span>
              </span>
              <input
                id="companio-hey-companio"
                type="checkbox"
                checked={settings.voice.heyCompanio === true}
                onChange={(e) => onUpdateSettings({
                  voice: { ...settings.voice, heyCompanio: e.target.checked }
                })}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Auto-start listening</span>
                <span className="block text-xs text-[var(--studio-muted)]">Start listening right after opening Companio.</span>
              </span>
              <input
                type="checkbox"
                checked={settings.voice.wakePhraseEnabled}
                onChange={(e) => onUpdateSettings({
                  voice: { ...settings.voice, wakePhraseEnabled: e.target.checked }
                })}
                className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Continuous voice conversation</span>
                <span className="block text-xs text-[var(--studio-muted)]">Listen automatically after speaking a reply until stopped.</span>
              </span>
              <input
                id="companio-continuous-voice"
                type="checkbox"
                checked={settings.voice.continuousConversation === true}
                onChange={(e) => onUpdateSettings({
                  voice: { ...settings.voice, continuousConversation: e.target.checked }
                })}
                className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--studio-accent)]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer">
              <span>
                <span className="block text-sm font-medium text-[var(--studio-ink)]">Hands-free basic commands</span>
                <span className="block text-xs text-[var(--studio-muted)]">Auto-run simple app launches &amp; chat; risky actions still ask.</span>
              </span>
              <input
                id="companio-voice-auto-send"
                type="checkbox"
                checked={settings.voice.autoSendSafeSpeech === true}
                onChange={event => onUpdateSettings({
                  voice: { ...settings.voice, autoSendSafeSpeech: event.target.checked }
                })}
                className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--studio-accent)]"
              />
            </label>
          </div>

          {/* Speech Recognition Engine */}
          <div className="space-y-3 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3.5">
            <label htmlFor="companio-speech-engine" className="block text-xs font-semibold text-[var(--studio-ink)]">
              Recognition engine
            </label>
            <select
              id="companio-speech-engine"
              value={settings.voice.recognitionEngine || 'auto'}
              onChange={event => onUpdateSettings({
                voice: { ...settings.voice, recognitionEngine: event.target.value as 'auto' | 'windows' | 'whisper', recognitionEngineExplicit: true }
              })}
              className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-1.5 text-xs text-[var(--studio-ink)]"
            >
              <option value="auto">Automatic — offline Whisper when installed, else Windows</option>
              <option value="windows">Windows dictation — no extra download</option>
              <option value="whisper">Local Whisper — offline on-device transcription</option>
            </select>

            {(settings.voice.recognitionEngine === 'whisper' || settings.voice.recognitionEngine === 'auto' || !settings.voice.recognitionEngine) && (
              <div className="space-y-2.5 text-xs text-[var(--studio-muted)] pt-1">
                <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--studio-ink)]">
                      Offline Whisper setup ({(whisperStatus?.arch || 'win32').toUpperCase()})
                    </p>
                    <span className={`text-[11px] font-medium ${whisperStatus?.configured ? 'text-[var(--studio-success)]' : 'text-[var(--studio-muted)]'}`}>
                      {whisperStatus?.executable ? whisperStatus.executable : 'Engine missing'} · {whisperStatus?.model ? whisperStatus.model : 'Model missing'}
                      {whisperStatus?.model ? (whisperStatus.multilingual ? ' · Multilingual' : ' · English') : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <ActionButton
                      variant="primary"
                      size="sm"
                      disabled={installingOfflineWhisper || choosingWhisper || downloadingWhisper || !isNativeDesktop() || Boolean(whisperStatus?.configured)}
                      onClick={() => void installOfflineWhisper(false)}
                    >
                      {whisperStatus?.configured ? 'Offline Whisper ready' : installingOfflineWhisper ? 'Setting up Whisper…' : 'Set up offline Whisper'}
                    </ActionButton>
                    {whisperStatus?.configured && !installingOfflineWhisper && (
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        disabled={verifyingWhisperRuntime || !isNativeDesktop()}
                        onClick={() => void verifyOfflineWhisperRuntime()}
                      >
                        {verifyingWhisperRuntime ? 'Verifying…' : 'Verify runtime'}
                      </ActionButton>
                    )}
                    {(whisperCorrupted || whisperStatus?.configured) && !installingOfflineWhisper && (
                      <ActionButton
                        variant="ghost"
                        size="sm"
                        disabled={choosingWhisper || downloadingWhisper || !isNativeDesktop()}
                        onClick={() => void installOfflineWhisper(true)}
                      >
                        {whisperCorrupted ? 'Repair offline Whisper' : 'Reinstall'}
                      </ActionButton>
                    )}
                    {installingOfflineWhisper && (
                      <ActionButton variant="danger" size="sm" onClick={() => void cancelOfflineWhisperSetup()}>
                        Cancel setup
                      </ActionButton>
                    )}
                  </div>

                  <details className="pt-1 border-t border-[var(--studio-border)]" open={settings.voice.recognitionEngine === 'whisper'}>
                    <summary className="cursor-pointer text-[11px] font-medium text-[var(--studio-ink)]">
                      Multilingual models &amp; custom files
                    </summary>
                    <div className="mt-2 space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {(whisperStatus?.models || [
                          { id: 'base.en-q5_1', label: 'English Base (57 MB)', multilingual: false, file: 'ggml-base.en-q5_1.bin', installed: whisperStatus?.model === 'ggml-base.en-q5_1.bin' },
                          { id: 'base-q5_1', label: 'Multilingual Base (57 MB)', multilingual: true, file: 'ggml-base-q5_1.bin', installed: whisperStatus?.model === 'ggml-base-q5_1.bin' },
                          { id: 'small-q5_1', label: 'Multilingual Small (181 MB)', multilingual: true, file: 'ggml-small-q5_1.bin', installed: whisperStatus?.model === 'ggml-small-q5_1.bin' }
                        ]).map((m) => {
                          const isActive = whisperStatus?.model === m.file;
                          const typedId = m.id as 'base.en-q5_1' | 'base-q5_1' | 'small-q5_1';
                          return (
                            <button
                              key={m.id}
                              type="button"
                              disabled={downloadingWhisper || installingOfflineWhisper || !isNativeDesktop() || isActive}
                              onClick={() => m.installed ? void selectWhisperSpeechModel(typedId) : void downloadRecommendedSpeechModel(typedId)}
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                isActive
                                  ? 'border-[var(--studio-accent)] bg-[var(--studio-accent)] text-white'
                                  : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-ink)] hover:border-[var(--studio-border-strong)]'
                              } disabled:opacity-60`}
                            >
                              {isActive ? `${m.label} · Active` : m.installed ? `Use ${m.label}` : `Install ${m.label}`}
                            </button>
                          );
                        })}
                      </div>

                      {settings.voice.recognitionEngine === 'whisper' && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <ActionButton
                            variant="secondary"
                            size="sm"
                            disabled={downloadingWhisper || installingOfflineWhisper || choosingWhisper || !isNativeDesktop() || Boolean(whisperStatus?.model)}
                            onClick={() => void downloadRecommendedSpeechModel()}
                          >
                            {whisperStatus?.model ? 'Model selected' : downloadingWhisper ? 'Downloading…' : 'Download English base'}
                          </ActionButton>
                          {downloadingWhisper && (
                            <ActionButton variant="danger" size="sm" onClick={() => void cancelRecommendedSpeechModel()}>
                              Cancel
                            </ActionButton>
                          )}
                          <ActionButton variant="secondary" size="sm" disabled={choosingWhisper || downloadingWhisper || installingOfflineWhisper || !isNativeDesktop()} onClick={() => void chooseWhisperFile('binary')}>
                            Choose whisper-cli.exe
                          </ActionButton>
                          <ActionButton variant="secondary" size="sm" disabled={choosingWhisper || downloadingWhisper || installingOfflineWhisper || !isNativeDesktop()} onClick={() => void chooseWhisperFile('model')}>
                            Choose speech model
                          </ActionButton>
                        </div>
                      )}
                    </div>
                  </details>

                  {whisperSetupStage && <p role="status" aria-live="polite" className="text-[11px] text-[var(--studio-ink)]">{whisperSetupStage}</p>}
                  {whisperRuntimeCheck && (
                    <p role="status" className={`text-[11px] font-medium ${whisperRuntimeCheck.verified ? 'text-[var(--studio-success)]' : 'text-[var(--studio-vermilion)]'}`}>
                      {whisperRuntimeCheck.message}
                    </p>
                  )}
                  {installingOfflineWhisper && (
                    <div className="space-y-1" aria-label="Offline Whisper setup progress">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-surface-3)]">
                        <div className="h-full bg-[var(--studio-accent)] transition-[width] duration-200"
                          style={{ width: ((whisperDownloadPercent ?? whisperBinaryPercent) ?? 0) + '%' }} />
                      </div>
                      <span className="text-[11px]">
                        {whisperDownloadPercent !== null ? 'Model' : 'Engine'} download: {whisperDownloadPercent ?? whisperBinaryPercent ?? 0}%
                        {whisperProgressBytes && whisperProgressBytes.total > 0
                          ? ` (${(whisperProgressBytes.received / 1048576).toFixed(1)} / ${(whisperProgressBytes.total / 1048576).toFixed(1)} MB)`
                          : ''}
                      </span>
                    </div>
                  )}
                  {downloadingWhisper && (
                    <div role="status" className="space-y-1">
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--studio-surface-3)]">
                        <div className="h-full bg-[var(--studio-accent)] transition-[width] duration-200" style={{ width: (whisperDownloadPercent || 0) + '%' }} />
                      </div>
                      <p className="text-[11px]">Downloading and verifying model — {whisperDownloadPercent ?? 0}%</p>
                    </div>
                  )}
                  {whisperSetupError && <p role="alert" className="text-[11px] text-[var(--studio-vermilion)]">{whisperSetupError}</p>}
                </div>
              </div>
            )}
          </div>

          {/* Language, Pause & Mic */}
          <div className="space-y-3">
            <div>
              <label htmlFor="companio-recognition-language" className="block text-xs font-semibold text-[var(--studio-ink)] mb-1">
                Recognition language
              </label>
              <select
                id="companio-recognition-language"
                value={settings.voice.recognitionLanguage || 'en-IN'}
                onChange={(event) => onUpdateSettings({
                  voice: {
                    ...settings.voice,
                    recognitionLanguage: event.target.value as SupportedRecognitionLocale
                  }
                })}
                className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-1.5 text-xs text-[var(--studio-ink)]"
              >
                {RECOGNITION_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>{opt.label}</option>
                ))}
              </select>
              {(() => {
                const selectedOpt = RECOGNITION_LANGUAGE_OPTIONS.find((o) => o.code === (settings.voice.recognitionLanguage || 'en-IN'));
                const needsMulti = selectedOpt?.requiresMultilingualWhisper && whisperStatus?.configured && !whisperStatus?.multilingual;
                return (
                  <p className={`mt-1 text-[11px] leading-relaxed ${needsMulti ? 'text-[var(--studio-warning)] font-medium' : 'text-[var(--studio-muted)]'}`}>
                    {needsMulti
                      ? 'Active Whisper model is English-only. Install Multilingual Base above for Hindi, Tamil, or auto-detection.'
                      : selectedOpt?.notes}
                  </p>
                );
              })()}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="companio-vad-pause" className="block text-xs font-semibold text-[var(--studio-ink)] mb-1">
                  Pause tolerance
                </label>
                <select
                  id="companio-vad-pause"
                  value={String(settings.voice.naturalPauseToleranceMs ?? 1400)}
                  onChange={(e) => onUpdateSettings({
                    voice: { ...settings.voice, naturalPauseToleranceMs: Number(e.target.value) }
                  })}
                  className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-1.5 text-xs text-[var(--studio-ink)]"
                >
                  <option value="1000">Quick (1s gap)</option>
                  <option value="1400">Balanced (1.4s gap)</option>
                  <option value="2500">Patient (2.5s gap)</option>
                </select>
              </div>
              <div>
                <label htmlFor="companio-mic-device" className="block text-xs font-semibold text-[var(--studio-ink)] mb-1">
                  Microphone input
                </label>
                <select
                  id="companio-mic-device"
                  value={settings.voice.microphoneDeviceId || 'default'}
                  onChange={(e) => onUpdateSettings({
                    voice: { ...settings.voice, microphoneDeviceId: e.target.value }
                  })}
                  className="w-full rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-1.5 text-xs text-[var(--studio-ink)]"
                >
                  <option value="default">Windows Default Microphone</option>
                  {microphones
                    .filter((m) => m.deviceId && m.deviceId !== 'default')
                    .map((m) => (
                      <option key={m.deviceId} value={m.deviceId}>{m.label}</option>
                    ))}
                </select>
              </div>
            </div>
          </div>

          <div className="divide-y divide-[var(--studio-border)] rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)]">
            <div className="p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[var(--studio-ink)]">Test Speech Recognition</p>
                  <p className="text-[11px] text-[var(--studio-muted)]">Hold <span className="font-mono">{settings.activationShortcut}</span> to talk, tap it to open or close</p>
                </div>
                <ActionButton variant="secondary" size="sm" onClick={handleRecognitionTest}>
                  {testingRecognition ? 'Stop' : 'Try Dictation'}
                </ActionButton>
              </div>
              <p role="status" aria-live="polite" className="text-xs text-[var(--studio-muted)] break-words">
                {recognitionFeedback || 'Speak a short command such as “Open YouTube”. Nothing executes during test.'}
              </p>
              {recognitionAlternatives.length > 0 && (
                <p className="text-[11px] text-[var(--studio-muted-2)]">Alternatives: {recognitionAlternatives.join(' · ')}</p>
              )}
            </div>

            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--studio-ink)]">Live Microphone Level</span>
                <ActionButton variant={testingMic ? 'danger' : 'secondary'} size="sm" onClick={handleToggleTestMic}>
                  {testingMic ? 'Stop Mic Test' : 'Test Mic'}
                </ActionButton>
              </div>
              {micError && <p role="alert" className="text-xs text-[var(--studio-vermilion)]">{micError}</p>}
              {testingMic && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--studio-muted)] font-mono">
                    <span>Level</span>
                    <span>{micLevel}%</span>
                  </div>
                  <div className="w-full h-2 bg-[var(--studio-surface-3)] rounded-full overflow-hidden">
                    <div className="h-full bg-[var(--studio-accent)] transition-all duration-75" style={{ width: `${micLevel}%` }} />
                  </div>
                </div>
              )}
            </div>
          </div>
        </SectionCard>

        {/* Output: Text-To-Speech Synthesis */}
        <SectionCard title="Spoken Replies" icon={<Volume2 className="w-4 h-4" />} bodyClassName="space-y-4">
          <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3.5 py-2.5 cursor-pointer">
            <span>
              <span className="block text-sm font-medium text-[var(--studio-ink)]">Enable Spoken Replies</span>
              <span className="block text-xs text-[var(--studio-muted)]">Speak responses aloud using the active companion voice.</span>
            </span>
            <input
              type="checkbox"
              checked={!settings.voice.muted}
              onChange={(e) => onUpdateSettings({
                voice: { ...settings.voice, muted: !e.target.checked }
              })}
              className="w-4 h-4 accent-[var(--studio-accent)] cursor-pointer shrink-0"
            />
          </label>

          <div className="rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--studio-ink)]">
                Voice profile · {settings.characterName || 'Companion'}
              </span>
              <span className="text-[11px] text-[var(--studio-muted)] capitalize">{settings.characterId}</span>
            </div>
            <p className="text-[11px] text-[var(--studio-muted)] leading-relaxed">
              {describeInstalledTtsCoverage(availableVoices).summary}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {CHARACTER_VOICE_PREVIEWS.map((charPreview) => (
                <button
                  key={charPreview.id}
                  type="button"
                  onClick={() => {
                    setPreviewCharId(charPreview.id);
                    speechService.speak(charPreview.sample, {
                      rate: settings.voice.ttsRate,
                      pitch: settings.voice.ttsPitch,
                      volume: settings.voice.ttsVolume,
                      muted: false,
                      characterId: charPreview.id,
                      onEnd: () => setPreviewCharId((prev) => prev === charPreview.id ? null : prev)
                    });
                  }}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    previewCharId === charPreview.id
                      ? 'border-[var(--studio-accent)] bg-[var(--studio-accent)] text-white'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-ink)] hover:border-[var(--studio-border-strong)]'
                  }`}
                >
                  Preview {charPreview.name}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--studio-ink)] mb-1">
              Voice (pitch changes apply to Windows voices only)
            </label>
            <select
              value={settings.voice.ttsVoice}
              onChange={(e) => onUpdateSettings({
                voice: { ...settings.voice, ttsVoice: e.target.value }
              })}
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--studio-surface-2)] border border-[var(--studio-border)] text-[var(--studio-ink)] text-xs"
            >
              <option value="">Joe, built-in natural voice (Recommended)</option>
              {availableVoices
                .filter((v) => v.lang.startsWith('en'))
                .map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
            </select>
          </div>

          <ActionButton variant="primary" onClick={handleTestVoice} disabled={testingVoice} className="w-full">
            <Play className={`w-3.5 h-3.5 fill-current ${testingVoice ? 'animate-spin' : ''}`} />
            <span>{testingVoice ? 'Speaking...' : 'Test Voice Audio'}</span>
          </ActionButton>
        </SectionCard>
      </div>
    </div>
  );
};
