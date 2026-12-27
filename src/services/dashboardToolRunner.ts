import type { ToolSchema } from './toolCatalog';
import { desktopBridge } from './desktopBridge';

export type DashboardActionResult = { kind: 'verified' | 'unverified' | 'error'; message: string };

// These actions belong in companion chat, where its review and confirmation
// policies apply. Do not execute a sample prompt from a catalogue card.
const CHAT_ONLY = new Set([
  'win.recyclebin.empty', 'win.clipboard.clear', 'win.system.lock',
  'win.screenshot', 'win.clipboard.read', 'browser.close_tab', 'win.calculator.close',
  'win.apps.open_installed', 'win.windows.list', 'win.windows.focus', 'win.clipboard.write', 'win.textfile.create', 'win.textfile.open',
  'win.layout.place', 'win.type.text', 'win.window.control', 'win.folder.create', 'win.folder.open', 'win.files.find'
]);

export function isChatOnly(toolId: string): boolean {
  return toolId.startsWith('utility.') || toolId === 'win.agent.run' || toolId === 'win.agent.cloud' || toolId.startsWith('win.uia.') || toolId.startsWith('browser.interact.') || toolId.startsWith('browser.tab.') || CHAT_ONLY.has(toolId);
}

export function toolMatches(tool: ToolSchema, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = [tool.name, tool.description, tool.category, tool.id, ...tool.samplePrompts].join(' ').toLowerCase();
  return words.every(word => haystack.includes(word));
}

export function parameterChoices(toolId: string, name: string): string[] | undefined {
  if (name !== 'action') return undefined;
  if (toolId === 'browser.youtube.control') return ['pause', 'play', 'toggle', 'fullscreen', 'mute'];
  if (toolId === 'win.media.control') return ['play', 'pause', 'toggle', 'next', 'previous'];
  return undefined;
}

export function buildDashboardParams(tool: ToolSchema, fields: Record<string, string>): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const parameter of tool.parameters) {
    const raw = (fields[parameter.name] || '').trim();
    if (!raw) {
      if (parameter.required) throw new Error('Enter ' + parameter.name + '.');
      continue;
    }
    const options = parameterChoices(tool.id, parameter.name);
    if (options && !options.includes(raw)) throw new Error('Choose a valid ' + parameter.name + '.');
    if (parameter.type === 'number') {
      const number = Number(raw);
      if (!Number.isFinite(number)) throw new Error('Enter a valid number for ' + parameter.name + '.');
      if (parameter.name === 'level' && (number < 0 || number > 100)) throw new Error('Level must be between 0 and 100.');
      if (parameter.name === 'delta' && (number < -100 || number > 100)) throw new Error('Change must be between -100 and 100.');
      params[parameter.name] = number;
    } else if (parameter.type === 'boolean') {
      if (raw !== 'true' && raw !== 'false') throw new Error('Choose Yes or No for ' + parameter.name + '.');
      params[parameter.name] = raw === 'true';
    } else if (parameter.type === 'array') {
      const values = raw.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
      if (!values.length) throw new Error('Enter at least one URL.');
      if (values.length > 10) throw new Error('Enter no more than 10 URLs.');
      params[parameter.name] = values;
    } else {
      params[parameter.name] = raw;
    }
  }
  return params;
}

export function dashboardOutcome(result: unknown, label: string): DashboardActionResult {
  const response = result as { success?: boolean; verified?: boolean; handoffOnly?: boolean; message?: string; error?: string } | null;
  if (response?.success !== true) return { kind: 'error', message: response?.error || response?.message || label + ' failed.' };
  if (response.verified === true && response.handoffOnly !== true) return { kind: 'verified', message: response.message || label + ' completed.' };
  return { kind: 'unverified', message: response.message || label + ' was requested, but completion could not be verified.' };
}

// One shared dashboard lock, including switches between Home and Automation.
// Native IPC remains authoritative for permission and parameter validation.
let pending = false;
export async function runDashboardTool(toolId: string, params: Record<string, unknown>, label: string): Promise<DashboardActionResult> {
  if (isChatOnly(toolId)) return { kind: 'error', message: 'Use companion chat for this action and its review step.' };
  if (pending) return { kind: 'error', message: 'Another dashboard action is still running.' };
  pending = true;
  try {
    return dashboardOutcome(await desktopBridge.executeTool(toolId, params), label);
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : label + ' failed.' };
  } finally {
    pending = false;
  }
}
