import { AppSettings } from '../types';

export const DEFAULT_SETTINGS: AppSettings = {
  firstTimeSetupDone: false,
  theme: 'light',
  activationShortcut: 'Ctrl+Shift+Space',
  characterId: 'sparky',
  characterName: 'Companio',
  character: {
    id: 'sparky',
    name: 'Bolt',
    tagline: 'Fast on the draw',
    description: 'A little robot built for quick commands and searches.',
    accentColor: '#18181b',
    glowColor: 'rgba(24, 24, 27, 0.16)',
    badge: 'Featured'
  },
  ai: {
    provider: 'auto',
    apiKey: '',
    model: 'qwen2.5-1.5b',
    managedModelId: 'qwen2.5-1.5b',
    performanceMode: 'balanced',
    temperature: 0.7,
    personality: 'friendly',
    systemPrompt: 'You are Companio, a helpful Windows desktop companion. Answer the latest request naturally, without unnecessary greetings or decorative emoji.',
    useLongTermMemory: true
  },
  voice: {
    wakePhraseEnabled: false,
    heyCompanio: false,
    autoSendSafeSpeech: true,
    continuousConversation: false,
    naturalPauseToleranceMs: 2200,
    microphoneDeviceId: 'default',
    wakePhrase: 'Hey Companio',
    pushToTalkKey: 'Space',
    sttEngine: 'browser',
    recognitionLanguage: 'en-IN',
    recognitionEngine: 'auto',
    ttsVoice: '',
    ttsRate: 1.0,
    ttsPitch: 1.05,
    ttsVolume: 1.0,
    muted: false,
    audioReactivity: 1.0
  },
  overlay: {
    x: 0,
    y: 0,
    scale: 1.0,
    alwaysOnTop: true,
    snapToEdge: true,
    autoHideInFullscreen: true,
    soundEffects: true,
    transparentClickthrough: true,
    companionMode: 'floating',
    appearance: 'minimal',
    showHistorySuggestions: true
  },
  screenAwareness: {
    enabled: false,
    allowFullScreen: false,
    allowCloudTransmission: false,
    excludedApps: [],
    includeAccessibilityTree: true,
    includeOcr: true,
    freshnessSeconds: 90
  }
};
