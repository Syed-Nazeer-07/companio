// Kept in step with electron/automation/cloudAiController.cjs (a unit test compares them).
export const CLOUD_DEFAULT_MODELS = {
  openai: 'gpt-6-luna',
  gemini: 'gemini-3.5-flash-lite',
  anthropic: 'claude-haiku-5-5',
  groq: 'openai/gpt-oss-120b',
  openrouter: 'openai/gpt-6-luna',
  custom_openai: 'gpt-6-luna'
} as const;
