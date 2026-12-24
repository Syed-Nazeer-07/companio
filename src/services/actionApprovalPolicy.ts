import type { TaskPlan } from '../types';

// A requested, single, benign launch should work immediately. Do not treat a
// local model's guess as permission for arbitrary sites, volume changes, or
// multiple commands. Those still require review.
const SIMPLE_COMMANDS: Record<string, RegExp> = {
  'browser.youtube.open': /^(?:(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?)?(?:open|launch|start|visit|go\s+to)\s+(?:the\s+)?youtube[.!?]?$/i,
  'win.calculator.launch': /^(?:(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?)?(?:open|launch|start)\s+(?:(?:the|windows)\s+)?calculator[.!?]?$/i,
  'win.notepad.launch': /^(?:(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?)?(?:open|launch|start)\s+(?:the\s+)?notepad[.!?]?$/i,
  'win.spotify.launch': /^(?:(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?)?(?:open|launch|start)\s+(?:the\s+)?spotify[.!?]?$/i
};

export function requiresActionReview(plan: Pick<TaskPlan, 'intent' | 'query' | 'steps'>): boolean {
  // Explicitly destructive or privacy-sensitive native operations always get
  // a preview, including plans produced by deterministic keyword rules.
  const sensitive = new Set(['win.recyclebin.empty','win.clipboard.clear','win.system.lock','win.screenshot','win.clipboard.read','utility.notes.clear','utility.memory.forget','utility.memory.clear','browser.close_tab','win.calculator.close','win.apps.open_installed','win.windows.list','win.windows.focus','win.clipboard.write','win.textfile.create','win.textfile.open']);
  // The cloud agent shows its own checklist and asks once before doing anything.
  if (plan.steps.length === 1 && plan.steps[0].tool === 'win.agent.cloud') return false;
  if (plan.steps.length > 1 || plan.steps.some(step => sensitive.has(step.tool) || step.tool === 'win.agent.run' || step.tool.startsWith('win.uia.') || step.tool.startsWith('browser.interact.') || step.tool.startsWith('browser.tab.'))) return true;
  if (plan.intent !== 'local_ai_actions' && plan.intent !== 'builtin_sequence') return false;
  if (plan.steps.length !== 1) return true;
  const action = plan.steps[0];
  const expectedRequest = SIMPLE_COMMANDS[action.tool];
  if (!expectedRequest || !expectedRequest.test(plan.query.trim())) return true;
  // No hidden parameters are allowed on an auto-run launch, even if a local
  // model returns an unexpected argument.
  return !action.params || Object.keys(action.params).length !== 0;
}
