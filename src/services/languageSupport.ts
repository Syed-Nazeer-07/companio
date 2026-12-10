export type SupportedRecognitionLocale = 'auto' | 'en-IN' | 'en-US' | 'en-GB' | 'en-AU' | 'hi-IN' | 'ta-IN';

export interface RecognitionLanguageOption {
  code: SupportedRecognitionLocale;
  label: string;
  whisperLang: 'auto' | 'en' | 'hi' | 'ta';
  requiresMultilingualWhisper: boolean;
  notes: string;
}

export const RECOGNITION_LANGUAGE_OPTIONS: RecognitionLanguageOption[] = [
  {
    code: 'en-IN',
    label: 'Indian English (en-IN)',
    whisperLang: 'en',
    requiresMultilingualWhisper: false,
    notes: 'Works with Windows speech recognition and the bundled English Whisper model.'
  },
  {
    code: 'auto',
    label: 'Auto-detect (English / Hindi / Tamil)',
    whisperLang: 'auto',
    requiresMultilingualWhisper: true,
    notes: 'Requires Multilingual Whisper Base or Small; falls back to English if an .en model is active.'
  },
  {
    code: 'hi-IN',
    label: 'Hindi / Hinglish (hi-IN)',
    whisperLang: 'hi',
    requiresMultilingualWhisper: true,
    notes: 'Uses Multilingual Whisper for Hindi & Hinglish; OS Hindi TTS depends on installed Windows voices.'
  },
  {
    code: 'ta-IN',
    label: 'Tamil / Tanglish (ta-IN)',
    whisperLang: 'ta',
    requiresMultilingualWhisper: true,
    notes: 'Uses Multilingual Whisper for Tamil & Tanglish; OS Tamil TTS depends on installed Windows voices.'
  },
  {
    code: 'en-US',
    label: 'English (United States)',
    whisperLang: 'en',
    requiresMultilingualWhisper: false,
    notes: 'Works with Windows dictation and English or Multilingual Whisper.'
  },
  {
    code: 'en-GB',
    label: 'English (United Kingdom)',
    whisperLang: 'en',
    requiresMultilingualWhisper: false,
    notes: 'Works with Windows dictation and English or Multilingual Whisper.'
  },
  {
    code: 'en-AU',
    label: 'English (Australia)',
    whisperLang: 'en',
    requiresMultilingualWhisper: false,
    notes: 'Works with Windows dictation and English or Multilingual Whisper.'
  }
];

export interface OsTtsCoverageReport {
  englishVoices: number;
  indianEnglishVoices: number;
  hindiVoices: number;
  tamilVoices: number;
  missingLocales: string[];
  summary: string;
}

export function describeInstalledTtsCoverage(voices: Array<{ lang?: string; name?: string }>): OsTtsCoverageReport {
  const list = Array.isArray(voices) ? voices : [];
  const englishVoices = list.filter((v) => String(v?.lang || '').toLowerCase().startsWith('en')).length;
  const indianEnglishVoices = list.filter((v) => String(v?.lang || '').toLowerCase().startsWith('en-in')).length;
  const hindiVoices = list.filter((v) => String(v?.lang || '').toLowerCase().startsWith('hi')).length;
  const tamilVoices = list.filter((v) => String(v?.lang || '').toLowerCase().startsWith('ta')).length;

  const missingLocales: string[] = [];
  if (hindiVoices === 0) missingLocales.push('hi-IN (Hindi)');
  if (tamilVoices === 0) missingLocales.push('ta-IN (Tamil)');

  const summary = missingLocales.length === 0
    ? `Windows TTS voices detected for English (${englishVoices}), Hindi (${hindiVoices}), and Tamil (${tamilVoices}).`
    : `Windows has ${englishVoices} English voice(s) (${indianEnglishVoices} en-IN). No native OS voice is installed for ${missingLocales.join(' or ')}; those replies display on screen and use English voice fallback.`;

  return {
    englishVoices,
    indianEnglishVoices,
    hindiVoices,
    tamilVoices,
    missingLocales,
    summary
  };
}

export const CHARACTER_VOICE_PREVIEWS: Array<{ id: string; name: string; sample: string }> = [
  { id: 'sparky', name: 'Sparky', sample: 'Hey! Ready to get things moving — tell me what we are tackling next.' },
  { id: 'pixel', name: 'Pixel', sample: 'Checking in! Crisp, quick, and ready whenever you want to focus.' },
  { id: 'mochi', name: 'Mochi', sample: 'Namaste! Take your time, I am right here whenever you need a hand.' },
  { id: 'cloudie', name: 'Cloudie', sample: 'Good to see you. Tell me your objective and we will organize it cleanly.' },
  { id: 'kiko', name: 'Kiko', sample: 'Standing by cleanly. Tell me your command or question.' },
  { id: 'boba', name: 'Boba', sample: 'Easy pace today — let us keep it relaxed and get one thing done cleanly.' }
];
