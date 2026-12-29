import { evaluateArithmetic } from './arithmetic';

export interface QuickPreview {
  kind: 'math' | 'unit' | 'timezone';
  label: string;
  value: string;
}

export interface CommandSuggestion {
  kind: 'workspace' | 'routine' | 'app' | 'slash';
  label: string;
  command: string;
  hint?: string;
}

type UnitCode =
  | 'km' | 'mi' | 'm' | 'ft' | 'cm' | 'in'
  | 'kg' | 'lb' | 'g' | 'oz'
  | 'c' | 'f'
  | 'l' | 'gal'
  | 'mb' | 'gb' | 'tb';

const UNIT_ALIASES: Record<string, UnitCode> = {
  km: 'km', kilometer: 'km', kilometers: 'km', kilometre: 'km', kilometres: 'km',
  mi: 'mi', mile: 'mi', miles: 'mi',
  m: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm',
  ft: 'ft', foot: 'ft', feet: 'ft',
  cm: 'cm', centimeter: 'cm', centimeters: 'cm', centimetre: 'cm', centimetres: 'cm',
  in: 'in', inch: 'in', inches: 'in',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg', kilo: 'kg', kilos: 'kg',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  g: 'g', gram: 'g', grams: 'g',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  c: 'c', '°c': 'c', degc: 'c', celsius: 'c',
  f: 'f', '°f': 'f', degf: 'f', fahrenheit: 'f',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  gal: 'gal', gallon: 'gal', gallons: 'gal',
  mb: 'mb', megabyte: 'mb', megabytes: 'mb',
  gb: 'gb', gigabyte: 'gb', gigabytes: 'gb',
  tb: 'tb', terabyte: 'tb', terabytes: 'tb'
};

const UNIT_DISPLAY: Record<UnitCode, string> = {
  km: 'km', mi: 'mi', m: 'm', ft: 'ft', cm: 'cm', in: 'in',
  kg: 'kg', lb: 'lb', g: 'g', oz: 'oz',
  c: '°C', f: '°F',
  l: 'L', gal: 'gal',
  mb: 'MB', gb: 'GB', tb: 'TB'
};

const LINEAR_CONVERSIONS: Record<string, number> = {
  'km>mi': 0.621371192237334,
  'mi>km': 1.609344,
  'm>ft': 3.280839895013123,
  'ft>m': 0.3048,
  'cm>in': 0.3937007874015748,
  'in>cm': 2.54,
  'kg>lb': 2.2046226218487757,
  'lb>kg': 0.45359237,
  'g>oz': 0.035273961949580414,
  'oz>g': 28.349523125,
  'l>gal': 0.2641720523581484,
  'gal>l': 3.785411784,
  'mb>gb': 1 / 1024,
  'gb>mb': 1024,
  'gb>tb': 1 / 1024,
  'tb>gb': 1024,
  'mb>tb': 1 / (1024 * 1024),
  'tb>mb': 1024 * 1024
};

// Fixed standard offsets in minutes east of UTC.
const TIMEZONE_OFFSETS: Record<string, number> = {
  UTC: 0,
  GMT: 0,
  IST: 330,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
  CET: 60,
  CEST: 120,
  JST: 540,
  AEST: 600
};

const SLASH_COMMANDS: CommandSuggestion[] = [
  { kind: 'slash', label: '/workspace', command: 'launch my ', hint: 'Launch a saved workspace' },
  { kind: 'slash', label: '/routine', command: 'run ', hint: 'Run a saved routine' },
  { kind: 'slash', label: '/remind', command: 'remind me in 15 minutes to ', hint: 'Set a quick reminder' },
  { kind: 'slash', label: '/snip', command: '/snip', hint: 'Snip a screen region' },
  { kind: 'slash', label: '/clip', command: '/clip', hint: 'Open clipboard history' },
  { kind: 'slash', label: '/dark', command: 'turn on dark mode', hint: 'Switch to dark mode' },
  { kind: 'slash', label: '/light', command: 'turn on light mode', hint: 'Switch to light mode' },
  { kind: 'slash', label: '/mute', command: 'mute volume', hint: 'Mute system audio' },
  { kind: 'slash', label: '/focus', command: 'start a 25 minute focus session', hint: 'Start a focus timer' }
];

function formatNumber(n: number, maxDecimals?: number): string {
  if (!Number.isFinite(n)) return '';
  if (Object.is(n, -0) || n === 0) return '0';
  const cleaned = Number(n.toPrecision(12));
  const decimals = maxDecimals ?? (Math.abs(cleaned) >= 1 ? 6 : 8);
  const fixed = cleaned.toFixed(decimals);
  return fixed.replace(/\.?0+$/, '');
}

function formatConvertedNumber(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (Object.is(n, -0) || n === 0) return '0';
  const abs = Math.abs(n);
  const decimals = abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return formatNumber(n, decimals);
}

function formatTime12h(totalMinutes: number, zone: string): string {
  const dayDiff = Math.floor(totalMinutes / 1440);
  const minuteOfDay = ((totalMinutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  const suffix = dayDiff === 1 ? ' (+1 day)' : dayDiff === -1 ? ' (-1 day)' : dayDiff !== 0 ? ` (${dayDiff > 0 ? '+' : ''}${dayDiff} days)` : '';
  return `${hour12}:${String(minute).padStart(2, '0')} ${period} ${zone}${suffix}`;
}

function tryTimezone(raw: string): QuickPreview | null {
  const nowMatch = raw.match(/^now\s+(?:in|to)\s+([a-z]{3,4})$/i);
  if (nowMatch) {
    const toZone = nowMatch[1].toUpperCase();
    if (!(toZone in TIMEZONE_OFFSETS)) return null;
    const now = new Date();
    const localMinutes = now.getHours() * 60 + now.getMinutes();
    const localOffset = -now.getTimezoneOffset();
    const utcMinutes = localMinutes - localOffset;
    const targetMinutes = utcMinutes + TIMEZONE_OFFSETS[toZone];
    return {
      kind: 'timezone',
      label: `Now → ${toZone}`,
      value: formatTime12h(targetMinutes, toZone)
    };
  }

  const timeMatch = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s+([a-z]{3,4})\s+(?:to|in|->)\s+([a-z]{3,4})$/i);
  if (!timeMatch) return null;

  const hourRaw = Number(timeMatch[1]);
  const minuteRaw = timeMatch[2] !== undefined ? Number(timeMatch[2]) : 0;
  const meridiem = timeMatch[3]?.toLowerCase() || '';
  const fromZone = timeMatch[4].toUpperCase();
  const toZone = timeMatch[5].toUpperCase();

  if (!(fromZone in TIMEZONE_OFFSETS) || !(toZone in TIMEZONE_OFFSETS)) return null;
  if (!Number.isInteger(minuteRaw) || minuteRaw < 0 || minuteRaw > 59) return null;

  let hour24 = hourRaw;
  if (meridiem) {
    if (hourRaw < 1 || hourRaw > 12) return null;
    if (meridiem === 'am') hour24 = hourRaw === 12 ? 0 : hourRaw;
    else hour24 = hourRaw === 12 ? 12 : hourRaw + 12;
  } else {
    if (hourRaw < 0 || hourRaw > 23) return null;
  }

  const sourceMinutes = hour24 * 60 + minuteRaw;
  const utcMinutes = sourceMinutes - TIMEZONE_OFFSETS[fromZone];
  const targetMinutes = utcMinutes + TIMEZONE_OFFSETS[toZone];
  const labelTime = formatTime12h(sourceMinutes, fromZone);

  return {
    kind: 'timezone',
    label: `${labelTime} → ${toZone}`,
    value: formatTime12h(targetMinutes, toZone)
  };
}

function tryUnitConversion(raw: string): QuickPreview | null {
  const match = raw.match(/^(-?\d+(?:\.\d+)?)\s*(°?[a-zA-Z]+)\s+(?:to|in|as|->)\s+(°?[a-zA-Z]+)$/);
  if (!match) return null;

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || Math.abs(amount) > 1e12) return null;

  const from = UNIT_ALIASES[match[2].toLowerCase()];
  const to = UNIT_ALIASES[match[3].toLowerCase()];
  if (!from || !to || from === to) return null;

  const isTemp = (from === 'c' && to === 'f') || (from === 'f' && to === 'c');
  if (!isTemp && amount < 0) return null;

  let converted: number;
  if (from === 'c' && to === 'f') {
    converted = amount * (9 / 5) + 32;
  } else if (from === 'f' && to === 'c') {
    converted = (amount - 32) * (5 / 9);
  } else {
    const factor = LINEAR_CONVERSIONS[`${from}>${to}`];
    if (factor === undefined) return null;
    converted = amount * factor;
  }

  if (!Number.isFinite(converted)) return null;

  return {
    kind: 'unit',
    label: `${formatNumber(amount)} ${UNIT_DISPLAY[from]} → ${UNIT_DISPLAY[to]}`,
    value: `${formatConvertedNumber(converted)} ${UNIT_DISPLAY[to]}`
  };
}

function hasMathOperator(expr: string): boolean {
  const compact = expr.replace(/\s+/g, '');
  if (/[*/]/.test(compact)) return true;
  // Require a binary + or - (not a single leading unary sign like -5 or +42).
  for (let i = 1; i < compact.length; i++) {
    const ch = compact[i];
    if ((ch === '+' || ch === '-') && compact[i - 1] !== '(') {
      return true;
    }
  }
  return false;
}

function stripThousandsCommas(text: string): string {
  return text.replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1');
}

function tryMath(raw: string): QuickPreview | null {
  const cleaned = stripThousandsCommas(
    raw
      .replace(/^=\s*/, '')
      .replace(/[×]/g, '*')
      .replace(/[÷]/g, '/')
      .replace(/\s*\?$/, '')
      .trim()
  );

  // Percentage of value: "18% of 2400", "18 percent of (200 + 400)".
  const pctOf = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+([\d\s.+\-*/()]+)$/i);
  if (pctOf) {
    const pct = Number(pctOf[1]);
    const rhs = evaluateArithmetic(pctOf[2]);
    if (Number.isFinite(pct) && rhs !== null) {
      const value = (pct / 100) * rhs;
      if (Number.isFinite(value) && Math.abs(value) <= 1e15) {
        return {
          kind: 'math',
          label: `${formatNumber(pct)}% of ${pctOf[2].trim()}`,
          value: formatNumber(value)
        };
      }
    }
    return null;
  }

  // Percentage adjustment: "100 + 18%" or "200 - 15%".
  const pctAdjust = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*%$/);
  if (pctAdjust) {
    const base = Number(pctAdjust[1]);
    const op = pctAdjust[2];
    const pct = Number(pctAdjust[3]);
    if (Number.isFinite(base) && Number.isFinite(pct)) {
      const delta = (pct / 100) * base;
      const value = op === '+' ? base + delta : base - delta;
      if (Number.isFinite(value) && Math.abs(value) <= 1e15) {
        return {
          kind: 'math',
          label: `${formatNumber(base)} ${op} ${formatNumber(pct)}%`,
          value: formatNumber(value)
        };
      }
    }
    return null;
  }

  if (!hasMathOperator(cleaned)) return null;
  const result = evaluateArithmetic(cleaned);
  if (result === null) return null;

  return {
    kind: 'math',
    label: cleaned,
    value: formatNumber(result)
  };
}

export function evaluateQuickPreview(input: string): QuickPreview | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || raw.length > 160) return null;

  return tryTimezone(raw) || tryUnitConversion(raw) || tryMath(raw);
}

function matchScore(query: string, candidate: string): number {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  if (!q || !c) return 0;
  if (c === q) return 100;
  if (c.startsWith(q)) return 80;
  const words = c.split(/[\s\-_/]+/);
  if (words.some(word => word.startsWith(q))) return 65;
  const subIdx = c.indexOf(q);
  if (subIdx !== -1) return 45 - Math.min(subIdx, 10);
  if (q.length < 2) return 0;

  let qi = 0;
  let gaps = 0;
  let prevIdx = -1;
  for (let ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c[ci] === q[qi]) {
      if (prevIdx !== -1) gaps += ci - prevIdx - 1;
      prevIdx = ci;
      qi++;
    }
  }
  if (qi === q.length) {
    return Math.max(5, 28 - Math.min(gaps, 20));
  }
  return 0;
}

function dedupeNames(list?: string[]): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function buildCommandSuggestions(
  query: string,
  items: { workspaces?: string[]; routines?: string[]; apps?: string[] } = {}
): CommandSuggestion[] {
  if (typeof query !== 'string') return [];
  const trimmed = query.trim();
  if (!trimmed) return [];

  const workspaces = dedupeNames(items.workspaces).map<CommandSuggestion>(name => ({
    kind: 'workspace',
    label: name,
    command: `launch my ${name} workspace`,
    hint: 'Workspace'
  }));
  const routines = dedupeNames(items.routines).map<CommandSuggestion>(name => ({
    kind: 'routine',
    label: name,
    command: `run ${name} routine`,
    hint: 'Routine'
  }));
  const apps = dedupeNames(items.apps).map<CommandSuggestion>(name => ({
    kind: 'app',
    label: name,
    command: `open ${name}`,
    hint: 'App'
  }));

  if (trimmed === '/') {
    return SLASH_COMMANDS.slice(0, 6);
  }

  if (trimmed.startsWith('/')) {
    const wsPrefix = trimmed.match(/^\/workspace\s+(.*)$/i);
    if (wsPrefix) {
      const rest = wsPrefix[1].trim();
      return rest
        ? workspaces
            .map((suggestion, index) => ({ suggestion, index, score: matchScore(rest, suggestion.label) }))
            .filter(entry => entry.score > 0)
            .sort((a, b) => b.score - a.score || a.index - b.index)
            .slice(0, 6)
            .map(entry => entry.suggestion)
        : workspaces.slice(0, 6);
    }

    const routinePrefix = trimmed.match(/^\/routine\s+(.*)$/i);
    if (routinePrefix) {
      const rest = routinePrefix[1].trim();
      return rest
        ? routines
            .map((suggestion, index) => ({ suggestion, index, score: matchScore(rest, suggestion.label) }))
            .filter(entry => entry.score > 0)
            .sort((a, b) => b.score - a.score || a.index - b.index)
            .slice(0, 6)
            .map(entry => entry.suggestion)
        : routines.slice(0, 6);
    }

    return SLASH_COMMANDS
      .map((suggestion, index) => ({
        suggestion,
        index,
        score: matchScore(trimmed, suggestion.label)
      }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 6)
      .map(entry => entry.suggestion);
  }

  const all = [...workspaces, ...routines, ...apps];
  return all
    .map((suggestion, index) => {
      const labelScore = matchScore(trimmed, suggestion.label);
      const commandScore = matchScore(trimmed, suggestion.command);
      const score = Math.max(labelScore, commandScore > 0 ? commandScore - 5 : 0);
      return { suggestion, index, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 6)
    .map(entry => entry.suggestion);
}
