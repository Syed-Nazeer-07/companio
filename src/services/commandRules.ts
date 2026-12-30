import type { TaskStep } from '../types';

// Built-in commands. Every rule has to describe the whole sentence, so that a
// request which merely mentions an app ("why is reddit so slow") never opens it.
// Anything unmatched goes on to the on-device model or becomes conversation.

export interface RuleHit { intent: string; steps: TaskStep[] }
type Step = { tool: string; description: string; params?: Record<string, unknown>; verification?: string };

const step = (tool: string, description: string, params: Record<string, unknown> = {}, verification?: string): Step =>
  ({ tool, description, params, ...(verification ? { verification } : {}) });
const hit = (intent: string, ...steps: Step[]): RuleHit => ({
  intent,
  steps: steps.map((item, index) => ({ ...item, id: 'step_' + (index + 1), params: item.params || {}, status: 'pending' as const }))
});
const whole = (pattern: string) => new RegExp('^(?:' + pattern + ')$', 'i');

const OPEN = '(?:(?:open|launch|start|run|show(?: me)?|go to|visit|bring up|pull up|fire up|load|switch on)(?: up)? )';
const THE = '(?:(?:the|my) )?';
const SUFFIX = '(?: (?:app|application|website|web|site|page|client|chat|ai))?(?: (?:in|on) (?:the |my )?(?:default )?browser)?';
// "open x", "launch the x app", or just "x".
const named = (name: string, verb = OPEN) => whole(verb + '?' + THE + '(?:' + name + ')' + SUFFIX);

const SITES: Array<[string, string, string, string, string?]> = [
  ['chat ?gpt', 'browser.chatgpt.open', 'browser.chatgpt.open', 'Open ChatGPT in browser'],
  ['claude', 'browser.claude.open', 'browser.claude.open', 'Open Anthropic Claude in browser'],
  ['(?:google )?gemini', 'browser.gemini.open', 'browser.gemini.open', 'Open Google Gemini in browser'],
  ['whats ?app', 'browser.whatsapp.open', 'browser.whatsapp.open', 'Open WhatsApp Web in browser'],
  ['gmail|e?mail|email inbox', 'browser.gmail.open', 'browser.gmail.open', 'Open Gmail in browser'],
  ['reddit', 'browser.reddit.open', 'browser.reddit.open', 'Open Reddit in browser'],
  ['netflix', 'browser.netflix.open', 'browser.netflix.open', 'Open Netflix in browser'],
  ['twitter|x', 'browser.x.open', 'browser.x.open', 'Open X (Twitter) in browser'],
  ['youtube', 'browser.youtube.open', 'browser.youtube.open', 'Open YouTube in browser'],
  ['google', 'browser.google.open', 'browser.open_url', 'Open Google in the default browser', 'https://www.google.com'],
  ['deep ?seek', 'browser.deepseek.open', 'browser.open_url', 'Open DeepSeek AI Chat', 'https://chat.deepseek.com'],
  ['twitch', 'browser.twitch.open', 'browser.open_url', 'Open Twitch live streaming', 'https://www.twitch.tv'],
  ['linked ?in', 'browser.linkedin.open', 'browser.open_url', 'Open LinkedIn', 'https://www.linkedin.com'],
  ['google translate|translate|translator', 'browser.translate.open', 'browser.open_url', 'Open Google Translate', 'https://translate.google.com'],
  ['github|github repositories', 'browser.github', 'browser.open_url', 'Open GitHub in the browser', 'https://github.com']
];

const APPS: Array<[string, string, string, Record<string, unknown>?]> = [
  ['(?:windows )?(?:calculator|calc)', 'win.calculator.launch', 'Launch Windows Calculator'],
  ['note ?pad', 'win.notepad.launch', 'Launch Notepad'],
  ['(?:ms |microsoft )?paint', 'win.paint.launch', 'Launch Paint'],
  ['task ?manager|taskmgr', 'win.taskmgr.launch', 'Launch Task Manager'],
  ['snipping(?: tool)?', 'win.snipping.launch', 'Launch Snipping Tool'],
  ['command prompt|cmd', 'win.cmd.launch', 'Launch Command Prompt'],
  ['(?:windows )?power ?shell', 'win.powershell.launch', 'Launch Windows PowerShell'],
  ['(?:windows )?terminal', 'win.terminal.launch', 'Launch Windows Terminal'],
  ['(?:windows )?settings', 'win.settings.open', 'Open Windows Settings'],
  ['(?:windows )?(?:camera|webcam)', 'win.camera.launch', 'Launch Windows Camera'],
  ['(?:windows )?(?:clock|alarms?|timer|stop ?watch|clock (?:and|&) alarms)', 'win.clock.launch', 'Launch Clock & Alarms app'],
  ['(?:windows )?(?:weather|weather forecast)', 'win.weather.launch', 'Launch Windows Weather'],
  ['(?:microsoft |ms )?edge(?: browser)?', 'win.edge.launch', 'Launch Microsoft Edge browser'],
  ['(?:google )?chrome(?: browser)?', 'win.chrome.launch', 'Launch Google Chrome browser'],
  ['discord', 'win.discord.launch', 'Launch Discord'],
  ['steam', 'win.steam.launch', 'Launch Steam'],
  ['spotify', 'win.spotify.launch', 'Launch Spotify application'],
  ['vs ?code|visual studio code', 'win.vscode.launch', 'Launch Visual Studio Code', { path: '' }]
];

const percent = (value: string, what: string, lowest: number): number => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < lowest || amount > 100) {
    throw new Error(what + ' must be between ' + lowest + ' and 100%. No change was made.');
  }
  return amount;
};

const UP = '(?:increase|raise|turn up|boost)';
const DOWN = '(?:decrease|lower|turn down|reduce)';
const A_BIT = '(?: (?:a )?(?:little|bit|little bit)(?: more)?)?';
const VOLUME = '(?:(?:the|my) )?(?:(?:system|master) )?(?:volume|sound)';
const SCREEN = '(?:(?:the|my) )?(?:(?:screen|display) )?brightness';

function volume(text: string): RuleHit | null {
  const change = (delta: number) => hit('win.volume.change',
    step('win.volume.change', (delta > 0 ? 'Increase' : 'Decrease') + ' Windows master volume by ' + Math.abs(delta) + '%', { delta }));
  let m = text.match(whole('(' + UP + '|' + DOWN + ') ' + VOLUME + ' by (\\d{1,3}) ?(?:%|percent(?:age points?)?)?'));
  if (m) {
    const amount = percent(m[2], 'Volume adjustment', 1);
    return change(whole(UP).test(m[1]) ? amount : -amount);
  }
  if (whole('(?:volume up|louder|' + UP + ' ' + VOLUME + '|turn ' + VOLUME + ' up|make ' + VOLUME + A_BIT + ' (?:higher|louder|up)|' + VOLUME + A_BIT + ' (?:higher|louder|up))' + A_BIT).test(text)) return change(10);
  if (whole('(?:volume down|softer|quieter|' + DOWN + ' ' + VOLUME + '|turn ' + VOLUME + ' down|make ' + VOLUME + A_BIT + ' (?:lower|softer|quieter|down)|' + VOLUME + A_BIT + ' (?:lower|softer|quieter|down))' + A_BIT).test(text)) return change(-10);
  m = text.match(whole('(un)?mute(?: (?:(?:the|my) )?(?:(?:system|master) )?(?:volume|sound|audio|speakers?|system|pc|computer|laptop))?'));
  if (m) {
    const mute = !m[1];
    return hit(mute ? 'win.volume.mute' : 'win.volume.unmute', step('win.volume.mute', (mute ? 'Mute' : 'Unmute') + ' Windows master audio', { mute },
      'Audio mute scalar verified ' + mute));
  }
  m = text.match(whole('(?:(?:set|change|make|put|turn|adjust|keep|increase|decrease|raise|lower) )?' + VOLUME + '(?: level)?(?: (?:up|down))?(?: (?:to|at))? (\\d{1,3}) ?(?:%|percent)?'))
    || text.match(whole('(?:(?:set|put) (?:it )?(?:to )?)?(\\d{1,3}) ?(?:%|percent) volume'));
  if (m) {
    const level = percent(m[1], 'Volume', 0);
    return hit('win.volume.set', step('win.volume.set', 'Set system volume to ' + level + '%', { level },
      'Audio endpoint scalar verified within tolerance of ' + level + '%'));
  }
  if (whole('(?:(?:set|change|adjust) )?' + VOLUME).test(text)) {
    throw new Error('Specify a volume level, for example "set volume to 40%". No change was made.');
  }
  return null;
}

function brightness(text: string): RuleHit | null {
  const change = (delta: number) => hit('win.brightness.change',
    step('win.brightness.change', (delta > 0 ? 'Increase' : 'Decrease') + ' display brightness by ' + Math.abs(delta) + '%', { delta }));
  let m = text.match(whole('(' + UP + '|' + DOWN + '|dim|brighten) (?:' + SCREEN + '|(?:(?:the|my) )?screen) by (\\d{1,3}) ?(?:%|percent)?'));
  if (m) {
    const amount = percent(m[2], 'Brightness adjustment', 1);
    return change(whole(UP + '|brighten').test(m[1]) ? amount : -amount);
  }
  m = text.match(whole('(?:(?:set|change|make|put|turn|adjust|keep|increase|decrease|raise|lower|dim) )?' + SCREEN + '(?: level)?(?: (?:up|down))?(?: (?:to|at))? (\\d{1,3}) ?(?:%|percent)?'));
  if (m) {
    const level = percent(m[1], 'Brightness', 0);
    return hit('win.brightness.set', step('win.brightness.set', 'Set display brightness to ' + level + '%', { level }));
  }
  if (whole('(?:brightness down|dim (?:(?:the|my) )?(?:screen|display)|screen dimmer|' + DOWN + ' ' + SCREEN + '|turn ' + SCREEN + ' down|make (?:' + SCREEN + '|(?:(?:the|my) )?screen)' + A_BIT + ' (?:dimmer|darker|lower))' + A_BIT).test(text)) return change(-15);
  if (whole('(?:brightness up|brighten (?:(?:the|my) )?(?:screen|display)|screen brighter|' + UP + ' ' + SCREEN + '|turn ' + SCREEN + ' up|make (?:' + SCREEN + '|(?:(?:the|my) )?screen)' + A_BIT + ' (?:brighter|higher))' + A_BIT).test(text)) return change(15);
  return null;
}

const media = (action: string, intent: string, description: string) => hit(intent, step('win.media.control', description, { action }));

const KINDS: Record<string, string> = { pdf: 'pdf', image: 'image', photo: 'image', picture: 'image', video: 'video', song: 'music',
  zip: 'zip', document: 'document', doc: 'document', installer: 'installer', file: 'any', thing: 'any', one: 'any', download: 'any' };
const KIND = '(pdf|image|photo|picture|video|song|zip|document|doc|installer|file|thing|one)';
const NEWEST = '(?:latest|last|newest|most recent)';
const DAY = '(?: (today|yesterday))?';

/** "Open what I downloaded yesterday" and friends. */
function matchDownloadRule(text: string): { tool: string; description: string; params: Record<string, string> } | null {
  const plain = text.toLowerCase().replace(/[.!?]+$/, '').replace(/[’']s\b/g, 's');
  const open = (kind = 'download', when = 'latest') => ({ tool: 'win.downloads.open', params: { when, kind: KINDS[kind] },
    description: 'Open the newest download' + (when === 'latest' ? '' : ' from ' + when) });
  let m = new RegExp(`^open (?:the |my )?${NEWEST} (?:downloaded )?download$`).exec(plain);
  if (m) return open();
  m = new RegExp(`^open (?:the |my )?(?:${NEWEST} )?downloaded ${KIND}${DAY}$`).exec(plain)
    || new RegExp(`^open (?:the |my )?(?:${NEWEST} )?${KIND} (?:that )?i (?:just )?downloaded${DAY}$`).exec(plain);
  if (m) return open(m[1], m[2]);
  m = new RegExp(`^open (?:what|whatever) i (?:just )?downloaded${DAY}$`).exec(plain);
  if (m) return open('download', m[1]);
  m = /^open (today|yesterday)s download$/.exec(plain);
  if (m) return open('download', m[1]);
  m = /^(?:what did i download|(?:show|list)(?: me)? what i downloaded|(?:show|list)(?: me| my)? downloads from) (today|yesterday)$/.exec(plain)
    || /^(?:show|list)(?: me| my)? (today|yesterday)s downloads$/.exec(plain);
  if (m) return { tool: 'win.downloads.recent', params: { when: m[1] }, description: 'List downloads from ' + m[1] };
  return null;
}

export function matchCommandRule(command: string): RuleHit | null {
  const text = command.trim().replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .replace(/(?:,? (?:please|for me|right now|now|thanks|thank you))+$/i, '')
    .trim();
  if (!text || text.length > 200) return null;
  const is = (pattern: string) => whole(pattern).test(text);
  let m: RegExpMatchArray | null;

  if (is('(?:close|quit) ' + THE + '(?:calculator|calc)')) {
    return hit('win.calculator.close', step('win.calculator.close', 'Close Windows Calculator', {}, 'Calculator process terminated'));
  }
  if (is('close ' + THE + '(?:current|this|active) (?:browser )?tab')) return hit('browser.close_tab', step('browser.close_tab', 'Close active browser tab'));

  for (const [name, intent, tool, description, url] of SITES) {
    // A lone "x" or "mail" is too little to go on without "open".
    if (named(name).test(text) && !/^(?:x|e?mail)$/i.test(text)) {
      return hit(intent, step(tool, description, url ? { url } : {}, 'Windows browser handoff only; page loading is unverified'));
    }
  }
  if (is('check (?:my )?(?:e-?mails?|gmail|inbox)')) return hit('browser.gmail.open', step('browser.gmail.open', 'Open Gmail in browser'));
  if (is('go to my repositories')) return hit('browser.github', step('browser.open_url', 'Open GitHub in the browser', { url: 'https://github.com' }));

  // YouTube.
  if (is('(?:play|watch|find|open) (?:(?:the )?(?:latest|newest|new) (?:youtube )?video (?:from|by|of) carryminati|carryminati(?:\'s)? (?:latest|newest|new) (?:youtube )?video|(?:the )?(?:latest|newest|new) carryminati (?:youtube )?video)')) {
    return hit('browser.youtube.latest_known', step('browser.youtube.latest_known',
      'Open the newest public CarryMinati upload listed by the verified channel feed in the default browser', {},
      'YouTube channel feed identity and Windows handoff only; playback not verified'));
  }
  m = text.match(whole('(?:play|watch|find|open) (?:the )?(?:latest|newest|new) (?:youtube )?video (?:from|by|of) (.{2,100})'));
  if (m) {
    return hit('browser.youtube.creator_latest', step('browser.youtube.search_and_play', `Find the latest upload on ${m[1]}'s verified YouTube channel and play it`,
      { creator: m[1].trim(), latest: true }, 'Exact creator matched, newest channel video and playback checked'));
  }
  m = text.match(whole('(?:play|watch|open|find) (?:(?:a|some|the) )?((?:latest |newest |new )?)carryminati(?:\'s)?((?: (?:latest|newest|new|most recent))?)(?: videos?)?(?: on youtube)?((?: (?:and )?(?:in |go )?full ?screen)?)'));
  if (m) {
    const latest = !!(m[1] || m[2]).trim();
    const steps = [step('browser.youtube.search_and_play', latest ? "Find CarryMinati's latest channel upload and play it" : 'Search and play a CarryMinati video',
      { creator: 'CarryMinati', latest }, 'Video element playing and URL contains watch?v=')];
    if (m[3]) steps.push(step('browser.youtube.control', 'Toggle fullscreen video playback', { action: 'fullscreen' }));
    return hit('browser.youtube.carryminati', ...steps);
  }
  if (is('(?:play|watch|open|find) (?:(?:a|the) )?(?:bro code(?: python)?(?: tutorial| video| course)?(?: on youtube)?|python tutorial (?:by bro code )?on youtube|python tutorial by bro code)')) {
    return hit('browser.youtube.bro_code', step('browser.youtube.search_and_play', 'Find a Python tutorial by Bro Code and open it',
      { creator: 'Bro Code', topic: 'Python tutorial' }, 'Video playing on YouTube'));
  }
  if (is('pause (?:(?:the|this|my) )?(?:youtube )?(?:video|youtube)(?: on youtube)?')) {
    return hit('browser.youtube.pause', step('browser.youtube.control', 'Pause current YouTube video', { action: 'pause' }));
  }
  if (is('(?:go (?:to )?|enter |toggle )full ?screen(?: mode)?|(?:(?:make|set|put) )?(?:(?:the|this) )?(?:youtube )?video (?:(?:to|in) )?full ?screen|full ?screen (?:the |this )?(?:youtube )?video')) {
    return hit('browser.youtube.fullscreen', step('browser.youtube.control', 'Set YouTube video to fullscreen', { action: 'fullscreen' }));
  }

  // A few fixed sequences.
  if (is('open chrome and (?:search|find|look up)(?: for)? (?:the )?(?:latest )?python(?: release)?(?: and (?:open )?(?:the )?(?:official )?(?:python )?documentation)?|open chrome and open (?:the )?python documentation')) {
    return hit('multi_step.python_docs',
      step('browser.search_google', 'Search Google for the latest Python release', { query: 'latest Python release' }),
      step('browser.open_url', 'Navigate to official Python documentation', { url: 'https://docs.python.org/3/' }, 'Python docs page title loaded'));
  }
  if (is('open spotify(?:,| and| then| and then)? (?:play (?:music|my playlist) (?:and )?)?(?:set )?(?:the )?volume to 30 ?(?:%|percent)?')) {
    return hit('multi_step.spotify_volume',
      step('win.spotify.launch', 'Launch Spotify desktop client'),
      step('win.media.control', 'Start playback of favorite playlist', { action: 'play' }),
      step('win.volume.set', 'Lower system master volume to 30%', { level: 30 }, 'System audio endpoint volume verified at 30%'));
  }
  if (is('open (?:vs ?code|visual studio code) (?:with|and open|in) (?:(?:the|my|a) )?project folder')) {
    return hit('multi_step.vscode_project', step('win.vscode.launch', 'Launch VS Code with project folder', { path: '' }, 'Code.exe process running'));
  }

  // Music.
  m = text.match(whole('(?:open spotify (?:and|then) )?play (.{1,100}?) (?:on|in|using) spotify'))
    || text.match(whole('(?:open spotify (?:and|then)|on spotify,?) play (.{1,100})'));
  if (m && !/^(?:(?:some|the|my|a) )?(?:music|songs?|liked songs|playlist)$/i.test(m[1])) {
    const song = m[1].replace(/^(?:the )?(?:song|track) /i, '').trim();
    return hit('win.spotify.play', step('win.spotify.play_track', `Play ${song} on Spotify`, { query: song }));
  }
  if (is('play (?:(?:some|the|my|a) )?(?:music|songs?|liked songs)(?: on spotify)?|(?:play )?(?:my )?liked songs')) return media('play', 'win.media.play', 'Play music on media player');
  if (is('pause (?:(?:the|my|this) )?(?:music|song|track|playback)')) return media('pause', 'win.media.pause', 'Pause music playback');
  if (is('resume (?:(?:the|my|this) )?(?:music|song|track|playback)')) return media('play', 'win.media.resume', 'Resume music playback');
  if (is('(?:skip|next) (?:(?:the|this) )?(?:song|track)')) return media('next', 'win.media.skip', 'Skip to next track');

  const sound = volume(text) || brightness(text);
  if (sound) return sound;

  // Windows actions.
  if (is('lock (?:(?:my|the|this) )?(?:pc|computer|laptop|workstation|screen)')) {
    return hit('win.system.lock', step('win.system.lock', 'Lock Windows workstation', {}, 'Lock command dispatched'));
  }
  if (is('show (?:me )?' + THE + 'desktop|go to ' + THE + 'desktop|minimi[sz]e (?:all|everything)(?: (?:(?:the|my) )?windows)?')) {
    return hit('win.desktop.show', step('win.desktop.show', 'Show Desktop and minimize all windows'));
  }
  if (is('minimi[sz]e (?:(?:the|this|my) )?(?:(?:current|active) )?(?:window|current app)|minimi[sz]e (?:this|it)')) {
    return hit('win.window.minimize', step('win.window.minimize', 'Minimize active foreground window'));
  }
  if (is('(?:(?:take|capture|save|grab|get|click) )?(?:(?:a|the|my) )?(?:screen ?shot|screen capture)(?: (?:of )?(?:(?:my|the|this) )?(?:screen|desktop))?|(?:capture|take|save) (?:(?:a|the|my) )?(?:screen|ss)')) {
    return hit('win.screenshot', step('win.screenshot', 'Take high-resolution monitor screenshot', {}, 'PNG file saved to Pictures/Companio_Captures'));
  }
  if (is('(?:empty|clear) (?:(?:the|my|windows) )*(?:recycle bin|trash)')) return hit('win.recyclebin.empty', step('win.recyclebin.empty', 'Empty Windows Recycle Bin'));

  const ASK = '(?:(?:what(?:\'s| is| are)|how(?:\'s| is)|how much|check|show(?: me)?|get|tell me|give me|open) )?(?:(?:my|the|current) )?';
  if (is(ASK + '(?:(?:battery|power) (?:level|percentage|status|percent|life)|battery)(?: (?:do i have|is left|left|now|remaining))*')) {
    return hit('win.battery.get', step('win.battery.get', 'Check battery status and level'));
  }
  if (is(ASK + '(?:(?:system|pc|computer|laptop) (?:specs|specifications|info|information|hardware)|hardware(?: (?:info|specs|details))?)')) {
    return hit('win.system.specs', step('win.system.specs', 'Check CPU, RAM, and OS system specs'));
  }
  if (is(ASK + '(?:ip(?: address)?|network status|wi-?fi status)')) return hit('win.network.ip', step('win.network.ip', 'Get local IP address and network status'));

  if (is('take (?:a )?(?:photo|picture|selfie)')) return hit('win.camera.launch', step('win.camera.launch', 'Launch Windows Camera'));
  if (is('(?:set|start|create|add) (?:(?:a|an|the) )?(?:alarm|timer|stop ?watch)(?: (?:for|at) .{1,30})?')) {
    return hit('win.clock.launch', step('win.clock.launch', 'Launch Clock & Alarms app'));
  }
  if (is('(?:(?:what(?:\'s| is)|how(?:\'s| is)|check|show(?: me)?|open) )?(?:(?:the|today\'?s) )?(?:weather|forecast)(?: (?:forecast|like|today|tonight|tomorrow))*(?: (?:in|for|at) .{1,40})?')) {
    return hit('win.weather.launch', step('win.weather.launch', 'Launch Windows Weather'));
  }

  // "turn off wifi", "bluetooth on": flips the radio itself.
  const radio = text.match(whole('(?:turn |switch )?(on|off|enable|disable) ' + THE + '(wi-?fi|bluetooth)'))
    || text.match(whole('(?:(?:turn|switch) )?' + THE + '(wi-?fi|bluetooth) (on|off)'))
    || text.match(whole('(enable|disable) ' + THE + '(wi-?fi|bluetooth)'));
  if (radio) {
    const [a, b] = [radio[1].toLowerCase(), radio[2].toLowerCase()];
    const word = /^(?:on|off|enable|disable)$/.test(a) ? a : b;
    const which = /^wi|^blue/.test(a) ? a : b;
    const params = { radio: which.startsWith('wi') ? 'wifi' : 'bluetooth', state: word === 'on' || word === 'enable' ? 'on' : 'off' };
    return hit('win.radio.set', step('win.radio.set', `Turn ${params.radio === 'wifi' ? 'Wi-Fi' : 'Bluetooth'} ${params.state}`, params));
  }

  m = text.match(whole('(?:' + OPEN + '|(?:turn|switch) (?:on|off) |enable |disable |check (?:for )?)?' + THE + '(wi-?fi|bluetooth|display|windows updates?)( settings)?'));
  if (m && (m[2] || text.toLowerCase() !== m[1].toLowerCase())) {
    const found = m[1].toLowerCase();
    const category = /^wi/.test(found) ? 'wifi' : /^blue/.test(found) ? 'bluetooth' : /^display/.test(found) ? 'display' : 'update';
    return hit('win.settings.category', step('win.settings.category', `Open Windows ${category.toUpperCase()} Settings`, { category }));
  }

  if (is('(?:clear|empty) ' + THE + 'clipboard')) return hit('win.clipboard.clear', step('win.clipboard.clear', 'Clear Windows clipboard content'));
  if (is('(?:(?:read|show(?: me)?|check|get|what(?:\'s| is) (?:on|in)) )?' + THE + '(?:current )?clipboard(?: (?:contents?|history))?')) {
    return hit('win.clipboard.read', step('win.clipboard.read', 'Read current clipboard content'));
  }

  // Daily-driver power tools (Phase 4 & 5)
  m = text.match(whole('(?:turn |switch )?(on|off|enable|disable) ' + THE + 'night ?light'))
    || text.match(whole('(?:(?:turn|switch) )?' + THE + 'night ?light (on|off)'));
  if (m) {
    const enabled = /^(?:on|enable)$/i.test(m[1]);
    return hit('win.nightlight.set', step('win.nightlight.set', (enabled ? 'Turn on' : 'Turn off') + ' Night Light', { enabled }));
  }
  m = text.match(whole('(?:turn |switch )?(on|off|enable|disable) ' + THE + '(?:do not disturb|dnd|focus assist)'))
    || text.match(whole('set focus assist (?:to )?(off|priority|alarms)'));
  if (m) {
    const rawMode = m[1].toLowerCase();
    const mode = rawMode === 'on' || rawMode === 'enable' || rawMode === 'priority' ? 'priority'
      : rawMode === 'alarms' ? 'alarms' : 'off';
    return hit('win.focusassist.set', step('win.focusassist.set', 'Set Focus Assist to ' + mode, { mode }));
  }
  m = text.match(whole('(un)?mute (?:(?:the|my) )?(?:mic|microphone)'));
  if (m) {
    const mute = !m[1];
    return hit('win.mic.mute', step('win.mic.mute', (mute ? 'Mute' : 'Unmute') + ' microphone', { mute }));
  }
  if (is('(?:list|show)(?: my)? (?:audio|sound|output) devices')) {
    return hit('win.audio.devices', step('win.audio.devices', 'List audio output devices'));
  }
  m = text.match(whole('switch (?:(?:the|my) )?(?:audio|sound|output) (?:device )?to (.{2,80})'));
  if (m) {
    const device = m[1].trim();
    return hit('win.audio.switch', step('win.audio.switch', 'Switch audio output to ' + device, { device }));
  }
  if (is('(?:copy|grab|read|extract) (?:the )?text (?:from|on) (?:(?:the|my) )?screen')) {
    return hit('win.ocr.copy', step('win.ocr.copy', 'Copy visible text from active window'));
  }
  const download = matchDownloadRule(text);
  if (download) {
    return hit(download.tool, step(download.tool, download.description, download.params));
  }
  if (is('(?:list|show)(?: my)? (?:recent|latest|newest) downloads')) {
    return hit('win.downloads.recent', step('win.downloads.recent', 'List recent downloads', { limit: 10 }));
  }
  if (is('organi[sz]e (?:my )?downloads(?: folder)?')) {
    return hit('win.downloads.organize', step('win.downloads.organize', 'Organize Downloads folder', { apply: true }));
  }
  m = text.match(whole('read (?:(?:the|my) )?(?:file|doc|document|pdf) (.{2,100})'));
  if (m) {
    const query = m[1].trim();
    return hit('win.doc.read', step('win.doc.read', 'Read document ' + query, { query }));
  }
  if (is('(?:read|summari[sz]e) (?:this|my|the)(?: shared)?(?: browser)? tab')) {
    return hit('browser.tab.read', step('browser.tab.read', 'Read text from your shared tab'));
  }
  if (is('(?:list|show)(?: my| open)?(?: browser)? tabs')) {
    return hit('browser.tabs.list', step('browser.tabs.list', 'List open browser tabs'));
  }

  m = text.match(whole('(?:(?:start|begin|set|open) )?(?:(?:a|an|the|my) )?(?:(\\d{1,3})[ -]?(?:min|minute)s? )?(?:pomodoro|focus mode|focus session|study timer)(?: (?:timer|session))?(?: (?:for )?(\\d{1,3}) ?(?:min|minute)s?)?'));
  if (m) {
    const minutes = Number(m[1] || m[2] || 25);
    return hit('utility.pomodoro.start', step('utility.pomodoro.start', `Start ${minutes}-minute Pomodoro focus session`, { minutes }));
  }

  // Explorer and folders. "music" alone is not a request to open anything.
  m = text.match(whole(OPEN + THE + '(?:file explorer|explorer|files)(?: (?:at|to|in) ' + THE + '(downloads|documents|desktop|pictures|music|videos))?(?: folder)?'))
    || text.match(whole('(?:' + OPEN + THE + '|go to ' + THE + ')(downloads|documents|desktop|pictures|music|videos)(?: folder)?'))
    || text.match(whole(THE + '(downloads|documents|pictures) folder'))
    || text.match(whole('(?:file explorer)'));
  if (m) {
    const folder = (m[1] || '').toLowerCase();
    return hit('win.explorer.open', step('win.explorer.open', `Open File Explorer at ${folder || 'Home'}`, { folder }));
  }

  for (const [name, tool, description, params] of APPS) {
    if (named(name).test(text)) return hit(tool, step(tool, description, params || {}));
  }

  // Searches with a named site.
  const search = (intent: string, what: string, tool: string, query: string) => hit(intent, step(tool, `Search ${what} for "${query}"`, { query }));
  m = text.match(whole('(?:search )?wikipedia (?:for )?(.+)')) || text.match(whole('(?:(?:search|look up)(?: for)? )?(.+?) on (?:wikipedia|wiki)'));
  if (m) return search('browser.wikipedia.search', 'Wikipedia', 'browser.wikipedia.search', m[1]);
  m = text.match(whole('search amazon for (.+)')) || text.match(whole('(?:buy|search for|find|look up) (.+?) (?:on amazon|online)'));
  if (m) return search('browser.amazon.search', 'Amazon', 'browser.amazon.search', m[1]);
  m = text.match(whole('(?:search (?:google )?maps for|(?:show (?:me )?)?directions to|where is) (.+?)(?: on (?:google )?maps)?'))
    || text.match(whole('(?:find|search(?: for)?|show(?: me)?) (.+?) on (?:google )?maps'));
  if (m) return search('browser.maps.search', 'Google Maps', 'browser.maps.search', m[1]);
  m = text.match(whole('search google for (.+)')) || text.match(whole('search(?: for)? (.+?) on google'));
  if (m) return search('browser.search_google', 'Google', 'browser.search_google', m[1]);

  if (is('open (?:five|5) (?:(?:machine learning|ml|ai|research) )*tabs(?: .{0,40})?')) {
    return hit('browser.open_tabs', step('browser.open_tabs', 'Open five machine learning research tabs', {
      urls: ['https://arxiv.org/list/cs.LG/recent', 'https://huggingface.co/models', 'https://github.com/trending/python', 'https://paperswithcode.com', 'https://distill.pub']
    }));
  }
  return null;
}
