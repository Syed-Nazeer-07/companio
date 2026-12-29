export type CharacterId = 'sparky' | 'pixel' | 'mochi' | 'cloudie' | 'kiko' | 'boba' | 'custom';

export type CharacterState = 
  | 'idle' 
  | 'listening' 
  | 'thinking' 
  | 'talking' 
  | 'executing' 
  | 'success' 
  | 'failure' 
  | 'confused' 
  | 'sleeping' 
  | 'waking';

export type CharacterReactionId =
  | 'idle'
  | 'happy'
  | 'excited'
  | 'thinking'
  | 'confused'
  | 'playful'
  | 'concerned'
  | 'proud';

export interface CharacterProfile {
  id: CharacterId;
  name: string;
  tagline: string;
  description: string;
  accentColor: string;
  glowColor: string;
  badge: string;
}

export type AiProvider =
  | 'auto'
  | 'managed_local'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'custom_openai'
  | 'local'
  | 'mock';

export interface AiConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  managedModelId?: string;
  performanceMode?: 'battery_saver' | 'balanced' | 'performance';
  inactivityUnloadMinutes?: number | null;
  cloudCustomEndpoint?: string;
  temperature: number;
  personality: string;
  systemPrompt: string;
  localEndpoint?: string;
  /** Explicit opt-in to sending recent local conversation to the loopback model. */
  useConversationContext?: boolean;
  /** Load the on-device model before it is needed (default on; needs 16 GB). */
  preloadModel?: boolean;
  /** Controls whether curated long-term memories are retrieved for conversational context. */
  useLongTermMemory?: boolean;
}

export type MemoryCategory = 'preference' | 'fact' | 'project' | 'workflow';

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  pinned: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
}

export interface VoiceConfig {
  wakePhraseEnabled: boolean;
  wakePhrase: string;
  /** Opt-in: keep listening for "Hey Companio" with offline Whisper. */
  heyCompanio?: boolean;
  /** Opt-in: only high-confidence non-automation dictation can auto-send. */
  autoSendSafeSpeech?: boolean;
  pushToTalkKey: string;
  sttEngine: 'browser' | 'cloud' | 'push_only';
  recognitionLanguage?: 'auto' | 'en-IN' | 'en-US' | 'en-GB' | 'en-AU' | 'hi-IN' | 'ta-IN';
  /** Installed Windows dictation is the default. Whisper needs user-selected local files. */
  recognitionEngine?: 'auto' | 'windows' | 'whisper';
  /** True when the user deliberately chose a recognition engine after rc.22. */
  recognitionEngineExplicit?: boolean;
  /** Opt-in continuous conversational turns with automatic follow-up listening after replies. */
  continuousConversation?: boolean;
  /** Natural pause tolerance in milliseconds before Whisper VAD finalizes speech. */
  naturalPauseToleranceMs?: number;
  /** Opt-in: push-to-talk audio is transcribed by Gemini with the saved key. Never used for the wake phrase. */
  cloudTranscription?: boolean;
  /** Optional preferred microphone deviceId. */
  microphoneDeviceId?: string;
  ttsVoice: string;
  ttsRate: number;
  ttsPitch: number;
  ttsVolume: number;
  muted: boolean;
  audioReactivity: number;
}

export interface OverlayConfig {
  x: number;
  y: number;
  scale: number;
  alwaysOnTop: boolean;
  snapToEdge: boolean;
  autoHideInFullscreen: boolean;
  soundEffects: boolean;
  transparentClickthrough: boolean;
  companionMode: 'floating' | 'docked';
  /** Optional visual identity; independent of the saved character and native placement. */
  appearance?: 'minimal' | 'character';
  showHistorySuggestions?: boolean;
}

export interface ScreenAwarenessConfig {
  enabled: boolean;
  allowFullScreen: boolean;
  allowCloudTransmission: boolean;
  excludedApps: string[];
  includeAccessibilityTree: boolean;
  includeOcr: boolean;
  freshnessSeconds: number;
}

export interface ScreenContextSnapshot {
  id: string;
  mode: 'active_window' | 'window_by_id' | 'region' | 'fullscreen';
  processName: string;
  windowTitle: string;
  bounds?: { x: number; y: number; width: number; height: number } | null;
  selectedText: string;
  controlsSummary: string;
  ocrText: string;
  ocrLatencyMs?: number;
  ocrWarning?: string;
  captureLatencyMs?: number;
  capturedAt: number;
  ageMs?: number;
  stale?: boolean;
  redactionCount?: number;
  sourceLabel?: string;
  imageDataUrl?: string;
}

export interface AppSettings {
  firstTimeSetupDone: boolean;
  theme: 'dark' | 'light' | 'system';
  activationShortcut: string;
  characterId: CharacterId;
  characterName: string;
  character: CharacterProfile;
  ai: AiConfig;
  voice: VoiceConfig;
  overlay: OverlayConfig;
  screenAwareness?: ScreenAwarenessConfig;
}

export interface TaskStep {
  id: string;
  tool: string;
  description: string;
  params: Record<string, any>;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  verification?: string;
  error?: string;
  result?: any;
}

export interface TaskPlan {
  id: string;
  query: string;
  intent: string;
  steps: TaskStep[];
  currentStepIndex: number;
  status: 'planning' | 'executing' | 'verifying' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  /** The plain commands a loosely worded request was read as. */
  understood?: string;
  finalMessage?: string;
  clarificationNeeded?: boolean;
  recoveryHint?: string;
  retryable?: boolean;
  reactionId?: CharacterReactionId;
  source?: 'builtin' | 'managed_local' | 'cloud' | 'external_local';
  createdAt: number;
}

// Display-only receipt; cannot be executed and carries no tool parameters.
export interface TaskReceipt {
  status: 'completed' | 'failed' | 'cancelled';
  steps: { description: string; outcome: 'verified' | 'sent' | 'failed' | 'unverified' | 'stopped' }[];
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'companio' | 'aura' | 'system';
  content: string;
  timestamp: number;
  taskPlan?: TaskPlan;
  taskReceipt?: TaskReceipt;
  /** Conversation the message belongs to; absent for the first conversation. */
  threadId?: string;
  status?: 'success' | 'error' | 'info';
}

export type WindowPosition =
  | 'left' | 'right' | 'top' | 'bottom'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  | 'left-third' | 'center-third' | 'right-third'
  | 'left-two-thirds' | 'right-two-thirds'
  | 'full' | 'any';

export interface MonitorInfo {
  index: number;
  label: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface WorkspaceItem {
  kind: 'app' | 'url' | 'video' | 'playlist';
  target: string;
  position: WindowPosition;
  monitor?: string;
}

export interface Workspace {
  name: string;
  items: WorkspaceItem[];
  minimizeOthers?: boolean;
  steps: Array<{ tool: string; params: Record<string, string>; description: string }>;
}

export interface WorkspaceResult { success: boolean; error?: string; workspaces?: Workspace[] }

export type RoutineTrigger = '' | 'startup' | 'ac' | 'battery';
export interface Reminder { id: string; text: string; at: number; repeat: '' | 'daily' | 'weekdays' | 'weekly' }
export interface Routine {
  name: string;
  commands: string[];
  time: string;
  repeat: '' | 'daily' | 'weekdays';
  enabled?: boolean;
  trigger?: RoutineTrigger;
  nextAt?: number;
}
export interface Schedule { reminders: Reminder[]; routines: Routine[] }
export interface ScheduleResult extends Partial<Schedule> { success: boolean; error?: string; reminder?: Reminder; removed?: Reminder[] }
