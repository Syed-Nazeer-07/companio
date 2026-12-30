// Strict, fast grammar for user-requested website navigation. URLs never run
// through a model or get interpreted as shell commands.
export type WebCommand = {
  tool: 'browser.open_url' | 'browser.search_google';
  params: { url: string; browser?: 'chrome' | 'edge' } | { query: string };
  description: string;
};

const WELL_KNOWN_SITES: Record<string, string> = {
  'wikipedia': 'https://www.wikipedia.org',
  'amazon': 'https://www.amazon.com',
  'instagram': 'https://www.instagram.com',
  'facebook': 'https://www.facebook.com',
  'stack overflow': 'https://stackoverflow.com',
  'leetcode': 'https://leetcode.com',
  'neetcode': 'https://neetcode.io',
  'codeforces': 'https://codeforces.com',
  'coursera': 'https://www.coursera.org',
  'geeksforgeeks': 'https://www.geeksforgeeks.org',
  'google': 'https://www.google.com',
  'google maps': 'https://www.google.com/maps',
  'google drive': 'https://drive.google.com',
  'google docs': 'https://docs.google.com',
  'google classroom': 'https://classroom.google.com',
  'hacker news': 'https://news.ycombinator.com',
  'quora': 'https://www.quora.com',
  'python documentation': 'https://docs.python.org/3/',
  'microsoft learn': 'https://learn.microsoft.com',
  'khan academy': 'https://www.khanacademy.org',
  'google sheets': 'https://sheets.google.com',
  'google calendar': 'https://calendar.google.com',
  'perplexity': 'https://www.perplexity.ai',
  'freecodecamp': 'https://www.freecodecamp.org',
  'free code camp': 'https://www.freecodecamp.org',
  'mdn': 'https://developer.mozilla.org',
  'hugging face': 'https://huggingface.co',
  'arxiv': 'https://arxiv.org',
  'figma': 'https://www.figma.com',
  'canva': 'https://www.canva.com',
  'npm': 'https://www.npmjs.com',
  'pypi': 'https://pypi.org',
  'twitter': 'https://x.com'
};

const ASSISTANT_SITES: Record<string, string> = {
  'chatgpt': 'https://chatgpt.com', 'chat gpt': 'https://chatgpt.com', 'claude': 'https://claude.ai',
  'gemini': 'https://gemini.google.com', 'youtube': 'https://www.youtube.com', 'yt': 'https://www.youtube.com',
  'gmail': 'https://mail.google.com', 'whatsapp': 'https://web.whatsapp.com', 'github': 'https://github.com',
  'netflix': 'https://www.netflix.com', 'reddit': 'https://www.reddit.com', 'linkedin': 'https://www.linkedin.com'
};

// "open ChatGPT on Chrome and Claude on Edge": each site goes to the browser named.
// Returns null unless every part is a known site followed by a browser.
export function parseNamedBrowserOpen(input: string): WebCommand[] | null {
  const match = input.trim().match(/^(?:open|launch|start|go\s+to)\s+(.+?)\s*[.!?]*$/i);
  if (!match || match[1].length > 300) return null;
  const commands: WebCommand[] = [];
  for (const raw of match[1].split(/\s*(?:,|\band\s+then\b|\bthen\b|\band\b)\s*/i).filter(Boolean)) {
    const part = raw.replace(/^(?:open|launch)\s+/i, '').match(/^(.+?)\s+(?:on|in)\s+(?:the\s+)?(?:google\s+|microsoft\s+)?(chrome|edge)(?:\s+browser)?$/i);
    const name = part?.[1].trim();
    const url = name ? ASSISTANT_SITES[name.toLowerCase()] || WELL_KNOWN_SITES[name.toLowerCase()] : undefined;
    if (!part || !url) return null;
    const browser = part[2].toLowerCase() as 'chrome' | 'edge';
    commands.push({ tool: 'browser.open_url', params: { url, browser }, description: 'Open ' + name + ' in ' + (browser === 'edge' ? 'Edge' : 'Chrome') });
  }
  return commands.length && commands.length <= 4 ? commands : null;
}

// Text that goes on to ask for another action must not be swallowed by a search.
function startsAnotherStep(text: string): boolean {
  return /(?:,|\band\b|\bthen\b)\s*(?:then\s+)?(?:open|launch|start|close|set|turn|mute|unmute|take|delete|empty|send|type|run|shut|restart|create|add|play)\b/i.test(text);
}

// "open yt and search X" (or "... and play X") is one search on that site.
export function mergeOpenAndSearch(input: string): string {
  const match = input.match(/^(\s*(?:please\s+)?)(?:open|go\s+to|launch)\s+(youtube|yt|google|chrome|edge|wikipedia|github|reddit|spotify)\s*(?:,|and(?:\s+then)?|then)\s*(search|play)\s+(?:for\s+|about\s+)?(.+?)\s*[.!?]?$/i);
  if (!match || startsAnotherStep(match[4])) return input;
  const [, lead, rawSite, verb, query] = match;
  const site = rawSite.toLowerCase() === 'yt' ? 'youtube' : rawSite.toLowerCase();
  // "open Spotify and play X" is one request to play X there.
  if (site === 'spotify') return verb.toLowerCase() === 'play' && !/^(?:(?:some|the|my|a) )?(?:music|songs?|liked songs|playlist)\b/i.test(query) ? lead + 'play ' + query + ' on spotify' : input;
  if (verb.toLowerCase() === 'play') return site === 'youtube' ? lead + 'search youtube for ' + query : input;
  return lead + (['google', 'chrome', 'edge'].includes(site) ? 'search for ' + query : 'search ' + site + ' for ' + query);
}

// After "open YouTube", a search that names no site means YouTube.
export function searchOnOpenSite(command: WebCommand, request: string, previousRequest: string): WebCommand {
  if (command.tool !== 'browser.search_google' || !('query' in command.params)) return command;
  if (/\b(?:google|web|internet|browser)\b/i.test(request)) return command;
  if (!/^\s*(?:please\s+)?(?:open|launch|go\s+to)\s+(?:youtube|yt|you\s+tube)\s*[.!?]*\s*$/i.test(previousRequest)) return command;
  const query = command.params.query;
  return { tool: 'browser.open_url', params: { url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query) }, description: 'Search youtube for ' + query };
}

export function parseWebCommand(input: string): WebCommand | null {
  if (typeof input !== 'string' || input.length > 2048) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Spoken push-to-talk often starts with the character's name; remove only
  // that exact wake prefix. The action guard separately checks the remainder.
  const normalized = trimmed.replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:companio|companion)(?:\s*[,:\-]\s*|\s+)(?=\S)/i, '').trim();

  // Direct searches on popular sites use the user's real default browser,
  // without opening an isolated Edge automation profile or using an LLM.
  const destinations: Record<string, (query: string) => string> = {
    youtube: q => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q),
    wikipedia: q => 'https://en.wikipedia.org/wiki/Special:Search?search=' + encodeURIComponent(q),
    github: q => 'https://github.com/search?q=' + encodeURIComponent(q) + '&type=repositories',
    reddit: q => 'https://www.reddit.com/search/?q=' + encodeURIComponent(q),
    'google maps': q => 'https://www.google.com/maps/search/' + encodeURIComponent(q),
    'stack overflow': q => 'https://stackoverflow.com/search?q=' + encodeURIComponent(q)
  };
  const lead = normalized.replace(/^(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?/i, '');
  const spoken = mergeOpenAndSearch(lead).replace(/\byt\b/gi, 'youtube');
  const siteFirst = spoken.match(/^search\s+(?:(?:on|in)\s+)?(youtube|wikipedia|github|reddit|google maps|stack overflow)\s+(?:for|about)\s+(.+?)\s*[.!?]?$/i);
  const termFirst = spoken.match(/^(?:search(?:\s+for)?|look\s+up|find)\s+(.+?)\s+(?:on|in)\s+(youtube|wikipedia|github|reddit|google maps|stack overflow)\s*[.!?]?$/i);
  const videoSearch = spoken.match(/^find\s+(?:videos?|tutorials?)\s+(?:about|for|on)\s+(.+?)\s+on\s+youtube\s*[.!?]?$/i);
  const provider = siteFirst?.[1] || (videoSearch ? 'youtube' : termFirst?.[2]);
  const term = siteFirst?.[2] || videoSearch?.[1] || termFirst?.[1];
  if (provider && term) {
    const query = term.trim().replace(/[!?]+$/, '').trim();
    const site = provider.toLowerCase();
    if (!query || query.length > 500) return null;
    const destination = destinations[site];
    if (!destination) return null;
    return {
      tool: 'browser.open_url',
      params: { url: destination(query) },
      description: 'Search ' + provider + ' for ' + query
    };
  }

  // Don't guess a domain for a brand or organization. Offer an explicit
  // default-browser search for its official site instead of fabricating
  // successful navigation to an unverified address.
  const official = lead.match(/^(?:open|visit|go\s+to|find)\s+(?:the\s+)?(?:official\s+)?(?:website|site)\s+(?:of|for)\s+(.+?)\s*[.!?]?$/i);
  if (official) {
    const name = official[1].trim().replace(/[!?]+$/, '').trim();
    if (!name || name.length > 100 || /\b(?:and\s+then|delete|execute|run\s+a\s+command)\b/i.test(name)) return null;
    return {
      tool: 'browser.search_google',
      params: { query: name + ' official website' },
      description: 'Search for the official website of ' + name
    };
  }

  const search = normalized.match(/^(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:search\s+(?:(?:the\s+)?web|(?:the\s+)?internet|google|on\s+google|(?:in\s+)?(?:my\s+)?default\s+browser)\s+for|search\s+for|look\s+up)\s+(.+?)\s*[.!?]?$/i);
  if (search) {
    const query = search[1].trim();
    if (query && query.length <= 1024) {
      return { tool: 'browser.search_google', params: { query }, description: 'Search the web for ' + query };
    }
    return null;
  }

  // A bare "search X" or "google X" is a web search.
  const bare = spoken.match(/^(search|google)\s+(.+?)\s*[.!?]?$/i);
  if (bare) {
    const query = bare[2].trim();
    const local = /^(?:my|for|in|inside|windows|files?|folders?|apps?|the\s+(?:clipboard|computer|pc|laptop|file))\b/i.test(query);
    const unfinished = /\b(?:for|about|on|in)$/i.test(query) || /^(?:youtube|wikipedia|github|reddit|stack overflow)\b/i.test(query)
      || /^(?:is|was|has|had|are|will|can|does|did)\b/i.test(query);
    const product = bare[1].toLowerCase() === 'google' && /^(?:maps|drive|docs|sheets|calendar|classroom|chrome)$/i.test(query);
    if (!local && !unfinished && !product && query.length <= 500 && !startsAnotherStep(query)) {
      return { tool: 'browser.search_google', params: { query }, description: 'Search the web for ' + query };
    }
  }

  const requested = normalized.match(/^(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:open|visit|go\s+to|browse|launch)\s+(?:(?:the|website|site)\s+)?(.+?)\s*[.!?]?$/i);
  if (!requested) return null;
  const address = requested[1].trim().replace(/[.!]$/, '');
  const known = WELL_KNOWN_SITES[address.toLowerCase()];
  if (known) return { tool: 'browser.open_url', params: { url: known }, description: 'Open ' + address };
  const isAddress = /^(?:(?:https?:\/\/)?(?:www\.)?)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}(?::\d{2,5})?(?:[/?#][^\s]*)?$/i.test(address);
  if (!isAddress || address.length > 2048) return null;
  // The native process validates the complete URI again before handing it to
  // Windows. Frontend matching is only intent detection, not a trust boundary.
  return { tool: 'browser.open_url', params: { url: address }, description: 'Open website ' + address };
}

// One message can ask for several things. Each part is then planned like its own message.
const VERB = /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?(open|launch|start|search|google|find|look\s+up|play|watch|listen|pause|resume|skip|stop|mute|unmute|set|change|turn(?:\s+(?:up|down|on|off))?|make|increase|decrease|raise|lower|dim|brighten|take|capture|show|go\s+to|visit|check|minimize|enable|switch|close|quit|delete|remove|clear|empty|read|tell|study|analyze|solve|fix|install|shutdown|restart|lock|call)\b/i;
// What follows these is content to keep, not another request.
const LITERAL = /^(?:take a note|add (?:a )?note|note\b|remember|save|copy|create|type|write|computer task|click|inspect|send|email|message|remind)\b/i;
const CONNECTOR = /(\s*,\s*(?:and\s+|then\s+)?|\s+(?:and\s+then|and\s+also|after\s+that|followed\s+by|then|and|also|plus)\s+)/i;

export function splitRequests(command: string): string[] {
  const text = command.trim().replace(/[.!?]+$/, '');
  if (!text || text.length > 1000 || /["“”]/.test(text) || LITERAL.test(text)) return [command];
  const pieces = text.split(CONNECTOR);
  const clauses: string[] = [];
  let verb = '';
  for (let i = 0; i < pieces.length; i += 2) {
    const piece = pieces[i].trim();
    if (!piece) continue;
    const own = VERB.exec(piece)?.[1];
    const joiner = pieces[i - 1] || ' ';
    if (own) {
      clauses.push(piece);
      verb = own;
    } else if (!clauses.length) {
      return [command];
    } else if (YOUTUBE_END.test(piece) && /^(?:open|launch)\s+(?:the\s+)?(?:vs ?code|vscode|visual studio code|notepad|calculator|chrome|edge|claude|chatgpt|settings|file explorer|spotify|camera|paint)$/i.test(clauses[clauses.length - 1])) {
      clauses.push('play ' + piece); // "open VS Code and <a course> on YouTube"
    } else if (/^(?:open|launch|start)$/i.test(verb) && !/then|after|followed/i.test(joiner) && piece.split(/\s+/).length <= 3) {
      clauses.push(verb + ' ' + piece); // "open edge and chrome"
    } else if (/^(?:(?:the|my)\s+)?(?:screen\s+)?(?:brightness|volume|sound)\b/i.test(piece) &&
        (/^(?:increase|decrease|raise|lower|dim|turn\s+up|turn\s+down|mute|unmute)$/i.test(verb) ||
          (/^(?:set|change)$/i.test(verb) && /\b(?:to|at|by)\b/i.test(piece)))) {
      clauses.push(verb + ' ' + piece); // "increase brightness and volume"
    } else {
      clauses[clauses.length - 1] += joiner + piece; // "search for tom and jerry"
    }
  }
  // "open YouTube and search X" stays one search on that site.
  for (let i = 0; i + 1 < clauses.length; i++) {
    const pair = clauses[i] + ' and ' + clauses[i + 1];
    const merged = mergeOpenAndSearch(pair);
    if (merged !== pair) clauses.splice(i, 2, merged);
  }
  return clauses.length > 1 && clauses.length <= 8 ? clauses : [command];
}

// Desktop skills: arranging windows, typing into an app, playing the first
// YouTube result and searching in a named browser. No model is involved.
export type SkillStep = { tool: string; params: Record<string, string>; description: string };

const KNOWN_APPS = 'vs ?code|vscode|visual studio code|notepad|calculator|chrome|edge|claude|chatgpt|settings|file explorer|spotify|camera|paint';
const YOUTUBE_END = /\s+(?:on|from|in)\s+(?:youtube|yt)$/i;

function place(kind: 'app' | 'url' | 'video' | 'playlist', target: string, position = 'any', browser = 'default'): SkillStep {
  const what = kind === 'video' ? 'the first video for “' + target + '”' : kind === 'playlist' ? 'the first playlist for “' + target + '”'
    : kind === 'url' ? target.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '').slice(0, 60) : target;
  const where: Record<string, string> = { left: ' on the left', right: ' on the right', top: ' at the top', bottom: ' at the bottom', full: ' full screen', minimize: ' minimized', any: '' };
  return { tool: 'win.layout.place', params: { kind, target, position, browser }, description: 'Open ' + what + where[position] };
}

function youtubeItem(query: string, playlist = false): SkillStep | null {
  const wanted = query.replace(/^(?:the\s+)?(?:first|top)\s+(?:video|playlist|result)\s+(?:of|for|from|about|on)\s+/i, '')
    .replace(/^(?:the|a|an)\s+/i, '');
  const isList = playlist || /\bplaylist\b/i.test(query);
  const cleaned = wanted.replace(/\s+playlist$/i, '').replace(/\s+(?:yt|youtube)\b/gi, '').trim();
  if (!cleaned || cleaned.length > 200 || /^(?:my|the|this|that|it)$/i.test(cleaned)) return null;
  return place(isList ? 'playlist' : 'video', cleaned);
}

// One named thing in a layout request: an app, a website or something to watch.
function layoutItem(name: string): SkillStep | null {
  if (/^(?:youtube|yt|you tube)$/i.test(name)) return place('url', 'https://www.youtube.com');
  const onYoutube = name.match(/^(.+?)\s+(?:on|from|in)\s+(?:youtube|yt)$/i) || name.match(/^youtube\s+(.+)$/i);
  if (onYoutube) return youtubeItem(onYoutube[1]);
  if (/\b(?:course|tutorials?|playlist|videos?|lecture)\b/i.test(name)) return youtubeItem(name);
  if (/^(?:https?:\/\/|www\.)\S+$|^[\w-]+\.(?:com|org|net|io|ai|in|dev|app)(?:\/\S*)?$/i.test(name)) {
    return place('url', /^https?:/i.test(name) ? name : 'https://' + name);
  }
  if (name.length > 60 || name.split(/\s+/).length > 5 || /^(?:all|everything|windows?|all windows|the windows)$/i.test(name)) return null;
  return place('app', name);
}

function parseLayout(text: string): SkillStep[] | null {
  const single = text.match(/^(maximi[sz]e|minimi[sz]e)\s+(?:the\s+|my\s+)?(.+?)(?:\s+window)?$/i);
  if (single) {
    const step = layoutItem(single[2]);
    return step?.params.kind === 'app' ? [place('app', step.params.target, /^max/i.test(single[1]) ? 'full' : 'minimize')] : null;
  }
  const split = /\b(?:split[\s-]?screen|side[\s-]by[\s-]side|split\s+(?:it|them|that)\s+with)\b/i.test(text);
  const sided = /\b(?:on|to|in|at)\s+(?:the\s+|my\s+)?(?:(?:top|bottom)[\s-](?:left|right)|(?:left|center|middle|right)[\s-](?:third|two[\s-]thirds)|left|right)(?:[\s-](?:hand[\s-])?(?:side|half|corner|quarter))?(?=\s*(?:,|and\b|then\b|in\b|$))/i.test(text) || /^snap\s/i.test(text);
  if (!(split || sided) || !/^(?:open|launch|start|put|snap|move|keep|show|split|arrange|use)\b|split[\s-]?screen|side[\s-]by[\s-]side/i.test(text)) return null;
  const body = text
    .replace(/^(?:split[\s-]?screen|arrange)\s+(?:(?:with|between)\s+)?/i, '')
    .replace(/\s*\b(?:(?:in|into|as|using|with)\s+)?(?:a\s+)?(?:split[\s-]?screen(?:\s+(?:window|mode|view))?|side[\s-]by[\s-]side)\b/gi, '')
    .replace(/\bso\s+that\b/gi, ' and ')
    // "open VS Code and split screen it with Chrome"
    .replace(/\bsplit\s+(?=(?:it|them|that)\s+with\b)/gi, '')
    .replace(/\b(?:it|them|that)\s+with\b/gi, ' and ')
    .replace(/\band\s+with\b/gi, ' and ');
  const next = '(?:(?:and|then)\\s+)?(?:open|put|launch|keep|snap|move|play|' + KNOWN_APPS + '|youtube)\\b';
  const segments = body.split(new RegExp('\\s*(?:,\\s*(?=' + next + ')|\\band\\b|\\bthen\\b)\\s*', 'i')).filter(part => part.trim());
  const normalizePos = (raw: string): string => raw.toLowerCase().trim().replace(/\s+/g, '-').replace(/^middle-third$/, 'center-third');
  const items: Array<{ name: string; step: SkillStep }> = [];
  let other = '';
  for (const segment of segments) {
    const sideMatch = segment.trim().match(/^(.*?)(?:\s+(?:is|should\s+be|be|goes|stays|go))?\s*\b(?:on|to|at|in)\s+(?:the\s+|my\s+)?((?:top|bottom)[\s-](?:left|right)|(?:left|center|middle|right)[\s-](?:third|two[\s-]thirds)|left|right|top|bottom)(?:[\s-](?:hand[\s-])?(?:side|half|corner|quarter)(?:\s+of\s+(?:the\s+)?screen)?)?$/i);
    const position = sideMatch ? normalizePos(sideMatch[2]) : '';
    const name = (sideMatch ? sideMatch[1] : segment).trim()
      .replace(/^(?:(?:open|launch|start|put|snap|move|keep|show)\s+)+/i, '')
      .replace(/^(?:the|my|a|an)\s+/i, '').replace(/\s+(?:app|application|window)$/i, '').trim();
    if (!name || /^(?:that|it|this|them|both|the other(?: one| window)?|the rest)$/i.test(name)) {
      if (position) other = position;
      continue;
    }
    const known = items.find(item => item.name.toLowerCase().includes(name.toLowerCase()));
    const step = known?.step || layoutItem(name);
    if (!step) return null;
    if (position) step.params.position = position;
    if (!known) items.push({ name, step });
  }
  if (!items.length || items.length > 6) return null;
  const free = items.filter(item => item.step.params.position === 'any');
  const taken = items.filter(item => item.step.params.position !== 'any');
  if (other && free.length) free[0].step.params.position = other;
  else if (!taken.length && split && free.length >= 2) {
    free[0].step.params.position = 'left'; free[1].step.params.position = 'right';
  } else if (taken.length === 1 && free.length && (split || items.length === 2)) {
    const opposite: Record<string, string> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
    const side = opposite[taken[0].step.params.position];
    if (side) free[0].step.params.position = side;
  }
  if (!items.some(item => item.step.params.position !== 'any')) return null;
  // Unplaced things open first, so the placed windows end up in front.
  return [...items].sort((a, b) => Number(a.step.params.position !== 'any') - Number(b.step.params.position !== 'any'))
    .map(item => place(item.step.params.kind as 'app', item.step.params.target, item.step.params.position));
}

function parseTyping(raw: string): SkillStep | null {
  const app = '(notepad|wordpad|word|microsoft word|vs ?code|visual studio code|chrome|edge|onenote|sticky notes|whatsapp|discord|claude|chatgpt|telegram|excel|powerpoint|terminal|command prompt|powershell)';
  const opened = raw.match(new RegExp('^(?:open|launch)\\s+' + app + '\\s*(?:,|and(?:\\s+then)?|then)\\s*(?:type|write down)\\s+([\\s\\S]+)$', 'i'));
  const after = raw.match(new RegExp('^(?:type|write down)\\s+([\\s\\S]+?)\\s+(?:in|into|on)\\s+(?:the\\s+|my\\s+)?' + app + '(?:\\s+app)?[.!?]?$', 'i'));
  const quoted = raw.match(new RegExp('^write\\s+(["“][\\s\\S]+["”])\\s+(?:in|into|on)\\s+(?:the\\s+|my\\s+)?' + app + '[.!?]?$', 'i'));
  const target = opened?.[1] || after?.[2] || quoted?.[2];
  const text = (opened?.[2] || after?.[1] || quoted?.[1] || '').trim().replace(/^["“]([\s\S]*)["”]$/, '$1').trim();
  if (!target || !text || text.length > 2000) return null;
  return { tool: 'win.type.text', params: { app: target, text }, description: 'Type into ' + target };
}

function parseYoutubePlay(text: string): SkillStep | null {
  const opening = '(?:open\\s+(?:youtube|yt)\\s*(?:,|and(?:\\s+then)?|then)\\s*)?';
  const first = '\\s*,?\\s*(?:and\\s+(?:then\\s+)?|then\\s+)(?:open|play|watch|start)\\s+(?:the\\s+)?(?:first|top)\\s+(video|one|result|playlist)';
  const searched = text.match(new RegExp('^' + opening + '(?:search(?:\\s+(?:for|youtube\\s+for))?|find|look\\s+up)\\s+(.+?)(?:\\s+on\\s+(?:youtube|yt))' + first + '$', 'i'))
    || text.match(new RegExp('^(?:open\\s+(?:youtube|yt)\\s*(?:,|and(?:\\s+then)?|then)\\s*)(?:search(?:\\s+for)?|find)\\s+(.+?)' + first + '$', 'i'))
    || text.match(new RegExp('^search\\s+youtube\\s+for\\s+(.+?)' + first + '$', 'i'));
  if (searched) return youtubeItem(searched[1], searched[2].toLowerCase() === 'playlist');
  const numbered = text.match(new RegExp('^' + opening + '(?:play|open|watch|start)\\s+(?:the\\s+)?(?:first|top)\\s+(video|playlist)\\s+(?:of|for|from|about|on)\\s+(.+?)(?:\\s+on\\s+(?:youtube|yt))?$', 'i'));
  if (numbered) return youtubeItem(numbered[2].replace(YOUTUBE_END, ''), numbered[1].toLowerCase() === 'playlist');
  const played = text.match(/^(?:open\s+(?:youtube|yt)\s*(?:,|and(?:\s+then)?|then)\s*)play\s+(.+?)$/i)
    || text.match(/^(?:play|watch)\s+(.+?)\s+(?:on|from|in)\s+(?:youtube|yt)$/i)
    || text.match(/^open\s+(.+?)\s+(?:on|in)\s+(?:youtube|yt)$/i)
    || text.match(/^play\s+(.+?\s+playlist)$/i)
    || text.match(/^(?:play|put\s+on)\s+(?:some\s+|a\s+)?((?!(?:my|the|this|that|next|previous)\b).+\s(?:music|songs|beats))$/i);
  const query = played?.[1]?.replace(YOUTUBE_END, '').trim();
  if (!query || /\b(?:latest|newest|recent|spotify)\b/i.test(query) || startsAnotherStep(query)
      || new RegExp('^(?:' + KNOWN_APPS + ')\\b', 'i').test(query)) return null;
  return youtubeItem(query);
}

// "search X in Chrome": the same search, in the browser that was named.
function parseBrowserSearch(text: string): SkillStep | null {
  const named = /\s+(?:in|on|using)\s+(?:the\s+)?(?:google\s+|microsoft\s+)?(chrome|edge)(?:\s+browser)?(?=$|\s+and\b)/i;
  const match = named.exec(text);
  if (!match) return null;
  const browser = match[1].toLowerCase();
  const rest = text.replace(named, '').trim();
  const video = parseYoutubePlay(rest);
  if (video) return place(video.params.kind as 'video', video.params.target, 'any', browser);
  const web = parseWebCommand(rest);
  if (!web || (!/^(?:search|look\s+up|google|find)\b/i.test(rest) && mergeOpenAndSearch(rest) === rest)) return null;
  const url = 'query' in web.params ? 'https://www.google.com/search?q=' + encodeURIComponent(web.params.query) : web.params.url;
  return { tool: 'browser.open_url', params: { url, browser }, description: web.description + ' in ' + (browser === 'edge' ? 'Edge' : 'Chrome') };
}

const SITE_SEARCH: Record<string, [string, string]> = {
  amazon: ['Amazon', 'https://www.amazon.com/s?k='], flipkart: ['Flipkart', 'https://www.flipkart.com/search?q='],
  wikipedia: ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search=']
};

// "search Amazon for headphones" searches the site itself, not Google.
function parseSiteSearch(text: string): SkillStep | null {
  const named = text.match(/^(.*?)\s+(?:in|on|using)\s+(chrome|edge)$/i);
  const rest = named ? named[1] : text;
  const first = rest.match(/^(?:search|look\s+up|find)\s+(amazon|flipkart|wikipedia)\s+for\s+(.+)$/i);
  const last = rest.match(/^(?:search|look\s+up|find)\s+(?:for\s+)?(.+?)\s+on\s+(amazon|flipkart|wikipedia)$/i);
  const site = first?.[1] || last?.[2];
  const query = (first?.[2] || last?.[1] || '').trim();
  if (!site || !query || query.length > 200 || startsAnotherStep(query)) return null;
  const [label, base] = SITE_SEARCH[site.toLowerCase()];
  const params: Record<string, string> = { url: base + encodeURIComponent(query) };
  if (named) params.browser = named[2].toLowerCase();
  return { tool: 'browser.open_url', params, description: 'Search ' + label + ' for “' + query + '”' };
}

export type WorkspaceDraft = { name: string; items: Array<{ kind: string; target: string; position: string }> };

// "create a study workspace with VS Code on the right, a Python course on the left and Claude".
export function parseWorkspaceCreate(command: string): WorkspaceDraft | null {
  const match = command.trim().replace(/[.!?]+$/, '').match(
    /^(?:create|make|save|add|build|set\s+up)\s+(?:(?:a|an|my|the)\s+)?(?:new\s+)?(?:(.{1,40}?)\s+)?workspace(?:\s+(?:called|named)\s+(.{1,40}?))?\s*,?\s+(?:with|of|consisting\s+of|containing|that\s+(?:has|opens)|which\s+(?:has|opens))\s+(.+)$/i);
  if (!match) return null;
  const name = (match[2] || match[1] || '').replace(/^new$/i, '').trim();
  const items: WorkspaceDraft['items'] = [];
  for (const segment of match[3].split(/\s*(?:,\s*(?:and\s+)?|\band\b|\bthen\b)\s*/i)) {
    const sided = segment.trim().match(/^(.*?)\s*\b(?:on|to|at)\s+(?:the\s+|my\s+)?(left|right|top|bottom)(?:[\s-](?:hand[\s-])?(?:side|half))?$/i);
    const thing = (sided ? sided[1] : segment).trim()
      .replace(/^(?:(?:open|launch|put|keep)\s+)+/i, '').replace(/^(?:the|my|a|an)\s+/i, '').replace(/\s+open(?:ed)?$/i, '').trim();
    if (!thing) continue;
    const step = layoutItem(thing);
    if (!step) return { name, items: [] };
    items.push({ kind: step.params.kind, target: step.params.target, position: sided ? sided[2].toLowerCase() : 'any' });
  }
  return { name, items: items.slice(0, 8) };
}

// The time and date come from this PC, never from a model.
export function answerClock(command: string, now = new Date()): string | null {
  const text = command.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+(?:right\s+)?now$/, '');
  if (/^(?:what(?:'s|\s+is)\s+the\s+time|what\s+time\s+is\s+it|tell\s+me\s+the\s+time)$/.test(text)) {
    return 'It’s ' + now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + '.';
  }
  if (/^(?:what(?:'s|\s+is)\s+(?:the\s+date|today'?s\s+date)(?:\s+today)?|what\s+day\s+is\s+(?:it|today)|what(?:'s|\s+is)\s+the\s+day\s+today)$/.test(text)) {
    return 'Today is ' + now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + '.';
  }
  return null;
}

export function parseSkillRequest(command: string): SkillStep[] | null {
  const raw = command.trim();
  if (!raw || raw.length > 2100) return null;
  const typed = parseTyping(raw);
  if (typed) return [typed];
  const managed = parseWindowOrFile(raw);
  if (managed) return [managed];
  const assistant = parseAssistantRequest(raw);
  if (assistant) return [assistant];
  const text = raw.replace(/[.!?]+$/, '').trim()
    .replace(/\bon\s+(?:your|my|the)\s+(youtube|yt)\b/gi, 'on $1')
    .replace(/\s+and\s+that$/i, '');
  if (text.length > 600 || /["“”]/.test(text)) return null;
  const layout = parseLayout(text);
  if (layout) return layout;
  const site = parseSiteSearch(text);
  if (site) return [site];
  const search = parseBrowserSearch(text);
  if (search) return [search];
  const profile = parseChromeProfile(text);
  if (profile) return [profile];
  const live = parseLiveStream(text);
  if (live) return [live];
  const video = parseYoutubePlay(text);
  return video ? [video] : null;
}

// "open chrome with nazeer profile", or "sign in to nazeer" at Chrome's profile picker.
function parseChromeProfile(text: string): SkillStep | null {
  const request = text.replace(/[.!?]+$/, '').trim();
  const match = request.match(/^(?:open|launch|start)\s+(?:google\s+)?chrome\s+(?:with|as|using|in)\s+(?:the\s+|my\s+)?(.+?)(?:\s+profile)?$/i)
    || request.match(/^(?:open|launch|switch\s+to|use)\s+(?:the\s+|my\s+)?(.+?)\s+(?:chrome\s+profile|profile\s+(?:in|on)\s+chrome)$/i)
    || request.match(/^(?:sign|log)\s*in\s+(?:to|as|with)\s+(?:the\s+|my\s+)?(?!(?:g?mail|google|youtube|github|chrome|edge|facebook|instagram|amazon|netflix|spotify|chatgpt|claude)\b)([\w][\w .'-]{1,30}?)(?:\s+profile)?(?:\s+(?:in|on)\s+chrome)?$/i);
  const name = match?.[1]?.trim();
  if (!name || name.length > 40 || startsAnotherStep(name) || /\b(?:tab|window|account|website)\b/i.test(name)) return null;
  return { tool: 'win.chrome.launch', params: { profile: name }, description: 'Open Chrome with the ' + name + ' profile' };
}

// "open ishowspeed live stream": YouTube's live-only results for that name.
function parseLiveStream(text: string): SkillStep | null {
  const match = text.replace(/[.!?]+$/, '').match(/^(?:open|watch|play|show)\s+(?:the\s+)?(.+?)(?:'s)?\s+live\s*stream(?:ing)?(?:\s+on\s+(?:youtube|yt))?$/i);
  const name = match?.[1]?.trim();
  if (!name || name.length > 100 || startsAnotherStep(name) || /\b(?:twitch|kick|facebook|instagram)\b/i.test(name)) return null;
  return { tool: 'browser.open_url', params: { url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(name) + '&sp=EgJAAQ%253D%253D' }, description: 'Show ' + name + ' live streams on YouTube' };
}

const PLACE = '(desktop|documents|downloads|pictures|videos|music)';

// Closing, minimising and switching apps, folders, and finding files by name.
function parseWindowOrFile(raw: string): SkillStep | null {
  const text = raw.replace(/[.!?]+$/, '').trim();
  if (text.length > 200 || /[\r\n]/.test(text)) return null;
  const control = text.match(/^(close|quit|exit|minimi[sz]e|switch\s+(?:over\s+)?to|go\s+back\s+to)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:app|application|window))?$/i);
  if (control) {
    const app = control[2].trim();
    const vague = /^(?:it|this|that|them|everything|all|windows?|companio|companion|assistant|chat|tab|calculator|(?:dark|light)\s+(?:mode|theme))$|\b(?:tabs?|all|every|and|then|file|folder|window)\b|,/i;
    if (app.length <= 40 && app.split(/\s+/).length <= 4 && !vague.test(app)) {
      const action = /^(?:close|quit|exit)$/i.test(control[1]) ? 'close' : /^mini/i.test(control[1]) ? 'minimize' : 'switch';
      return { tool: 'win.window.control', params: { app, action }, description: action.charAt(0).toUpperCase() + action.slice(1) + ' ' + app };
    }
  }
  const make = text.match(new RegExp('^(?:create|make|add)\\s+(?:a\\s+|an\\s+)?(?:new\\s+)?folder\\s+(?:called\\s+|named\\s+)?["“]?(.+?)["”]?(?:\\s+(?:in|on)\\s+(?:my\\s+|the\\s+)?' + PLACE + '(?:\\s+folder)?)?$', 'i'));
  if (make && !/^(?:in|on)\s/i.test(make[1])) {
    const place = (make[2] || 'desktop').toLowerCase();
    return { tool: 'win.folder.create', params: { name: make[1].trim(), place }, description: 'Create the folder ' + make[1].trim() };
  }
  const folder = text.match(/^(?:open|show)\s+(?:(?:my|the)\s+)?(?:folder\s+(?:called\s+|named\s+)?(.+)|(.+?)\s+folder)$/i);
  const named = folder && (folder[1] || folder[2]).trim();
  if (named && !/^(?:a|new|a new|this|that)$|^(?:downloads?|documents?|pictures|videos|music|desktop)$|\band\b/i.test(named)) {
    return { tool: 'win.folder.open', params: { name: named }, description: 'Open the folder ' + named };
  }
  const find = text.match(/^(?:find|locate|search\s+for|look\s+for|where(?:'s|\s+is))\s+(?:my\s+|the\s+|a\s+)?(?:file\s+(?:called\s+|named\s+)?(.+)|(.+?)\s+(file|document|pdf)|(.+?)\s+in\s+my\s+files)$/i)
    || text.match(/^search\s+(?:my\s+)?files\s+for\s+(.+)$/i);
  if (find && !/\b(?:on|in)\s+(?:youtube|google|chrome|edge|amazon|the\s+web)\b/i.test(text)) {
    const query = ((find[1] || find[2] || find[4] || '') + (find[3]?.toLowerCase() === 'pdf' ? ' pdf' : '')).trim();
    if (query && query.length <= 120) return { tool: 'win.files.find', params: { query }, description: 'Find files named ' + query };
  }
  return null;
}

// "the second one", "next video": which result of the last search is meant.
const ORDINALS: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5 };
export function parseResultPick(command: string): number | 'next' | null {
  const match = command.trim().replace(/[.!?]+$/, '').match(/^(?:(?:now|then)\s+)?(?:(?:play|open|watch|start)\s+)?(?:the\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|next)(?:\s+(?:one|video|result))(?:\s+instead)?$/i);
  if (!match) return null;
  const word = match[1].toLowerCase();
  return word === 'next' ? 'next' : ORDINALS[word];
}

// The last thing searched for or played on YouTube, and which result it was.
export function lastVideoSearch(steps: Array<{ tool: string; params?: Record<string, any> }>): { target: string; pick: number } | null {
  for (let i = steps.length - 1; i >= 0; i--) {
    const { tool, params = {} } = steps[i];
    if (tool === 'win.layout.place' && params.kind === 'video') return { target: String(params.target), pick: Number(params.pick) || 1 };
    const search = tool === 'browser.open_url' && /youtube\.com\/results\?search_query=([^&]+)/.exec(String(params.url || ''));
    // A search page played nothing yet, so "next" means the first result.
    if (search) return { target: decodeURIComponent(search[1].replace(/\+/g, ' ')), pick: 0 };
  }
  return null;
}

// "open a new Claude chat" and "open agy in terminal".
function parseAssistantRequest(raw: string): SkillStep | null {
  const text = raw.replace(/[.!?]+$/, '').trim();
  const chat = text.match(/^(?:open|start|create|launch)\s+(?:a\s+)?new\s+(claude|chatgpt|chat gpt|gemini)\s+(?:chat|conversation)$/i)
    || text.match(/^(?:open|start|create)\s+(?:a\s+)?new\s+chat\s+(?:in|on|with)\s+(claude|chatgpt|chat gpt|gemini)$/i);
  if (chat) {
    const name = chat[1].toLowerCase().replace(' ', '');
    const url = name === 'claude' ? 'https://claude.ai/new' : name === 'gemini' ? 'https://gemini.google.com/app' : 'https://chatgpt.com/';
    return { tool: 'browser.open_url', params: { url }, description: 'Start a new ' + chat[1] + ' chat' };
  }
  const run = text.match(/^(?:open|run|start|launch)\s+(agy|antigravity cli|claude code|claude|codex|gemini)\s+(?:in|on)\s+(?:the\s+|a\s+)?(?:terminal|powershell)$/i);
  if (!run) return null;
  const said = run[1].toLowerCase();
  const program = said === 'antigravity cli' ? 'agy' : said === 'claude code' ? 'claude' : said;
  return { tool: 'win.terminal.launch', params: { program }, description: 'Start ' + program + ' in a terminal' };
}

// Turning loose wording into the plain commands above is the local model's job.
export const REWRITE_PROMPT = [
  'You turn a message from a Windows user into short commands. Fix spelling mistakes. Use the earlier messages to work out what "it", "that", "first video" or "again" mean.',
  'Reply with only the commands, one per line, or with the single word CHAT if the message is a question or small talk.',
  'Command forms: open <app> | open <app> on the left | open <app> on the right | open claude and chatgpt side by side | open <website> in chrome | search for <words> | search youtube for <words> | play <words> on youtube | open a new claude chat | open <agy|claude|codex|gemini> in terminal | close <app> | minimize <app> | switch to <app> | create folder <name> in downloads | open <name> folder | find file <name> | set volume to <number> | set brightness to <number> | increase volume | decrease brightness | mute | turn on dark mode | turn off wifi | turn on bluetooth | remind me at <time> to <words> | take a screenshot | type <text> in notepad | set a timer for <number> minutes',
  'Examples:',
  'opn crome n serch cricket scor => search for cricket score in chrome',
  'can u put sum lofi songs => play lofi songs on youtube',
  'screen is too dim make it brite => increase brightness',
  'earlier: search youtube for java course | message: open teh first one => play java course on youtube',
  'too bright, hurts my eyes => decrease brightness',
  'make it louder => increase volume',
  'earlier: open claude | message: now put it on chrome => open claude in chrome',
  'that song was great => CHAT',
  'open up calc and notepad => open calculator\nopen notepad',
  'how are you => CHAT',
  'what is a binary tree => CHAT'
].join('\n');

const ACTION_HINT = /\b(?:op[a-z]{0,2}n|launch|start|run|play|put|search|serch|seach|find|show|close|set|turn|make|switch|mute|volume|sound|bright\w*|brihgt\w*|dim|screen|window|tab|chat|video|vid|song|music|youtube|yt|chrome|crome|edge|browser|app|code|claude|claud|note\w*|type|timer|remind|terminal|folder|settings|wifi|bluetooth|dark|light|quit|minimi[sz]e|switch|folder|file|watch|want|need|go|fire|pull|bring|let'?s|please|pls|can\s+(?:you|u)|gmail|mail|calculator|notepad|louder|quieter)\b/i;

// Common misspellings of command words. Text to be typed or quoted is left alone.
const TYPOS: Record<string, string> = { opn: 'open', serach: 'search', seach: 'search', crome: 'chrome', chorme: 'chrome', cpde: 'code', claud: 'claude', cluade: 'claude', chatgtp: 'chatgpt', vid: 'video', vids: 'videos',
  crom: 'chrome', lowder: 'louder', lounder: 'louder', gmial: 'gmail', gmai: 'gmail', calcluator: 'calculator', notpad: 'notepad' };
export function fixTypos(command: string): string {
  if (/\b(?:type|write|note|remember|copy)\b|["“]/i.test(command)) return command;
  return command.replace(/\bfire\s+up\b/gi, 'open').replace(/(?<![\w./])[a-z]+(?![\w./])/gi, word => TYPOS[word.toLowerCase()] || word);
}

// Worth asking the model about? Questions and refusals to act are not.
export function mayBeRequest(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.length > 300) return false;
  if (/^(?:please\s+)?(?:don'?t|do not|never|stop asking)\b/.test(text)) return false;
  if (/^(?:what|why|who|when|where|how|is|are|am|do|does|did|should|would|explain|tell me|define)\b/.test(text)) return false;
  return ACTION_HINT.test(text) || /^(?:now|again|also|then|same)\b/.test(text) || /\b(?:it|that|this) (?:in|on|again|too|instead)\b/.test(text);
}

export function rewriteCommands(reply: string): string[] {
  const lines = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').split(/\r?\n/)
    .map(line => line.replace(/^.*=>/, '').replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').replace(/["`]/g, '').trim()).filter(Boolean);
  if (!lines.length || lines.length > 6 || lines.some(line => /^chat\b/i.test(line) || line.length > 200)) return [];
  return lines;
}

// "launch my study workspace" → "study". An empty name means "the only one".
export function parseWorkspaceLaunch(command: string): string | null {
  const text = command.trim().replace(/[.!?]+$/, '');
  const match = text.match(/^(?:launch|open|start|run|load|set\s+up)\s+(?:(?:my|the|a)\s+)?(?:(.{1,40}?)\s+workspace|workspace(?:\s+(.{1,40}))?)$/i);
  return match ? (match[1] || match[2] || '').trim() : null;
}
