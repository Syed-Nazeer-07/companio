import { ChatMessage } from '../types';
import { canonicalizeSuggestionKey, normalizeCommandInput } from './commandNormalizer';

const SENSITIVE_OR_NOISY_RE = /\b(?:recycle\s+bin|trash|empty|clear\s+(?:notes|memor|history|clipboard)|forget|delete|remove|lock\s+(?:pc|computer|workstation)|shutdown|restart|api\s*key|password|secret|token)\b/i;

/**
 * Derives quick-command suggestions strictly from actual past user commands.
 * Collapses equivalent variants (e.g., "open yt", "opn youtub", "open youtube")
 * via canonical normalization and never returns fabricated defaults.
 */
export function deriveHistorySuggestions(
  messages: ChatMessage[],
  limit = 3
): string[] {
  if (!Array.isArray(messages) || messages.length === 0 || limit <= 0) {
    return [];
  }

  const byKey = new Map<string, { label: string; count: number; lastSeen: number }>();

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || msg.sender !== 'user' || typeof msg.content !== 'string') continue;

    // Exclude conversational prompts paired with plain failed errors
    const next = messages[i + 1];
    if (next && next.sender !== 'user' && next.status === 'error') continue;

    const clean = msg.content.replace(/\s+/g, ' ').trim();
    if (clean.length < 3 || clean.length > 48) continue;
    if (SENSITIVE_OR_NOISY_RE.test(clean)) continue;

    const normalizedLabel = normalizeCommandInput(clean).normalized || clean;
    if (SENSITIVE_OR_NOISY_RE.test(normalizedLabel)) continue;

    // Prefer genuine action/command entries or recorded task receipts
    const hadTaskExecution =
      next && next.sender !== 'user' && Boolean(next.taskReceipt || next.taskPlan);
    const looksLikeCommand =
      /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:open|launch|start|set|change|make|increase|decrease|mute|unmute|play|pause|resume|skip|search|find|check|show|take|minimize|remind|timer)\b/i.test(
        normalizedLabel
      );
    if (!hadTaskExecution && !looksLikeCommand) continue;

    const key = canonicalizeSuggestionKey(normalizedLabel) || normalizedLabel.toLowerCase();
    const label = normalizedLabel.replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, '').trim() || normalizedLabel;
    const ts = Number.isFinite(msg.timestamp) ? msg.timestamp : i;
    const prev = byKey.get(key);
    if (prev) {
      prev.count += 1;
      if (ts >= prev.lastSeen) {
        prev.lastSeen = ts;
        prev.label = label;
      }
    } else {
      byKey.set(key, { label, count: 1, lastSeen: ts });
    }
  }

  if (byKey.size === 0) return [];

  const sorted = Array.from(byKey.values()).sort((a, b) => {
    if (b.lastSeen !== a.lastSeen) return b.lastSeen - a.lastSeen;
    return b.count - a.count;
  });

  return sorted.slice(0, limit).map((entry) => entry.label);
}
