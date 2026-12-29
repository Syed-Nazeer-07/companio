import { normalizeCommandInput } from './commandNormalizer';

// Conservative intent guard for the built-in keyword command planner.
// Conversational messages must not trigger desktop side effects just because
// they mention an application, device, media service or feature name.
export function isCommandRequest(input: string): boolean {
  if (typeof input !== 'string') return false;
  const { normalized } = normalizeCommandInput(input);
  // A spoken request can address the companion by name. Strip only that
  // explicit prefix, then apply the same safety guard to the actual command.
  const utterance = normalized
    .trim()
    .replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:companio|companion)(?:\s*[,:\-]\s*|\s+)(?=\S)/i, '')
    .trim();
  const request = utterance.replace(/[?.!]+$/, '').trim().toLowerCase();
  if (!request || request.length > 1200) return false;

  if (/^(?:please\s+)?(?:don't|do not|never|avoid|without)\b/.test(request)) return false;
  if (/^(?:please\s+)?(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:not|never|avoid)\b/.test(request)) return false;
  if (/^note:\s*\S/.test(request)) return true;
  // Asks for a list, so it runs the listing action although it reads like a question.
  if (/^what did i download (?:today|yesterday)$/.test(request)) return true;

  // Explicit, intentional action verbs. Polite and informal forms are still commands.
  const actionable = request.replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/, '');
  // Teaching and explanation requests are not authorization to operate the PC.
  if (/^(?:computer\s+task\b|inspect\s+(?:window|browser)\b|click\s+|type\s+into\s+)/.test(actionable)) return true;
  if (/^(?:show|tell|teach)\s+me\s+(?:how|why|what)\b/.test(actionable)) return false;
  if (/^(?:open|launch|start|run|browse|search|find|look\s+up|play|watch|listen|pause|resume|mute|unmute|set|change|adjust|configure|optimize|tweak|fix|update|go\s+to|visit|show|take|capture|save|add|remember|note:|read|list|check|get|clear|delete|empty|forget|close|quit|minimi[sz]e|lock|skip|next|stop|turn\s+up|turn\s+down|increase|decrease|raise|lower|dim|calculate)\b/.test(actionable)) {
    return true;
  }

  // Flipping a radio is as direct a command as opening its settings.
  if (/^(?:(?:turn|switch)\s+(?:on|off)|enable|disable)\s+(?:(?:the|my)\s+)?(?:wi-?fi|bluetooth)$/.test(actionable)
      || /^(?:(?:turn|switch)\s+)?(?:(?:the|my)\s+)?(?:wi-?fi|bluetooth)\s+(?:on|off)$/.test(actionable)) return true;

  // Natural audio / brightness adjustment phrasing ("make volume a little higher", "make screen dimmer")
  if (/^(?:make|turn)\s+(?:the\s+|my\s+)?(?:volume|sound|audio|speakers|screen|display|brightness)\s+/.test(actionable)) {
    return true;
  }

  if (/^google\s+(?!(?:is|was|has|had|are|will|can|does|did)\b)\S/.test(actionable)) return true;

  // A small set of direct, read-only status queries.
  if (/^(?:(?:what(?:'s| is)|how much|tell me|give me)\s+)?(?:my|the|current)\s+(?:battery(?:\s+(?:level|percentage|status))?|ip\s+address|network\s+status|system\s+specs|pc\s+specs)(?:\s+.*)?$/.test(request)) {
    return true;
  }
  if (/^(?:where is|directions to)\s+\S/.test(request)) return true;

  // Short command labels are supported, but incidental mentions are not.
  if (/^(?:youtube|spotify|calculator|notepad|paint|task\s+manager|file\s+explorer|downloads|downloads\s+folder|vs\s+code|vscode|cmd|command\s+prompt|terminal|chatgpt|chat\s+gpt|claude|gemini|gmail|whatsapp|weather|clock|battery|screenshot|my notes|read notes|show notes|volume\s+(?:up|down)|brighter|dimmer)$/.test(request)) {
    return true;
  }
  return false;
}
