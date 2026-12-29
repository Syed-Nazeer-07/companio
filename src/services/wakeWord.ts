/** "Hey Companio": optional, off by default. Speech is recognised on this PC by offline Whisper and not kept. */

// Whisper often writes the made-up name as a near word, so accept the common spellings.
const WAKE_PHRASE = /^\W*(?:hey|hi|hello|okay|ok)\W+(?:companion|compan(?:io|eo|o)|compagnio|[kc][ao]mpan[ie]o|company\s?oh?)\b[\s,.!?:;-]*(.*)$/is;

export function parseWakePhrase(transcript: string): { command: string } | null {
  const match = typeof transcript === 'string' && transcript.length <= 500 ? transcript.trim().match(WAKE_PHRASE) : null;
  return match ? { command: match[1].trim() } : null;
}

export function hasSpeechEnergy(wav: Uint8Array, rmsThreshold = 0.012): boolean {
  const isByteView = wav instanceof Uint8Array || (ArrayBuffer.isView(wav) && (wav as Uint8Array).BYTES_PER_ELEMENT === 1);
  if (!isByteView || wav.byteLength <= 44) return true;
  const sampleCount = Math.floor((wav.byteLength - 44) / 2);
  if (sampleCount <= 0) return true;
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = view.getInt16(44 + i * 2, true) / 32768;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / sampleCount) >= rmsThreshold;
}

export interface WakeListenerDeps {
  createRecorder: () => { capture: () => Promise<Uint8Array>; cancel: () => void };
  transcribe: (wav: Uint8Array) => Promise<{ success: boolean; text?: string }>;
  cancelTranscribe: () => void;
  isSpeaking: () => boolean;
  onWake: (command: string) => void;
  onError: (message: string) => void;
  wait?: (ms: number) => Promise<void>;
  skipEnergyGate?: boolean;
  energyThreshold?: number;
}

/** Records one phrase at a time until stopped. Returns the stop function. */
export function startWakeListener(deps: WakeListenerDeps): () => void {
  const wait = deps.wait || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let stopped = false;
  let transcribing = false;
  let recorder: ReturnType<WakeListenerDeps['createRecorder']> | null = null;

  void (async () => {
    let failures = 0;
    while (!stopped) {
      try {
        if (deps.isSpeaking()) { await wait(400); continue; }
        recorder = deps.createRecorder();
        const wav = await recorder.capture();
        if (stopped) return;
        if (!deps.skipEnergyGate && !hasSpeechEnergy(wav, deps.energyThreshold)) continue;
        transcribing = true;
        const result = await deps.transcribe(wav);
        transcribing = false;
        if (stopped) return;
        failures = 0;
        const heard = result.success ? parseWakePhrase(result.text || '') : null;
        if (heard) { deps.onWake(heard.command); await wait(800); }
      } catch (error) {
        transcribing = false;
        if (stopped) return;
        if (error instanceof Error && error.name === 'NoSpeechDetectedError') continue;
        // A missing or busy microphone must not spin.
        if (++failures >= 3) {
          deps.onError(error instanceof Error ? error.message : 'The microphone is unavailable.');
          return;
        }
        await wait(3000);
      }
    }
  })();

  return () => {
    stopped = true;
    recorder?.cancel();
    if (transcribing) deps.cancelTranscribe();
  };
}
