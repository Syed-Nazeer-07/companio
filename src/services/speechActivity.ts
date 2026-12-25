/**
 * Local-only voice activity tracker. It controls recording duration; Whisper
 * still determines the actual words and can reject non-speech.
 * Low energy microphones should not be cut off after an 850ms gap.
 */
export interface SpeechActivitySample {
  detected: boolean;
  stop: boolean;
  threshold: number;
}

export interface SpeechActivityOptions {
  /** Pause gap after speech ends before stopping capture (default 1800ms). */
  pauseToleranceMs?: number;
  /** Maximum wait before any speech is heard (default 6500ms). */
  initialTimeoutMs?: number;
  /** Hard cap on a single utterance capture (default 14000ms). */
  maxDurationMs?: number;
  /** Adapt threshold slightly upward in steady room noise (default true). */
  adaptiveNoiseFloor?: boolean;
}

export function createSpeechActivityTracker(options: SpeechActivityOptions = {}) {
  const pauseToleranceMs = Number.isFinite(options.pauseToleranceMs)
    ? Math.max(900, Math.min(4500, Number(options.pauseToleranceMs)))
    : 1800;
  const initialTimeoutMs = Number.isFinite(options.initialTimeoutMs)
    ? Math.max(2500, Math.min(12000, Number(options.initialTimeoutMs)))
    : 6500;
  const maxDurationMs = Number.isFinite(options.maxDurationMs)
    ? Math.max(5000, Math.min(16000, Number(options.maxDurationMs)))
    : 14000;
  const adaptive = options.adaptiveNoiseFloor !== false;

  let sustainedFrames = 0;
  let detected = false;
  let lastVoiceMs = 0;
  let noiseFloor = 0.0025;
  let noiseSamples = 0;
  let speechPeak = 0;

  return (rms: number, elapsedMs: number): SpeechActivitySample => {
    const energy = Number.isFinite(rms) ? Math.max(0, rms) : 0;
    const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;

    const threshold = adaptive
      ? Math.max(0.0022, Math.min(0.015, noiseFloor * 1.9))
      : 0.005;

    // Sample ambient noise floor only from sub-threshold quiet frames so soft
    // first syllables at 0.0055-0.008 never push the threshold above themselves.
    if (adaptive && !detected && energy < threshold && noiseSamples < 25) {
      noiseFloor = noiseFloor * 0.8 + energy * 0.2;
      noiseSamples++;
    }

    // Once someone is talking, background noise well below their voice counts as a pause.
    const voiced = detected ? Math.max(threshold, Math.min(0.03, speechPeak * 0.18)) : threshold;
    if (energy >= voiced) {
      speechPeak = Math.max(speechPeak * 0.995, energy);
      sustainedFrames++;
      // Require two consecutive energetic samples to *begin* detecting
      // speech, but refresh the pause timer on every energetic sample after
      // detection. Soft syllables and brief gaps otherwise expire the timer
      // in the middle of a spoken command.
      if (sustainedFrames >= 2) detected = true;
      if (detected) lastVoiceMs = elapsed;
    } else {
      sustainedFrames = 0;
    }
    const stop = elapsed >= maxDurationMs
      || (!detected && elapsed >= initialTimeoutMs)
      || (detected && elapsed >= 1000 && elapsed - lastVoiceMs >= pauseToleranceMs);
    return { detected, stop, threshold };
  };
}
