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
import { Mic, Volume2, Play, Sparkles } from 'lucide-react';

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
      settings.voice.recognitionEngine === 'whisper' ? 'whisper' : settings.voice.recognitionEngine === 'windows' ? 'windows' : 'auto'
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
    <div className="space-y-5">
      <div className="border-b border-[var(--studio-border)] pb-4">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-[var(--studio-ink)]">Voice Settings</h2>
        <p className="mt-1 text-sm text-[var(--studio-muted)]">
          Configure offline speech recognition, microphone preferences, and companion voice synthesis.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Input: Microphone & Wake Word */}
        <div className="acrylic-card rounded-2xl p-6 space-y-5 border border-slate-200 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Mic className="w-4 h-4 text-zinc-800" />
            <span>Voice Input (Speech-to-Text)</span>
          </h3>

          {/* Wake Word Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <p className="text-sm font-bold text-slate-800">Auto-start listening after activation</p>
              <p className="text-xs text-slate-500">Starts the microphone after activating Companio. Continuous wake-word detection is not available.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.voice.wakePhraseEnabled}
              onChange={(e) => onUpdateSettings({
                voice: { ...settings.voice, wakePhraseEnabled: e.target.checked }
              })}
              className="w-5 h-5 accent-zinc-900 rounded cursor-pointer"
            />
          </div>

          {/* Continuous conversational mode (explicit opt-in) */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div>
              <label htmlFor="companio-continuous-voice" className="text-sm font-bold text-slate-800">
                Continuous voice conversation (hands-free turns)
              </label>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                After you press the mic to start talking, Companio speaks streamed sentences aloud and automatically listens for your follow-up until you stop or pause cleanly. Never listens silently in the background.
              </p>
            </div>
            <input
              id="companio-continuous-voice"
              type="checkbox"
              checked={settings.voice.continuousConversation === true}
              onChange={(e) => onUpdateSettings({
                voice: { ...settings.voice, continuousConversation: e.target.checked }
              })}
              className="h-5 w-5 shrink-0 cursor-pointer accent-zinc-900"
            />
          </div>

          {/* Hands-free is restricted to exact known reversible commands. */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div>
              <label htmlFor="companio-voice-auto-send" className="text-sm font-bold text-slate-800">Hands-free basic commands</label>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Automatically send simple named app launches, local screenshots and conversation.
                Unknown websites, searches and risky actions always require transcript review.
              </p>
            </div>
            <input id="companio-voice-auto-send" type="checkbox"
              checked={settings.voice.autoSendSafeSpeech === true}
              onChange={event => onUpdateSettings({
                voice: { ...settings.voice, autoSendSafeSpeech: event.target.checked }
              })}
              className="h-5 w-5 shrink-0 cursor-pointer accent-zinc-900" />
          </div>

          {/* Local Whisper is optional, explicit, private and uses no API credentials. */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
            <label htmlFor="companio-speech-engine" className="block text-xs font-bold uppercase tracking-wider text-slate-700">
              Speech recognition engine
            </label>
            <select
              id="companio-speech-engine"
              value={settings.voice.recognitionEngine || 'auto'}
              onChange={event => onUpdateSettings({
                voice: {...settings.voice,recognitionEngine:event.target.value as 'auto' | 'windows' | 'whisper', recognitionEngineExplicit: true}
              })}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
            >
              <option value="auto">Automatic — bundled offline voice when available</option>
              <option value="windows">Windows dictation — no extra download</option>
              <option value="whisper">Local Whisper — optional offline mode</option>
            </select>
            {(settings.voice.recognitionEngine === 'whisper' || settings.voice.recognitionEngine === 'auto' || !settings.voice.recognitionEngine) && (
              <div className="space-y-2 text-xs text-slate-600">
                <p>Whisper transcribes speech on your computer without an API key. Automatic mode prefers verified local Whisper once set up, or falls back to Windows dictation.</p>
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-800">Offline Whisper setup ({(whisperStatus?.arch || 'win32').toUpperCase()})</p>
                    <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                      <span className={`rounded-full px-2 py-0.5 ${whisperStatus?.executable ? 'bg-zinc-200/90 text-zinc-900' : 'bg-zinc-100 text-zinc-600'}`}>
                        {whisperStatus?.executable ? `Engine: ${whisperStatus.executable}` : 'Engine missing'}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 ${whisperStatus?.model ? 'bg-zinc-200/90 text-zinc-900' : 'bg-zinc-100 text-zinc-600'}`}>
                        {whisperStatus?.model ? `Model: ${whisperStatus.model}` : 'Model missing'}
                      </span>
                      {whisperStatus?.model && (
                        <span className={`rounded-full px-2 py-0.5 ${whisperStatus.multilingual ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-700'}`}>
                          {whisperStatus.multilingual ? 'Multilingual' : 'English-only'}
                        </span>
                      )}
                      {whisperRuntimeCheck && (
                        <span className={`rounded-full px-2 py-0.5 ${whisperRuntimeCheck.verified ? 'bg-zinc-900 text-white' : 'bg-rose-100 text-rose-800'}`}>
                          {whisperRuntimeCheck.verified ? 'Runtime verified' : 'Check failed'}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-600">
                    One-click setup downloads the official Windows {whisperStatus?.arch === 'arm64' ? 'ARM64 ' : ''}CPU engine (~4.4 MB) and English base model (~59.7 MB) with SHA-256 verification before installing. No admin access needed.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={installingOfflineWhisper || choosingWhisper || downloadingWhisper || !isNativeDesktop() || Boolean(whisperStatus?.configured)}
                      onClick={() => void installOfflineWhisper(false)}
                      className="rounded-lg bg-zinc-900 px-3 py-2 font-semibold text-white hover:bg-zinc-800 disabled:opacity-50">
                      {whisperStatus?.configured ? 'Offline Whisper ready' : installingOfflineWhisper ? 'Setting up Whisper…' : 'Set up offline Whisper'}
                    </button>
                    {whisperStatus?.configured && !installingOfflineWhisper && (
                      <button type="button" disabled={verifyingWhisperRuntime || !isNativeDesktop()}
                        onClick={() => void verifyOfflineWhisperRuntime()}
                        className="rounded-lg border border-zinc-300 bg-white px-3 py-2 font-semibold text-zinc-900 hover:bg-zinc-100 disabled:opacity-50">
                        {verifyingWhisperRuntime ? 'Verifying…' : 'Verify runtime'}
                      </button>
                    )}
                    {(whisperCorrupted || whisperStatus?.configured) && !installingOfflineWhisper && (
                      <button type="button" disabled={choosingWhisper || downloadingWhisper || !isNativeDesktop()}
                        onClick={() => void installOfflineWhisper(true)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                        {whisperCorrupted ? 'Repair offline Whisper' : 'Reinstall'}
                      </button>
                    )}
                    {installingOfflineWhisper && (
                      <button type="button" onClick={() => void cancelOfflineWhisperSetup()}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100">
                        Cancel setup
                      </button>
                    )}
                  </div>
                  {/* Multilingual Whisper model options (English Base bundled, Multilingual Base 57 MB, Small 181 MB) */}
                  <div className="pt-1 border-t border-zinc-200/80 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-700">Speech models (English, Hindi &amp; Tamil):</p>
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
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                              isActive
                                ? 'border-zinc-900 bg-zinc-900 text-white'
                                : m.installed
                                  ? 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100'
                                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100'
                            } disabled:opacity-60`}
                          >
                            {isActive ? `${m.label} · Active` : m.installed ? `Use ${m.label}` : `Install ${m.label}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {whisperSetupStage && <p role="status" aria-live="polite" className="text-slate-700">{whisperSetupStage}</p>}
                  {whisperRuntimeCheck && (
                    <p role="status" className={`text-[11px] font-medium ${whisperRuntimeCheck.verified ? 'text-zinc-900' : 'text-rose-700'}`}>
                      {whisperRuntimeCheck.message}
                    </p>
                  )}
                  {installingOfflineWhisper && (
                    <div className="space-y-1" aria-label="Offline Whisper setup progress">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                        <div className="h-full bg-zinc-900 transition-[width] duration-200"
                          style={{width:((whisperDownloadPercent ?? whisperBinaryPercent) ?? 0) + '%'}} />
                      </div>
                      <span className="text-[11px]">
                        {whisperDownloadPercent !== null ? 'Model' : 'Engine'} download: {whisperDownloadPercent ?? whisperBinaryPercent ?? 0}%
                        {whisperProgressBytes && whisperProgressBytes.total > 0
                          ? ` (${(whisperProgressBytes.received / 1048576).toFixed(1)} / ${(whisperProgressBytes.total / 1048576).toFixed(1)} MB)`
                          : ''}
                      </span>
                    </div>
                  )}
                </div>
                {settings.voice.recognitionEngine === 'whisper' && (
                  <>
                <p className="font-semibold text-slate-600">Advanced: use your own whisper.cpp executable or model</p>
                <p>Official sources: <a href="https://github.com/ggml-org/whisper.cpp/releases" target="_blank" rel="noopener noreferrer" className="font-semibold text-zinc-900 underline">whisper.cpp releases</a> and <a href="https://huggingface.co/ggerganov/whisper.cpp/tree/main" target="_blank" rel="noopener noreferrer" className="font-semibold text-zinc-900 underline">GGML speech models</a>. Select a native Windows ARM64 CPU build on Snapdragon devices.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={downloadingWhisper || installingOfflineWhisper || choosingWhisper || !isNativeDesktop() || Boolean(whisperStatus?.model)}
                    onClick={() => void downloadRecommendedSpeechModel()}
                    className="rounded-lg bg-zinc-900 px-3 py-2 font-semibold text-white hover:bg-zinc-800 disabled:opacity-50">
                    {whisperStatus?.model ? 'Speech model selected' : downloadingWhisper ? 'Downloading…' : 'Download English base model only (~60 MB)'}
                  </button>
                  {downloadingWhisper && (
                    <button type="button" onClick={() => void cancelRecommendedSpeechModel()}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50">
                      Cancel download
                    </button>
                  )}
                  <button type="button" disabled={choosingWhisper || downloadingWhisper || installingOfflineWhisper || !isNativeDesktop()} onClick={() => void chooseWhisperFile('binary')}
                    className="rounded-lg border border-zinc-300 bg-zinc-100 px-3 py-2 font-semibold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50">
                    Choose whisper-cli.exe
                  </button>
                  <button type="button" disabled={choosingWhisper || downloadingWhisper || installingOfflineWhisper || !isNativeDesktop()} onClick={() => void chooseWhisperFile('model')}
                    className="rounded-lg border border-zinc-300 bg-zinc-100 px-3 py-2 font-semibold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50">
                    Choose speech model
                  </button>
                </div>
                {downloadingWhisper && (
                  <div role="status" className="space-y-1">
                    <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                      <div className="h-full bg-zinc-900 transition-[width] duration-200" style={{width:(whisperDownloadPercent || 0)+'%'}} />
                    </div>
                    <p>Downloading and verifying model — {whisperDownloadPercent ?? 0}%</p>
                  </div>
                )}
                  </>
                )}
                <p role="status">{whisperStatus?.configured
                  ? 'Ready: ' + whisperStatus.model + ' — audio remains on this device.'
                  : (whisperStatus?.executable ? 'Executable: ' + whisperStatus.executable + '. ' : '') +
                    (whisperStatus?.model ? 'Model: ' + whisperStatus.model + '. ' : '') +
                    (whisperStatus?.message || 'Whisper setup not completed.')}</p>
                {whisperSetupError && <p role="alert" className="text-rose-700">{whisperSetupError}</p>}
                <p>Whisper does not provide a calibrated speech-confidence value here, so spoken commands always remain editable before Send, even with hands-free messages enabled.</p>
              </div>
            )}
          </div>

          {/* Speech recognition language & multilingual model awareness */}
          <div className="space-y-3">
            <div>
              <label htmlFor="companio-recognition-language" className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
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
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800"
              >
                {RECOGNITION_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>{opt.label}</option>
                ))}
              </select>
              {(() => {
                const selectedOpt = RECOGNITION_LANGUAGE_OPTIONS.find((o) => o.code === (settings.voice.recognitionLanguage || 'en-IN'));
                const needsMulti = selectedOpt?.requiresMultilingualWhisper && whisperStatus?.configured && !whisperStatus?.multilingual;
                return (
                  <p className={`mt-1.5 text-xs leading-relaxed ${needsMulti ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>
                    {needsMulti
                      ? 'Active Whisper model is English-only (ggml-base.en-q5_1.bin). Install Multilingual Base (57 MB) above for Hindi, Tamil, or automatic language detection; otherwise speech falls back to English.'
                      : selectedOpt?.notes}
                  </p>
                );
              })()}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="companio-vad-pause" className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Natural pause tolerance
                </label>
                <select
                  id="companio-vad-pause"
                  value={String(settings.voice.naturalPauseToleranceMs ?? 2200)}
                  onChange={(e) => onUpdateSettings({
                    voice: { ...settings.voice, naturalPauseToleranceMs: Number(e.target.value) }
                  })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
                >
                  <option value="1500">Quick (1.5s gap)</option>
                  <option value="2200">Balanced (2.2s gap)</option>
                  <option value="3200">Deliberate (3.2s gap)</option>
                </select>
              </div>
              <div>
                <label htmlFor="companio-mic-device" className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Microphone input
                </label>
                <select
                  id="companio-mic-device"
                  value={settings.voice.microphoneDeviceId || 'default'}
                  onChange={(e) => onUpdateSettings({
                    voice: { ...settings.voice, microphoneDeviceId: e.target.value }
                  })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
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

          {/* Push to Talk Info */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Push-to-Talk Activation
            </label>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              Press <span className="font-mono font-bold text-zinc-900">{settings.activationShortcut}</span> to open the assistant.
              Click its microphone button to speak. Turn on auto-start above if you want the shortcut to start listening immediately.
            </div>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Desktop dictation uses your chosen recognition engine for one request at a time.
            Its transcript is shown for correction before a command runs. Continuous wake-word detection is not available.
            Speech recognition in browser previews may depend on the browser's online speech service.
          </p>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800">Test Speech Recognition</p>
                <p className="text-[11px] text-slate-600">Shows actual transcript, locale and confidence where supported</p>
              </div>
              <button type="button" onClick={handleRecognitionTest}
                className="shrink-0 rounded-lg bg-zinc-900 px-3 py-2 text-xs font-bold text-white hover:bg-zinc-800">
                {testingRecognition ? 'Stop' : 'Try Dictation'}
              </button>
            </div>
            <p role="status" aria-live="polite" className="min-h-5 text-xs text-slate-700 break-words">
              {recognitionFeedback || 'Speak a simple command, such as “Open YouTube”. Nothing will run.'}
            </p>
            {recognitionAlternatives.length > 0 && (
              <div className="text-[11px] text-slate-600">
                <span className="font-semibold">Other possible matches: </span>
                {recognitionAlternatives.join(' · ')}
              </div>
            )}
          </div>

          {/* Test Live Microphone Meter */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">Test Live Microphone</span>
              <button
                type="button"
                onClick={handleToggleTestMic}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                  testingMic
                    ? 'bg-rose-500 text-white shadow-sm'
                    : 'bg-zinc-900 text-white shadow-sm hover:bg-zinc-800'
                }`}
              >
                {testingMic ? 'Stop Mic Test' : 'Test Mic'}
              </button>
            </div>

            {micError && (
              <p role="alert" className="text-xs text-rose-700">{micError}</p>
            )}
            {testingMic && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono">
                  <span>Speak into mic:</span>
                  <span className="font-bold text-zinc-900">{micLevel}%</span>
                </div>
                <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-zinc-800 transition-all duration-75 rounded-full"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Output: Text-To-Speech Synthesis */}
        <div className="acrylic-card rounded-2xl p-6 space-y-5 border border-slate-200 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-zinc-800" />
            <span>Spoken Replies (Text-to-Speech)</span>
          </h3>

          {/* Mute Toggle */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <p className="text-sm font-bold text-slate-800">Enable Audible Spoken Replies</p>
              <p className="text-xs text-slate-500">Speaks replies aloud when completing tasks</p>
            </div>
            <input
              type="checkbox"
              checked={!settings.voice.muted}
              onChange={(e) => onUpdateSettings({
                voice: { ...settings.voice, muted: !e.target.checked }
              })}
              className="w-5 h-5 accent-zinc-900 rounded cursor-pointer"
            />
          </div>

          {/* Character Voice Profile & Windows Voice Coverage */}
          <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-zinc-800" />
                <span>Auto-Matched for {settings.characterName || 'Companion'}</span>
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-zinc-200 text-zinc-900">
                {settings.characterId} profile
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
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
                  className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    previewCharId === charPreview.id
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100'
                  }`}
                >
                  Preview {charPreview.name}
                </button>
              ))}
            </div>
          </div>

          {/* Voice Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Specific Windows System Voice (Optional Override)
            </label>
            <select
              value={settings.voice.ttsVoice}
              onChange={(e) => onUpdateSettings({
                voice: { ...settings.voice, ttsVoice: e.target.value }
              })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-xs font-semibold focus:outline-none focus:border-zinc-700"
            >
              <option value="">Auto-Match Character Profile (Recommended)</option>
              {availableVoices
                .filter((v) => v.lang.startsWith('en'))
                .map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
            </select>
          </div>

          {/* Test Voice Button */}
          <button
            onClick={handleTestVoice}
            disabled={testingVoice}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border border-zinc-300 text-xs font-bold transition-all disabled:opacity-50"
          >
            <Play className={`w-3.5 h-3.5 fill-current ${testingVoice ? 'animate-spin' : ''}`} />
            <span>{testingVoice ? 'Speaking...' : 'Test Voice Audio'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
