// Conservative normalization for informal English, common command typos, and safe app aliases.
// Preserves literal arguments (search queries, URLs, quoted strings, notes) and NEVER uses
// fuzzy matching to match or synthesize destructive operations.

const DESTRUCTIVE_WORDS = new Set([
  'delete', 'remove', 'rm', 'del', 'erase', 'wipe', 'format', 'shred',
  'destroy', 'lock', 'empty', 'shutdown', 'restart', 'reboot', 'clear', 'kill'
]);

const SAFE_VERB_TYPOS: Record<string, string> = {
  opn: 'open',
  opne: 'open',
  oepn: 'open',
  opon: 'open',
  opem: 'open',
  openn: 'open',
  open: 'open',
  launc: 'launch',
  lauch: 'launch',
  lanuch: 'launch',
  lnch: 'launch',
  strt: 'start',
  statr: 'start',
  inc: 'increase',
  incr: 'increase',
  increas: 'increase',
  incrase: 'increase',
  dec: 'decrease',
  decr: 'decrease',
  decreas: 'decrease',
  serach: 'search',
  seach: 'search',
  paus: 'pause',
  mut: 'mute',
  unmut: 'unmute'
};

const SAFE_TOKEN_ALIASES: Record<string, string> = {
  yt: 'youtube',
  youtub: 'youtube',
  youtbe: 'youtube',
  utube: 'youtube',
  youtubee: 'youtube',
  vsc: 'vscode',
  cpde: 'code',
  crom: 'chrome',
  lowder: 'louder',
  gmial: 'gmail',
  calcluator: 'calculator',
  claud: 'claude',
  cluade: 'claude',
  chatgtp: 'chatgpt',
  brihgter: 'brighter',
  vid: 'video',
  vids: 'videos',
  'vs-code': 'vscode',
  vol: 'volume',
  volum: 'volume',
  volumn: 'volume',
  volme: 'volume',
  lil: 'little',
  litl: 'little',
  brihtness: 'brightness',
  brightnes: 'brightness',
  britness: 'brightness',
  brighness: 'brightness',
  notpad: 'notepad',
  notepd: 'notepad',
  calculater: 'calculator',
  caluclator: 'calculator',
  calc: 'calculator',
  crome: 'chrome',
  chorme: 'chrome',
  gogle: 'google',
  githb: 'github',
  spotfy: 'spotify',
  spoty: 'spotify'
};

const SAFE_CHAT_CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bwht\b/gi, 'what'],
  [/\bhw\s+r\s+u\b/gi, 'how are you'],
  [/\bwho\s+r\s+u\b/gi, 'who are you'],
  [/\bhow\s+r\s+u\b/gi, 'how are you'],
  [/\bwhere\s+r\s+u\b/gi, 'where are you'],
  [/\br\s+u\b/gi, 'are you'],
  [/\bu\b/gi, 'you'],
  [/\bim\b/gi, "i'm"],
  [/\bidk\b/gi, "i don't know"],
  [/\btbh\b/gi, 'to be honest'],
  [/\bpls\b/gi, 'please'],
  [/\bfire\s+up\b/gi, 'open'],
  [/\bplz\b/gi, 'please'],
  [/\bwanna\b/gi, 'want to'],
  [/\bgonna\b/gi, 'going to'],
  [/\byou\s+tube\b/gi, 'youtube']
];

const SAFE_FUZZY_VERBS = ['open', 'launch', 'start', 'increase', 'decrease', 'mute', 'unmute', 'pause', 'resume'];

function levenshteinOneOrZero(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

function normalizeToken(tok: string, isCommandLeadVerb: boolean): string {
  const lower = tok.toLowerCase();
  if (DESTRUCTIVE_WORDS.has(lower)) return tok;

  if (SAFE_VERB_TYPOS[lower]) {
    if (lower === SAFE_VERB_TYPOS[lower]) return tok;
    return SAFE_VERB_TYPOS[lower];
  }
  if (isCommandLeadVerb && lower.length >= 3) {
    // Only apply conservative edit-distance <= 1 to clear safe leading command verbs
    for (const verb of SAFE_FUZZY_VERBS) {
      if (verb.length >= 4 && levenshteinOneOrZero(lower, verb)) {
        return verb;
      }
    }
  }
  if (SAFE_TOKEN_ALIASES[lower]) {
    return SAFE_TOKEN_ALIASES[lower];
  }
  return tok;
}

function applySafeTokenNormalization(segment: string, treatFirstAsLeadVerb: boolean): string {
  // Strip polite shorthand first ("can u", "cud u", "pls", "plz")
  let text = segment
    .replace(/\b(?:can|could|would|will)\s+u\b/gi, (m) => m.slice(0, -1) + 'you')
    .replace(/\b(?:pls|plz)\b/gi, 'please')
    .replace(/\bcud\b/gi, 'could');

  for (const [re, rep] of SAFE_CHAT_CONTRACTIONS) {
    text = text.replace(re, rep);
  }

  // Only normalize alphabetic word tokens; leave URLs, paths, numbers intact
  let seenContentWord = false;
  text = text.replace(/\b[a-zA-Z]{2,20}(?:-[a-zA-Z]{2,10})?\b/g, (word) => {
    const lower = word.toLowerCase();
    const isFiller = ['please', 'can', 'could', 'would', 'will', 'you', 'hey', 'hi', 'ok', 'okay', 'companio'].includes(lower);
    const isLeadVerb = treatFirstAsLeadVerb && !seenContentWord && !isFiller;
    if (!isFiller) seenContentWord = true;
    return normalizeToken(word, isLeadVerb);
  });

  return text.replace(/\s{2,}/g, ' ').trim();
}

export interface NormalizedCommandResult {
  raw: string;
  normalized: string;
  changed: boolean;
}

export function normalizeCommandInput(raw: string): NormalizedCommandResult {
  if (typeof raw !== 'string') {
    return { raw: '', normalized: '', changed: false };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { raw, normalized: '', changed: false };
  }

  // Never mutate literal payloads: URLs, note bodies, memory bodies, or quoted substrings
  if (/https?:\/\//i.test(trimmed)) {
    const idx = trimmed.search(/https?:\/\//i);
    const prefix = applySafeTokenNormalization(trimmed.slice(0, idx), true);
    const literalTail = trimmed.slice(idx);
    const combined = `${prefix ? prefix + ' ' : ''}${literalTail}`.trim();
    return { raw, normalized: combined, changed: combined !== trimmed };
  }

  const literalPrefixMatch = trimmed.match(/^((?:please\s+)?(?:(?:can|could|would|will)\s+(?:you|u)\s+)?(?:note:|remember(?:\s+my\s+(?:preference|fact|project|workflow)|\s+that)?|save(?:\s+to)?\s+memory(?:\s*:)?|search(?:\s+google|\s+youtube|\s+yt|\s+for)?|google|find(?:\s+for)?))(\s+[\s\S]+)$/i);
  if (literalPrefixMatch) {
    const head = applySafeTokenNormalization(literalPrefixMatch[1], true);
    const literalPayload = literalPrefixMatch[2];
    const combined = `${head}${literalPayload}`.trim();
    return { raw, normalized: combined, changed: combined !== trimmed };
  }

  // Preserve quoted substrings verbatim while normalizing surrounding tokens
  const quoteParts = trimmed.split(/(".*?"|'.*?')/);
  if (quoteParts.length > 1) {
    const rebuilt = quoteParts
      .map((part, i) => (i % 2 === 1 ? part : applySafeTokenNormalization(part, i === 0)))
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return { raw, normalized: rebuilt, changed: rebuilt !== trimmed };
  }

  const normalized = applySafeTokenNormalization(trimmed, true);
  return { raw, normalized, changed: normalized !== trimmed };
}

export function canonicalizeSuggestionKey(raw: string): string {
  const norm = normalizeCommandInput(raw).normalized.toLowerCase();
  return norm
    .replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/, '')
    .replace(/^(?:launch|start)\s+/, 'open ')
    .replace(/[.!?]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
