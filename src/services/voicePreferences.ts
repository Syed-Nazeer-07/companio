/**
 * Older previews defaulted to Windows dictation. Upgrade that implicit default
 * to Automatic, which prefers bundled offline speech, while preserving an
 * explicit voice engine preference selected in newer releases.
 */
export function migrateVoicePreferences<T extends {
  recognitionEngine?: string;
  recognitionEngineExplicit?: boolean;
  naturalPauseToleranceMs?: number;
}>(voice: T): T {
  let next = voice;
  if (voice.recognitionEngine === 'windows' && voice.recognitionEngineExplicit !== true) {
    next = { ...next, recognitionEngine: 'auto' };
  }
  // The earlier pause choices waited too long after speech ended.
  const faster: Record<number, number> = { 1500: 1400, 2200: 1400, 3200: 2500 };
  const pause = voice.naturalPauseToleranceMs;
  if (pause !== undefined && faster[pause]) next = { ...next, naturalPauseToleranceMs: faster[pause] };
  return next;
}
