// Speech Recognition & Synthesis Service with Audio Chimes
import { desktopBridge, isNativeDesktop } from './desktopBridge';
import { LocalWhisperRecorder } from './whisperRecorder';

export interface CharacterVoiceProfile {
  rate: number;
  pitch: number;
  voiceNameKeywords: string[];
  preferredLangPrefix?: string;
}

export interface SpeakOptions {
  voiceName?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  characterId?: string;
  replyLanguage?: string;
  muted?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
  onAudioLevel?: (level: number) => void;
}

export interface StartListeningOptions {
  pauseToleranceMs?: number;
  /** Send this push-to-talk recording to Gemini for transcription. Opt-in. */
  cloudTranscription?: boolean;
  /** Keep recording through pauses until finishListening() is called. */
  manualStop?: boolean;
  deviceId?: string;
}

export function mapLocaleToWhisperLanguage(locale?: string): 'auto' | 'en' | 'hi' | 'ta' {
  const lower = String(locale || '').toLowerCase();
  if (lower === 'auto') return 'auto';
  if (lower === 'hi' || lower.startsWith('hi-')) return 'hi';
  if (lower === 'ta' || lower.startsWith('ta-')) return 'ta';
  return 'en';
}

export function isLikelyTtsEcho(transcript: string, lastSpokenText: string, elapsedMs: number): boolean {
  if (typeof transcript !== 'string' || typeof lastSpokenText !== 'string') return false;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > 3000) return false;
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\u0b80-\u0bff\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const a = normalize(transcript);
  const b = normalize(lastSpokenText);
  if (a.length === 0 || b.length === 0) return false;
  if (a.join(' ') === b.join(' ')) return true;
  if (a.length < 2) return false;
  let shared = 0;
  for (let i = 0; i < a.length; i++) {
    if (b.includes(a[i])) shared++;
  }
  const overlap = shared / a.length;
  return overlap >= 0.72;
}

// Every pet speaks with the same voice. Per-pet pitch and rate changes made
// the Windows voices sound synthetic.
export function getCharacterVoiceProfile(_characterId: string): CharacterVoiceProfile {
  return { rate: 1.06, pitch: 1.04, voiceNameKeywords: ['Mark', 'Guy', 'David', 'George'] };
}

// Names the speech model commonly writes as ordinary words.
export function fixHeardNames(text: string): string {
  return text
    .replace(/\b(?:chat|chad|jack|jet|chart|chap)[\s-]*g\.?\s*p\.?\s*t\b/gi, 'ChatGPT')
    .replace(/\b(open|launch|and|then)\s+cloud(?=\s+(?:on|in)\s+(?:the\s+)?(?:microsoft\s+|google\s+)?(?:edge|chrome)\b)/gi, '$1 Claude')
    .replace(/\b(open|launch)\s+cloud(?=\s*[.!?]*\s*$)/gi, '$1 Claude');
}

export class SpeechService {
  private recognition: any = null;
  private isListening: boolean = false;
  private audioCtx: AudioContext | null = null;
  private mouthAnimInterval: any = null;
  private micStream: MediaStream | null = null;
  private micInterval: any = null;
  private micAudioCtx: AudioContext | null = null;
  private listenToken = 0;
  private activeSpeechFinish: (() => void) | null = null;
  private whisperCapture: LocalWhisperRecorder | null = null;
  private whisperTranscribing = false;
  private nativeListening = false;
  private isSpeakingNow = false;
  private speechGeneration = 0;
  private speechQueue: { text: string; options: SpeakOptions }[] = [];
  private lastSpokenText = '';
  private lastSpokenEndedAt = 0;

  constructor() {
    this.initRecognition();
  }

  private initRecognition() {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      this.recognition = new SpeechRec();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.lang = 'en-US';
    }
  }

  // One listening session at a time, even when a recognizer returns late.
  // Native Windows speech is explicitly one-shot and does not provide a
  // continuous offline wake-word detector.
  async startListening(
    onInterim: (text: string) => void,
    onFinal: (text: string, details?: { language?: string; confidence?: number; alternatives?: string[]; warning?: string }) => void,
    onError: (err: string) => void,
    onAudioLevel?: (level: number) => void,
    onStop?: () => void,
    recognitionLanguage: 'auto' | 'en-IN' | 'en-US' | 'en-GB' | 'en-AU' | 'hi-IN' | 'ta-IN' = 'en-IN',
    playActivationChime = true,
    engine: 'auto' | 'windows' | 'whisper' = 'windows',
    listenOptions: StartListeningOptions = {}
  ): Promise<void> {
    const interruptedSpeech = this.isSpeakingNow;
    if (interruptedSpeech) {
      this.stopSpeaking();
    }
    this.stopListening();
    const token = ++this.listenToken;
    this.isListening = true;
    const active = () => this.isListening && token === this.listenToken;
    const complete = (
      kind: 'result' | 'silence' | 'error',
      detail?: string,
      metadata?: { language?: string; confidence?: number; alternatives?: string[]; warning?: string }
    ) => {
      if (!active()) return;
      // The recognizer already completed. Do not send a late IPC cancel that
      // could race with the next fast push-to-talk session.
      this.stopListening(false);
      if (kind === 'result' && detail?.trim()) {
        const cleanTranscript = detail.trim();
        const msSinceTts = this.lastSpokenEndedAt > 0 ? Date.now() - this.lastSpokenEndedAt : Number.POSITIVE_INFINITY;
        if (isLikelyTtsEcho(cleanTranscript, this.lastSpokenText, msSinceTts)) {
          onStop?.();
          return;
        }
        onFinal(fixHeardNames(cleanTranscript), metadata);
      } else if (kind === 'error') onError(detail || 'Speech recognition did not start.');
      else onStop?.();
    };

    if (interruptedSpeech) {
      await new Promise<void>((resolve) => setTimeout(resolve, 180));
      if (!active()) return;
    }

    if (playActivationChime) this.playChime('activate');
    onInterim('Preparing microphone…');

    let cachedWhisperStatus: Awaited<ReturnType<typeof desktopBridge.getWhisperStatus>> | null = null;
    let useOfflineWhisper = engine === 'whisper';
    if (isNativeDesktop() && engine === 'auto') {
      // Missing speech assets must not prevent built-in Windows voice from working.
      cachedWhisperStatus = await desktopBridge.getWhisperStatus().catch(() => null);
      if (!active()) return;
      useOfflineWhisper = cachedWhisperStatus?.configured === true && cachedWhisperStatus?.supported === true;
    }

    if (isNativeDesktop() && useOfflineWhisper) {
      let captureForCleanup: LocalWhisperRecorder | null = null;
      try {
        // Fail fast before requesting microphone permission or recording audio.
        const readiness = cachedWhisperStatus || await desktopBridge.getWhisperStatus();
        if (!active()) return;
        if (!readiness.configured || !readiness.supported) {
          complete('error', readiness.message || 'Set up local Whisper in Voice Settings before recording.');
          return;
        }
        if ((recognitionLanguage === 'hi-IN' || recognitionLanguage === 'ta-IN') && readiness.multilingual !== true) {
          complete('error', 'Hindi and Tamil require the Multilingual Base Whisper model. Install it in Voice settings or choose English.');
          return;
        }
        // Own the recorder per request: an older cancelled recording must
        // never clear the recorder belonging to a newer push-to-talk session.
        const capture = new LocalWhisperRecorder();
        captureForCleanup = capture;
        this.whisperCapture = capture;
        if (typeof desktopBridge.warmWhisper === 'function') void desktopBridge.warmWhisper();
        const wav = await capture.capture(onAudioLevel, {
          pauseToleranceMs: listenOptions.pauseToleranceMs,
          manualStop: listenOptions.manualStop,
          deviceId: listenOptions.deviceId,
          onStarted: () => { if (active()) onInterim('Listening…'); }
        });
        if (!active()) return;
        if (this.whisperCapture === capture) this.whisperCapture = null;
        this.whisperTranscribing = true;
        onInterim(listenOptions.cloudTranscription ? 'Transcribing with Gemini…' : 'Transcribing locally with Whisper…');
        const whisperLang = mapLocaleToWhisperLanguage(recognitionLanguage);
        const result = listenOptions.cloudTranscription
          ? await desktopBridge.transcribeWithWhisper(wav, whisperLang, true)
          : whisperLang === 'en'
            ? await desktopBridge.transcribeWithWhisper(wav)
            : await desktopBridge.transcribeWithWhisper(wav, whisperLang);
        if (!active()) return;
        if (result.success && result.text?.trim()) {
          complete('result', result.text, { language: result.language, warning: result.warning });
        } else if (result.silence || result.cancelled) {
          complete('silence');
        } else {
          complete('error', result.error || 'Local Whisper transcription failed.');
        }
      } catch(error) {
        if (error instanceof Error && error.name === 'NoSpeechDetectedError') complete('silence');
        else complete('error', error instanceof Error ? error.message : 'Could not capture microphone audio for Whisper.');
      } finally {
        if (this.whisperCapture === captureForCleanup) this.whisperCapture = null;
      }
      return;
    }

    if (isNativeDesktop()) {
      try {
        if (recognitionLanguage === 'hi-IN' || recognitionLanguage === 'ta-IN') {
          complete('error', 'Windows dictation in Companio supports English. Install Multilingual Base Whisper in Voice settings for Hindi or Tamil.');
          return;
        }
        const nativeLang = recognitionLanguage === 'auto'
          ? 'en-IN'
          : recognitionLanguage;
        this.nativeListening = true;
        onInterim('Listening with Windows dictation…');
        const res = await desktopBridge.startNativeSpeech(9, nativeLang);
        if (!active()) return; // Discard transcripts from cancelled sessions.
        if (res.success && res.text?.trim()) {
          complete('result', res.text, { language: res.language, confidence: res.confidence, alternatives: res.alternatives });
        }
        else if (res.silence || res.cancelled) complete('silence');
        else complete('error', res.error || 'Windows speech recognition was unavailable. Use text input.');
      } catch (error) {
        complete('error', error instanceof Error ? error.message : 'Windows microphone recognition failed.');
      }
      return;
    }

    if (!this.recognition) {
      complete('error', 'Voice recognition is unavailable in this browser. You can type your command.');
      return;
    }
    this.recognition.lang = recognitionLanguage === 'auto' ? 'en-IN' : recognitionLanguage;

    // An audio meter is optional. Never allow a late mic permission response
    // to keep recording after the user has stopped the speech session.
    if (onAudioLevel && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
        if (!active()) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        this.micStream = stream;
        try {
          const Ctx = window.AudioContext || (window as any).webkitAudioContext;
          if (!Ctx) return;
          this.micAudioCtx = new Ctx();
          const source = this.micAudioCtx!.createMediaStreamSource(stream);
          const analyser = this.micAudioCtx!.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          this.micInterval = setInterval(() => {
            if (!active()) return;
            analyser.getByteFrequencyData(data);
            const average = data.reduce((total, value) => total + value, 0) / data.length;
            onAudioLevel(Math.min(1, Math.max(0, (average - 10) / 70)));
          }, 80);
        } catch {
          // Browser speech recognition remains usable without a meter.
        }
      }).catch(() => {});
    }

    this.recognition.onresult = (event: any) => {
      if (!active()) return;
      let interim = '';
      let final = '';
      let confidence: number | undefined;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          final += result[0].transcript;
          const reported = result[0]?.confidence;
          if (typeof reported === 'number' && Number.isFinite(reported) && reported >= 0 && reported <= 1) {
            // Multiple final segments use the least-certain segment.
            confidence = confidence === undefined ? reported : Math.min(confidence, reported);
          }
        } else interim += result[0].transcript;
      }
      if (interim) onInterim(interim);
      if (final.trim()) complete('result', final, { language: recognitionLanguage, confidence });
    };
    this.recognition.onerror = (event: any) => {
      if (!active()) return;
      if (['no-speech', 'aborted'].includes(event.error)) complete('silence');
      else complete('error', 'Microphone recognition failed (' + (event.error || 'unknown') + ').');
    };
    this.recognition.onend = () => complete('silence');
    try {
      this.recognition.start();
    } catch (error) {
      complete('error', error instanceof Error ? error.message : 'Speech recognition could not start.');
    }
  }

  /** Finish without dropping audio. Undefined means the session has already ended or changed. */
  async finishListening(): Promise<boolean | undefined> {
    if (!this.isListening) return undefined;
    const token = this.listenToken;
    if (this.whisperTranscribing) return true;
    if (this.whisperCapture) return this.whisperCapture.finish();
    if (this.nativeListening) {
      let accepted = false;
      try {
        const result = await desktopBridge.finishNativeSpeech();
        accepted = result.success && result.finishing === true;
      } catch { /* A failed IPC must not be presented as successful finalization. */ }
      if (!this.isListening || token !== this.listenToken) return undefined;
      return accepted;
    }
    if (this.recognition && !isNativeDesktop()) {
      try { this.recognition.stop(); return true; } catch { return false; }
    }
    return false;
  }

  stopListening(cancelNative = true): void {
    const wasListening = this.isListening;
    this.listenToken++;
    this.isListening = false;
    this.nativeListening = false;
    this.whisperTranscribing = false;
    if (cancelNative) {
      this.whisperCapture?.cancel();
      this.whisperCapture = null;
    }
    if (cancelNative && wasListening && isNativeDesktop()) {
      void desktopBridge.cancelNativeSpeech().catch(() => {});
    }
    if (this.micInterval) {
      clearInterval(this.micInterval);
      this.micInterval = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach(track => track.stop());
      this.micStream = null;
    }
    if (this.micAudioCtx) {
      void this.micAudioCtx.close().catch(() => {});
      this.micAudioCtx = null;
    }
    if (this.recognition) {
      try { this.recognition.stop(); } catch {}
    }
  }

  private resolveVoice(
    voices: SpeechSynthesisVoice[],
    options: SpeakOptions
  ): SpeechSynthesisVoice | undefined {
    if (options.voiceName) {
      const selected = voices.find(v => v.name === options.voiceName);
      if (selected) return selected;
    }
    const replyPrefix = String(options.replyLanguage || '').toLowerCase();
    if (replyPrefix && !replyPrefix.startsWith('en')) {
      const exactLocale = voices.find(v => v.lang.toLowerCase().startsWith(replyPrefix.split('-')[0]));
      if (exactLocale) return exactLocale;
    }
    const profile = options.characterId ? getCharacterVoiceProfile(options.characterId) : null;
    if (profile) {
      const english = voices.filter(v => v.lang.toLowerCase().startsWith('en'));
      const pool = english.length > 0 ? english : voices;
      return profile.voiceNameKeywords
        .map(keyword => pool.find(v => v.name.toLowerCase().includes(keyword.toLowerCase())))
        .find((v): v is SpeechSynthesisVoice => Boolean(v)) || pool[0];
    }
    return voices.find(v =>
      v.lang.startsWith('en') &&
      (v.name.includes('Jenny') || v.name.includes('Aria') || v.name.includes('Zira') || v.name.includes('Samantha'))
    ) || voices.find(v => v.lang.startsWith('en'));
  }

  private playUtteranceNow(text: string, options: SpeakOptions, appendEchoMemory: boolean, onDrain?: () => void) {
    if (options.muted || !('speechSynthesis' in window) || !text.trim()) {
      options.onAudioLevel?.(0);
      if (onDrain) onDrain();
      else options.onEnd?.();
      return;
    }

    // The built-in natural voice reads English; a chosen Windows voice wins.
    const english = !options.replyLanguage || options.replyLanguage.toLowerCase().startsWith('en') || options.replyLanguage === 'auto';
    if (!options.voiceName && english && isNativeDesktop() && typeof desktopBridge.synthesizeSpeech === 'function') {
      this.playNatural(text, options, appendEchoMemory, onDrain);
      return;
    }
    this.playWithWindowsVoice(text, options, appendEchoMemory, onDrain);
  }

  /** Marks speech as under way and returns the one-time cleanup for it. */
  private beginUtterance(text: string, options: SpeakOptions, appendEchoMemory: boolean, onDrain?: () => void, release?: () => void) {
    const gen = this.speechGeneration;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      release?.();
      this.isSpeakingNow = false;
      this.lastSpokenEndedAt = Date.now();
      if (this.activeSpeechFinish === finish) this.activeSpeechFinish = null;
      clearInterval(this.mouthAnimInterval);
      this.mouthAnimInterval = null;
      options.onAudioLevel?.(0);
      if (onDrain && gen === this.speechGeneration) {
        onDrain();
      } else {
        options.onEnd?.();
      }
    };
    this.isSpeakingNow = true;
    this.lastSpokenText = appendEchoMemory && this.lastSpokenText
      ? (this.lastSpokenText + ' ' + text).slice(-600)
      : text;
    this.activeSpeechFinish = finish;
    const started = () => {
      if (finished || gen !== this.speechGeneration) return;
      this.isSpeakingNow = true;
      options.onStart?.();
      // Simulate audio waveform levels for mouth animation
      if (options.onAudioLevel) {
        clearInterval(this.mouthAnimInterval);
        this.mouthAnimInterval = setInterval(() => options.onAudioLevel!(0.2 + Math.random() * 0.7), 80);
      }
    };
    return { finish, started, isOver: () => finished || gen !== this.speechGeneration };
  }

  private playNatural(text: string, options: SpeakOptions, appendEchoMemory: boolean, onDrain?: () => void) {
    let audio: HTMLAudioElement | null = null;
    let url = '';
    const speech = this.beginUtterance(text, options, appendEchoMemory, onDrain, () => {
      audio?.pause();
      if (url) URL.revokeObjectURL(url);
    });
    const useWindows = () => {
      if (speech.isOver()) return;
      this.activeSpeechFinish = null;
      this.playWithWindowsVoice(text, options, appendEchoMemory, onDrain);
    };
    desktopBridge.synthesizeSpeech(text, options.rate ?? 1).then(result => {
      if (speech.isOver()) return;
      if (!result.success || !result.audio) return useWindows();
      url = URL.createObjectURL(new Blob([result.audio as BlobPart], { type: 'audio/wav' }));
      audio = new Audio(url);
      audio.volume = Math.min(1, Math.max(0, options.volume ?? 1));
      audio.onplaying = speech.started;
      audio.onended = speech.finish;
      audio.onerror = speech.finish;
      audio.play().catch(speech.finish);
    }).catch(useWindows);
  }

  private playWithWindowsVoice(text: string, options: SpeakOptions, appendEchoMemory: boolean, onDrain?: () => void) {
    const profile = options.characterId ? getCharacterVoiceProfile(options.characterId) : null;
    // User sliders are relative modifiers. The voice profiles remain effective
    // even when preferences have their ordinary default values.
    const finalRate = Math.min(10, Math.max(0.1, (profile?.rate ?? 1) * (options.rate ?? 1)));
    const finalPitch = Math.min(2, Math.max(0, (profile?.pitch ?? 1) * (options.pitch ?? 1)));

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = finalRate;
    utterance.pitch = finalPitch;
    utterance.volume = options.volume ?? 1.0;

    const preferredVoice = this.resolveVoice(window.speechSynthesis.getVoices(), options);
    if (preferredVoice) utterance.voice = preferredVoice;

    const speech = this.beginUtterance(text, options, appendEchoMemory, onDrain);
    const finish = speech.finish;
    utterance.onstart = speech.started;

    utterance.onend = finish;
    utterance.onerror = finish;

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }

  // Text-To-Speech with Character Profiles (cancels active queue for single full reply)
  speak(text: string, options: SpeakOptions = {}) {
    this.stopSpeaking();
    if (options.muted || !('speechSynthesis' in window) || !text.trim()) {
      options.onAudioLevel?.(0);
      options.onEnd?.();
      return;
    }
    window.speechSynthesis.cancel();
    this.playUtteranceNow(text, options, false);
  }

  // Sentence-buffered sequential playback for streamed AI replies.
  enqueueSpeak(text: string, options: SpeakOptions = {}) {
    const clean = String(text || '').trim();
    if (options.muted || !('speechSynthesis' in window) || !clean) {
      if (!this.isSpeakingNow && this.speechQueue.length === 0) {
        options.onAudioLevel?.(0);
        options.onEnd?.();
      }
      return;
    }
    if (!this.isSpeakingNow && this.speechQueue.length === 0) {
      const gen = this.speechGeneration;
      const drainNext = () => {
        if (gen !== this.speechGeneration) return;
        const next = this.speechQueue.shift();
        if (next) {
          this.playUtteranceNow(next.text, next.options, true, drainNext);
        } else {
          options.onEnd?.();
        }
      };
      this.playUtteranceNow(clean, options, true, drainNext);
    } else {
      this.speechQueue.push({ text: clean, options });
    }
  }

  isSpeaking(): boolean {
    return this.isSpeakingNow || this.speechQueue.length > 0;
  }

  stopSpeaking() {
    this.speechGeneration++;
    this.speechQueue = [];
    if (this.activeSpeechFinish) this.activeSpeechFinish();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    clearInterval(this.mouthAnimInterval);
    this.mouthAnimInterval = null;
  }

  getAvailableVoices(): SpeechSynthesisVoice[] {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      return window.speechSynthesis.getVoices();
    }
    return [];
  }

  // Web Audio Tone Synthesis
  playChime(type: 'activate' | 'success' | 'error') {
    try {
      if (!this.audioCtx) {
        const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtxClass) return;
        this.audioCtx = new AudioCtxClass();
      }
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume();
      }

      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);

      const now = this.audioCtx.currentTime;

      if (type === 'activate') {
        // High gentle ascending chime
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.15);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === 'success') {
        // Cheerful major chord arpeggio
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.setValueAtTime(659.25, now + 0.08); // E5
        osc.frequency.setValueAtTime(783.99, now + 0.16); // G5
        osc.frequency.setValueAtTime(1046.50, now + 0.24); // C6
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.start(now);
        osc.stop(now + 0.4);
      } else if (type === 'error') {
        // Soft error buzz
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.2);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      }
    } catch (e) {}
  }
}

export const speechService = new SpeechService();
