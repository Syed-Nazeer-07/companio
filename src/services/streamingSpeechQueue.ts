export interface ExtractedSentences {
  sentences: string[];
  remainder: string;
}

const STREAM_JSON_PREFIX = /^\s*[\[{]/;

export function prepareTextForSpeech(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/https?:\/\/([a-z0-9.-]+)\S*/gi, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[•|]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip surrounding quotes if the whole string is quoted
  if (text.length > 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

export function extractSpeakableSentences(buffer: string, flushAll = false): ExtractedSentences {
  const input = String(buffer || '');
  if (!input.trim()) return { sentences: [], remainder: '' };

  const sentences: string[] = [];
  let start = 0;

  // Match sentence-ending punctuation (. ! ? Devanagari danda । or newline) followed by space/end,
  // avoiding splitting decimal numbers like 3.5 or short abbreviations like Mr. / U.S.
  const boundaryRe = /([.!?।]+(?:\s+|$)|\n+)/g;
  let match: RegExpExecArray | null;
  while ((match = boundaryRe.exec(input)) !== null) {
    const endIdx = match.index + match[0].length;
    const candidateRaw = input.slice(start, endIdx);
    const punct = match[1];
    // Avoid splitting decimals like "3." before digits
    if (punct.startsWith('.') && /\d$/.test(input.slice(start, match.index)) && /^\d/.test(input.slice(endIdx))) {
      continue;
    }
    const clean = prepareTextForSpeech(candidateRaw);
    if (clean.length >= 2) {
      sentences.push(clean);
      start = endIdx;
    } else if (clean.length === 0) {
      start = endIdx;
    }
  }

  let remainder = input.slice(start);
  if (flushAll && remainder.trim()) {
    const tail = prepareTextForSpeech(remainder);
    if (tail) sentences.push(tail);
    remainder = '';
  }

  return { sentences, remainder };
}

export function createSentenceSpeechBuffer() {
  let cursor = 0;
  let pendingRaw = '';
  let abortedJson = false;
  const spokenSentences: string[] = [];

  return {
    pushFull(fullText: string): string[] {
      if (!fullText || typeof fullText !== 'string') return [];
      if (STREAM_JSON_PREFIX.test(fullText)) {
        abortedJson = true;
        return [];
      }
      abortedJson = false;
      if (fullText.length <= cursor) return [];
      const delta = fullText.slice(cursor);
      cursor = fullText.length;
      pendingRaw += delta;

      const { sentences, remainder } = extractSpeakableSentences(pendingRaw, false);
      pendingRaw = remainder;
      for (const s of sentences) spokenSentences.push(s);
      return sentences;
    },
    flushRemaining(finalText?: string): string[] {
      if (abortedJson) {
        // Stream was JSON structured output; only speak the final plain message.
        abortedJson = false;
        cursor = 0;
        pendingRaw = '';
        if (!finalText) return [];
        const { sentences } = extractSpeakableSentences(finalText, true);
        spokenSentences.push(...sentences);
        return sentences;
      }
      if (finalText && finalText.length > cursor) {
        pendingRaw += finalText.slice(cursor);
        cursor = finalText.length;
      }
      const { sentences, remainder } = extractSpeakableSentences(pendingRaw, true);
      pendingRaw = remainder;
      for (const s of sentences) spokenSentences.push(s);
      return sentences;
    },
    hasSpokenAny(): boolean {
      return spokenSentences.length > 0;
    },
    reset(): void {
      cursor = 0;
      pendingRaw = '';
      abortedJson = false;
      spokenSentences.length = 0;
    }
  };
}
