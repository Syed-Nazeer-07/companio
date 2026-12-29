// Reminders, routines and "save my screen", understood without any model.
import { splitRequests, type SkillStep } from './webCommandParser';

export type DailyRequest = { steps: Array<Omit<SkillStep, 'params'> & { params: Record<string, any> }> } | { ask: string };

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45, 'half an': 0.5 };
const AMOUNT = '(\\d{1,3}|half an|forty five|fifteen|twenty|thirty|an|a|one|two|three|four|five|six|seven|eight|nine|ten)';
const WHEN_HINT = 'When should I remind you? Try “remind me at 6 pm to call mom”.';

export interface TimePhrase { at: number; repeat: '' | 'daily' | 'weekdays' | 'weekly'; rest: string }

// Takes the time words out of a sentence. Returns null when it names no time.
export function readTime(input: string, now = new Date()): TimePhrase | { passed: true } | null {
  let rest = ' ' + input.replace(/\s+/g, ' ').trim() + ' ';
  const take = (pattern: string): RegExpExecArray | null => {
    const found = new RegExp('(?<= )(?:' + pattern + ')(?=[ ,.!?])', 'i').exec(rest);
    if (found) rest = rest.slice(0, found.index) + rest.slice(found.index + found[0].length);
    return found;
  };

  const relative = take('(?:in|after) ' + AMOUNT + '[ -]?(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)');
  if (relative) {
    const amount = NUMBERS[relative[1].toLowerCase()] ?? Number(relative[1]);
    const unit = relative[2][0].toLowerCase();
    const size = unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000;
    return { at: now.getTime() + Math.round(amount * size), repeat: '', rest: rest.trim() };
  }

  let repeat: TimePhrase['repeat'] = '', weekday = -1, offset: number | null = null, part = '';
  const every = take('(?:every|each) (day|weekday|week day|week|morning|afternoon|evening|night|sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?') || take('(daily|weekly|on weekdays)');
  if (every) {
    const word = every[1].toLowerCase();
    if (DAYS.includes(word)) { repeat = 'weekly'; weekday = DAYS.indexOf(word); }
    else if (/week ?day/.test(word)) repeat = 'weekdays';
    else if (/^week(?:ly)?$/.test(word)) repeat = 'weekly';
    else { repeat = 'daily'; if (/morning|afternoon|evening|night/.test(word)) part = word; }
  }
  const day = take('(?:on |next |this )?(?:(today|tonight|tomorrow)|' + DAY + ')(?: (morning|afternoon|evening|night))?')
    || take('(?:in the |this )(morning|afternoon|evening|night)');
  if (day) {
    if (day.length > 2) {
      const word = (day[1] || '').toLowerCase();
      if (word === 'tomorrow') offset = 1;
      else if (word) offset = 0;
      if (word === 'tonight') part = 'night';
      if (day[2]) weekday = DAYS.indexOf(day[2].toLowerCase());
      if (day[3]) part = day[3].toLowerCase();
    } else { part = day[1].toLowerCase(); offset = 0; }
  }

  let hours = -1, minutes = 0, half = '';
  const named = take('(?:at )?(noon|midday|midnight)');
  const clock = named ? null : take('(?:(?:at|by) )?(\\d{1,2})(?:[:.](\\d{2}))? ?(a\\.?m\\.?|p\\.?m\\.?)')
    || take('(?:at|by) (\\d{1,2})(?:[:.](\\d{2}))?(?: o\'?clock)?');
  if (named) { hours = /midnight/i.test(named[1]) ? 0 : 12; half = 'set'; }
  if (clock) {
    hours = Number(clock[1]); minutes = Number(clock[2] || 0); half = clock[3]?.[0].toLowerCase() || '';
    if (hours > 23 || minutes > 59 || (half && (hours < 1 || hours > 12))) return null;
  }
  // "in the morning" can follow the clock time.
  const later = take('(?:in the |at )(morning|afternoon|evening|night)');
  if (later) part = later[1].toLowerCase();

  if (hours < 0) {
    if (!part) return null;
    hours = part === 'morning' ? 9 : part === 'afternoon' ? 15 : part === 'evening' ? 18 : 21;
    half = 'set';
  }

  const at = new Date(now);
  at.setSeconds(0, 0);
  const ambiguous = !half && hours >= 1 && hours <= 12 && !(clock?.[1].length === 2 && clock[1].startsWith('0'));
  if (half === 'a') hours %= 12;
  if (half === 'p') hours = hours % 12 + 12;
  if (ambiguous) {
    if (part === 'morning') hours %= 12;
    else if (part) hours = hours % 12 + 12;
    else if (!repeat && !offset && weekday < 0) {
      // "at 7" means whichever seven o'clock comes next.
      const sooner = [hours % 12, hours % 12 + 12].find(hour => new Date(at).setHours(hour, minutes) > now.getTime());
      hours = sooner ?? (hours % 12 >= 7 ? hours % 12 : hours % 12 + 12);
    } else hours = hours === 12 || hours <= 6 ? hours % 12 + 12 : hours;
  }

  at.setHours(hours, minutes);
  if (weekday >= 0) {
    at.setDate(at.getDate() + (weekday - at.getDay() + 7) % 7);
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 7);
  } else if (offset) at.setDate(at.getDate() + offset);
  else if (at.getTime() <= now.getTime()) {
    if (offset === 0 && !repeat) return { passed: true };
    at.setDate(at.getDate() + 1);
  }
  while (repeat === 'weekdays' && (at.getDay() === 0 || at.getDay() === 6)) at.setDate(at.getDate() + 1);
  return { at: at.getTime(), repeat, rest: rest.trim() };
}

export function describeWhen(at: number, repeat: string, now = new Date()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
  const day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'on ' + date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  if (repeat === 'daily') return 'every day at ' + time;
  if (repeat === 'weekdays') return 'every weekday at ' + time;
  if (repeat === 'weekly') return 'every ' + date.toLocaleDateString('en-GB', { weekday: 'long' }) + ' at ' + time;
  return day + ' at ' + time;
}

const step = (tool: string, description: string, params: Record<string, any> = {}): DailyRequest => ({ steps: [{ tool, description, params }] });

function reminder(text: string, now: Date): DailyRequest | null {
  const asks = /\bremind me\b/i.exec(text);
  const sets = /^(?:set|add|create|make)\s+(?:me\s+)?(?:(?:a|an)\s+)?reminder\b/i.exec(text);
  // "remind me what a stack is" is a question, not a reminder.
  if ((!asks && !sets) || /\bremind me\s+(?:what|how|why|who|where|which)\b/i.test(text)) return null;
  const before = asks ? text.slice(0, asks.index).trim() : '';
  const after = asks ? text.slice(asks.index + asks[0].length) : text.slice(sets![0].length);
  // Only time words may come before "remind me": "every weekday at 7 remind me to stretch".
  if (before) {
    const lead = readTime(before, now);
    if (!lead || ('rest' in lead && lead.rest.replace(/[,\s]+/g, ''))) return null;
  }
  const time = readTime(before + ' ' + after, now);
  if (!time) return { ask: WHEN_HINT };
  if ('passed' in time) return { ask: 'That time has already passed today. When should I remind you?' };
  const what = time.rest.replace(/^[\s,:-]+|[\s,.!?]+$/g, '').replace(/^(?:(?:to|about|that|of|for)\s+)+/i, '').replace(/\s+(?:to|at|on|please)$/i, '').trim();
  if (!what) return { ask: 'What should I remind you about? Try “remind me at 6 pm to call mom”.' };
  return step('utility.reminder.add', 'Remind you ' + describeWhen(time.at, time.repeat, now) + ': ' + what, { text: what, at: time.at, repeat: time.repeat });
}

function routine(text: string, now: Date): DailyRequest | null {
  const remove = text.match(/^(?:delete|remove|cancel)\s+(?:(?:my|the)\s+)?(?:routine\s+(.{1,40})|(.{1,40}?)\s+routine)$/i);
  if (remove) {
    const name = (remove[1] || remove[2]).trim();
    return step('utility.routine.delete', 'Delete the ' + name + ' routine', { name });
  }
  if (!/^(?:create|make|add|set\s+up|save)\b[^:]{0,80}\broutine\b/i.test(text)) return null;
  const example = 'Try “create a start my day routine: open study workspace, set volume to 30”.';
  const parts = text.match(/^(.*?\broutine\b.*?)(?::(?!\d)\s*|\s+(?:that|which)\s+(?:will\s+)?|\s+with\s+|\s+to\s+)(.+)$/i);
  if (!parts) return { ask: 'What should the routine do? ' + example };
  let [, header, body] = parts;
  const time = readTime(header, now);
  if (time && 'rest' in time) header = time.rest;
  const named = header.match(/\broutine\s+(?:called|named)\s+(.{1,40})$/i)
    || header.match(/^(?:create|make|add|set\s+up|save)\s+(?:(?:a|an|my|the)\s+)?(?:new\s+)?(.{1,40}?)\s+routine\b/i);
  const name = named?.[1]?.trim().replace(/^(?:a|an|new)$/i, '');
  if (!name) return { ask: 'What should I call it? ' + example };
  const commands = body.split(/\s*(?:;|,\s*(?:and\s+|then\s+)?|\s+and\s+then\s+|\s+then\s+)\s*/i).filter(Boolean)
    .flatMap(piece => splitRequests(piece)).map(command => command.trim()).filter(Boolean);
  const date = time && 'at' in time ? new Date(time.at) : null;
  const clock = date ? String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0') : '';
  const repeat = !date ? '' : time && 'repeat' in time && time.repeat === 'weekdays' ? 'weekdays' : 'daily';
  return step('utility.routine.save', 'Save the ' + name + ' routine', { name, commands, time: clock, repeat });
}

export function parseDaily(command: string, now = new Date()): DailyRequest | null {
  const text = command.trim().replace(/[.!?]+$/, '');
  if (!text || text.length > 400 || /[\r\n]/.test(text)) return null;

  const capture = text.match(/^(?:save|keep|remember|store|capture)\s+(?:this|my|the|current)(?:\s+current)?(?:\s+(?:screen|layout|setup|windows))?\s+(?:as|into|to|in)\s+(?:(?:a|an|my|the)\s+)?(?:new\s+)?(.{1,40}?)\s+workspace$/i);
  const update = text.match(/^(?:update|replace|overwrite)\s+(?:(?:my|the)\s+)?(.{1,40}?)\s+workspace\s+(?:with|from)\s+(?:this|my|the)(?:\s+current)?(?:\s+(?:screen|layout|setup|windows))?$/i);
  if (capture || update) {
    const name = (capture || update)![1].trim();
    return step('utility.workspace.capture', 'Save your screen as the ' + name + ' workspace', { name, replace: !!update });
  }

  if (/^(?:(?:what(?:'s|\s+are)|show|list|check|read|tell\s+me)\s+(?:me\s+)?)?(?:(?:all\s+)?(?:my|the)\s+)?(?:reminders|routines)(?:\s+and\s+(?:reminders|routines))?$/i.test(text)
    || /^do\s+i\s+have\s+any\s+(?:reminders|routines)$/i.test(text)) {
    return step('utility.reminder.list', 'Read your reminders and routines');
  }
  const cancel = text.match(/^(?:cancel|delete|remove|stop|clear)\s+(?:(?:all\s+(?:of\s+)?)?(?:my|the)\s+|all\s+)?(.*?)\s*\breminders?(?:\s+(?:to|about|for)\s+(.+))?$/i);
  if (cancel) {
    const about = (cancel[2] || cancel[1] || '').trim();
    const all = !about && /\ball\b|reminders$/i.test(text);
    if (!about && !all) return { ask: 'Which reminder? Say “cancel the call mom reminder” or “cancel all reminders”.' };
    return step('utility.reminder.cancel', all ? 'Cancel all reminders' : 'Cancel the reminder about ' + about, { query: all ? 'all' : about });
  }

  return routine(text, now) || reminder(text, now);
}
