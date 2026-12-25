import type { TaskPlan } from '../types';

// Companio just does what was asked. A review appears only before something
// that erases or closes, or when a guess by the on-device model would expose
// private content or visit an address the user never mentioned.

// Cannot be undone, or throws away something the user has open.
const DESTRUCTIVE = new Set(['win.recyclebin.empty','win.clipboard.clear','utility.notes.clear','utility.memory.forget','utility.memory.clear','browser.close_tab']);
// Fine when asked for directly; reviewed when only the model suggested it.
const PRIVATE_WHEN_GUESSED = new Set(['win.screenshot','win.clipboard.read','win.system.lock']);
// These act inside another app or page. A single one is confirmed by Windows
// itself at the moment of the click or typing, so it is not asked twice here.
const INTERACTION = /^(?:win\.agent\.run$|win\.uia\.|browser\.interact\.|browser\.tab\.)/;

function namesAddress(query: string, url: unknown): boolean {
  const host = /^https?:\/\/(?:www\.)?([^/?#:]+)/i.exec(String(url ?? ''))?.[1]?.toLowerCase();
  return !!host && query.toLowerCase().includes(host.split('.')[0]);
}

export function requiresActionReview(plan: Pick<TaskPlan, 'intent' | 'query' | 'steps'>): boolean {
  if (!plan.steps.length) return true;
  // The cloud agent shows its own checklist and asks once before doing anything.
  if (plan.steps.length === 1 && plan.steps[0].tool === 'win.agent.cloud') return false;
  const guessed = plan.intent === 'local_ai_actions';
  return plan.steps.some(step =>
    DESTRUCTIVE.has(step.tool)
    || (plan.steps.length > 1 && INTERACTION.test(step.tool))
    || (guessed && PRIVATE_WHEN_GUESSED.has(step.tool))
    || (guessed && step.tool === 'browser.open_url' && !namesAddress(plan.query, step.params?.url)));
}
