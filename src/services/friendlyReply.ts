import type { TaskPlan, TaskStep } from '../types';

// What Companio says. The exact native results stay on the task in Activity.

// Tools whose own answer is the thing the user asked to hear.
const ANSWERS = /^(?:win\.(?:battery|system|network|apps\.list|windows\.list|clipboard\.read|uia\.|agent\.|layout\.|type\.|window\.|folder\.|files\.|radio\.|message\.|spotify\.play)|utility\.(?:time|notes\.read|memory\.list|workspace\.|reminder\.|routine\.)|browser\.(?:interact|tab)\.)/;

const SITE_NAMES: Record<string, string> = {
  'chatgpt.com': 'ChatGPT', 'claude.ai': 'Claude', 'gemini.google.com': 'Gemini', 'youtube.com': 'YouTube',
  'google.com': 'Google', 'mail.google.com': 'Gmail', 'web.whatsapp.com': 'WhatsApp', 'github.com': 'GitHub'
};

const message = (step: TaskStep): string => typeof step.result?.message === 'string' ? step.result.message.trim() : '';
const percent = (step: TaskStep): string => /(\d{1,3})\s?%/.exec(message(step))?.[1] ?? '';
const title = (word: string): string => word.replace(/\b[a-z]/g, letter => letter.toUpperCase());

function siteName(url: unknown): string {
  const match = /^https?:\/\/(?:www\.)?([^/?#:]+)([^?#]*)/i.exec(String(url ?? ''));
  if (!match) return 'that page';
  return SITE_NAMES[match[1].toLowerCase()] ?? match[1];
}

function line(step: TaskStep): string {
  const tool = step.tool;
  const params = (step.params || {}) as Record<string, any>;
  if (ANSWERS.test(tool)) return message(step) || 'Done! ✨';
  if (tool === 'browser.search_google') return `Searching for “${params.query}” 🔎`;
  if (tool === 'browser.open_url') {
    const where = params.browser === 'edge' ? ' in Edge' : params.browser === 'chrome' ? ' in Chrome' : '';
    if (/[?&](?:q|query|search|search_query|k)=|\/search\//i.test(String(params.url))) return `Searching ${siteName(params.url)}${where} 🔎`;
    return `Opening ${siteName(params.url)}${where}! ✨`;
  }
  if (tool === 'win.settings.category' || tool === 'win.settings.open') return 'Opening Settings for you ⚙️';
  if (tool.startsWith('browser.youtube.')) return 'YouTube coming right up! ▶️';
  if (tool === 'win.apps.open_installed' || tool === 'win.apps.launch') return `Opening ${title(String(params.app || 'it'))}! ✨`;
  const launched = /^win\.([a-z]+)\.launch$/.exec(tool);
  if (launched) return `Opening ${title(launched[1])}! ✨`;
  if (tool === 'win.volume.mute') return params.mute === false ? 'Sound’s back on 🔊' : 'Shh, muted 🤫';
  if (tool.startsWith('win.volume.')) return percent(step) ? `Volume’s at ${percent(step)}% 🔊` : 'Volume changed 🔊';
  if (tool.startsWith('win.brightness.')) return percent(step) ? `Brightness is at ${percent(step)}% ☀️` : 'Brightness changed ☀️';
  if (tool === 'win.screenshot') return 'Snap! Screenshot saved 📸';
  if (tool.startsWith('utility.timer')) return 'Timer’s set ⏰';
  return 'Done! ✨';
}

export function friendlyReply(plan: Pick<TaskPlan, 'status' | 'steps'>): string | null {
  if (!plan.steps.length) return null;
  if (plan.status === 'completed') {
    if (plan.steps.some(step => step.status !== 'success')) return null;
    return plan.steps.map(line).join('\n');
  }
  if (plan.status !== 'failed') return null;
  const index = plan.steps.findIndex(step => step.status === 'failed');
  if (index < 0) return null;
  const step = plan.steps[index];
  if (step.tool === 'win.apps.open_installed' && /no exact installed/i.test(String(step.error || ''))) {
    return `I couldn’t find an app called ${(step.params as any)?.app} 🤔`;
  }
  const what = step.description.charAt(0).toLowerCase() + step.description.slice(1).replace(/[.!]+$/, '');
  const reason = String(step.error || '');
  const useful = reason && reason.length <= 140 && !/^(?:execution failed|action attempted)/i.test(reason) ? ' ' + reason : '';
  const opening = step.result?.success ? `I tried to ${what}, but I couldn’t confirm it worked.` : `Oops, I couldn’t ${what}.`;
  // A layout keeps going past a window that will not open.
  const skipped = plan.steps.slice(index + 1).some(next => next.status !== 'success' && next.status !== 'failed');
  const others = step.tool === 'win.layout.place' && plan.steps.some(other => other.status === 'success');
  return opening + useful + (skipped ? ' I skipped the rest.' : others ? ' The rest is open.' : '');
}

// Emoji are for reading, not for reading aloud.
export const spokenText = (text: string): string => text.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').trim();
