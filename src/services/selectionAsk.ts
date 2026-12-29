/** Recognises a question about the text the user has selected, and words the task for the AI. */
const SELECTED = '(?:this|(?:the )?(?:selected|highlighted)(?: (?:text|paragraph|part|sentence|code))?|the selection|this (?:text|paragraph|part|sentence|code|word|message|error))';

const ASKS: Array<[RegExp, (language: string) => string]> = [
  [new RegExp(`^(?:explain|define) ${SELECTED}(?: to me)?(?: simply| in simple (?:words|terms|english))?$|^what does ${SELECTED} mean$`),
    () => 'Explain the selected text in plain, simple words.'],
  [new RegExp(`^(?:summari[sz]e|(?:give me )?(?:a )?summary of|tl;?dr) ${SELECTED}$|^tl;?dr$`),
    () => 'Summarise the selected text in a few short sentences.'],
  [new RegExp(`^(?:proofread|fix the (?:grammar|spelling) (?:of|in)) ${SELECTED}$`),
    () => 'Correct the spelling and grammar of the selected text. Reply with the corrected text only.'],
  [new RegExp(`^translate(?: ${SELECTED})? (?:in ?to|to|in) ([a-z]{3,15})$`),
    language => `Translate the selected text into ${language}. Reply with the translation only.`]
];

const plainAsk = (query: string) => query.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(?:(?:hey|hi|ok|okay) )?(?:companio|companion)(?: ?[,:-] ?| )/, '')
    .replace(/^(?:please )?(?:(?:can|could|would|will) you )?(?:please )?/, '')
    .replace(/[.!?]+$/, '').replace(/(?: for me| please)+$/, '');

export function parseSelectionAsk(query: string): string | null {
  const plain = plainAsk(query);
  for (const [pattern, instruction] of ASKS) {
    const match = pattern.exec(plain);
    if (match) {
      const language = match[1] ? match[1][0].toUpperCase() + match[1].slice(1) : '';
      return instruction(language);
    }
  }
  return null;
}

export type FileAsk = { target: 'active' | 'latest' | 'name'; kind: 'pdf' | 'any'; name?: string; when?: string };

const SUMMARY = [/^(?:summari[sz]e|(?:give me )?(?:a )?summary of|tl;?dr) (.+)$/, /^what(?: is|'s|s) (?:in|inside) (.+)$/,
  /^what does (.+) say$/, /^what is (.+) about$/];
const NOUN = '(pdf|document|doc|file)';
const kindOf = (noun?: string): FileAsk['kind'] => noun === 'pdf' ? 'pdf' : 'any';

/** A request to summarise a document: the open one, a recent download or a named file. */
export function parseFileAsk(query: string): FileAsk | null {
  const plain = plainAsk(query);
  const what = SUMMARY.map(pattern => pattern.exec(plain)?.[1]).find(Boolean);
  if (!what) return null;
  let m = new RegExp(`^(?:this|the open|the current) ${NOUN}$`).exec(what);
  if (m) return { target: 'active', kind: kindOf(m[1]) };
  m = new RegExp(`^(?:the |my )?(?:latest|last|newest|most recent) (?:downloaded )?(pdf|document|doc|file|download)(?: (?:that )?i downloaded)?(?: (today|yesterday))?$`).exec(what)
    || new RegExp(`^(?:the |my )?(?:${NOUN} (?:that )?|what )i (?:just )?downloaded(?: (today|yesterday))?$`).exec(what);
  if (m) return { target: 'latest', kind: kindOf(m[1]), when: m[2] || 'latest' };
  m = /^(?:the |my )?(?:(?:file|pdf|document) (?:called |named )?)?(.+\.(pdf|docx|txt|md|csv|json|log))$/.exec(what);
  if (m) return { target: 'name', kind: kindOf(m[2]), name: m[1] };
  m = new RegExp(`^(?:the |my )?${NOUN} (?:called |named )(.+)$`).exec(what);
  if (m) return { target: 'name', kind: kindOf(m[1]), name: m[2] };
  m = new RegExp(`^(?:the |my )?(.+?) ${NOUN}$`).exec(what);
  if (m && !/^(?:this|that|a|an|the|open|current)\b/.test(m[1])) return { target: 'name', kind: kindOf(m[2]), name: m[1] };
  return null;
}
