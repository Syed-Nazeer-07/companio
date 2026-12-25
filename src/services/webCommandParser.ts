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
  const match = input.match(/^(\s*(?:please\s+)?)(?:open|go\s+to|launch)\s+(youtube|yt|google|chrome|edge|wikipedia|github|reddit)\s*(?:,|and(?:\s+then)?|then)\s*(search|play)\s+(?:for\s+|about\s+)?(.+?)\s*[.!?]?$/i);
  if (!match || startsAnotherStep(match[4])) return input;
  const [, lead, rawSite, verb, query] = match;
  const site = rawSite.toLowerCase() === 'yt' ? 'youtube' : rawSite.toLowerCase();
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
  if (!text || text.length > 400 || /["“”]/.test(text) || LITERAL.test(text)) return [command];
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
